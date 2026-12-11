# Hobnail: goals

A small, fast, hackable home-server dashboard written in Rust. It should replace
the current Homepage (gethomepage) container, which idles at ~112 MiB and needs a
watchdog script to keep `services.yaml` in sync with Docker.

Status: the React client at `/app` is the only UI. The old UI is preserved on
`rust-only`; its URLs have no compatibility handlers. Browser owner setup,
invited accounts, boards, the guided setup sequence (five steps with a saved
draft and a skippable tour) and the provider catalog are built: 27 service
providers, 8 widgets that need no service, Generic HTTP and native Docker,
covering all 37 ticked lines of
[the integrations list](docs/plans/integrations-candidates.md). Every provider
is tested against fake servers, and all but five service providers were checked
against a live instance of a current release on 2026-12-09
([integrations.md](docs/features/integrations.md)).
The spec is [docs/DESIGN.md](docs/DESIGN.md); current measurements are in
[the React results](docs/plans/react-port-phase-2-5.md). The table below records
the historical 2026-11-17 measurements, not the React deployment.

## 1. Resource usage (the headline goal)

| Metric | Baseline | Target | Stretch | Measured 2026-11-17 |
|---|---|---|---|---|
| Idle RAM (docker stats), no viewers, with the history database | Homepage: 112 MiB *(baseline)* | **≤ 15 MiB** | ≤ 8 MiB | 3.8 MiB (RssAnon 1.2 MiB) |
| RAM with 1 active viewer | n/a | ≤ 25 MiB | ≤ 15 MiB | 2.3 MiB |
| Container image size | Homepage: 376 MB *(baseline)*; Dozzle: 101 MB | ≤ 20 MB | ≤ 10 MB | 11.6 MB |
| Idle CPU (sampler, events, alerts) | n/a | ~0% | ~0% | 0.07 to 0.10 % of one core |
| Cold start, **binary** (exec to first `/healthz` 200, no Docker) | n/a | < 200 ms | < 50 ms | 3.5 ms |
| Cold start, container (`docker start` to first 200) | n/a | reported, no target | n/a | 250 to 460 ms on a loaded host |
| Page served (server time) | n/a | < 150 ms | < 80 ms | ≤ 71 ms for every page (`/history?range=7d` about 125 ms on 90 days of data) |

The cold-start target means the binary: the container figure is runc and
Docker networking before `main()` runs, which the app cannot change. Method
and the full table: [docs/measurements.md](docs/measurements.md).

Reference points on this host *(baseline)*: Dozzle 41 MiB, Beszel hub 37 MiB,
Beszel agent 14 MiB, Arcane 59 MiB (after a memory cap; 83 MiB without).

How to hold ourselves to it:
- Poll lazily. When nobody has the page open, do (almost) no work. Cache Docker and
  widget results with a TTL and only refresh while a client is connected.
  **Exception: alerting (section 5).** Alerts must fire with nobody watching, so
  only the checks that an alert rule actually uses keep running in the background.
  Prefer the Docker events stream (push, near-zero cost) over polling for these.
- Cap the async runtime (a small fixed worker count). The default of one thread per
  core costs memory for nothing on a dashboard.
- Keep dependencies small. Check `cargo tree` and binary size when adding a crate.
- Measure on every milestone and record the numbers in `docs/measurements.md`.
  A regression past the target blocks the milestone.

## 2. Customizability

- **Config as a TOML file** (decided, see "Decisions made"). Overrides, widgets and alert rules live in the file. Boards, layout,
  integrations, dashboard settings and setup drafts live in SQLite.
- **Discovery supplies suggestions.** Containers are discovered and remain
  available on the Containers page according to account scopes. New boards are
  empty; the owner chooses their contents. There is no automatic All containers
  board. The config file holds overrides and additions.
- **Hot reload.** Editing the config updates the page without restarting the
  container. A broken edit keeps the last good config and shows a clear error with
  the file and line, instead of a blank page.
- **Layout control:** boards, sections, order and responsive item spans,
  arranged in Settings and edit mode and saved in SQLite. Save and Cancel
  commit or discard one editing session; private drafts support recovery.
- **Theming:** all colors, spacing and fonts come from CSS variables. Ship dark and
  light, follow the OS setting, and allow a user `custom.css` that is loaded last.
- **Icons:** local files, built-in set, and a dashboard-icons name lookup. Remote lookup is opt-in (`[icons] remote = true`). Fetched
  icons are cached on disk so the page works with no internet.
- **No required rebuild** to change anything above.

## 3. Docker integration (replaces the watchdog script)

