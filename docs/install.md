# Install, run and redeploy

Hobnail runs on Linux. Releases include x86_64 and aarch64 (64-bit ARM).
See [ARM testing](#arm64-64-bit-arm) for the scope of validation. Each
[release](https://github.com/Rami-0/hobnail/releases) publishes:

| File | What it is |
|---|---|
| `ghcr.io/rami-0/hobnail:<version>` | multi-arch image; also tagged `<major>.<minor>` and `latest` |
| `hobnail-<tag>-<arch>-linux.tar.gz` | static binary, `LICENSE`, `README.md`, `hobnail.service` |
| `compose.yaml` | the Compose file, pinned to that release's image |
| `install.sh` | the installer, pinned to that release |
| `SHA256SUMS` | checksums of every file above |

Every file and the image carry a signed build-provenance attestation: check
one with `gh attestation verify <file> -R Rami-0/hobnail`, or the image with
`gh attestation verify oci://ghcr.io/rami-0/hobnail:<version> -R Rami-0/hobnail`.

## Try it first

A throwaway instance needs only Docker. Nothing is installed, and its data
lives inside the container:

```sh
docker run --rm -p 127.0.0.1:3200:3200 -e RH_LISTEN=0.0.0.0:3200 \
  -v /var/run/docker.sock:/var/run/docker.sock:ro \
  -v /proc:/host/proc:ro -v /sys:/host/sys:ro \
  ghcr.io/rami-0/hobnail:0.1.5
```

Open <http://127.0.0.1:3200/app> and create the Owner account. If the form asks
for a setup code, copy it from the startup log (the pinned 0.1.5 image
predates setup codes). Then follow the guided setup. Stop it with Ctrl+C; `--rm` deletes the container and
everything it stored.

- `-e RH_LISTEN=0.0.0.0:3200` is needed inside a container: the binary
  listens on 127.0.0.1 by default, which Docker cannot publish. The `-p`
  line still publishes it on this machine's loopback only.
- The socket line lets Hobnail list containers and read their logs. Leave it
  out to try it without Docker access: the container pages then say Docker
  is unavailable, and boards, links, widgets and host metrics still work.
  Access to the socket is equivalent to root on the host, even read-only.
- The `/proc` and `/sys` lines give the Host page the host's figures
  instead of the container's.
- The container runs as root here, so it can read the socket without
  `DOCKER_GID`. The installed setup below runs as uid 1000.
- Port 3200 already in use (an installed Hobnail, for example)? Use
  `-p 127.0.0.1:3201:3200` and open port 3201.

To keep it, install it as below; the try-out's data is not carried over.

## First run

```sh
curl -fsSL https://github.com/Rami-0/hobnail/releases/latest/download/install.sh -o install.sh
less install.sh
sh install.sh docker # use "sh install.sh native" for systemd
```

Without a mode it uses Docker when Docker Compose is installed, otherwise the
native install. It downloads only from this repository's releases, checks each
file against `SHA256SUMS` before installing it, and uses `sudo` for the steps
that need root. Use `--version vX.Y.Z` to select a release or `--dir /path/to/hobnail`
to set a custom Docker installation directory.

To upgrade, download the latest installer and run `sh install.sh upgrade`
([Upgrading](#upgrading)). The upgrade keeps your data and backs it up first. To remove the service while keeping data, run
`sh install.sh uninstall`. Add `--purge` to delete the data too.

The installer prints the one-time setup code after startup. Open the chosen
LAN/VPN address at port 3200 from your workstation, or
<http://127.0.0.1:3200/app> on the server. Enter the code, then choose the owner
username and password. You can also find the code in `docker logs hobnail` or
`sudo journalctl -u hobnail`. With loopback only, use an
[SSH tunnel](../README.md#first-sign-in) from your workstation.
Guided setup then asks which services and links to show and opens the Home
board with them ([guided setup](features/login.md#guided-setup)).
Discovery is available on the Containers page, subject to account scopes.

Use a fresh, writable data directory for a new installation or a throwaway test.
Do not reuse a production database for experiments.

### Docker

`sh install.sh docker` writes `/opt/hobnail/compose.yaml` (the previous one is
kept as `compose.yaml.bak`), sets `DOCKER_GID` in `/opt/hobnail/.env` to the
group of `/var/run/docker.sock`, creates `/opt/hobnail/data` owned by uid
1000, pulls the image and starts it. Docker Compose **2.24.0 or newer** is
required for the optional `env_file` entry. On a terminal, the installer lists
detected LAN/VPN addresses and offers a comma-separated choice (Enter keeps
loopback only). Chosen addresses are saved in `compose.override.yaml`, which
reinstalls and upgrades never overwrite. Loopback remains available too.

For unattended installation, use `--bind 192.168.1.10,100.64.0.10` or
`HOBNAIL_BIND`; there is no prompt when stdin is not a terminal. `--yes` also
keeps first installation non-interactive. With neither option, unattended
installs keep loopback only. Only specific IPv4/IPv6 literals are accepted;
use an existing override to change the choices later. By hand:

```sh
mkdir hobnail && cd hobnail
curl -fsSLO https://github.com/Rami-0/hobnail/releases/latest/download/compose.yaml
echo "DOCKER_GID=$(stat -c %g /var/run/docker.sock)" > .env
mkdir data && sudo chown 1000:1000 data
docker compose up -d
```

Upgrade with `sh install.sh upgrade` (see [Upgrading](#upgrading)), or change
the image tag in `compose.yaml` and run `docker compose up -d`. The installer
backs up the old Compose file as `compose.yaml.bak`. Local ports and environment
settings belong in `compose.override.yaml`, which is kept during upgrades.
Move any settings from an older customized `compose.yaml` into the override
before upgrading; the base file is replaced.

### Upgrading

```sh
curl -fsSL https://github.com/Rami-0/hobnail/releases/latest/download/install.sh -o install.sh
sh install.sh upgrade --check   # what is installed, the releases, the plan; changes nothing
sh install.sh upgrade           # pick a release (Enter = latest), confirm, upgrade
```

`upgrade` finds the existing install by itself: the folder of the running
`hobnail` container (from its Compose labels, so a stack outside
`/opt/hobnail` is found too), or the native binary. Then it:

1. lists the published releases, marking the latest and the installed one,
   and asks which to install; `--version vX.Y.Z` skips the question;
2. downloads that release's own `install.sh` and checks it against the
   release's `SHA256SUMS`, and pulls the image, before anything stops;
3. backs up `hobnail.db`, `config.toml` and `custom.css`: with `hobnail backup`
   while it runs (v0.1.1 and later; the snapshot appears in
   Settings > Backups), otherwise by stopping Hobnail and copying the files
   to `hobnail-pre-upgrade-<version>-<time>/` next to the data folder;
4. runs the downloaded installer (`docker` or `native --version ...`), which
   keeps the data folder, `.env` and `compose.override.yaml`;
5. checks that the new version is the one running and prints how to go back.

Without a terminal (cron, CI, `ssh host sh install.sh upgrade`), add `--yes`;
it upgrades to the latest release, or does nothing when that is installed.
Going to an older release asks first: a build refuses a database that a newer
build has migrated, so put back `hobnail.db` from the backup made before the
upgrade (stop Hobnail first) when that happens.

### Native (systemd)

`sh install.sh native` installs the static binary as `/usr/local/bin/hobnail`
and `deploy/hobnail.service` as `/etc/systemd/system/hobnail.service`, creates
the system user `hobnail` (no login shell) and starts the service. Docker is
optional: without it the container pages are empty and everything else works.

Docker access is **opt-in**. Whoever can use the Docker socket can start a
privileged container, so it is as good as root, and the `docker` group cannot
limit it to the read requests Hobnail sends. The installer explains this and
asks (`--docker-access` or `--no-docker-access` skip the question; without a
terminal the answer is no). A yes adds the `docker` group to this service only,
not to the `hobnail` account, through
`/etc/systemd/system/hobnail.service.d/10-docker-access.conf`; delete that
file and restart to revoke it. A read-only socket proxy (below) is safer.

| Path | What |
|---|---|
| `/var/lib/hobnail` | data directory (`RH_DATA_DIR`): database, `config.toml`, icons |
| `/etc/hobnail/secrets.env` | optional channel secrets, read as an environment file |
| `systemctl edit hobnail` | your overrides (listen address, environment), kept across upgrades |
| `journalctl -u hobnail` | logs |

The unit is hardened: no capabilities, a read-only system (`ProtectSystem=strict`)
apart from `/var/lib/hobnail`, a private `/tmp`, no device access and a system
call filter. Commands run as the service user:
`sudo -u hobnail RH_DATA_DIR=/var/lib/hobnail hobnail reset-password <name>`.

The Docker install has the same trade-off: the socket is mounted read-only,
but that only protects the socket file, not the API behind it. To enforce
read-only access in either install, run a socket proxy (below) and point
`RH_DOCKER_SOCKET` at it instead.

#### Native installer on a noexec /tmp

Only the v0.1.0 installer is affected; later installers check the binary
from `/usr/local/bin`. The v0.1.0 installer tests the downloaded binary in a
temporary directory.
If that filesystem is mounted with `noexec`, the installer reports that the
binary does not run. Set `TMPDIR` to a writable location on a filesystem
that allows execution, such as your home directory if it has that setting.

```sh
TMPDIR="$HOME" sh install.sh native
```

### Open it to your network

Both installs keep loopback access. The Docker installer can add chosen LAN or
VPN addresses; change them under `ports:` in `compose.override.yaml` (see
below), then run `docker compose up -d` from that directory. Never use
`0.0.0.0` unless the host is firewalled. For a host name, set `RH_ALLOWED_HOSTS`
in the override environment and recreate the container; unknown Host responses
name that setting. Native: `sudo systemctl edit hobnail`, then

```ini
[Service]
Environment=RH_LISTEN=127.0.0.1:3200,192.168.1.10:3200
Environment=RH_ALLOWED_HOSTS=homelab.*.ts.net
```

and `sudo systemctl restart hobnail`.

## Where things live

Everything Hobnail stores is in the `data/` folder next to the compose file.

| File | What it is |
|---|---|
| `config.toml` | Optional overrides and additions, hot-reloaded: [configuration.md](configuration.md) |
| `hobnail.db` | Accounts, sessions, boards, integrations, settings, drafts and history: [features/history.md](features/history.md) |
| `custom.css`, `icons/` | Theming and icons: [configuration.md](configuration.md#icons-and-theming) |
| `secrets/`, `../secrets.env` | Tokens for notification channels: [features/notifications.md](features/notifications.md) |
| `backups/` | Database snapshots, when turned on: [Backup and restore](#backup-and-restore) |

## Build from source and redeploy

No Rust or Node toolchain is needed on the host; everything builds in Docker. The build needs network access to crates.io and the npm registry.

```sh
scripts/deploy.sh        # build (fmt + clippy + tests gate the build), deploy, health-check
PORT=3395 scripts/bench-mem.sh hobnail-rp:m5 /tmp/hobnail-bench # throwaway image required
scripts/cargo.sh test    # run cargo in the dev container (also: clippy, fmt, build)
```

CI (`.github/workflows/ci.yml`) runs `cargo test`, `cargo clippy --all-targets -- -D warnings`,
and in `web/` `npm test` and `npm run check` on every PR into `main` and every push to `main`.
The browser checks in `web/e2e/` are not part of CI; run them with `scripts/e2e.sh`.

`deploy.sh` uses Docker BuildKit and the local Unix-socket connection
described above. It builds `hobnail:<git sha>`, checks the 16,000,000-byte
image limit, and promotes the image to `hobnail:latest` only if the gate passes.
It needs write access to the stack folder. It then copies `deploy/compose.yaml` to the stack folder (`STACK`, default
`/opt/stacks/hobnail`), runs `docker compose up -d`, waits for the healthcheck
and curls every published address.
`deploy.sh` asks for confirmation; `DEPLOY_YES=1` is the explicit unattended
opt-in. Open pages notice the new build and offer to reload. The foot of the sidebar
shows the version and the build SHA (hover for the build time).

Manual equivalent:

```sh
docker build --build-arg RH_GIT_SHA="$(git rev-parse --short HEAD)" \
             --build-arg RH_BUILD_TIME="$(date -u +%FT%RZ)" -t hobnail:candidate . &&
  scripts/check-image-size.py hobnail:candidate &&
  docker tag hobnail:candidate hobnail:latest &&
  docker compose -f deploy/compose.yaml up -d
```

What the container gets: the Docker socket **read-only** (the app only sends
`GET` requests), its own `./data` folder, and read-only `/proc` and `/sys` for
host stats. It runs as uid 1000 with group 982 (docker) for the socket, a
read-only root filesystem, no capabilities. Set `DOCKER_GID` to your host's
docker group id (`getent group docker`) if it is not 982; `group_add` uses it.

The port is published on `127.0.0.1` only. To open it to your network, add
your own addresses, never `0.0.0.0` unless the host is firewalled:

```yaml
    ports:
      - 127.0.0.1:3200:3200
      - 192.168.1.10:3200:3200     # LAN
      - 100.64.0.10:3200:3200      # VPN, e.g. Tailscale
    environment:
      RH_HOSTNAME: homelab                   # name shown on the page
      RH_ALLOWED_HOSTS: homelab.*.ts.net     # host names the page may be opened by
```

`deploy.sh` also applies a `deploy/compose.local.yaml` if you create one, so
those lines can live outside git. Consider a socket proxy (e.g.
`tecnativa/docker-socket-proxy` with only `CONTAINERS=1 EVENTS=1`, plus
`SYSTEM=1` for the Host page's Docker disk section, which reads
`GET /system/df`) and point `RH_DOCKER_SOCKET` at it if you want to restrict
the API further. Without `SYSTEM=1` the proxy refuses that read, and the
section says so instead of showing figures.

## Backup and restore

Turn on scheduled snapshots in Settings › Data collection › Backups (off
by default; then daily, keeping the last seven, in `data/backups/`:
[configuration.md](configuration.md#backups)). The same page has Back up
now, and lists the snapshots.
A snapshot is a folder `hobnail-YYYYMMDD-HHMMSSZ` (UTC) holding
`hobnail.db`, `config.toml` and `custom.css` (the last two when they exist).
The copy is consistent while the server runs, and it is checked before it
gets its final name. Files are readable by the owner only.

Take one now, for example before an upgrade:

```sh
docker exec hobnail /hobnail backup                  # into data/backups/
docker exec hobnail /hobnail backup /data/pre-0.2    # into a folder of your own
```

It prints the folder it made. Scheduled retention only counts folders in the
backup folder, so a snapshot you want to keep for good belongs in a folder of
your own, or copied off the machine. The backups sit on the same disk as
the data: copy `data/backups/` elsewhere if the disk itself may fail.

Not in a snapshot: `icons/` (your icons and the icon cache), `secrets/`,
`../secrets.env` and `alerts-state.json` (which alerts are firing; rebuilt on
start). Upgrades do not change them; copy them yourself if you move to a new
machine.

On a clean stop Hobnail writes everything into `hobnail.db` and empties
`hobnail.db-wal`, so a copy of a stopped server's `hobnail.db` is complete.

To restore a snapshot from the app (owner only): Settings › Data
collection › Backups, Restore… on the snapshot, optionally with its
`config.toml` and `custom.css`. Hobnail first snapshots the current state
(listed with the others, so restoring that one undoes the restore), then
restarts in place on the chosen snapshot: the process replaces itself, so
the container does not stop. Sign-ins are those in the snapshot. The
outcome shows on the same page and as a `backup.restored` or
`backup.restore_failed` event; a snapshot that fails its check changes
nothing.

To restore by hand, for example a snapshot copied back from another
machine:

1. Stop Hobnail: `docker compose stop hobnail`.
2. Replace the database and remove its sidecars, which belong to the old
   file:

   ```sh
   cd data
   cp backups/hobnail-20261205-030000Z/hobnail.db hobnail.db
   rm -f hobnail.db-wal hobnail.db-shm
   ```

3. Optionally copy back `config.toml` and `custom.css` from the same folder.
4. Start it: `docker compose start hobnail`.

A snapshot from an older build is upgraded on start. A snapshot from a newer
build is refused by an older one: restore it with the build that made it, or
newer.

## Upgrading from the old UI

Before upgrading, take a snapshot (`docker exec hobnail /hobnail backup
/data/pre-upgrade`, see [Backup and restore](#backup-and-restore)), or stop
Hobnail and copy the data volume, including `hobnail.db` and any SQLite WAL
sidecar, to a separate backup location.
Keep the previous image or binary version. This release upgrades the
database to schema version 15. Older builds refuse to open a database
with a newer schema version and run with database-backed features disabled.

To roll back, stop the upgraded instance and keep its data volume separately
if you may need changes made since the upgrade. Restore the pre-upgrade data
into a clean volume or directory, including any sidecars from that same
backup, then start the previous build with the restored data. The restored
database contains the state at the time of the backup.

If the database had a legacy password, browser ownership claims are locked.
Run `hobnail set-password [username]` on the host to recover the owner. Old
sessions are discarded. Fresh databases use browser setup instead.

Existing 19 MiB Argon2id hashes keep their original work factor until a
successful sign-in rehashes each password at 7 MiB. Even an unsuccessful
attempt against an old hash uses the original work factor. In M5 the first
successful sign-in peaked at about 20.5 MiB. This is an **accepted budget
exception, pending owner sign-off**: it happens once per legacy account, it
is the only path above the 20 MiB budget, and it is refused under a memory
limit below 36 MiB (next paragraph), so a capped container never runs it.

If the server's memory limit is below 36 MiB, Hobnail does not verify
legacy hashes at all. It reads cgroup v2 `/sys/fs/cgroup/memory.max`, or on
a cgroup v1 host `/sys/fs/cgroup/memory/memory.limit_in_bytes` (where a value
of 2^60 bytes or more means no limit). Under such a limit, sign-in to a legacy
account fails exactly like a wrong password, with the same response delay,
and the server logs a one-line warning naming `hobnail reset-password`
(without the username or password). The 36 MiB threshold is the 12.45 MiB
M5 workload peak plus the 19 MiB hash, with headroom. Without a limit, or
with `max`, legacy sign-ins work and migrate as before. Disabled accounts
are always checked against a current-profile dummy record, so a disabled
legacy account never migrates by itself: run `hobnail reset-password
<username>` for it too.

Finish the migration before enforcing a hard 20 MiB container limit. Either
have every account sign in once while the container has no limit, or reset
the remaining passwords with `hobnail reset-password <username>`. The reset
preserves the existing account and revokes its sessions. It reads the new
password from the TTY without echo or from stdin, just like owner recovery.

`reset-password` and `set-password` hash the new password and open the
database themselves. `docker exec` runs them inside the server's own cgroup,
so they share its memory limit and can be OOM-killed with it. Run them with
`docker exec` only while the container has no hard limit. Once a limit is in
place, stop the server and run the command in a one-off container on the same
data volume, without a memory limit, then start the server again:

```sh
image=$(docker inspect --format '{{.Config.Image}}' hobnail)
docker stop hobnail
docker run --rm -it --user 1000:1000 -v /opt/hobnail/data:/data \
  "$image" reset-password USERNAME
docker start hobnail
```

Replace `USERNAME` with the account to reset. This uses the installed
container's image and the Docker installer's default data directory. If you
installed elsewhere, mount that installation's `data` directory instead, and
match its file owner's UID/GID if different from `1000:1000`. Do not use
`docker compose run`: it applies the service's own memory limit.

Run `hobnail list-legacy-hashes` against the same data directory or volume.
It prints one username per line and exits successfully with no output when
migration is complete. The Owner-only `GET /api/v1/users` response also marks
each account with `legacy_hash`. The shipped Compose and deploy
configurations set no memory limit.

Reads from a cold SQLite database can increase reported container memory
because the kernel charges file-cache pages to the container that reads
them. This cache is reclaimable under memory pressure. The capped M5 cold
run completed startup, authentication with the new hash profile, and 40
full-history reads under the 20 MiB cap with no OOM kills.
[M5 memory results](plans/react-port-phase-2-5.md#finish-hobnail-m5-server-memory)

The old UI exists on `rust-only`. Its URLs are gone; `/` returns 404 with a
link to `/app`, without redirecting. There is no RH_UI=classic fallback or
old-URL compatibility. The React application needs JavaScript.

## Command line

CLI (inside the container: `docker exec hobnail /hobnail <cmd>`; under a hard
memory limit, run `set-password` and `reset-password` in a one-off container
instead, as described above):

| Command | What it does |
|---|---|
| `serve` | run the dashboard (default) |
| `check-config [path]` | validate a config file, print errors with line/column |
| `notify-test <channel>` | send a test message to a configured channel |
| `set-password [username]` | optional owner recovery (TTY without echo, or stdin); revoke sessions |
| `reset-password <username>` | reset an existing account in place (TTY without echo, or stdin); revoke its sessions |
| `list-legacy-hashes` | print usernames still using the 19 MiB profile |
| `backup [dir]` | snapshot the database, `config.toml` and `custom.css` now, into `dir` or the `[backup]` folder: [Backup and restore](#backup-and-restore) |
| `mock-receiver [addr]` | local fake webhook/Slack/Telegram endpoint for testing |
| `healthcheck` | used by the Docker healthcheck |
| `version` | print version, git SHA and build time |

## Environment variables

A restart is needed after changing these: `RH_LISTEN` (default `127.0.0.1:3200`,
comma-separated; the compose file sets `0.0.0.0:3200` inside the container),
`RH_DATA_DIR` (`/data` in the image; `./data` outside it), `RH_CONFIG`
(`$RH_DATA_DIR/config.toml`), `RH_DB` (`$RH_DATA_DIR/hobnail.db`),
`RH_DOCKER_SOCKET` (`/var/run/docker.sock`), `RH_HOST_PROC`/`RH_HOST_SYS`
(`/host/proc`, `/host/sys` in the image; `/proc`, `/sys` outside it),
`RH_HOSTNAME` (default: the host's name from `RH_HOST_PROC`),
`RH_ALLOWED_HOSTS` (extra host names allowed in the `Host` header, globs,
comma-separated; IPs, `localhost` and `RH_HOSTNAME` always work: this blocks
DNS rebinding), `RH_TRUSTED_PROXIES`, `RH_MAX_CONNECTIONS` (open
connections at once, default 48, 8 to 4096) and
`RH_MAX_CONNECTIONS_PER_PEER` (default 12, up to `RH_MAX_CONNECTIONS`,
`0` = no per-peer limit). The connection defaults fit the 20 MiB memory
limit; to raise them, raise the container's memory limit too, by about
0.2 MiB per connection above 48 (see
[configuration.md](configuration.md#incoming-reverse-proxy)).

## arm64 (64-bit ARM)

`scripts/build-arm64.sh` builds a linux/arm64 image from
`deploy/arm64.Dockerfile` on an amd64 machine and loads it as
`hobnail:arm64-<sha>`. It only builds and tags; it deploys nothing, and the
production `Dockerfile` is not used or changed by it. Rust is cross-compiled
(clang and lld against the target's musl sysroot) because a fully emulated
build takes hours; only `apk add` and the final version check run under
emulation, inside a `docker-container` buildx builder (`RH_BUILDER`, created
as `hobnail-arm64` if missing), so the host needs no binfmt setup. The web
stage, release profile, link and SQLite flags, labels and image layout match
the production build, and the build fails unless the arm64 binary reports the
commit and content hash it was built from. fmt, clippy and the tests are not
repeated: run the amd64 production build of the same commit for them. To run
the image on an arm64 host, `docker save` it there or push it to a registry,
then use it in place of `hobnail:latest` in the compose file.

Results (2026-11-23, recipe at the final commit, about 10 minutes on a 4-core
host): the arm64 executable is 6,831,000 B and BusyBox 1,116,408 B (amd64:
7,775,384 B and 1,038,696 B); the image holds only those two files, the
`/bin/sh` link and `/tmp`. An earlier cross build of the same recipe
(`0c1d0f9`) passed a smoke run under user-mode QEMU: onboarding, sign-in and
sign-out, Overview, a Pi-hole widget from the catalog and an event-stream
reconnect in Chromium, plus SSE events without a browser; no arm64-specific
problems were found.

The current release workflow builds the production `Dockerfile` on
`ubuntu-24.04-arm`, runs the build's tests and checks, and smoke-checks
`version`, `/healthz`, the CLI healthcheck and `/app` on that runner. This
supersedes the earlier cross-build-only status. The recorded browser smoke
test above was under QEMU; no run on home-server ARM hardware or ARM memory
measurement is recorded.

## Releasing

1. Set `version` in `Cargo.toml` (and `web/package.json`), update `Cargo.lock`
   (`scripts/cargo.sh check`), set the image tag in the "Try it" commands of
   `README.md` and this file, merge to `main`.
2. `git tag v0.2.0 && git push origin v0.2.0`. A tag with a suffix
   (`v0.2.0-rc.1`) makes a pre-release and does not move `latest`.

`.github/workflows/release.yml` refuses a tag that differs from
`Cargo.toml`. It builds each architecture natively with the production
`Dockerfile` (fmt, clippy, all tests, bundle budgets, image-size gate),
smoke-tests the image and the bare binary, pushes the multi-arch image,
attests everything and creates the GitHub Release with generated notes. A pull
request that changes the release files runs the same build as a dry run.

The first time the image is published, open the package settings on GitHub
(Your profile → Packages → hobnail → Package settings) and set its visibility
to **Public**; packages start private.

Release compose files bind the version tag to the published multi-architecture
image digest. The installer pulls that reference from the checksum-verified
compose file, including when preparing an upgrade. Older tag-only releases
remain installable.
