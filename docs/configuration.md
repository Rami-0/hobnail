# Configuration

Two ways, same file: **Settings in the app** (signed in) or editing
`data/config.toml` on the host. Both end up in the same TOML file; the app
edits it losslessly (your comments and ordering survive) and keeps every save
as a revision. See [features/settings.md](features/settings.md).

The TOML file is optional. Accounts, boards, layout, integrations, dashboard
settings and setup drafts live in SQLite, not in TOML. A new board is empty;
discovery supplies suggestions, with no automatic All containers board.
Login is required. **With no config file at all** the Containers page lists every
container, grouped by compose project, with running/stopped state, health,
published ports and links, plus CPU, memory, disk, network, temperature and
uptime. The file holds only overrides and additions. Edit it and save: the page
updates within ~2 s. If the edit is invalid, the last good config stays active
and the page shows the error with file, line and column (also:
`docker exec hobnail /hobnail check-config`).

A 10-line config:

```toml
[page]
title = "homelab"

[containers.media-jellyfin-1]
name = "Jellyfin"
icon = "jellyfin"

[[groups]]
name = "monitoring"
title = "Monitoring"
```

## Page, groups and containers

```toml
[page]
title = "homelab"           # default: host name
greeting = "Welcome back"   # default: time-of-day greeting
columns = 4                 # v1 card grid only: no effect (accepted, kept; not in Settings any more)
layout = "grid"             # "list" makes the flat (ungrouped) table the default view (file only)
theme = "auto"              # auto | dark | light | ember | contrast (Settings › Appearance); the ◐ button overrides per browser
search_url = "https://duckduckgo.com/?q={q}"
show_stopped = true
show_stats = true           # live CPU / memory on container cards

[docker]
# enabled = false           # do not discover containers at all (default true)
exclude = ["ci-test-*"]     # hide containers by name (globs)
standalone_group = "Standalone"
# logs_url / metrics_url (links to Dozzle / Beszel) are retired: logs and metrics
# are in the app. A file that still has them loads; the values are ignored.

[[groups]]                  # order of [[groups]] = order on the page; others follow A-Z
name = "media"              # a compose project name, or a group set by an override/label
title = "Media"
# icon = "jellyfin"         # accepted and kept; the current pages do not draw it
# columns / layout per group: v1 only, no effect (accepted and kept; not in Settings)
collapsed = true
# hide = true

[containers.grafana]        # key = container name
name = "Grafana"
group = "Dashboards"
icon = "grafana"
url = "http://192.168.1.10:3000"
description = "Metrics dashboards"
order = 1                   # sort weight in the group
size = "wide"               # small | normal | wide: accepted and kept; the current pages do not use it
# hide = true

[[bookmarks]]
name = "Router"
url = "http://192.168.1.1"
group = "Links"             # default "Bookmarks"
icon = "builtin:globe"
description = "Admin page"  # second line; default: the URL's host

[system]                    # host tiles and vitals
# enabled = false           # hide them (Settings › Data collection › Host metrics)
# refresh = "3s"            # while someone is viewing
# disks = [{ path = "/data", label = "/" }]   # paths as seen in the container; this is the default
# net_iface = "eth0"        # default: the interface with the default route
# temp_sensor = "coretemp"  # hwmon sensor name
```

## Container labels

Set on a container (e.g. in its compose file) instead of in the config. A
config override wins over a label.

| Label | Effect |
|---|---|
| `hobnail.hide=true` | do not show it |
| `hobnail.name=Jellyfin` | display name |
| `hobnail.group=Apps` | group (default: compose project) |
| `hobnail.icon=jellyfin` | icon (see below) |
| `hobnail.url=https://jellyfin.lan` | main link (default: first HTTP-looking published port) |

## Icons and theming

