#!/bin/sh
# Install, upgrade or remove Hobnail from a GitHub release.
#
#   curl -fsSL https://github.com/Rami-0/hobnail/releases/latest/download/install.sh -o install.sh
#   less install.sh          # read it first
#   sh install.sh            # Docker if Docker Compose is present, else native
#
#   sh install.sh docker     # container: <dir>/compose.yaml + data/
#   sh install.sh native     # static binary + systemd service, no Docker needed to run
#   sh install.sh uninstall  # stop and remove; data is kept unless --purge
#
# Options: --version vX.Y.Z  (default: the release this script came from, or
#                              the latest release when run from the repo)
#          --dir PATH        (docker mode; default /opt/hobnail)
#          --purge           (uninstall: also delete the data)
#          --docker-access / --no-docker-access
#                            (native: let the service read the Docker socket,
#                             which is root-equivalent; asked when omitted)
# Running it again upgrades in place and keeps your data and settings.
#
# What it touches. Docker: <dir>/compose.yaml, <dir>/.env (DOCKER_GID only),
# <dir>/data. Native: /usr/local/bin/hobnail, /etc/systemd/system/hobnail.service
# (plus hobnail.service.d/10-docker-access.conf only if you allow Docker
# access), /etc/hobnail/, /var/lib/hobnail/, and a system user "hobnail".
# Every download is checked against the release's SHA256SUMS before anything
# is installed. Root is needed for
# native mode and for docker mode in /opt; sudo is used when available.
set -eu

REPO=Rami-0/hobnail
# The release workflow writes the release's tag here, so the script installs
# the version it was published with. Empty: resolve the latest release.
PINNED=""

say() { printf '==> %s\n' "$*"; }
warn() { printf 'hobnail: %s\n' "$*" >&2; }
die() { warn "$*"; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

as_root() {
  if [ "$(id -u)" = 0 ]; then "$@"
  elif have sudo; then sudo "$@"
  else die "this step needs root and sudo is not installed: $*"
  fi
}

fetch() { # url dest
  if have curl; then curl -fsSL --proto '=https' --tlsv1.2 -o "$2" "$1"
  elif have wget; then wget -q --https-only -O "$2" "$1"
  else die "curl or wget is required"
  fi
}

latest_tag() {
  url=https://github.com/$REPO/releases/latest
  if have curl; then
    final=$(curl -fsSLI --proto '=https' -o /dev/null -w '%{url_effective}' "$url")
  else
    final=$(wget -q --https-only --max-redirect=5 -S -O /dev/null "$url" 2>&1 \
      | sed -n 's/^ *[Ll]ocation: *//p' | tail -n 1 | tr -d '\r')
  fi
  tag=${final##*/tag/}
  case $tag in v[0-9]*) printf '%s\n' "$tag" ;; *) die "could not find the latest release at $url" ;; esac
}

sha256_of() {
  if have sha256sum; then sha256sum "$1" | cut -d' ' -f1
  elif have shasum; then shasum -a 256 "$1" | cut -d' ' -f1
  else die "sha256sum or shasum is required to verify downloads"
  fi
}

# Download one release asset into $TMP and check it against SHA256SUMS.
get_asset() { # name
  fetch "$BASE/$1" "$TMP/$1"
  want=$(awk -v f="$1" '$2 == f || $2 == "*" f { print $1 }' "$TMP/SHA256SUMS")
  [ -n "$want" ] || die "$1 is not listed in SHA256SUMS"
  got=$(sha256_of "$TMP/$1")
  [ "$got" = "$want" ] || die "checksum mismatch for $1 (expected $want, got $got); nothing was installed"
  say "verified $1"
}

wait_healthy() { # command...
  i=0
  while [ $i -lt 30 ]; do
    if "$@" >/dev/null 2>&1; then return 0; fi
    sleep 1; i=$((i + 1))
  done
  return 1
}

next_steps() {
  cat <<EOF

Hobnail $VERSION is running: http://127.0.0.1:3200/app

  The first person to open it becomes the owner. Open it now, from this
  machine (or an SSH tunnel: ssh -L 3200:127.0.0.1:3200 <this host>), and
  set the owner username and password before you open it to your network.

  It listens on 127.0.0.1 only. $1
EOF
}

# ---------------------------------------------------------------- docker

container_healthy() {
  [ "$($run docker inspect -f '{{.State.Health.Status}}' hobnail 2>/dev/null)" = healthy ]
}

