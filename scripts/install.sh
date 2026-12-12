#!/bin/sh
# Install, upgrade or remove Hobnail from a GitHub release.
#
#   curl -fsSL https://github.com/Rami-0/hobnail/releases/latest/download/install.sh -o install.sh
#   less install.sh          # read it first
#   sh install.sh            # Docker if Docker Compose is present, else native
#
#   sh install.sh docker     # container: <dir>/compose.yaml + data/
#   sh install.sh native     # static binary + systemd service, no Docker needed to run
#   sh install.sh upgrade    # pick a release, back up, then upgrade what is installed
#   sh install.sh uninstall  # stop and remove; data is kept unless --purge
#
# Options: --version vX.Y.Z  (default: the release this script came from, or
#                              the latest release when run from the repo;
#                              upgrade: asks, defaulting to the latest)
#          --dir PATH        (docker mode; default /opt/hobnail, or for
#                              upgrade the folder of the running container)
#          --bind IP[,IP...] (docker: publish on chosen LAN/VPN addresses;
#                             default loopback; or HOBNAIL_BIND)
#          --check           (upgrade: show what is installed, the releases
#                              and the plan; change nothing)
#          --yes             (upgrade: do not ask; needed without a terminal)
#          --purge           (uninstall: also delete the data)
#          --docker-access / --no-docker-access
#                            (native: let the service read the Docker socket,
#                             which is root-equivalent; asked when omitted)
# Running it again upgrades in place and keeps your data and settings;
# "upgrade" also backs up the database first and can go to an older release.
#
# What it touches. Docker: <dir>/compose.yaml, <dir>/.env (DOCKER_GID only),
# <dir>/compose.override.yaml (when absent), <dir>/data. Native:
# /usr/local/bin/hobnail, /etc/systemd/system/hobnail.service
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
# Prompt only when stdin is a terminal; unattended input must never block.
has_tty() { [ -t 0 ] && (: < /dev/tty) 2>/dev/null; }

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

# Read the image from the checksum-verified release compose file. Older
# releases use a version tag; newer releases also bind that tag to a digest.
compose_image() {
  image=$(awk '
    /^  [^ #][^:]*:/ { hobnail = ($0 == "  hobnail:") }
    hobnail && /^    image: ghcr.io\/rami-0\/hobnail:/ { print $2; count++ }
    END { if (count != 1) exit 1 }
  ' "$1") || die "release compose file must have one Hobnail service image"
  printf '%s\n' "$image"
}

wait_healthy() { # command...
  i=0
  while [ $i -lt 30 ]; do
    if "$@" >/dev/null 2>&1; then return 0; fi
    sleep 1; i=$((i + 1))
  done
  return 1
}

# Only logs from this start, so an existing account never shows a stale code.
show_setup_code() {
  code=$(sed -n 's/.*"setup_code":"\([A-Za-z0-9_-]*\)".*/\1/p' | tail -n 1)
  [ -z "$code" ] || printf '\nOwner setup code: %s\n' "$code"
}

next_steps() {
  if [ "${HOBNAIL_UPGRADING:-}" = 1 ]; then
    say "Hobnail $VERSION is running"
    return
  fi
  cat <<EOF

Hobnail $VERSION is running: http://127.0.0.1:3200/app

  Open /app on the chosen address and enter the setup code to create the
  owner username and password. Find the code in the container log
  (docker logs hobnail) or service journal (sudo journalctl -u hobnail).

  $1
  For a host name, add it to RH_ALLOWED_HOSTS and restart Hobnail.
EOF
  if [ "${MODE:-}" = docker ] && [ -n "${BIND:-}" ]; then
    printf '%s\n' "$BIND" | tr ',' '\n' | while IFS= read -r bind; do
      case $bind in *:*) printf '  Network access: http://[%s]:3200/app\n' "$bind" ;;
        *) printf '  Network access: http://%s:3200/app\n' "$bind" ;; esac
    done
  fi
}

compose_supported() {
  compose_version=$(docker compose version --short 2>/dev/null) || die "Docker Compose 2.24.0 or newer is required"
  printf '%s\n' "$compose_version" | awk '
    { sub(/^v/, ""); n = split($0, v, ".");
      exit !(n >= 2 && v[1] ~ /^[0-9]+$/ && v[2] ~ /^[0-9]+$/ &&
        (v[1] > 2 || (v[1] == 2 && v[2] >= 24))) }
  ' || die "Docker Compose 2.24.0 or newer is required for optional env_file entries (found $compose_version)"
}

