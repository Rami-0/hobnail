# Hobnail

Hobnail is a self-hosted dashboard for your home server. Build a board with your
services and links, see what your Docker containers are doing, and check live
logs, host metrics, history, and alerts from the same app.

[Install](#install) · [First sign-in](#first-sign-in) · [Screenshots](#screenshots) · [Docs](#documentation)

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

The installer starts Hobnail and stores its data in `/opt/hobnail/data`.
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
`/var/lib/hobnail`. If the v0.1.0 installer reports that the binary
“does not run on this machine” on a server with a `noexec` temporary
directory, use the [native install workaround](docs/install.md#native-installer-on-a-noexec-tmp).

### First sign-in

1. If your browser runs on the server, open [http://127.0.0.1:3200/app](http://127.0.0.1:3200/app).
   If you’re on another device, run this on **that device**, replacing
   `user@your-server` with your SSH login. Keep the session open and visit the
   same URL in your browser.

   ```sh
   ssh -N -L 127.0.0.1:3200:127.0.0.1:3200 user@your-server
   ```

2. Create the **Owner** account. The first visitor can claim the instance, so
   complete this step before [opening access on your LAN or VPN](docs/install.md#open-it-to-your-network).
3. Go to **Settings → Boards → Create board**. Open **Edit board**, use **Add**
   to pick containers, links, or widgets, then **Save**. The **Containers**
   page lists discovered containers as soon as Docker access is available.

### Verify, update, and remove

- **Verify** from the server with `curl -fsS http://127.0.0.1:3200/healthz`.
  A running instance replies `ok`. For startup logs, use
  `docker compose -f /opt/hobnail/compose.yaml logs hobnail` or
  `sudo journalctl -u hobnail -n 50` for a native install.
- **Update** by running the original install commands again to download the
  latest installer. Your data stays in place. See the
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

## Documentation

- [Installation, manual Compose setup, networking, and upgrades](docs/install.md)
- [Boards](docs/features/boards.md), [integrations](docs/features/integrations.md), and [widgets](docs/features/widgets.md)
- [Containers](docs/features/containers.md), [logs](docs/features/logs.md), [host metrics](docs/features/host.md), [history](docs/features/history.md), and [alerts](docs/features/notifications.md)
- [Accounts and access](docs/features/login.md), [configuration](docs/configuration.md), and [HTTP API](docs/api.md)
- [Contributing](CONTRIBUTING.md), [measurements](docs/measurements.md), and [security reporting](SECURITY.md)

## License

[MIT](LICENSE)