- Read container state straight from the Docker socket (read-only). No generated
  YAML, so no `homepage_dashboard_watch.py`.
- Show **running and stopped** containers, health status, uptime, published
  ports, and the compose project each one belongs to.
- Group automatically by compose project. A manual override in the config always
  wins over the automatic result.
- Opt-in and opt-out through container labels. Accept the existing
  `homepage.*` labels where practical, so migration is cheap.
- Show live per-container CPU and memory, with logs and history inside the app.
- Never write to Docker. No start, stop or remove in v1. Read the compose file
  as text for display only, if we add that.

## 4. Custom widgets and pulling data from elsewhere

The page should accept data from anywhere without anyone recompiling it.

Built-in widgets (parity with the current page): greeting, clock/date, search,
CPU, memory, disk, network, temperature, host uptime.

The model follows Glance: a set of built-in widget types, plus a few generic
ones that let anyone build their own without writing Rust.

Widget types: 1, 2 and 4 are built. Items 3, 5 and 6 are not built and are out
of scope for this release:
1. **Custom API widget (v1).** URL, optional headers, a path expression to pull
   fields out of the JSON response, and a small template that renders them. This
   covers most self-hosted APIs (Beszel, Mailpit, Odoo health, Tailscale) with
   no code. This is the same idea as Glance's `custom-api` widget.
2. **Command widget (v1).** Run a script and show its JSON output. Disabled by
   default and enabled per widget in the config.
3. **Extension widget (later).** Point at a URL that returns a ready-made HTML
   fragment, so a widget can be a tiny service written in any language. This is
   the same idea as Glance's `extension` widget.
4. **Feed widgets (built).** RSS/Atom, built as the RSS / Atom provider
   ([integrations.md](docs/features/integrations.md)).
5. **Embed widget.** Show another service's page in a frame.
6. **Plugin interface (much later).** Possibly WASM. Only if types 1–5 prove too
   limiting.

Rules for every widget:
- Each widget has its own timeout and refresh interval, set in the config.
- **One failing widget never breaks the page.** It shows an error state and the
  rest of the page keeps working.
- Widget/channel secrets should use env vars or host-managed files. Existing
  inline channel secrets are redacted from Settings responses, including raw
  text, revisions and diffs. Integration credentials entered in the browser
  are write-only in SQLite and origin-bound, never returned or logged.
- Outgoing HTTP can be restricted to an allow-list of hosts.
- Service data comes from the provider catalog (Settings, Integrations): each
  provider declares its fields, connection test and widgets, and integrations
  can reach only LAN and Tailscale addresses until the owner turns on internet
  access, which is off by default.

## 5. Notifications and alerts

The dashboard should tell you when something is wrong, not only show it when you
look.

**Channels** (a "channel" is a named destination in the config):
- **Generic webhook.** POST to any URL with a configurable JSON body template.
  This is the escape hatch that covers ntfy, Discord, Mattermost, Home Assistant
  and anything else that accepts a webhook.
- **Slack** (incoming webhook).
- **Telegram** (bot token + chat id).
- Further channels (email, etc.) can be added the same way later.

**Rules** (what triggers a notification), starting with:
- A container stops, exits non-zero, becomes unhealthy, or restarts repeatedly.
- A service check (HTTP up/down) fails or recovers.
- Host thresholds: disk, memory or temperature above a limit for N minutes.
- Any custom-API widget value crossing a threshold, so alerts work for anything
  the widget system can read.

**Behavior:**
- **Dedupe and cooldown.** One alert per incident, not one per poll, and a
  configurable cooldown before the same rule can fire again.
- **Recovery messages.** Say when it came back, not only when it broke.
- **Routing.** Each rule names its channels, so noisy things go to one place
  and serious things to another.
- **Messages are templates** with the container, service, value and time available.
- **Secrets** (bot tokens, webhook URLs) normally use env vars or host-managed
  files. Legacy inline channel values are redacted from Settings responses;
  an invalid file must be repaired on the host before raw editing is available.
- **Test from the CLI:** a command that sends a test message to a channel, so a
  new channel can be verified without breaking something.
- **Survives restarts.** Keep a tiny state file so a restart does not re-send
  every open alert, and so "already notified" is remembered.
- **Failures are visible.** If a channel is down, the dashboard says so instead
  of silently dropping alerts.

## 6. Security and access

- Bind only to the addresses in the config (here: the LAN and Tailscale IPs, as
  Dozzle does), never `0.0.0.0` by default.
- Notification channels send data out, so each one is explicit in the config and
  nothing is sent anywhere by default.