install_docker() {
  have docker || die "docker is not installed; use: sh install.sh native"
  docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is required (docker compose ...)"
  run=""
  docker info >/dev/null 2>&1 || run=as_root
  [ -S /var/run/docker.sock ] || die "/var/run/docker.sock not found"
  gid=$(stat -c %g /var/run/docker.sock 2>/dev/null || stat -f %g /var/run/docker.sock)

  mk=""
  mkdir -p "$DIR" 2>/dev/null && [ -w "$DIR" ] || mk=as_root
  $mk mkdir -p "$DIR/data"

  get_asset compose.yaml
  if [ -f "$DIR/compose.yaml" ]; then
    $mk cp "$DIR/compose.yaml" "$DIR/compose.yaml.bak"
    say "previous compose.yaml saved as compose.yaml.bak"
  fi
  $mk cp "$TMP/compose.yaml" "$DIR/compose.yaml"

  # Group id of the host's Docker socket, so the container may read it.
  if [ -f "$DIR/.env" ]; then
    grep -v '^DOCKER_GID=' "$DIR/.env" > "$TMP/env" || true
  else
    : > "$TMP/env"
  fi
  echo "DOCKER_GID=$gid" >> "$TMP/env"
  $mk cp "$TMP/env" "$DIR/.env"

  # The container runs as uid 1000 with a read-only root filesystem; only
  # data/ is writable.
  $mk chown 1000:1000 "$DIR/data" 2>/dev/null || as_root chown 1000:1000 "$DIR/data"
  $mk chmod 0750 "$DIR/data"

  say "the container gets the Docker socket (read-only mount, but root-equivalent; see docs/install.md)"
  say "starting $IMAGE_DESC in $DIR"
  (cd "$DIR" && $run docker compose pull hobnail && $run docker compose up -d --remove-orphans hobnail)
  if wait_healthy container_healthy; then
    next_steps "Add your LAN or VPN address under ports: in $DIR/compose.yaml
  (never 0.0.0.0 unless the host is firewalled), then: cd $DIR && docker compose up -d"
  else
    die "the container did not become healthy; see: cd $DIR && docker compose logs hobnail"
  fi
}

uninstall_docker() {
  [ -f "$DIR/compose.yaml" ] || die "no $DIR/compose.yaml; use --dir"
  run=""
  docker info >/dev/null 2>&1 || run=as_root
  (cd "$DIR" && $run docker compose down)
  if [ "$PURGE" = 1 ]; then
    as_root rm -rf "$DIR"
    say "removed $DIR"
  else
    say "stopped; your data is still in $DIR/data (delete it with --purge)"
  fi
}

# ---------------------------------------------------------------- native

DOCKER_DROPIN=/etc/systemd/system/hobnail.service.d/10-docker-access.conf

# Ask a yes/no question on the terminal, even when stdin is a pipe.
# No terminal means no.
confirm() { # question
  if [ -r /dev/tty ] && [ -w /dev/tty ]; then
    printf '%s [y/N] ' "$1" > /dev/tty
    read -r reply < /dev/tty || return 1
    case $reply in y | Y | yes | YES) return 0 ;; esac
  fi
  return 1
}

# Docker access is opt-in for the native service. Any process that can use
# the Docker socket can start a privileged container, so it is as good as
# root. Hobnail only sends GET requests, but the group cannot enforce that.
# The grant is a drop-in for this service only (SupplementaryGroups), not a
# change to the hobnail account, and it is one file to delete.
native_docker_access() {
  if [ -f "$DOCKER_DROPIN" ]; then
    say "keeping Docker access ($DOCKER_DROPIN)"
    return
  fi
  if ! getent group docker >/dev/null 2>&1; then
    say "Docker not found: container pages stay empty (everything else works)"
    return
  fi
  if [ "$DOCKER_ACCESS" != yes ]; then
    cat <<'EOF'

Hobnail can list your containers by reading the Docker socket. Access to
that socket is equivalent to root on this machine: Hobnail only sends read
requests, but the docker group does not enforce that. Safer alternative: run
a read-only socket proxy and set RH_DOCKER_SOCKET (see docs/install.md).
EOF
    if [ "$DOCKER_ACCESS" = no ] || ! confirm "Give the hobnail service access to the Docker socket?"; then
      say "no Docker access; enable later with: sh install.sh native --docker-access"
      return
    fi
  fi
  printf '[Service]\nSupplementaryGroups=docker\n' > "$TMP/docker.conf"
  as_root install -d -m 0755 /etc/systemd/system/hobnail.service.d
  as_root install -m 0644 "$TMP/docker.conf" "$DOCKER_DROPIN"
  say "Docker access granted to the service ($DOCKER_DROPIN; delete it to revoke)"
}