# Accept IP literals only: these values go into quoted YAML, never shell code.
valid_bind() {
  printf '%s\n' "$1" | awk '
    /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/ {
      n = split($0, p, "."); for (i = 1; i <= n; i++) if (p[i] > 255) exit 1;
      exit !(p[1] + p[2] + p[3] + p[4] > 0)
    }
    /^[0-9a-fA-F:]+$/ {
      if ($0 ~ /:::/ || $0 ~ /^:[^:]/ || $0 ~ /[^:]:$/) exit 1;
      addr = $0; compressed = sub(/::/, "@", addr);
      if (addr ~ /::/ || (!compressed && ($0 ~ /^:/ || $0 ~ /:$/))) exit 1;
      gsub(/@/, ":", addr); n = split(addr, p, ":"); groups = 0;
      for (i = 1; i <= n; i++) { if (length(p[i]) > 4) exit 1; if (p[i] != "") groups++ }
      exit !($0 ~ /[1-9a-fA-F]/ && ((compressed && groups < 8) || (!compressed && groups == 8)))
    }
    { exit 1 }
  '
}

choose_docker_bind() {
  if [ -f "$DIR/compose.override.yaml" ]; then
    if [ -n "$BIND" ] && [ "${HOBNAIL_UPGRADING:-}" != 1 ]; then
      die "compose.override.yaml already exists; edit its ports to change the bind addresses"
    fi
    say "keeping $DIR/compose.override.yaml (binds and other local settings)"
    return
  fi
  if [ -z "$BIND" ] && [ "${HOBNAIL_UPGRADING:-}" != 1 ] && [ "$YES" = 0 ] && has_tty; then
    printf '\nDetected addresses (LAN and VPN interfaces):\n'
    if have ip; then
      ip -o addr show up scope global 2>/dev/null | awk '
        $2 !~ /^(lo|docker|br-|veth|virbr)/ { sub(/\/.*/, "", $4); print "  " $2 ": " $4 }
      ' || true
    elif have hostname; then
      hostname -I 2>/dev/null | tr ' ' '\n' | sed '/^$/d; s/^/  /' || true
    fi
    printf 'Publish on which IP addresses? Comma separated; Enter keeps loopback only: ' > /dev/tty
    read -r BIND < /dev/tty || BIND=""
  fi
  [ -n "$BIND" ] || return 0
  # Validate everything before creating a file. Keep loopback from compose.yaml;
  # Compose merges these additional ports, so no !override tag is necessary.
  printf '%s\n' "$BIND" | tr ',' '\n' > "$TMP/binds"
  while IFS= read -r bind; do
    valid_bind "$bind" || die "invalid bind IP: $bind (use specific LAN/VPN IP literals)"
  done < "$TMP/binds"
  {
    printf 'services:\n  hobnail:\n    ports:\n'
    while IFS= read -r bind; do
      case $bind in *:*) printf '      - "[%s]:3200:3200"\n' "$bind" ;;
        *) printf '      - "%s:3200:3200"\n' "$bind" ;; esac
    done < "$TMP/binds"
  } > "$TMP/override"
  $mk cp "$TMP/override" "$DIR/compose.override.yaml"
  say "saved bind addresses to $DIR/compose.override.yaml; upgrades keep this file"
}

# ---------------------------------------------------------------- docker

container_healthy() {
  [ "$($run docker inspect -f '{{.State.Health.Status}}' hobnail 2>/dev/null)" = healthy ]
}