- Login required for application data. One Owner invites Admin and Viewer
  accounts and can scope them to boards and integrations. First-run owner
  creation requires the setup code from the startup log, then a browser password; passwords use salted argon2id.
- The Docker socket is mounted read-only, and the docs recommend a socket proxy.
- Custom command widgets and cross-host fetches are off unless explicitly enabled.
- No telemetry, and no calls to the internet at runtime beyond what the user
  configures (icons and fonts are local).
- Integrations reach the internet only after the owner turns on internet
  access (off by default); provider credentials are per field, write-only and
  sent only to the origin they were entered for.

## 7. Experience

- A React client built with Vite and embedded in the Rust binary. Node runs
  only at build time. Live updates are JSON over SSE. The app needs JavaScript.
- Works well on a phone.
- Keyboard quick-launch: press `/`, type a service name, press Enter.
- Honest status: a card is green only when a check says it is healthy, and a
  stopped container reads as stopped, not as an error.

## 8. Operations

- One static binary, one small image, one `compose.yaml` under `/opt/stacks`.
- `/healthz` endpoint and a container healthcheck.
- Structured logs, and a clean shutdown on SIGTERM.
- Tests for config parsing, label parsing, the widget engine and alert rule
  evaluation (including dedupe and cooldown), run with `cargo test`.

## 9. History (a local database)

The page should remember. A small embedded database (SQLite, capped page cache)
records host and per-container CPU and memory every 15 s, plus an event log of
container starts, stops and deaths, alerts, config changes and logins.
Rollups keep 7 days at 1 minute and 90 days at 10 minutes.

- Answers "what happened last night?" with charts and an incident timeline.
- Budget: database under 50 MB at the defaults, idle RAM with it running under
  8 MiB (the overall target stays 15 MiB).
- Sampling runs with or without a viewer (history needs it). Its cost is measured.
- Details: [docs/DESIGN.md](docs/DESIGN.md) section 4.

## 10. Settings inside the app

Everything safe to change should be changeable from the browser, not only from the
console: page options, container and group overrides, bookmarks, custom-API
widgets, notification channels and rules, appearance, retention.

- Edits are lossless (comments and ordering in `config.toml` survive) and are
  validated before they are written. An invalid edit is never saved.
- Every save is a revision in the database: list, diff, restore.
- A raw TOML editor stays available for power users.
- **All data requires login.** First use opens owner setup at `/app`.
  `hobnail set-password [username]` is optional host recovery; legacy-password
  databases require that recovery before browser onboarding can proceed.
- `command` widgets are never editable from the app.
- Integrations are added from the provider catalog in Settings, with a
  connection test before saving; the Provider internet access switch (off by default)
  is in Settings too.
- Config forms use env-var names or file paths. Browser-entered integration
  credentials are write-only in SQLite, bound to their origin, and never
  returned. Changing the origin requires entering the credential again.
- Details: [docs/DESIGN.md](docs/DESIGN.md) sections 5 and 6.

## 11. UI design

The first UI looked like Homepage: pale cards in a grid, one big tile per
container, no hierarchy. v2 follows Dozzle's layout language instead.

- Sidebar with a stack tree, a command palette (`Ctrl/⌘ K`), dense sortable
  tables, dark first with a light theme, tabular numbers, charts drawn in the browser (Recharts; small graphics as SVG).
- Pages: Overview, Containers, Container detail, History, Alerts, Settings.
- Works from 360 px to wide desktop (tested in Chromium, Firefox and WebKit up
  to 2560 px and at 200% zoom); keyboard reachable; WCAG AA contrast.
- React 19, TypeScript, Vite, UI SDK and Lucide; no WASM or server-side JavaScript.
- Details and tokens: [docs/DESIGN.md](docs/DESIGN.md) sections 1 to 3.

## Non-goals (for now)

- Editing `command` widgets from the web UI. They run shell commands, so they stay
  file-only (section 10).
- A full monitoring and alert manager. Notifications cover "something broke"
  and "it recovered". Long-term metrics, graphs and complex alert logic stay in
  Beszel.
- Starting, stopping or deploying containers. That is what Dockge and Arcane
  did, and we don't want the socket write access.
- OIDC. Named accounts and roles are built.
- Multi-host Docker aggregation in v1.

## Milestones

