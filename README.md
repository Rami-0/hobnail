# Hobnail

[![CI](https://github.com/Rami-0/hobnail/actions/workflows/ci.yml/badge.svg)](https://github.com/Rami-0/hobnail/actions/workflows/ci.yml)
[![E2E](https://github.com/Rami-0/hobnail/actions/workflows/e2e.yml/badge.svg)](https://github.com/Rami-0/hobnail/actions/workflows/e2e.yml)
[![Release](https://github.com/Rami-0/hobnail/actions/workflows/release.yml/badge.svg)](https://github.com/Rami-0/hobnail/releases/latest)

[Latest release](https://github.com/Rami-0/hobnail/releases/latest) ·
[MIT license](LICENSE) ·
[signed build provenance](docs/install.md#install-run-and-redeploy) for the
image and every release file

Hobnail is a self-hosted dashboard for your home server. Build a board with your
services and links, see what your Docker containers are doing, and check live
logs, host metrics, history, and alerts from the same app.

**It idles at about 4 MiB of memory** (container memory, measured
2026-11-23). The Homepage container it replaced idled at about 112 MiB on the
same host. Your own instance shows its resident memory at the foot of the
sidebar and in Settings › General; that figure also counts the program file
mapped into memory, so it reads a few MiB above `docker stats`.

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
support x86_64 and 64-bit ARM. Use an account with sudo access or run as root.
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

- [Installation, manual Compose setup, networking, and upgrades](docs/install.md)
- [Boards](docs/features/boards.md) (including [wall mode](docs/features/boards.md#wall-mode)), [integrations](docs/features/integrations.md), and [widgets](docs/features/widgets.md)
- [Containers](docs/features/containers.md) (including copy-paste host commands), [logs](docs/features/logs.md), [host metrics](docs/features/host.md) (including [Docker disk](docs/features/host.md#docker-disk-what-can-i-reclaim)), [history](docs/features/history.md), and [alerts](docs/features/notifications.md)
- [The app: navigation, the command palette, keyboard shortcuts](docs/features/ui.md)
- [Accounts and access](docs/features/login.md), [configuration](docs/configuration.md), and [HTTP API](docs/api.md)
- [Changelog](CHANGELOG.md), [contributing](CONTRIBUTING.md), [measurements](docs/measurements.md), and [security reporting](SECURITY.md)

## License

[MIT](LICENSE)