install_native() {
  [ "$(uname -s)" = Linux ] || die "native install supports Linux only"
  [ -d /run/systemd/system ] || die "native install needs systemd; use: sh install.sh docker"
  case $(uname -m) in
    x86_64 | amd64) arch=x86_64 ;;
    aarch64 | arm64) arch=aarch64 ;;
    *) die "no native build for $(uname -m); x86_64 and aarch64 are supported" ;;
  esac
  name=hobnail-$VERSION-$arch-linux.tar.gz
  get_asset "$name"
  mkdir "$TMP/pkg"
  tar -xzf "$TMP/$name" -C "$TMP/pkg"

  if ! id hobnail >/dev/null 2>&1; then
    nologin=$(command -v nologin || echo /usr/sbin/nologin)
    as_root useradd --system --user-group --no-create-home \
      --home-dir /var/lib/hobnail --shell "$nologin" hobnail
    say "created system user hobnail"
  fi

  # Checked from its final directory (/tmp is often mounted noexec), under a
  # temporary name, then renamed over the old binary in one step.
  as_root install -m 0755 "$TMP/pkg/hobnail" /usr/local/bin/hobnail.new
  if ! /usr/local/bin/hobnail.new version >/dev/null 2>&1; then
    as_root rm -f /usr/local/bin/hobnail.new
    die "the downloaded binary does not run on this machine ($(uname -m)); nothing was changed"
  fi
  as_root mv -f /usr/local/bin/hobnail.new /usr/local/bin/hobnail
  as_root install -m 0644 "$TMP/pkg/hobnail.service" /etc/systemd/system/hobnail.service
  native_docker_access
  as_root install -d -m 0750 -o root -g hobnail /etc/hobnail
  as_root systemctl daemon-reload
  as_root systemctl enable hobnail.service >/dev/null 2>&1
  as_root systemctl restart hobnail.service
  say "installed $(/usr/local/bin/hobnail version)"

  if wait_healthy /usr/local/bin/hobnail healthcheck; then
    next_steps "To open it to your network: sudo systemctl edit hobnail
  and add  [Service]  Environment=RH_LISTEN=127.0.0.1:3200,<your LAN or VPN IP>:3200"
  else
    die "the service did not become healthy; see: journalctl -u hobnail -n 50"
  fi
}

uninstall_native() {
  if [ -f /etc/systemd/system/hobnail.service ]; then
    as_root systemctl disable --now hobnail.service >/dev/null 2>&1 || true
    as_root rm -f /etc/systemd/system/hobnail.service "$DOCKER_DROPIN"
    as_root rmdir /etc/systemd/system/hobnail.service.d 2>/dev/null || true
    as_root systemctl daemon-reload
  fi
  as_root rm -f /usr/local/bin/hobnail
  if [ "$PURGE" = 1 ]; then
    as_root rm -rf /var/lib/hobnail /etc/hobnail
    id hobnail >/dev/null 2>&1 && as_root userdel hobnail
    say "removed Hobnail, its data and the hobnail user"
  else
    say "removed Hobnail; your data is still in /var/lib/hobnail (delete it with --purge)"
  fi
}

# ---------------------------------------------------------------- main

main() {
  MODE="" VERSION=${HOBNAIL_VERSION:-$PINNED} DIR=${HOBNAIL_DIR:-/opt/hobnail} PURGE=0 DOCKER_ACCESS=ask
  while [ $# -gt 0 ]; do
    case $1 in
      docker | native | uninstall) MODE=$1 ;;
      --version) [ $# -ge 2 ] || die "--version needs a value"; VERSION=$2; shift ;;
      --dir) [ $# -ge 2 ] || die "--dir needs a value"; DIR=$2; shift ;;
      --purge) PURGE=1 ;;
      --docker-access) DOCKER_ACCESS=yes ;;
      --no-docker-access) DOCKER_ACCESS=no ;;
      -h | --help) sed -n '2,27p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'; exit 0 ;;
      *) die "unknown argument: $1 (try --help)" ;;
    esac
    shift
  done

  if [ "$MODE" = uninstall ]; then
    if [ -f "$DIR/compose.yaml" ]; then uninstall_docker; else uninstall_native; fi
    exit 0
  fi
  if [ -z "$MODE" ]; then
    if have docker && docker compose version >/dev/null 2>&1; then MODE=docker; else MODE=native; fi
    say "installing with $MODE (choose with: sh install.sh docker|native)"
  fi

  [ -n "$VERSION" ] || VERSION=$(latest_tag)
  case $VERSION in v*) ;; *) VERSION=v$VERSION ;; esac
  BASE=https://github.com/$REPO/releases/download/$VERSION
  IMAGE_DESC="ghcr.io/rami-0/hobnail:${VERSION#v}"

  TMP=$(mktemp -d)
  trap 'rm -rf "$TMP"' EXIT INT TERM
  say "Hobnail $VERSION ($BASE)"
  fetch "$BASE/SHA256SUMS" "$TMP/SHA256SUMS"

  case $MODE in
    docker) install_docker ;;
    native) install_native ;;
  esac
}

# Everything runs from main, so a truncated download cannot run half a script.
main "$@"