install_docker() {
  have docker || die "docker is not installed; use: sh install.sh native"
  compose_supported
  run=""
  docker info >/dev/null 2>&1 || run=as_root
  [ -S /var/run/docker.sock ] || die "/var/run/docker.sock not found"
  gid=$(stat -c %g /var/run/docker.sock 2>/dev/null || stat -f %g /var/run/docker.sock)

  mk=""
  mkdir -p "$DIR" 2>/dev/null && [ -w "$DIR" ] || mk=as_root
  $mk mkdir -p "$DIR/data"

  choose_docker_bind
  get_asset compose.yaml
  IMAGE_DESC=$(compose_image "$TMP/compose.yaml")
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
  started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  (cd "$DIR" && $run docker compose config --quiet)
  (cd "$DIR" && $run docker compose pull hobnail && $run docker compose up -d --remove-orphans hobnail)
  if wait_healthy container_healthy; then
    if [ "${HOBNAIL_UPGRADING:-}" != 1 ]; then
      ($run docker logs --since "$started" hobnail 2>&1 || true) | show_setup_code
    fi
    next_steps "LAN/VPN binds belong under ports: in $DIR/compose.override.yaml.
  Apply changes with: cd $DIR && docker compose up -d"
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

# Ask a yes/no question only for an interactive invocation.
# No terminal means no.
confirm() { # question
  if has_tty; then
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
  started=$(date -u '+%Y-%m-%d %H:%M:%S UTC')
  as_root systemctl restart hobnail.service
  say "installed $(/usr/local/bin/hobnail version)"

  if wait_healthy /usr/local/bin/hobnail healthcheck; then
    if [ "${HOBNAIL_UPGRADING:-}" != 1 ]; then
      (as_root journalctl -u hobnail --since "$started" -o cat --no-pager 2>/dev/null || true) | show_setup_code
    fi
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

# ---------------------------------------------------------------- upgrade

CTR=hobnail # container_name in compose.yaml

# Print -1, 0 or 1 as version $1 is older than, equal to or newer than $2.
ver_cmp() {
  awk -v a="${1#v}" -v b="${2#v}" 'BEGIN {
    na = split(a, x, /[.-]/); nb = split(b, y, /[.-]/); n = na > nb ? na : nb
    for (i = 1; i <= n; i++) {
      if (x[i] + 0 < y[i] + 0) { print -1; exit }
      if (x[i] + 0 > y[i] + 0) { print 1; exit }
    }
    print 0
  }'
}

# Published releases, newest first, one per line: "tag date [pre-release]".
# Empty when GitHub cannot be asked (offline, rate limit).
list_releases() {
  fetch "https://api.github.com/repos/$REPO/releases?per_page=30" "$TMP/releases.json" 2>/dev/null || return 0
  tr ',' '\n' < "$TMP/releases.json" | awk '
    function val(s) { sub(/^[^:]*:[ \t]*/, "", s); gsub(/[" \t\r\]}]/, "", s); return s }
    function emit() { if (tag ~ /^v[0-9]/ && !draft) print tag, date, pre }
    /^[ \t{]*"tag_name"[ \t]*:/ { emit(); tag = val($0); date = "-"; pre = ""; draft = 0 }
    /^[ \t]*"draft"[ \t]*:[ \t]*true/ { draft = 1 }
    /^[ \t]*"prerelease"[ \t]*:[ \t]*true/ { pre = "pre-release" }
    /^[ \t]*"published_at"[ \t]*:[ \t]*"/ { date = substr(val($0), 1, 10) }
    END { emit() }'
}

# The version the install reports, as vX.Y.Z; empty when unknown.
installed_version() {
  if [ "$MODE" = docker ]; then
    v=$($run docker exec "$CTR" /hobnail version 2>/dev/null | awk '{ print $2 }') || v=""
    if [ -z "$v" ]; then # stopped: the image tag says it
      img=$($run docker inspect -f '{{ .Config.Image }}' "$CTR" 2>/dev/null) || img=""
      img=${img%%@*}
      v=${img##*:}
    fi
  else
    v=$(/usr/local/bin/hobnail version 2>/dev/null | awk '{ print $2 }') || v=""
  fi
  # The container reports this, so it is checked before it goes in a path.
  v=${v#v}
  case $v in [0-9]*) valid_version "v$v" && printf 'v%s\n' "$v" ;; esac
  return 0
}

# A release tag like v1.2.3 or v1.2.3-rc.1: nothing that could leave a path.
valid_version() {
  case $1 in v[0-9]*) ;; *) return 1 ;; esac
  case $1 in *[!0-9A-Za-z.-]* | *..*) return 1 ;; esac
}

# What is installed and where: sets MODE, DIR, DATA and CURRENT.
detect_install() {
  run="" wd=""
  if have docker; then
    docker info >/dev/null 2>&1 || run=as_root
    if $run docker inspect "$CTR" >/dev/null 2>&1; then
      wd=$($run docker inspect -f '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}' "$CTR" 2>/dev/null) || wd=""
      case $wd in /*) ;; *) wd="" ;; esac
    fi
  fi
  if [ -n "$wd" ]; then
    # Never start a second stack next to the one that is running.
    if [ "$DIR_SET" = 1 ] && [ "$wd" != "$DIR" ]; then
      die "the running $CTR container was started from $wd, not $DIR; use --dir $wd"
    fi
    DIR=$wd
    [ -f "$DIR/compose.yaml" ] || die "the $CTR container was started from $DIR, which has no compose.yaml; upgrade it by hand (docs/install.md)"
  fi
  if [ -f "$DIR/compose.yaml" ]; then
    MODE=docker
    DATA=$($run docker inspect -f '{{ range .Mounts }}{{ if eq .Destination "/data" }}{{ .Source }}{{ end }}{{ end }}' "$CTR" 2>/dev/null) || DATA=""
    [ -n "$DATA" ] || DATA=$DIR/data
  elif [ -x /usr/local/bin/hobnail ]; then
    MODE=native
    DATA=$(systemctl show -p Environment --value hobnail.service 2>/dev/null \
      | tr ' ' '\n' | sed -n 's/^RH_DATA_DIR=//p' | tail -n 1) || DATA=""
    [ -n "$DATA" ] || DATA=/var/lib/hobnail
  else
    die "no Hobnail install found ($DIR/compose.yaml, /usr/local/bin/hobnail); install with: sh install.sh (or pass --dir)"
  fi
  CURRENT=$(installed_version)
}

show_releases() {
  awk -v cur="$CURRENT" -v latest="$LATEST" '{
    note = $3
    if ($1 == latest) note = "latest"
    if ($1 == cur) note = note (note == "" ? "" : ", ") "installed"
    printf "  %2d) %-10s %s  %s\n", NR, $1, $2, note
  }' "$TMP/releases"
}

# Ask which release to install; the default is the latest.
choose_version() {
  def=$(awk -v t="$LATEST" '$1 == t { print NR; exit }' "$TMP/releases")
  printf '\nReleases:\n' > /dev/tty
  show_releases > /dev/tty
  printf 'Install which version? (number or tag) [%s] ' "${def:-$LATEST}" > /dev/tty
  read -r pick < /dev/tty || pick=""
  [ -n "$pick" ] || pick=${def:-$LATEST}
  case $pick in
    *[!0-9]*) TARGET=$pick ;;
    *) TARGET=$(sed -n "${pick}p" "$TMP/releases" | cut -d' ' -f1)
       [ -n "$TARGET" ] || die "there is no release number $pick" ;;
  esac
}

# Copy the data before anything changes. `hobnail backup` (v0.1.1 and later)
# copies the live database consistently into the backups folder, where
# Settings > Backups lists it and can restore it. Otherwise (older builds,
# a stopped service) stop Hobnail and copy the files.
pre_upgrade_backup() {
  BACKUP="" out=""
  if [ "$MODE" = docker ]; then
    out=$($run docker exec "$CTR" /hobnail backup 2>/dev/null) || out=""
  elif have runuser; then
    out=$(as_root runuser -u hobnail -- env RH_DATA_DIR="$DATA" /usr/local/bin/hobnail backup 2>/dev/null) || out=""
  fi
  out=${out%% (*}
  case $out in
    /data/*) [ "$MODE" = docker ] && BACKUP=$DATA${out#/data} ;;
    /*) BACKUP=$out ;;
  esac
  if [ -n "$BACKUP" ]; then
    say "backed up to $BACKUP (Settings > Backups lists it)"
    return
  fi

  # Next to the data folder, not in it: Hobnail can write to its data folder,
  # and a root copy must not land where it can plant symlinks. cp -P copies a
  # symlink as a link, so nothing outside the folder is read either.
  BACKUP=${DATA%/*}/hobnail-pre-upgrade-${CURRENT:-unknown}-$(date -u +%Y%m%dT%H%M%SZ)
  say "stopping Hobnail to copy its data"
  if [ "$MODE" = docker ]; then
    (cd "$DIR" && $run docker compose stop "$CTR")
  else
    as_root systemctl stop hobnail.service
  fi
  dr=""
  [ -r "$DATA" ] && [ -x "$DATA" ] && [ -w "${DATA%/*}" ] || dr=as_root
  $dr mkdir -m 0700 "$BACKUP"
  for f in hobnail.db hobnail.db-wal hobnail.db-shm config.toml custom.css; do
    if $dr test -L "$DATA/$f"; then
      warn "skipping $DATA/$f: it is a symlink"
    elif $dr test -f "$DATA/$f"; then
      $dr cp -P -p "$DATA/$f" "$BACKUP/"
    fi
  done
  $dr test -f "$BACKUP/hobnail.db" || warn "no hobnail.db in $DATA; nothing to back up"
  say "backed up to $BACKUP"
}

upgrade() {
  detect_install
  [ "$MODE" != docker ] || compose_supported
  where=$DIR
  [ "$MODE" = native ] && where=/usr/local/bin/hobnail
  say "installed: Hobnail ${CURRENT:-(version unknown)}, $MODE, $where (data: $DATA)"

  list_releases > "$TMP/releases"
  LATEST=$(awk '$3 == "" { print $1; exit }' "$TMP/releases")
  [ -n "$LATEST" ] || LATEST=$(latest_tag)
  [ -s "$TMP/releases" ] || printf '%s -\n' "$LATEST" > "$TMP/releases"

  TARGET=$VERSION
  if [ -z "$TARGET" ] && [ "$CHECK" = 0 ] && [ "$YES" = 0 ] && has_tty; then
    choose_version
  fi
  chose=1
  [ -n "$TARGET" ] || { TARGET=$LATEST; chose=0; }
  case $TARGET in v*) ;; *) TARGET=v$TARGET ;; esac
  valid_version "$TARGET" || die "not a release tag: $TARGET"

  if [ "$CHECK" = 1 ]; then
    printf '\nReleases:\n'
    show_releases
    printf '\n'
  fi

  cmp=1
  [ -z "$CURRENT" ] || cmp=$(ver_cmp "$TARGET" "$CURRENT")
  if [ "$cmp" = 0 ] && [ "$chose" = 0 ]; then
    say "$CURRENT is the latest release; nothing to do"
    exit 0
  fi

  if [ "$MODE" = docker ]; then
    steps="pull the image from the verified release compose file, write $DIR/compose.yaml (old one kept as compose.yaml.bak), recreate the container"
  else
    steps="replace /usr/local/bin/hobnail and the service file, restart hobnail.service"
  fi
  cat <<EOF

Plan: ${CURRENT:-unknown} -> $TARGET
  1. download the $TARGET installer and check it against SHA256SUMS
  2. back up hobnail.db, config.toml and custom.css from $DATA
  3. with that installer: $steps
  4. check that $TARGET is running
EOF
  case $cmp in
    0) say "$TARGET is already installed; this reinstalls it" ;;
    -1) cat <<EOF

hobnail: $TARGET is OLDER than the installed $CURRENT. If $CURRENT changed the
database, $TARGET refuses to start on it ("schema ... is newer than this build
understands"). Then stop Hobnail, put back hobnail.db from the backup taken
before you upgraded to $CURRENT, and run this again.
EOF
      ;;
  esac
  if [ "$CHECK" = 1 ]; then
    say "check only; nothing was changed (run without --check to upgrade)"
    exit 0
  fi
  if [ "$YES" = 0 ] && ! confirm "Go ahead?"; then
    has_tty || die "no terminal to confirm on; nothing was changed (add --yes)"
    say "nothing was changed"
    exit 0
  fi

  # Everything that can fail on the network happens before Hobnail stops.
  BASE=https://github.com/$REPO/releases/download/$TARGET
  fetch "$BASE/SHA256SUMS" "$TMP/SHA256SUMS" || die "no release $TARGET (see https://github.com/$REPO/releases)"
  get_asset install.sh
  if [ "$MODE" = docker ]; then
    get_asset compose.yaml
    image=$(compose_image "$TMP/compose.yaml")
    $run docker pull "$image" >/dev/null
    say "pulled $image"
  fi

  pre_upgrade_backup

  set -- "$MODE" --version "$TARGET"
  if [ "$MODE" = docker ]; then
    set -- "$@" --dir "$DIR"
  elif [ "$DOCKER_ACCESS" = yes ]; then
    set -- "$@" --docker-access
  else
    set -- "$@" --no-docker-access # keeps a grant that is already there
  fi
  dirflag=""
  [ "$MODE" = native ] || dirflag=" --dir $DIR"
  say "running the $TARGET installer: sh install.sh $*"
  if ! HOBNAIL_UPGRADING=1 sh "$TMP/install.sh" "$@"; then
    warn "the $TARGET install failed; your data is backed up in $BACKUP"
    die "to go back: sh install.sh upgrade --version ${CURRENT:-<old version>}$dirflag"
  fi

  now=$(installed_version)
  if [ "$now" != "$TARGET" ]; then
    warn "expected $TARGET but ${now:-an unknown version} is running"
    [ "$MODE" = docker ] && [ -f "$DIR/compose.override.yaml" ] \
      && warn "check that $DIR/compose.override.yaml does not set image:"
    exit 1
  fi
  cat <<EOF

Hobnail ${CURRENT:-?} -> $TARGET done. Backup from before: $BACKUP
To go back: sh install.sh upgrade --version ${CURRENT:-<old version>}$dirflag
EOF
}

# ---------------------------------------------------------------- main

main() {
  MODE="" VERSION=${HOBNAIL_VERSION:-} DIR=${HOBNAIL_DIR:-/opt/hobnail} DIR_SET=0
  PURGE=0 DOCKER_ACCESS=ask CHECK=0 YES=0 BIND=${HOBNAIL_BIND:-}
  [ -z "${HOBNAIL_DIR:-}" ] || DIR_SET=1
  while [ $# -gt 0 ]; do
    case $1 in
      docker | native | upgrade | uninstall) MODE=$1 ;;
      --version) [ $# -ge 2 ] || die "--version needs a value"; VERSION=$2; shift ;;
      --dir) [ $# -ge 2 ] || die "--dir needs a value"; DIR=$2; DIR_SET=1; shift ;;
      --bind) [ $# -ge 2 ] || die "--bind needs an IP or comma-separated IPs"; BIND=$2; shift ;;
      --check) CHECK=1 ;;
      --yes | -y) YES=1 ;;
      --purge) PURGE=1 ;;
      --docker-access) DOCKER_ACCESS=yes ;;
      --no-docker-access) DOCKER_ACCESS=no ;;
      -h | --help) awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0" 2>/dev/null; exit 0 ;;
      *) die "unknown argument: $1 (try --help)" ;;
    esac
    shift
  done
  [ "$CHECK" = 0 ] || [ "$MODE" = upgrade ] || die "--check goes with upgrade: sh install.sh upgrade --check"
  DIR=${DIR%/}

  TMP=$(mktemp -d)
  trap 'rm -rf "$TMP"' EXIT INT TERM

  if [ "$MODE" = upgrade ]; then
    upgrade
    exit 0
  fi
  if [ "$MODE" = uninstall ]; then
    if [ -f "$DIR/compose.yaml" ]; then uninstall_docker; else uninstall_native; fi
    exit 0
  fi
  if [ -z "$MODE" ]; then
    if have docker && docker compose version >/dev/null 2>&1; then MODE=docker; else MODE=native; fi
    say "installing with $MODE (choose with: sh install.sh docker|native)"
  fi

  [ -n "$VERSION" ] || VERSION=$PINNED
  [ -n "$VERSION" ] || VERSION=$(latest_tag)
  case $VERSION in v*) ;; *) VERSION=v$VERSION ;; esac
  BASE=https://github.com/$REPO/releases/download/$VERSION
  IMAGE_DESC="ghcr.io/rami-0/hobnail:${VERSION#v}"

  say "Hobnail $VERSION ($BASE)"
  fetch "$BASE/SHA256SUMS" "$TMP/SHA256SUMS"

  case $MODE in
    docker) install_docker ;;
    native) install_native ;;
  esac
}

# Everything runs from main, so a truncated download cannot run half a script.
main "$@"
