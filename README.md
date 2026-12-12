# Hobnail

[![CI](https://github.com/Rami-0/hobnail/actions/workflows/ci.yml/badge.svg)](https://github.com/Rami-0/hobnail/actions/workflows/ci.yml)
[![E2E](https://github.com/Rami-0/hobnail/actions/workflows/e2e.yml/badge.svg)](https://github.com/Rami-0/hobnail/actions/workflows/e2e.yml)
[![Release](https://github.com/Rami-0/hobnail/actions/workflows/release.yml/badge.svg)](https://github.com/Rami-0/hobnail/releases/latest)

[Latest release](https://github.com/Rami-0/hobnail/releases/latest) ·
[MIT license](LICENSE) ·
[signed build provenance](docs/install.md#install-run-and-redeploy) for the
image and every release file

Hobnail brings a home-server dashboard, a container log viewer and a host
metrics hub into **one container with read-only Docker access**. Build boards
with your services and links, follow live logs, and investigate metrics,
history and alerts from the same app. It runs on Linux.

**About 190 MiB across three containers → about 4 MiB idle.** On the same
host, the dashboard, log viewer and metrics hub in the table below used
112 + 41 + 37 = 190 MiB. This is a consolidation comparison for those jobs,
not a claim of feature parity. Hobnail's idle figure is container memory,
measured 2026-11-23; your workload will differ.

Hobnail only sends GET requests to Docker: it cannot start, stop, remove or
deploy containers. It shows host commands to copy when you need to act.
Your instance shows its resident memory at the foot of the sidebar and in
Settings › General; that includes the program file mapped into memory, so
it reads a few MiB above `docker stats`.

| Container memory, same host | MiB | Source |
| --- | ---: | --- |
| Hobnail, idle, no viewers (median) | 4.0 to 4.4 | [measurements](docs/measurements.md#finish-hobnail-final-gate-m7-2026-11-23), 2026-11-23 |
| Hobnail, peak: 25 dashboards, full history reads | 12.4 | [measurements](docs/measurements.md#finish-hobnail-final-gate-m7-2026-11-23), 2026-11-23 |
| Homepage (gethomepage) | 112 | [GOALS.md](GOALS.md#1-resource-usage-the-headline-goal) baseline, 2026-11-15 |
| Arcane (memory-capped; 83 without) | 59 | [GOALS.md](GOALS.md#1-resource-usage-the-headline-goal) baseline, 2026-11-15 |
| Dozzle | 41 | [GOALS.md](GOALS.md#1-resource-usage-the-headline-goal) baseline, 2026-11-15 |
| Beszel hub | 37 | [GOALS.md](GOALS.md#1-resource-usage-the-headline-goal) baseline, 2026-11-15 |

Method, limits and the full tables: [GOALS.md](GOALS.md#1-resource-usage-the-headline-goal)
and [docs/measurements.md](docs/measurements.md).

[Try it](#try-it-in-one-minute) · [Install](#install) · [First sign-in](#first-sign-in) · [Screenshots](#screenshots) · [Docs](#documentation)

## Integrations and alerts

**37 catalog providers: 28 service connections, 6 widget-only providers,
Generic HTTP, Reachability and SSL certificate expiry.** Recognised Docker
services are suggested automatically; you choose which to connect and which
widgets to add to a board.

<p>
  <img src="src/http/brand/jellyfin.svg" alt="Jellyfin" width="32" height="32">
  <img src="src/http/brand/home-assistant.svg" alt="Home Assistant" width="32" height="32">
  <img src="src/http/brand/nextcloud.svg" alt="Nextcloud" width="32" height="32">
  <img src="src/http/brand/immich.svg" alt="Immich" width="32" height="32">
  <img src="src/http/brand/sonarr.svg" alt="Sonarr" width="32" height="32">
  <img src="src/http/brand/radarr.svg" alt="Radarr" width="32" height="32">
  <img src="src/http/brand/uptime-kuma.svg" alt="Uptime Kuma" width="32" height="32">
  <img src="src/http/brand/syncthing.svg" alt="Syncthing" width="32" height="32">
</p>

Pi-hole · AdGuard Home · Technitium DNS · Uptime Kuma · Jellyfin · Plex ·
Immich · Sonarr · Radarr · Prowlarr · Jellyseerr / Overseerr · qBittorrent ·
Transmission · SABnzbd · Home Assistant · Nextcloud · Syncthing · Duplicati ·
Nginx Proxy Manager · Glances · Beszel · Gitea / Forgejo · Paperless-ngx ·
Tailscale · WireGuard (wg-easy) · Proxmox VE · TrueNAS SCALE · GitHub

Of those 28 service providers, 23 were checked against live instances on
2026-12-09, with Plex checked only on an unclaimed server. Tailscale, GitHub,
WireGuard (wg-easy), Proxmox VE and TrueNAS were tested with fake servers
only. See [integration verification and limits](docs/features/integrations.md#accepted-limitations)
for versions, checks and remaining gaps. The catalog also includes host
widgets, feeds, weather, a clock, notes, links, reachability and certificate
expiry checks.

**Alerts keep watching when nobody has the dashboard open.** Configure rules
for container problems, host thresholds, HTTP checks, log matches or custom
widget values. Send incident and recovery messages through webhooks, Slack,
Telegram or email (Resend or SMTP), with deduplication and cooldowns. Start
by adding a channel on **Alerts**, send a test, then add a rule; notification
secrets use host-managed environment variables or files.
[Set up notifications](docs/features/notifications.md).

## Try it in one minute

On any Linux machine with Docker, start a throwaway instance:

```sh
docker run --rm -p 127.0.0.1:3200:3200 -e RH_LISTEN=0.0.0.0:3200 \
  -v /var/run/docker.sock:/var/run/docker.sock:ro \
  -v /proc:/host/proc:ro -v /sys:/host/sys:ro \
  ghcr.io/rami-0/hobnail:0.1.5
```

Open <http://127.0.0.1:3200/app> and create the Owner account. If the form asks
for a setup code, copy it from the startup log (the pinned 0.1.5 image
predates setup codes). Then follow the guided setup. It listens on this machine only. Its data lives
inside the container, so Ctrl+C removes everything. If port 3200 is taken, use
`-p 127.0.0.1:3201:3200` and open port 3201 instead.

Without access to Docker, leave out the socket line. Boards, links, widgets
and host metrics work; the container pages say Docker is unavailable:

```sh
docker run --rm -p 127.0.0.1:3200:3200 -e RH_LISTEN=0.0.0.0:3200 \
  -v /proc:/host/proc:ro -v /sys:/host/sys:ro \
  ghcr.io/rami-0/hobnail:0.1.5
```

Access to the Docker socket is equivalent to root on the host, even with a
read-only mount. Hobnail only ever sends GET requests to it. To keep Hobnail,
use an [install](#install) below. Details: [Try it first](docs/install.md#try-it-first).

## Install

Run the commands on the **Linux server** that will host Hobnail. Releases
include x86_64 and aarch64 (64-bit ARM). The release workflow builds, tests
and smoke-checks both architectures; the recorded ARM browser smoke test used
QEMU, with no home-server hardware run or ARM memory measurement recorded.
See [ARM testing](docs/install.md#arm64-64-bit-arm). Use an account with sudo
access or run as root.
Choose one installation method.

### Docker Compose

Use this if the server already runs Docker Engine with the Compose plugin
(`docker compose version`) and the standard socket at `/var/run/docker.sock`.

```sh
curl -fsSL https://github.com/Rami-0/hobnail/releases/latest/download/install.sh -o install.sh &&
  sh install.sh docker
```

The installer offers detected LAN/VPN addresses, saves your choice in
`compose.override.yaml` (kept on upgrade), and prints the setup code after
startup. Non-interactive installs keep loopback only; use `--bind <LAN-IP>`
to choose an address. Docker Compose 2.24.0 or newer is required. Hobnail stores
its data in `/opt/hobnail/data`.
Container discovery and logs use the host Docker socket. Access to that socket
is equivalent to root on the host, even with a read-only mount. See the
[Docker guide](docs/install.md#docker) for manual Compose setup and socket
access options.

### Native systemd service

Use this on a systemd-based server. Docker is optional. If available, the
installer asks whether to give Hobnail access to the Docker socket.

```sh
curl -fsSL https://github.com/Rami-0/hobnail/releases/latest/download/install.sh -o install.sh &&
  sh install.sh native
```

The installer starts `hobnail.service` and stores its data in
`/var/lib/hobnail`.

### First sign-in

1. If you selected a LAN/VPN address in the Docker installer, open
   `http://<chosen-IP>:3200/app` from your workstation. For a host name, set
   `RH_ALLOWED_HOSTS` in the override first. If your browser runs on the server, open [http://127.0.0.1:3200/app](http://127.0.0.1:3200/app).
   With loopback only and a browser on another device, run this on **that device**, replacing
   `user@your-server` with your SSH login. Keep the session open and visit the
   same URL in your browser.

   ```sh
   ssh -N -L 127.0.0.1:3200:127.0.0.1:3200 user@your-server
   ```

2. Copy the setup code printed by the installer (also in `docker logs hobnail`
   or `sudo journalctl -u hobnail`), then enter it to create the **Owner** account.
3. Guided setup opens next: pick a look, tick the services and links Hobnail
   found (Docker services are grouped by Compose stack), set any addresses,
   then **Create board**. Your **Home** board opens with your picks under its
   host widgets. Add more later with **Add widget** on the board. The
   **Containers** page lists discovered containers as soon as Docker access
   is available.

### Verify, update, and remove

- **Verify** from the server with `curl -fsS http://127.0.0.1:3200/healthz`.
  A running instance replies `ok`. For startup logs, use
  `docker compose -f /opt/hobnail/compose.yaml logs hobnail` or
  `sudo journalctl -u hobnail -n 50` for a native install.
- **Update** with `sh install.sh upgrade`: it shows the installed version and
  the releases, backs up the database, then installs the one you pick
  (`--check` previews without changing anything). Your data stays in place. See the
  [migration and backup notes](docs/install.md#upgrading-from-the-old-ui)
  if you’re coming from the old UI.
- **Remove** with `sh install.sh uninstall`. This keeps your data. If you used
  a custom Compose directory, pass the same `--dir` you used at install time.

## Screenshots

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/board-light.png">
  <img src="docs/screenshots/board-dark.png" alt="A Hobnail board with host metrics, a CPU history chart, and service tiles" width="900">
</picture>

| Container inventory | Live logs |
| --- | --- |
| ![Containers grouped by Compose stack with status, CPU, memory, and ports](docs/screenshots/containers-dark.png) | ![Container logs with level filters and search](docs/screenshots/logs-dark.png) |

| Host metrics | Mobile board |
| --- | --- |
| ![Per-core CPU usage, memory breakdown, and pressure stall metrics](docs/screenshots/host-light.png) | <img src="docs/screenshots/board-phone-dark.png" alt="A Hobnail board with mobile navigation" width="260"> |

| What Docker can reclaim | Wall mode |
| --- | --- |
| ![Docker disk use by images, containers, volumes and build cache, the largest unused images, and prune commands to copy](docs/screenshots/docker-disk-dark.png) | ![A board shown full screen without navigation, for a wall display](docs/screenshots/wall-dark.png) |

## Documentation

- [How do I…? Common tasks](docs/how-to.md)
- [Installation, manual Compose setup, networking, and upgrades](docs/install.md)
- [Boards](docs/features/boards.md) (including [wall mode](docs/features/boards.md#wall-mode)), [integrations](docs/features/integrations.md), and [widgets](docs/features/widgets.md)
- [Containers](docs/features/containers.md) (including copy-paste host commands), [logs](docs/features/logs.md), [host metrics](docs/features/host.md) (including [Docker disk](docs/features/host.md#docker-disk-what-can-i-reclaim)), [history](docs/features/history.md), and [alerts](docs/features/notifications.md)
- [The app: navigation, the command palette, keyboard shortcuts](docs/features/ui.md)
- [Accounts and access](docs/features/login.md), [configuration](docs/configuration.md), and [HTTP API](docs/api.md)
- [Changelog](CHANGELOG.md), [contributing](CONTRIBUTING.md), [measurements](docs/measurements.md), and [security reporting](SECURITY.md)

## License

[MIT](LICENSE)