The tables below retain the original Rust-UI roadmap. React port results are
in [react-port-phase-2-5.md](docs/plans/react-port-phase-2-5.md); the final
list of accepted limitations and missed budgets is the status table in
[react-port-decisions.md](docs/plans/react-port-decisions.md#finish-hobnail-status-2026-11-23).

Each milestone ends with the measurements from section 1 recorded.

| # | Milestone | Done when |
|---|---|---|
| M0 | Skeleton | Binary serves a styled static page from a container, config loads and hot-reloads. |
| M1 | Docker cards | Containers appear grouped by compose project, running/stopped state is correct. |
| M2 | System widgets | CPU, memory, disk, network, temperature, uptime match what Homepage shows today. |
| M3 | Custom widgets | The custom API widget shows live data from at least 3 services (e.g. Beszel, Mailpit, Odoo), and the command widget works. |
| M4 | Notifications | A stopped container and a recovered one each send a message to a webhook, Slack and Telegram, once, with dedupe and cooldown. |
| M5 | Theming and polish | Light/dark, custom CSS, icon cache, keyboard quick-launch, phone layout. |
| M6 | Cutover | Parity checklist passes, then it replaces Homepage. The watchdog script is retired. |

v2 (see [docs/DESIGN.md](docs/DESIGN.md)):

| # | Milestone | Done when |
|---|---|---|
| V1 | Storage | History database records host and container samples and events, rollups and retention work, `/api/history/*` and `/api/events` answer, login and sessions work (historical console setup, replaced by browser setup). |
| V2 | New UI | Shell, Overview, Containers, Container detail, History, Alerts and Login in the new design, checked in a browser at 1440, 900 and 390 px, dark and light. |
| V3 | Settings | Every tab in DESIGN.md section 5 works, edits keep comments, each save is a revision, `command` widgets are protected. |
| V4 | Polish and measure | Docs updated, measurements redone (RAM, DB size, sampler cost), M6 checklist refreshed. |

v3: make it the one tool you keep open.

| # | Milestone | Done when |
|---|---|---|
| W1 ✅ built (look awaits owner sign-off) | The "10x" wave | Logs in the app, deep container detail, Beszel-level host page, and a real design pass (health strips, linked charts, themes, keyboard, PWA); owner signs off the look. |
| W2 | Breadth | Endpoint and uptime monitors, alert rule builder with silences, images/volumes/networks/disk pages, read-only compose view with drift. |
| W3 | Reach and control | Owner decides on container actions; arrangeable Overview and pages; Glance-style widgets; Prometheus `/metrics`; multi-host design note. |

Budgets for v3: container memory under 10 MiB preferred and 20 MiB at most
([the binding decision](docs/decisions/react-client-and-dashboard.md)), image
13.5 MB or less per the 2026-11-20 sign-off. The plan's earlier idle figure of
8 MiB or less still holds (idle measures about 1.6 to 4 MiB); the 10 MiB
preference is missed under full history (see the status table linked above).

Until M6, it runs **alongside** Homepage on a different port. Homepage stays
untouched. Idle RAM is measured at every milestone, and M4 specifically checks the
cost of always-on alert checks.

## Decisions made

- **D1. Config format: TOML**, with automatic discovery and sensible defaults, so
  the file only holds overrides and additions (section 2). We do not reuse
  Homepage's YAML.
- **D2. Widget model: start with the custom API and command widgets**, and grow
  towards Glance's set (extension, feed, embed widgets) over time. No plugin
  system from day one. Status: feed widgets are built (RSS / Atom provider);
  embed and extension widgets are out of scope for this release.

## Decisions we still have to make

- ~~D3. Auth.~~ **Replaced by React D12/D13/D18:** one Owner plus invited
  Admin/Viewer accounts; application data requires a session (DESIGN.md §6).
- **D4. Label compatibility.** Reuse Homepage's `homepage.*` labels for easy
  migration, or define our own, cleaner set?
- ~~D5. Name.~~ **Decided:** Hobnail. Binary, image and container: `hobnail`.
- ~~D6. Alert state.~~ The state file stays for now. The database now holds the
  alert *log*; moving open-incident state into it is optional later.

## Current technology

Hyper with a single-threaded Tokio runtime; Docker HTTP reads; serde and TOML;
SQLite; rustls with public roots, plus an optional pinned leaf fingerprint per
integration (D21, confirmed on first use); `miniz_oxide` for gzip of larger JSON
responses (D9); a React client embedded as raw and gzip assets.
UI SDK (`@ui-sdk/react`, `@ui-sdk/core`) is pinned exactly to 0.1.0-beta.10,
published 2026-11-18, under the owner's sole exception to the seven-day rule.
All interactive primitives are wrapped in `web/src/ui/`. Other npm packages
use `min-release-age=7` and `ignore-scripts`; new Rust crates use the same age
rule. No additional runtime process is needed.
