# Changelog

Upgrades keep your data: run the install commands again (README, "Verify,
update, and remove"). Each release is checked in CI by starting the previous
release on fresh data and this one on the same data.

## 0.1.7

### Containers and navigation
- Pin stacks and containers to keep them in sight while sorting. Use
  **Reorder** to move stacks or arrange containers within a stack by
  dragging or using the arrow controls. Flat view has its own custom order.
- Expanded widgets, pickers, forms and confirmations now open in a
  right-side drawer on desktop and a bottom sheet on phones.

### Host
- Switch between Overview, Processes, Storage, Network and Hardware.
  Open a metric on Overview for its live breakdown.
- **Machine specs** shows the computer, processor, graphics adapters,
  memory and drives where Linux reports them. The CPU drawer distinguishes
  physical cores from threads. GPU names are resolved offline.
- Check battery charge, health, power, cycles and estimated time remaining.
  History now includes charge and power.
- Docker disk usage loads in the background and keeps the last measurement
  visible while Docker calculates the next one.

## 0.1.6

### Before you upgrade
- Existing owners sign in as usual. On a fresh install, creating the owner
  requires a one-time code from the installer or startup log. Automated
  installs can set [`RH_SETUP_CODE`](docs/features/login.md).
- If a widget, integration or notification needs a loopback, link-local or
  other restricted address, list the exact host in
  [`[http] allow_hosts`](docs/configuration.md#outgoing-http). A wildcard
  alone no longer grants that access.

### Boards and navigation
- On phones, the board name has more room. Open **More** for the account
  menu, sign-out and theme controls. Search stays in the header.
- Guided setup adds service widgets and offers optional starter alerts.
  Add widgets directly to a section and choose the home board in Settings.
- Forms warn before discarding edits. Escape closes a search immediately.
  Notification presets help set up delivery and show failed attempts.

### Reliability and performance
- Boards and the sidebar update the rows affected by a change. Log filtering
  reuses previous results, and history cleanup avoids scanning sample tables.
- Live views refresh after reconnecting. JSON requests time out after 30
  seconds, and container problem counts agree across views.

### Security and installation
- Hobnail hides its own container environment and command arguments, keeps
  sensitive widget request values on the server and records account and
  credential changes in the administration history.
- Verified installs use the published image digest. Docker upgrades retain
  the network binding chosen during installation.

## 0.1.5

### Fixed
Each integration was checked against the current release of the service
itself, run in a throwaway container. Eight of them broke; each fix comes
with a test built from the service's real answer. Which version each one was
checked against is listed in [Integrations](docs/features/integrations.md).
(#43)
- **qBittorrent** (5.3): sign-in always failed. qBittorrent now answers the
  login with an empty 204 and names its cookie after the port.
- **Glances**: version 5 could not be reached at all (it serves only
  `/api/5`) and its history moved; with 4.5 the memory trend was missing.
- **Uptime Kuma** (2.5): the pinned incident never showed, because 2.5
  sends a list of incidents.
- **Paperless-ngx** (3.5): the connection test always failed, because
  `/api/` now redirects.
- **Beszel** (0.21): the CPU meter now shows threads; the core count moved.
- **Nginx Proxy Manager**: a wrong password was reported as an unexpected
  status instead of a wrong password.
- **SABnzbd** and **Duplicati**: a refused host name ("Hostname
  verification failed", "Invalid hostname") was reported as a wrong key or
  password. The message now says so, and the docs explain SABnzbd's
  `host_whitelist`.

## 0.1.4

### New
- **Copy-paste host commands.** A container page's **Commands** menu
  offers `docker restart`, `docker logs -f --tail 200`, `docker exec -it …
  sh` (running containers) and, for a Compose service, either the
  pull-and-recreate commands in its project folder (Admin and Owner) or
  `docker compose -p <project> restart <service>`. The Admin command names
  the stack's project, folder and compose files, so stacks started with
  `-f` work too. Hobnail never runs them: the Docker socket stays
  read-only. In the palette (Ctrl+K), typing "restart" or "copy" offers
  "Copy restart command" for each container. (#42)
- **Hobnail's own memory** shows at the foot of the sidebar
  ("Hobnail · 7.5 MiB") and in Settings › General › Footprint, from the
  live host samples, while host stats are on. It changes only when it moves
  by 0.1 MiB or once a minute, and it gives way to the version when the
  foot is narrow. (#42)
- **What can I reclaim?** The Host page's **Docker disk** section (and a
  Docker disk board widget) shows what images, containers, volumes and build
  cache take, how much is reclaimable, the ten largest unused images, and
  the prune commands to copy. Docker is asked (`GET /system/df`, read-only)
  only when someone looks, and the answer is kept 10 minutes; nothing
  measures in the background. On Docker 29 the figures are Docker's own
  totals, as `docker system df` shows them. The measurement may take up to
  60 s on a busy host and runs on a thread of its own, so it never holds up
  sign-in or other pages. Behind a socket proxy, `/system/df` needs
  `SYSTEM=1`. `GET /api/v1/docker/disk`. (#42)
- **Wall mode** for a TV or tablet: a board alone, full screen, no
  navigation, larger text on wide screens and the screen kept on where the
  browser allows it. `w` on a board, the palette, or
  `/app/boards/<id>?wall=1`; add `&cycle=<seconds>` (30 to 3600) to cycle
  boards. (#42)
- **The palette remembers.** With nothing typed it lists your 5 most recent
  picks first (kept in this browser only), and letters typed in order find
  a name ("nxc" finds Nextcloud), ranked below every closer match. (#42)
- **Try it in one minute**: the README and the install guide start with a
  throwaway `docker run`, and the README's first-sign-in steps follow the
  guided setup. (#42)

### Changed
- Every copy button (logs, invite links, the container Edit dialog, the new
  commands) goes through one helper, which also works on a plain-HTTP LAN
  page where the browser offers no clipboard API, and its toast says what
  was copied. (#42)
- API: a container's detail carries `compose` (project, service, and the
  project folder and compose files for Admin and Owner); the `system`
  stream event carries `self_rss` and `self_rss_anon`
  ([HTTP API](docs/api.md#added-since-013)). (#42)

## 0.1.3

### New
- **New versions are announced in the app.** At 00:00 and 12:00 server time
  Hobnail asks GitHub for its latest release; when it is newer, the owner
  and admins see it at the foot of the sidebar, linking to the release
  notes. Settings › General › Updates shows the last check and turns it off
  (`[updates] check = false`). GitHub sees only the server's address.
  (#39)

## 0.1.2

### New
- **`sh install.sh upgrade`.** Finds your install (Docker or native) by
  itself, lists the releases, backs up the database first, upgrades and
  checks the new version is the one running. `--check` shows the plan and
  changes nothing; `--yes` upgrades to the latest without asking. (#34)

### Fixed
- **Host history charts.** A zoom into history older than a week drew
  nothing: the 1-minute data it read is kept for 7 days. A zoom now reads
  the finest data still kept for its window. A zoomed window also no longer
  draws points after its end (the max band ran past the chart), and a
  per-core CPU chart reads against 100 %, not 200 %. (#37)
- **Host page lag.** The history charts redrew on every live sample, and a
  zoom cleared and rebuilt them all. They now redraw only when their data
  changes, and the previous window stays on screen (dimmed) while the next
  one loads. The page asks only for the metric group on screen: a 30-day
  CPU request is about 35 KB instead of 0.5 MB or more. (#37)
- History loads faster: one pass over the samples per window, and bounded
  event scans. (#35)

### Changed
- The charts are drawn by Hobnail itself instead of Recharts: the chart
  code is 6 KB instead of about 105 KB (gzip), and 39 npm packages are gone.
  Hovering a chart moves the crosshair on the others without redrawing any
  plot; with a chart focused, the arrow keys read its values. (#37)

### Security
- serde_json 1.0.157 (RUSTSEC-2026-0649, RUSTSEC-2026-0650) and
  pin-project-lite 0.2.19 (the previous version was yanked). (#36)
- Dependency updates: rusqlite 0.43, argon2 0.6, miniz_oxide 0.9.1 and
  minor crate and npm updates. (#27–#32)

## 0.1.1

### New
- **Database backups, and restore from Settings.** Settings › Data
  collection › Backups makes a consistent snapshot of the database,
  `config.toml` and `custom.css` on demand (Back up now) or on a schedule
  (off by default; daily and keeping seven once turned on), in `backups/` in
  the data folder. The owner can restore any snapshot there: Hobnail backs up
  the current state first, then restarts itself on the snapshot, so a
  restore can be undone the same way. A failed scheduled backup appears in
  Needs attention. `hobnail backup` makes one from the command line. (#25)
- **Guided setup** has four named steps, offers the apps Hobnail already
  detected, and saves sign-in details when you press Continue. (#19)

### Fixed
- The server no longer stops on malformed input it does not control: an odd
  Prowlarr "blocked until" time, an RSS date with an unexpected time zone or
  year, or a huge duration in `config.toml` (now a config error). (#22)
- A clean stop empties SQLite's write-ahead log, so a stopped server's
  `hobnail.db` holds every write on its own. (#25)
- Board editor: removing the last tile of a section keeps keyboard focus on
  the section's Add item. (#24)
- Phones: touch areas no longer overlap the control next to them in the
  log pane header, the board editor and Containers at a glance. (#24)
- Without Docker, the Containers page and Needs attention explain it once
  and calmly instead of showing errors. (#19)
- The native installer works on servers whose `/tmp` is mounted `noexec`.
  (#17)

### Project
- CI runs the browser checks and an upgrade check from the previous release
  on every app change (#21), audits crates and npm packages for advisories
  and licenses every week, and CodeQL scans the shipped code (#20).
- `scripts/perf-ab.sh` and `web/e2e/waterfall.mjs` compare two builds' page
  loads side by side; findings in docs/measurements.md. First loads with an
  empty cache stay over the speed targets (React's start-up cost, accepted);
  repeat visits are within them. (#23)

## 0.1.0

First release: boards, containers, logs, host metrics, history, alerts,
accounts, multi-arch image and native install.
