<p align="center">
  <img src="docs/brand/social-preview.png" alt="Hobnail: a tiny home for your homelab" width="720">
</p>

# Hobnail

**A tiny home for your homelab.**

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/board-light.png">
    <img src="docs/screenshots/board-dark.png" alt="A Hobnail board: host overview, a CPU history chart, what needs attention, and one tile per service with its health, CPU and memory" width="900">
  </picture>
</p>

Hobnail is a home-server dashboard with a Rust server and an embedded React
client. One static binary runs in one `scratch` container; Node is build-time
only. It discovers Docker containers, shows host stats and history, tails logs,
fetches configured JSON widgets and sends notifications. Boards are curated in
the browser. Application data requires login.

The v0.1.0 image is **15.6 MB** on amd64 (`docker images`; the arm64 one is
about 1 MB smaller). Idle memory was last measured on the earlier M5 build:
a warm-cache median of **1,722,368 B** of cgroup memory.current (1.64 MiB),
180 samples over 90 seconds on a fresh database/config; it has not been
measured again for v0.1.0. This excludes the browser. Login hashing can exceed the 20 MiB peak budget; bundle and browser
budgets also have misses. Methods and limits: [React results](docs/plans/react-port-phase-2-5.md).

## Screenshots

The pictures show a demo homelab (`web/e2e/readme-shots.mjs`), not a real one.

| Containers, grouped by stack | Live logs with levels and search |
|---|---|
| ![The containers table: state, uptime, a 24-hour strip, CPU, memory and ports for each container, grouped by Compose stack](docs/screenshots/containers-dark.png) | ![A container's log view: live lines with error and warning rows marked, level filters and search](docs/screenshots/logs-dark.png) |

| Host stats | On a phone |
|---|---|
| ![The host page: CPU per core, memory breakdown and pressure stall figures](docs/screenshots/host-light.png) | <img src="docs/screenshots/board-phone-dark.png" alt="The same board on a phone, with bottom navigation" width="260"> |

## Install

Hobnail runs on Linux, x86_64 or 64-bit ARM (Raspberry Pi 4/5 with a 64-bit
OS). Every release ships a multi-arch image on
[ghcr.io](https://github.com/Rami-0/hobnail/pkgs/container/hobnail) and static
binaries for a native install with systemd. The installer verifies every
download against the release's `SHA256SUMS`; read it before you run it:

```sh
curl -fsSL https://github.com/Rami-0/hobnail/releases/latest/download/install.sh -o install.sh
less install.sh
sh install.sh            # Docker if Docker Compose is installed, otherwise native
sh install.sh docker     # or choose: container in /opt/hobnail
sh install.sh native     # or choose: /usr/local/bin/hobnail + a hardened systemd service
```

Run it again to upgrade; `sh install.sh uninstall` removes Hobnail and keeps
your data. Without the script, with Docker Compose:

```sh
mkdir hobnail && cd hobnail
curl -fsSLO https://github.com/Rami-0/hobnail/releases/latest/download/compose.yaml
echo "DOCKER_GID=$(stat -c %g /var/run/docker.sock)" > .env
mkdir data && sudo chown 1000:1000 data
docker compose up -d
```

Then open <http://127.0.0.1:3200/app> **from the same machine** and set the
owner username and password. The first visitor claims the instance, so do this
before you open the port to your network. It listens on 127.0.0.1 only until
you add an address: [install](docs/install.md#open-it-to-your-network).
The Owner invites Admin and Viewer accounts and can scope their access to
boards and integrations.

To check where a download came from: `gh attestation verify <file> -R Rami-0/hobnail`
(or `oci://ghcr.io/rami-0/hobnail:<version>` for the image).

A new board is empty. Create and arrange it in Settings → Boards and edit mode,
then Save. Containers remain available as discovery suggestions. There is no
automatic All containers board. The app needs JavaScript. The old UI is on
`rust-only`; old URLs are gone and `/` returns 404 with a link to `/app`.
For an existing database, read the forward-only migration and legacy-password
recovery notes in [install](docs/install.md) before upgrading.

## Documentation

[Boards](docs/features/boards.md) · [Integrations](docs/features/integrations.md) ·
[Accounts and login](docs/features/login.md) · [HTTP API](docs/api.md)

| Topic | Read |
|---|---|
| Install, publish on your network, redeploy, CLI, environment variables | [docs/install.md](docs/install.md) |
| `config.toml`: page, groups, containers, labels, icons, theming | [docs/configuration.md](docs/configuration.md) |
| Login and what it protects | [docs/features/login.md](docs/features/login.md) |
| The interface, keyboard shortcuts, themes | [docs/features/ui.md](docs/features/ui.md) |
| Container discovery | [docs/features/containers.md](docs/features/containers.md) |
| Logs | [docs/features/logs.md](docs/features/logs.md) |
| Host page | [docs/features/host.md](docs/features/host.md) |
| History and its JSON API | [docs/features/history.md](docs/features/history.md) |
| Widgets | [docs/features/widgets.md](docs/features/widgets.md) |
| Notifications and alert rules | [docs/features/notifications.md](docs/features/notifications.md) |
| Settings in the app | [docs/features/settings.md](docs/features/settings.md) |
| Spec, design and measurements | [GOALS.md](GOALS.md), [docs/DESIGN.md](docs/DESIGN.md), [docs/measurements.md](docs/measurements.md) |
| Brand | [docs/BRANDING.md](docs/BRANDING.md) |
| QA audit: what was fixed and what is deferred | [docs/qa/QA.md](docs/qa/QA.md) |
| Binding React client and dashboard decisions | [docs/decisions/react-client-and-dashboard.md](docs/decisions/react-client-and-dashboard.md) |

Each topic has one page. The README only points to them.

## License

[MIT](LICENSE)