`icon = "name.svg"` / `"name.png"` → your file in `data/icons/`.
`icon = "builtin:database"` → built-in glyph (`database mail globe terminal
chart box server bookmark bot storage`). `icon = "beszel"` → a
[dashboard-icons](https://dashboardicons.com) name, served from
`data/icons/di/` once cached. Containers without an icon get one guessed from
their image. Fetching dashboard-icons from the internet is **off** unless you set:

```toml
[icons]
remote = true    # fetch missing dashboard-icons from the CDN once, then serve from data/icons/di/
# cdn = "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons"
# auto = true    # guess icons from image names
```

Theming: every color, size and font is a CSS variable (see `web/src/styles/tokens.css`).
Put overrides in `data/custom.css`; it is loaded last and re-read on every page
load. Example:

```css
:root { --accent: #2f81f7; --r: 4px; --font: "Inter", system-ui, sans-serif; }
```

## Incoming reverse proxy

Set `RH_TRUSTED_PROXIES` to a comma-separated list of exact IPv4 or IPv6
addresses and restart Hobnail. The default is empty. List only proxies you
control. Include the TCP peer IP as Hobnail sees it and any upstream proxy IPs
that should be skipped when walking `X-Forwarded-For`. A shared address such as
a Docker gateway can also represent direct clients. Use a dedicated proxy
address and restrict direct access to the backend.

Hobnail serves HTTP. Configure the trusted proxy to overwrite
`X-Forwarded-Proto` with a single `https` or `http` value based on the
external connection. HTTPS requests then receive a Secure session cookie.
Preserve the external Host and add it to `RH_ALLOWED_HOSTS` if necessary.

For login throttling, the trusted proxy must append the IP of its TCP peer to
`X-Forwarded-For` or replace the header with that IP if it is the edge proxy.
Hobnail walks the list from right to left, skips configured proxy IPs and
uses the first other IP. Use bare IPv4 or IPv6 literals without ports.
A missing list, malformed hop in the trusted part of the chain, or list
with only trusted IPs falls back to the TCP peer.

Connection limits keep slow, silent or oversized requests within the memory
budget and stop a few peers from holding every connection:

- A request line plus headers (cookies included) may total 16 KiB; a larger
  request gets `431 Request Header Fields Too Large`.
- A connection that has not sent a complete request head within 10 s is
  closed, including an idle keep-alive connection.
- A request body must arrive in full within 15 s of its head, or the request
  gets `408 Request Timeout`.
- A response write that makes no progress for 15 s (a client that stopped
  reading) closes the connection; for a refusal or error (status 400 and
  up, a few hundred bytes) the limit is 5 s. Only a signed-in event stream,
  log stream or log download that is being served is exempt; a refused
  request to one of those paths is not.
- At most 48 connections are open at once, event streams included
  (`RH_MAX_CONNECTIONS`, 8 to 4096). Further connections wait in a short
  kernel queue (64) until one closes; past that, the client's TCP stack
  retries the connection after 1 s, then 3 s.
- One peer may hold at most 12 of them (`RH_MAX_CONNECTIONS_PER_PEER`, 0 to
  `RH_MAX_CONNECTIONS`; IPv6 peers count by /64); more get `503` with
  `Retry-After: 1` and are closed. A browser needs one connection per open
  tab for its event stream plus up to six for parallel requests, so 12
  covers a device with two tabs. Addresses in `RH_TRUSTED_PROXIES` are
  exempt, because every client arrives through them. If clients reach
  Hobnail through another shared address that is not a trusted proxy, such
  as Docker's userland proxy for ports published on `127.0.0.1`, Docker
  Desktop, or rootless Docker or Podman, they share that peer's
  connections: raise `RH_MAX_CONNECTIONS_PER_PEER` (up to
  `RH_MAX_CONNECTIONS`) or set it to `0` to turn the per-peer limit off
  and keep only the global cap. Connections over the per-peer limit are
  refused rather than queued, so a single address cannot fill the server
  by waiting.

The defaults keep the whole container under its 20 MiB memory budget even
when every connection is held by a client that sends requests and never
reads the answers. Measured with 25 signed-in clients, a sign-in (Argon2
uses 7 MiB while it runs) and 4 or 8 such addresses, the container's
cgroup `memory.peak` was 15.4 to 16.0 MiB; with 64 connections it was 18.1
to 18.9 MiB. Each connection such a client holds pins up to about 130 KiB
of kernel socket memory.

To serve more connections (many devices, or several users behind one
address that is not a trusted proxy), raise the container's memory limit
with them: allow about 0.2 MiB per connection above 48 on top of the
20 MiB, for example `RH_MAX_CONNECTIONS=128` with a 36 MiB limit. Both settings need a
restart (see [install.md](install.md#environment-variables)).

A proxy that keeps a pool of idle upstream connections reconnects when
Hobnail closes one.

## Outgoing HTTP

```toml
[http]
allow_hosts = ["192.168.1.10", "127.0.0.1", "*.example.com"]   # empty = any host
```

Applies to every request whose URL comes from configuration: custom-API
widgets, HTTP alert checks, notification channels (webhook, Slack, Telegram,
Resend and SMTP), dashboard-icon fetches, and integration tests and refreshes.
It matches hostnames (not URL paths). With a list, only matching hosts can be
contacted; entries are exact host names or IP addresses, or globs with `*` and
`?`.

Each of those requests resolves the host once, checks every resolved address
and connects using those checked addresses. Loopback, link-local, cloud
metadata, multicast, reserved and selected translation addresses are refused;
LAN addresses are allowed. An exact entry (no `*` or `?`) is the operator
override: that host is allowed even when it resolves to a refused address, so
a service on this machine needs, for example, `"127.0.0.1"` or `"localhost"`
listed. Its DNS answers are trusted for that exemption. A glob entry, `*`
included, only lets matching names through; it never exempts a refused
address. To keep every other host reachable while allowing one loopback
service, list both: `allow_hosts = ["*", "127.0.0.1"]`. A blocked request
fails with an error that names the host and `http.allow_hosts`.
Icon fetch failures are logged with that setting and show a letter fallback;
integration errors name the setting without exposing the configured URL.

The update check and the container health check use fixed URLs and skip the
address check; the update check still obeys the host list (see
[Update check](#update-check)). Provider requests stop at redirects and use public
certificate roots by default. The integration editor also supports an explicit
SHA-256 leaf pin. Public provider HTTP requests require the SQLite dashboard
setting **Provider internet access**, which is off by default. See
[Integrations](features/integrations.md).

## Backups

Scheduled backups are off by default. Turn them on in Settings › Data
collection › Backups (which writes this section), or here:

```toml
[backup]
enabled = true              # default false
# interval = "1d"           # time between snapshots, 1m to 30d
# keep = 7                  # snapshots kept, 1 to 365; older ones are deleted
# dir = "backups"           # relative paths are inside the data folder
```

Settings sets `enabled`, `interval` and `keep`; `dir` is set only here.
Back up now and Restore (owner only) work whether or not the schedule is
on.

Each snapshot is a folder `hobnail-YYYYMMDD-HHMMSSZ` (UTC) with
`hobnail.db` and copies of `config.toml` and `custom.css`. Retention deletes
only folders with exactly that name, and only those three files; a folder
with anything else in it is kept. The first snapshot is taken a minute after
start when none exists. A failed snapshot is logged, recorded as a
`backup.failed` event, shown in Needs attention to admins, and tried again
after an hour (or the interval, if shorter). See
[install.md](install.md#backup-and-restore) for restoring.

## Update check

Twice a day, at 00:00 and 12:00 server time (the `TZ` of the container or
service; UTC when unset), Hobnail asks GitHub for its latest release
(`https://api.github.com/repos/Rami-0/hobnail/releases/latest`). When that is
newer than the running version, the owner and admins see it at the foot of
the sidebar, linking to its release notes; Settings › General shows the last
answer and the next check. GitHub sees the server's address and Hobnail's
User-Agent, nothing else. There is no other check, not even at start, so a
newly installed server shows nothing until the next 00:00 or 12:00.

```toml
[updates]
check = false               # default true; Settings › General › Updates writes this
```

With `[http] allow_hosts` set, add `api.github.com` to it, or the check fails
(it is logged as a warning). Upgrading itself is `sh install.sh upgrade`, see
[install.md](install.md#upgrading).

Widgets, notification channels, `[history]` and `[logs]` are configured in
the same file: see [features/widgets.md](features/widgets.md),
[features/notifications.md](features/notifications.md),
[features/history.md](features/history.md) and [features/logs.md](features/logs.md).

`[logs] require_login` is accepted for old files but is a no-op: every log
endpoint requires a session, regardless of that value.
