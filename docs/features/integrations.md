# Integrations

An **integration** is a connection to a service you run or an account you
hold: a provider, a URL and credentials. A **widget** is a tile on a board.
Widgets are added in one place, a board's **Add widget** picker; connections
are managed in one place, **Settings → Integrations** (edit, test, remove).

To show a service on a board, open **Add widget** on the board (or **Edit
board → Add**). Under **Your services** the widgets of connections you
already have add in one click. Under **Connect a service** the catalog lists
the registered providers, services detected on this host first: each card
shows the service's logo on a faint tint of its brand colour, its category
and how many widgets it offers (or "Connected as …" when you already have
one). The logos are built into Hobnail (see [Icons](#icons)), so they show
without internet access. Search the picker by service, category or
description.

Choosing a service opens its connect step: the logo and description, a
**Setup guide** link to the service's own documentation, the connection
fields with a hint on where to find each credential, and only the fields
that apply to the chosen API version (the Pi-hole v5 token appears only for
v5). Beside the form, **Widgets you can add** previews every widget. Give
the instance a name and enter its connection fields. Use **Test connection**
to test from the Hobnail server. The test reports problems with DNS,
connectivity, TLS, credentials, timeout or the response format; correct the
inputs and retry in the same dialog. **Next** follows a test (passing or
not: a service that is down still gets tiles that show its state).

The next step draws each widget with the real renderer from example data
(marked "Example"), with its name, description, default board size (columns
× rows) and a **Recommended** badge on the one most people want; that one
starts switched on. Each selected widget has its own options and refresh
interval. **Add to board** saves the connection (it then appears in
Settings → Integrations) and puts the widgets in the section the picker was
opened for, at once: from a board's read page there is no editor Save to
choose. A connection saved exactly as it was last tested keeps that test as
its check, so its card does not read "Not tested".

Settings → Integrations lists the connections: status, URL, how many widgets
use each, **Edit** (the same connection form, without the widget step),
**Test** and **Remove**. It has no add button and no widget chooser; its
**Add a widget** link opens the Home board's picker. Each placement stores
its own widget options and refresh interval; configure a widget in its
tile's **Customize** panel. Placements share the saved connection. Open
boards with identical fetch options share one cached result, even when
their refresh intervals differ. Create a separate integration for different
URLs or credentials. Remove a widget from a board in its board editor.
Deleting an integration deletes its credentials and widgets and leaves
missing targets in existing layouts.

**Widget-only providers.** Hobnail's own widgets, Clock, Markdown note, Link
list, Weather and RSS / Atom have nothing to connect. They are widgets only:
the picker lists them under **Utilities** (Hobnail's under **This host**),
each tile's values are its own widget options (a weather tile's latitude
and longitude, a feed tile's URL, a list's links, a note's text), and their
internal connection record is never listed under Settings → Integrations, so
nothing offers to Test or Remove Hobnail. A widget that needs a value asks
for it in the picker before it is added. Weather, and a feed at a public
address, need provider internet access; when it is off the picker card says
so and offers the switch in place. The server keeps one internal connection
per widget-only provider (for a feed, one per URL: changing a feed tile's
URL moves the tile to that URL's connection and drops one nothing uses).
Migration 17 copied existing weather locations and feed URLs from their
connections onto every tile, so boards with several "Weather (Open-Meteo)"
connections keep working; new tiles reuse the first.

## Detected on this host

Integrations are API connections: a provider, a URL and credentials. A
Docker container is never an integration by itself; containers stay
plain status tiles. Hobnail does read the container list it already has
and suggests the integrations it recognises, as **Detected on this host**
cards under the board **Add widget** picker's Connect a service
(`GET /api/v1/providers/detected`, unscoped admins and the owner only).
Settings → Integrations says how many it found and links to the picker.

A running container matches a provider by, strongest first:

1. a `hobnail.integration=<provider id>` label (e.g. `radarr`);
2. its image repository, without registry host and tag, containing one of
   the provider's `detect.images` needles (`lscr.io/linuxserver/sonarr` →
   Sonarr, `pihole/pihole` → Pi-hole, `jellyfin/jellyfin` → Jellyfin,
   `ghcr.io/home-assistant/home-assistant` → Home Assistant);
3. its container or compose service name containing a needle
   (`my-sonarr` running a custom image).

The longest needle wins, so `jellyseerr` is not taken for `jellyfin`.
Plain services such as `postgres` or `redis` match nothing. Hobnail's own
container and containers you hid are skipped.

The proposed URL is one the Hobnail server can reach, first usable wins:

1. the published host port of the provider's `detect.port` (or of the
   container's only published TCP port): on the address it is bound to,
   or on the host you opened Hobnail with when it is bound to all
   interfaces. Loopback-only ports are skipped;
2. the container's IP on a Docker network Hobnail's own container is on;
3. `http://<container name>:<port>` on a shared user-defined network.

Every proposal passes the connection policy without being contacted: no
restricted address (loopback, link-local, metadata), and no public address
while provider internet access is off. Names are resolved and checked when
you press **Test connection**. Nothing is contacted, and no credential is
used, until then; detection never saves anything.

**Connect** opens the provider's connect step with the name and URL filled
in and the focus on the API-key field, whose hint says where to find the
key. Test, choose widgets from the gallery and add them to a board as
usual. A suggestion disappears once an integration of that provider points
at it (same URL, the container's name, or one of its published host
ports). **Dismiss** hides a suggestion in this browser.

**Tailscale** runs on the host, not in a container, so it is suggested
when this host is on a tailnet: you opened Hobnail on a Tailscale address
(100.64.0.0/10), a container publishes a port on one, or a host in
`RH_ALLOWED_HOSTS` is a MagicDNS name (`*.ts.net`). The card's note says
it needs an API access token from the Tailscale admin console and
Provider internet access on, since it reads Tailscale's public API.

To add detection to a provider, set `detect: detect(&["needle"], port)` in
its `Provider` (`detect_except(&["needle"], &["not"], port)` rules out
images such as `beszel-agent`).

### Web apps on this host

Every running container with a published TCP port that serves a web UI is
also offered as a branded **link** tile under **Apps** in the board Add
picker (`detected` names the container in `GET /api/v1/boards/<id>/suggestions`).
The URL is for your browser, not the server: the port's binding on the
address you opened Hobnail with, else one bound to all interfaces on that
address, else its other published address. Loopback-only ports are offered
only when you browse from the host itself; otherwise such a container is a
status tile only. A container override `url` wins. The logo is the
container's icon (override, label, or the vendored brand logo of its
image) and the title the override name, the known app (Beszel, Dozzle,
Dockge, Homepage, Mailpit, MinIO, Odoo …) or the compose service, with
the project used for generic service names such as `app`.

Data stores (`postgres`, `mysql`, `mariadb`, `redis`, `mongo` …), ports
that are not HTTP (SMTP, SSH, database ports), Hobnail itself and other
Hobnail images, hidden containers and plumbing such as BuildKit are left
out. Nothing is contacted.

## Accepted limitations

The catalog registers 37 providers: 28 service providers, Generic HTTP,
Reachability, SSL certificate expiry and 6 widget-only providers (Hobnail,
RSS / Atom, Weather, Clock, Link list and Markdown note).
The verification below is dated 2026-12-09; it is not a guarantee for every
service version or deployment.

- **Five providers have not been checked against a real instance.** On
  2026-12-09, every other service provider (23, counting Jellyseerr /
  Overseerr once) was run against the official image of a current release (each section's "Verified against" line, with
  Plex only partly: an unclaimed server). Not run: Tailscale and GitHub
  (cloud services that need an account), Proxmox VE and TrueNAS (operating
  systems, not containers), and WireGuard (wg-easy), which needs the host's
  WireGuard kernel module. Every provider is also tested against fake
  servers built from the sources in its "Verified from" line; "UNVERIFIED"
  lines list what remains open.
- **Reachability uses TCP connect, not ICMP ping.** Ping would need extra
  container privileges; TCP connect reports reachability and connect time.
- **The GitHub releases watcher compares against a version you enter.** It
  does not read running container image tags.
- **TrueNAS 26 is not supported.** It removed the REST API; the provider
  is built from the TrueNAS SCALE 24.10 REST v2.0 API (25.x, where REST is
  deprecated, is unverified).
- **Duplicati shows no per-job result**, because its backup metadata has no
  authoritative per-run result.
- **Nextcloud shows activity counts only**, not an event feed.
- **Credentials are stored in plaintext in SQLite** (unchanged from before
  this release). They are write-only through the API and bound to their
  origin; protect the data volume and its backups.
- **Public services need Provider internet access**, which is off by default;
  public providers also have a ten-minute refresh floor.
- **Embed and extension widgets are not built** and are out of scope for
  this release.

## Icons

Hobnail ships optimised SVG logos for every provider and for common
container images (PostgreSQL, Redis, nginx, Grafana and others), about 94 KB
in all, and serves them from `/api/v1/icons/<name>` with a 30-day cache. They
need no internet access, so they show with the default `[icons] remote =
false`; other dashboard-icons names still need `[icons] remote = true`. A
container without an icon picks a built-in logo from its image name (for
example `pihole/pihole` or `jc21/nginx-proxy-manager`). Each logo sits on a
plate tinted with the brand colour, and single-colour dark logos (GitHub,
Tailscale) invert on dark themes. Widgets of a provider use its colour for
their bars, glyphs, sparklines and the rule under the tile header.

Logos come from [homarr-labs/dashboard-icons](https://github.com/homarr-labs/dashboard-icons)
(Apache License 2.0); brandless providers (Generic HTTP, Link list, Clock,
Markdown note, Reachability, Weather, RSS, SSL expiry) use
[Lucide](https://lucide.dev) glyphs (ISC). Product names and logos are
trademarks of their owners, used for identification only. Sources and
licences are listed in [`src/http/brand/NOTICE.md`](../../src/http/brand/NOTICE.md).

## Generic HTTP

Generic HTTP connection tests and **HTTP status** widgets check the HTTP status.
Any 2xx response succeeds, including 204 and plain-text 200. **JSON values**
requires a JSON response. Enter up to 16 JSON
paths, one per line. Paths can address nested fields (`stats.users`) and array
elements (`items[0].title`). With no saved credential, use `$` for the entire
document or leave the paths blank for a short preview. Connections with a
saved credential require specific paths. A previously configured preview
stays unavailable until you choose specific paths or clear the credential.
Hobnail redacts credentials and session values from provider output before
caching or streaming it.

Existing HTTP integrations keep their IDs, configuration and credentials
through the upgrade. Existing integration links and TOML widgets retain their
layout and settings. Open a saved connection to add a JSON values widget.

## Pi-hole

Enter the service root URL with any reverse-proxy prefix. Leave off the
`/admin` and `/api` suffixes. Select the installed API version:

- **v6** uses an application password or the web password. Prefer an
  application password when the web login uses two-factor authentication.
  Leave the credential blank if Pi-hole has authentication disabled.
  Hobnail obtains a session with `POST /api/auth` and sends its SID in
  `X-FTL-SID`. Saved integrations reuse the session and renew it once if
  rejected. Draft tests attempt to close their temporary session.
- **v5** uses the API token from Pi-hole when authentication is enabled.
  Hobnail calls `GET /admin/api.php` with `summaryRaw` and, when set, the
  encoded `auth` query parameter. The token can appear in Pi-hole or proxy
  access logs that record query strings. Prefer v6, which sends its session
  credential in a header.

The form shows only the credential of the selected version.

Widgets (4x2 / 4x4 grid units by default):

- **DNS activity** (recommended): stat tiles for queries, blocked queries,
  the blocked share and blocking status (green when enabled, amber when
  disabled). On v6 the queries tile carries a 24-hour sparkline: Hobnail
  reads `GET /api/history` (10-minute slots) and sums them into hourly
  points. The graph is optional: a 404 or an oversized response drops only
  the sparkline. v6 also reads `/api/stats/summary` and `/api/dns/blocking`;
  v5 reads all four values from the legacy summary and has no sparkline.
- **Top domains**: the ten most queried domains as ranked rows with their
  query count and a bar relative to the top entry. **Show blocked domains**
  lists the ten most blocked instead.
- **Top blocked domains**: the same list for blocked domains, marked red.
- **Top clients**: the ten clients that sent the most queries, the host
  name as the title and the address as secondary text.

The lists: v6 reads `/api/stats/top_domains` (with
`blocked=true` for blocked domains) and `/api/stats/top_clients`, both
with `count=10` and the session header. v5 reads `topItems=10` (its
`top_queries` or `top_ads` map) or `getQuerySources=10` (`top_sources`,
keyed `hostname|ip`) from `/admin/api.php` with the token. The v5 maps
arrive as JSON objects, so Hobnail ranks them by count, then name. Both
versions return an empty array or 401 without a valid credential, which
Hobnail reports as an authentication failure.

Verified against the public [authentication documentation](https://docs.pi-hole.net/api/auth/),
the upstream [v6 summary, top domains and top clients](https://github.com/pi-hole/FTL/blob/master/src/api/docs/content/specs/stats.yaml)
(paths in [main.yaml](https://github.com/pi-hole/FTL/blob/master/src/api/docs/content/specs/main.yaml))
[blocking](https://github.com/pi-hole/FTL/blob/master/src/api/docs/content/specs/dns.yaml)
and [activity graph](https://github.com/pi-hole/FTL/blob/master/src/api/docs/content/specs/history.yaml)
schema files, and the tagged [v5.21 summary, `topItems` and `getQuerySources`](https://github.com/pi-hole/web/blob/v5.21/api_FTL.php)
(authorization in [api.php](https://github.com/pi-hole/web/blob/v5.21/api.php))
and [token handling](https://github.com/pi-hole/web/blob/v5.21/scripts/pi-hole/php/password.php)
source. The v6 summary schema gives totals without specifying a calendar-day
window, so the widget labels that count **Queries**.

Verified against `pihole/pihole:latest` (Core v6.6, Web v6.6.1, FTL v6.9) on
2026-12-09: the session login, all four widgets, the 145-slot
`/api/history` sparkline and the 401 for a wrong password. v5 (end of life)
was not run against a live instance.
UNVERIFIED: v5 and live reverse-proxy configurations.

## Uptime Kuma

Enter the service URL and the slug from a published status page, such as
`home` from `/status/home`. Use letters, digits and hyphens for the slug.
The status page grants read access without credentials.

Widgets:

- **Monitor status** (recommended, 4x4): one row per monitor with a status
  dot (up, down, pending, maintenance or unknown from the latest
  heartbeat), the state and latest response time, the upstream 24-hour
  uptime as the value and the last 30 heartbeats as status bars. It shows
  up to 24 monitors and the current pinned incident when present.
- **Status summary** (4x2): tiles counting monitors up, down and
  pending/other, and their average 24-hour uptime.

Both read the same two public routes. Kuma 1.23 and 2.0 send the pinned
incident as `incident`; 2.5 sends every pinned, active incident as an
`incidents` list, newest first, and Hobnail shows the newest. Kuma's
public JSON routes supply these together. Its documented Prometheus metrics
expose monitor state and response time, but do not include the status page's
uptime or pinned incident.

The heartbeat route has no size option and returns the last 50 (1.23) or
100 (2.x) beats of every public monitor, which passes 128 KiB at about 20
monitors. Hobnail streams it and keeps only the latest status, ping, the
last 30 statuses and the 24-hour uptime of the monitors it displays. A monitor missing from the response
shows Unknown while the other rows stay current. Only a response over
16 MiB leaves every row at "Heartbeat unavailable".

Verified from:

- [Kuma 1.23.16 status-page router](https://github.com/louislam/uptime-kuma/blob/1.23.16/server/routers/status-page-router.js)
- [Kuma 2.0.2 status-page router](https://github.com/louislam/uptime-kuma/blob/2.0.2/server/routers/status-page-router.js)
- [Status page model](https://github.com/louislam/uptime-kuma/blob/2.0.2/server/model/status_page.js), [heartbeat model](https://github.com/louislam/uptime-kuma/blob/2.0.2/server/model/heartbeat.js) and [incident model](https://github.com/louislam/uptime-kuma/blob/2.0.2/server/model/incident.js)
- [Prometheus setup](https://github.com/louislam/uptime-kuma/wiki/Prometheus-Integration) and [exported metrics](https://github.com/louislam/uptime-kuma/blob/2.0.2/server/prometheus.js)

Verified against `louislam/uptime-kuma:2` (2.5.13, SQLite) on 2026-12-09:
both widgets with HTTP and port monitors that are up and down, and a pinned
incident. Before this check the pinned incident was missing on 2.5, which
renamed the field; fixed, with a test built from the live response.

UNVERIFIED: 1.23 and 2.0 against a live instance, and live proxies.

## Jellyfin

Enter the service URL and a Jellyfin Dashboard API key. Create a dedicated
key in Dashboard → API Keys. Jellyfin grants application keys server-wide
access without per-route scopes. Hobnail uses read endpoints only and sends
the key only in the `Authorization` header using the MediaBrowser scheme.

| Widget | Shows | Source |
|---|---|---|
| **Now playing** (recommended, id `streams`) | Up to ten sessions with a current item: title (`Series · SxxEyy` for episodes), user and device, playback progress from `PlayState.PositionTicks` / `RunTimeTicks`, time left or "Paused". | `GET /Sessions` |
| **Library counts** | Tiles for movies, series, episodes, albums, songs and books, skipping empty kinds. | `GET /Items/Counts` |
| **Latest added** | Ten recently created items: title, type with the episode title or album artist, production year. | `GET /Items?recursive=true&includeItemTypes=Movie,Episode,MusicAlbum,Audio,Book&sortBy=DateCreated&sortOrder=Descending&limit=10` |

The unpaged `/Sessions` response can exceed the size limit, leaving Now
playing unavailable while other widgets refresh. The server-wide `/Items`
query works with an application key alone; `/Items/Latest` needs a user ID.

Verified from:

- [Jellyfin 10.11.10 OpenAPI](https://api.jellyfin.org/openapi/stable/jellyfin-openapi-10.11.10.json) and the [current stable OpenAPI](https://api.jellyfin.org/openapi/jellyfin-openapi-stable.json) (SessionInfoDto `UserName`, `Client`, `DeviceName`, `NowPlayingItem`, `PlayState`; PlayerStateInfo `PositionTicks`, `IsPaused`; BaseItemDto `SeriesName`, `AlbumArtist`, `IndexNumber`, `ParentIndexNumber`, `RunTimeTicks`, `ProductionYear`)
- [Authorization parser and API key lookup](https://github.com/jellyfin/jellyfin/blob/v10.11.10/Jellyfin.Server.Implementations/Security/AuthorizationContext.cs)
- [Sessions](https://github.com/jellyfin/jellyfin/blob/v10.11.10/Jellyfin.Api/Controllers/SessionController.cs), [server-wide item queries](https://github.com/jellyfin/jellyfin/blob/v10.11.10/Jellyfin.Api/Controllers/ItemsController.cs) and [user-specific latest media](https://github.com/jellyfin/jellyfin/blob/v10.11.10/Jellyfin.Api/Controllers/UserLibraryController.cs)

Verified against `jellyfin/jellyfin:latest` (12.4.0) on 2026-12-09: an API
key from the Dashboard, all three widgets with a movie and a music library,
and a playing then paused session.

UNVERIFIED: releases before 10.11 and live proxies.

## qBittorrent

Enter the WebUI URL, username and password. qBittorrent exposes its WebUI
account without separate read-only scopes. Hobnail only logs in and reads
transfer data. Keep the session cookie name at `SID` for a default WebUI:
it matches `SID` (5.0) and the port-qualified `QBT_SID_<port>` that 5.1 and
later set, such as `QBT_SID_8080`. If your WebUI uses another name, enter it. Keep WebUI CSRF protection enabled.
Every request after login carries only the `SID` cookie and the bound
target's `Origin` and `Referer`; the session is renewed once on a 403.

**Torrent activity** (recommended, 4×2) shows tiles for download and upload
rates, the WebUI's active and seeding counts, queued uploads and downloads,
and free space on the default save path. A torrent can appear in more than
one count. Active and seeding counts stream the WebUI's filtered
`torrents/info` lists and count their entries without keeping them. Queued
and free-space figures stream the initial `sync/maindata` snapshot, keeping
only a queued counter and the `server_state.free_space_on_disk` number.
qBittorrent has no queued filter and reports free space only in that
snapshot, which lists every torrent in full (over 128 KiB at about 100
torrents). Each streamed response may carry up to 16 MiB, enough for
roughly 10,000 torrents. A larger list shows Unavailable for that count,
and transfer speeds remain visible. All four requests share the 5-second
provider deadline, so a slow WebUI with a very large library can time out.

**Torrents** (4×4) lists up to ten torrents from
`GET /api/v2/torrents/info?filter=<show>&sort=dlspeed&reverse=true&limit=10`
(sorted by `upspeed` for the seeding filter), fastest first. Choose Active
(default), Downloading, Seeding, Completed or All. Each row shows the name,
a progress bar, a readable state with a dot (green while transferring,
amber when stalled, red for an error or missing files, none when stopped,
queued or checking), the size, the time left while downloading, and the
current download or upload speed. `limit` keeps the response small.

Verified from:

- [WebUI API v2 documentation for qBittorrent 5.0](https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0))
  (`torrents/info` parameters `filter`, `sort`, `reverse`, `limit`; fields
  `name`, `progress`, `dlspeed`, `upspeed`, `eta`, `state`, `size`; the
  state values)
- [5.0.5 login result](https://github.com/qbittorrent/qBittorrent/blob/release-5.0.5/src/webui/api/authcontroller.cpp) and [session cookies, CSRF and expired sessions](https://github.com/qbittorrent/qBittorrent/blob/release-5.0.5/src/webui/webapplication.cpp)
- [Sync snapshot and free space](https://github.com/qbittorrent/qBittorrent/blob/release-5.0.5/src/webui/api/synccontroller.cpp)
- [`torrents/info` filters, `limit` and `offset`](https://github.com/qbittorrent/qBittorrent/blob/master/src/webui/api/torrentscontroller.cpp)
  ([5.0.x](https://github.com/qbittorrent/qBittorrent/blob/v5_0_x/src/webui/api/torrentscontroller.cpp)).
  Released branches reset an `offset` past the end to 0, so paging cannot
  find the end of a list. Hobnail streams the unpaged list for counts.

Verified against `qbittorrentofficial/qbittorrent-nox:latest` (5.3.1) on
2026-12-09: both widgets with seeding, stopped and metadata-only torrents,
and a wrong password. 5.3.1 answers a sign-in with 204 and no body (5.0:
200 `Ok.`), a wrong password with 401 (5.0: 200 `Fails.`), and names the
cookie `QBT_SID_8080`. Before this check Hobnail could not sign in to it;
fixed, with a test built from the live exchange. The live instance also
confirmed the `8640000` unknown ETA and the `stoppedUP` and `forcedMetaDL`
state names.

UNVERIFIED: `stoppedDL` and live proxies.

## Sonarr

Enter the service URL and the API key from Settings → General → Security.
Sonarr's instance API key is required and has no read-only scope. Hobnail
sends it only in `X-Api-Key` and uses only Sonarr API v3 GET routes.

| Widget | Shows | Source |
|---|---|---|
| **Episode calendar** (recommended, id `upcoming`) | A 7-day agenda from the start of today (UTC): series, `SxxEyy · episode title`, air time; downloaded episodes are marked. Up to 20 entries. | `GET api/v3/calendar?start&end&includeSeries=true` |
| **Sonarr overview** | Tiles: queue total, monitored missing episodes, health (OK, or the issue count, red when any issue is an error). | `api/v3/queue/status`, `api/v3/wanted/missing?page=1&pageSize=1&monitored=true`, `api/v3/health` |
| **Download queue** | Up to ten queue rows: series, `SxxEyy · title`, progress from `size`/`sizeleft`, time left while downloading or the queue status; tracked-download warnings and errors colour the dot. | `api/v3/queue?page=1&pageSize=10&includeSeries=true&includeEpisode=true` |
| **Missing episodes** | The ten most recently aired monitored episodes without a file, with the air date. | `api/v3/wanted/missing?…&sortKey=episodes.airDateUtc&sortDirection=descending&includeSeries=true` |

An oversized calendar, queue or missing response marks only that widget
unavailable; an oversized health response leaves the other tiles.

Verified from:

- [Sonarr 4.0.17.2952 API v3 OpenAPI](https://github.com/Sonarr/Sonarr/blob/v4.0.17.2952/src/Sonarr.Api.V3/openapi.json) (QueueResource `size`, `sizeleft`, `timeleft`, `status`, `trackedDownloadStatus`; EpisodeResource; queue and missing parameters)
- [Queue status](https://github.com/Sonarr/Sonarr/blob/v4.0.17.2952/src/Sonarr.Api.V3/Queue/QueueStatusController.cs), [missing episodes](https://github.com/Sonarr/Sonarr/blob/v4.0.17.2952/src/Sonarr.Api.V3/Wanted/MissingController.cs) and [calendar](https://github.com/Sonarr/Sonarr/blob/v4.0.17.2952/src/Sonarr.Api.V3/Calendar/CalendarController.cs)
- [Wanted sort key](https://github.com/Sonarr/Sonarr/blob/v4.0.17.2952/frontend/src/Store/Actions/wantedActions.js) (`episodes.airDateUtc`)

Verified against `lscr.io/linuxserver/sonarr:latest` (4.0.20.3014) on
2026-12-09: all four widgets with a daily and an ended series, and a queue
row from a real qBittorrent download. Sonarr sent `timeleft` as
`hh:mm:ss` (`17:32:52`), shown as "13h 8m left", and leaves it out while
the download is stalled (the row shows the status instead).

UNVERIFIED: the `d.hh:mm:ss` form above one day (a .NET TimeSpan; anything
else falls back to the status), other releases and live proxies.

## Radarr

Enter the service URL and the API key from Settings → General → Security.
Radarr's instance API key is required and has no read-only scope. Hobnail
sends it only in `X-Api-Key` and uses only Radarr API v3 GET routes.

| Widget | Shows | Source |
|---|---|---|
| **Release calendar** (recommended, id `upcoming`) | A 7-day agenda of monitored movies, at the first cinema, digital or physical release inside the window, with the release kind and year; downloaded movies are marked. | `GET api/v3/calendar?start&end` |
| **Radarr overview** | Tiles: queue total, monitored missing movies, health. | `api/v3/queue/status`, `api/v3/wanted/missing?page=1&pageSize=1&monitored=true`, `api/v3/health` |
| **Download queue** | Up to ten queue rows: movie, year, progress, time left or status, tracked-download problems. | `api/v3/queue?page=1&pageSize=10&includeMovie=true` |
| **Missing movies** | Ten monitored movies without a file, by sort title, with year and release status. | `api/v3/wanted/missing?…&sortKey=movieMetadata.sortTitle&sortDirection=ascending` |

Verified from:

- [Radarr API v3 OpenAPI (develop)](https://github.com/Radarr/Radarr/blob/develop/src/Radarr.Api.V3/openapi.json) (QueueResource, MovieResource `inCinemas`, `digitalRelease`, `physicalRelease`, `hasFile`, `includeMovie`)
- [Radarr API v3 OpenAPI at 25a2124](https://github.com/Radarr/Radarr/blob/25a2124d7d5bb10aae6b89726577303f4bd60f75/src/Radarr.Api.V3/openapi.json), [queue status](https://github.com/Radarr/Radarr/blob/25a2124d7d5bb10aae6b89726577303f4bd60f75/src/Radarr.Api.V3/Queue/QueueStatusController.cs), [missing movies](https://github.com/Radarr/Radarr/blob/25a2124d7d5bb10aae6b89726577303f4bd60f75/src/Radarr.Api.V3/Wanted/MissingController.cs), [calendar](https://github.com/Radarr/Radarr/blob/25a2124d7d5bb10aae6b89726577303f4bd60f75/src/Radarr.Api.V3/Calendar/CalendarController.cs) and [release-window query](https://github.com/Radarr/Radarr/blob/25a2124d7d5bb10aae6b89726577303f4bd60f75/src/NzbDrone.Core/Movies/MovieRepository.cs)
- [Wanted sort key](https://github.com/Radarr/Radarr/blob/develop/frontend/src/Store/Actions/wantedActions.js) (`movieMetadata.sortTitle`)

Verified against `lscr.io/linuxserver/radarr:latest` (7.0.3.10918) on
2026-12-09: all four widgets with announced, in-cinemas and released
movies, and a queue row from a real qBittorrent download. The live API
serialises the status values as `announced`, `inCinemas` and `released`,
and `timeleft` as `hh:mm:ss`.

UNVERIFIED: the `tba` status, the `d.hh:mm:ss` form above one day, other
releases and live proxies.

## Prowlarr

Enter the service URL and the API key from Settings → General → Security.
Prowlarr's instance API key is required and has no read-only scope.
Hobnail sends it only in `X-Api-Key` and uses only Prowlarr API v1 GET
routes.

| Widget | Shows | Source |
|---|---|---|
| **Indexer activity** (recommended, id `indexers`) | Tiles: temporarily blocked indexers, and queries, grabs and failed grabs over the last seven days. | `GET api/v1/indexerstatus`, `api/v1/indexerstats?startDate&endDate` |
| **Indexer status** | The ten busiest indexers this week, blocked ones first with their unblock time, then grabs and average response time (or failed queries), coloured down / warn / up. | the same two routes |

The status endpoint reports temporary blocks due to upstream failures. The
grab count includes failed grabs. The large `/api/v1/indexer` list is not
read; indexers without statistics in the window are not listed.

Verified from:

- [Prowlarr API v1 OpenAPI](https://github.com/Prowlarr/Prowlarr/blob/46c468c443ff3ebb86fc99347d3a15885d41d1e1/src/Prowlarr.Api.V1/openapi.json) and [develop](https://github.com/Prowlarr/Prowlarr/blob/develop/src/Prowlarr.Api.V1/openapi.json) (IndexerStatistics `numberOfQueries`, `numberOfGrabs`, `numberOfFailedQueries`, `numberOfFailedGrabs`, `averageResponseTime`)
- [Indexer status](https://github.com/Prowlarr/Prowlarr/blob/46c468c443ff3ebb86fc99347d3a15885d41d1e1/src/Prowlarr.Api.V1/Indexers/IndexerStatusController.cs) and [blocked-provider filter](https://github.com/Prowlarr/Prowlarr/blob/46c468c443ff3ebb86fc99347d3a15885d41d1e1/src/NzbDrone.Core/ThingiProvider/Status/ProviderStatusServiceBase.cs)
- [Indexer stats](https://github.com/Prowlarr/Prowlarr/blob/46c468c443ff3ebb86fc99347d3a15885d41d1e1/src/Prowlarr.Api.V1/Indexers/IndexerStatsController.cs) and [grab aggregation](https://github.com/Prowlarr/Prowlarr/blob/46c468c443ff3ebb86fc99347d3a15885d41d1e1/src/NzbDrone.Core/IndexerStats/IndexerStatisticsService.cs)

Verified against `lscr.io/linuxserver/prowlarr:latest` (3.1.0.5799) on
2026-12-09: both widgets with two Torznab indexers that answered searches
and were then temporarily blocked after failures ("Blocked until …").
`averageResponseTime` read 30–33 for a local indexer answering in about
30 ms, so it is milliseconds.

UNVERIFIED: grab counts (no grab succeeded without a download client) and
live proxies.

## Jellyseerr / Overseerr

Enter the Jellyseerr or Overseerr service URL and the instance API key
from Settings → General. Both use API v1 and accept the key in
`X-Api-Key`. The shared key acts as the original administrator and has
no read-only scope. Hobnail sends it only in that header.

| Widget | Shows | Source |
|---|---|---|
| **Media requests** (recommended, id `requests`) | Tiles: pending (a warning while anything waits), approved, processing and available requests. | `GET api/v1/request/count` |
| **Reported issues** | Tiles: open and closed issues, and all issues by type (video, audio, subtitles, other). | `GET api/v1/issue/count` |

A recent-requests list is not offered: request objects carry only TMDB ids,
and resolving each title would take a large details request per row.

Verified from:

- [Jellyseerr 2.7.3 OpenAPI](https://github.com/Fallenbagel/jellyseerr/blob/v2.7.3/jellyseerr-api.yml), [request counts](https://github.com/Fallenbagel/jellyseerr/blob/v2.7.3/server/routes/request.ts) and [key authentication](https://github.com/Fallenbagel/jellyseerr/blob/v2.7.3/server/middleware/auth.ts)
- [Jellyseerr develop API spec](https://github.com/Fallenbagel/jellyseerr/blob/develop/seerr-api.yml) (`/request/count` fields including `processing`, `available`; `/issue/count` `open`, `closed`, `video`, `audio`, `subtitles`, `others`; MediaRequest without a title)
- [Overseerr 1.35.0 OpenAPI](https://github.com/sct/overseerr/blob/v1.35.0/overseerr-api.yml), [request counts](https://github.com/sct/overseerr/blob/v1.35.0/server/routes/request.ts) and [key authentication](https://github.com/sct/overseerr/blob/v1.35.0/server/middleware/auth.ts)

Verified against `ghcr.io/seerr-team/seerr:v3.5.2` (Seerr, the successor
of Jellyseerr, whose image is now marked deprecated) and
`sctx/overseerr:1.35.0` on 2026-12-09: both widgets with pending, approved
and processing requests and an open audio issue, and a wrong key. The
administrator was inserted directly into each test database, because both
need a Plex or Jellyfin sign-in to finish setup.

UNVERIFIED: `/issue/count` on Overseerr releases before issues existed
(they answer 404, shown as a status error), and live proxies.

## AdGuard Home

Enter the Web UI URL and an AdGuard Home account username and password
(the web interface login from `AdGuardHome.yaml` → `users`). The control
API uses HTTP Basic authentication and has no read-only account scope.

Widgets (all read `GET /control/stats/config` and, when statistics are on,
`GET /control/stats`, whose one response carries the counters, the
per-time-unit series and the top lists):

- **DNS protection** (recommended, 4x2): stat tiles for queries over the
  configured statistics interval with a sparkline from `dns_queries`,
  filtering-rule blocks, their share of all queries (undefined with zero
  queries), the average processing time (`avg_processing_time`, seconds,
  shown in ms) and the protection setting from `GET /control/status`.
  With statistics off it shows "Statistics: Off" and protection only.
- **Top queried domains**, **Top blocked domains**, **Top clients** (4x4):
  the first ten entries of `top_queried_domains`, `top_blocked_domains` and
  `top_clients` as ranked rows with counts and bars relative to the top
  entry. With statistics off they say so.

Verified from:

- [Upstream OpenAPI for v0.107.73](https://github.com/AdguardTeam/AdGuardHome/blob/v0.107.73/openapi/openapi.yaml)
  (`Stats`, `TopArrayEntry` one-key objects, `GetStatsConfigResponse`)

Verified against `adguard/adguardhome:v1.0.2` on 2026-12-09: all four
widgets with statistics on, and the "Statistics: Off" tiles and top-list
message after turning statistics off. v1.0.2 still sends each top-list entry
as a one-key object (`{"example.com":3}`), which Hobnail reads by its first key.

UNVERIFIED: releases before v0.107.73 and live reverse proxies.

## Technitium DNS

Enter the web console URL and an API token created for a user with
Dashboard View, Zones View and View on each zone you want counted. Hobnail sends the token in the form
body of each read request.

The connection test verifies zone list access. Dashboard View permission
is checked when the widget refreshes.

Widgets (all read `POST /api/dashboard/stats/get`, the last hour by
default):

- **DNS activity** (recommended, 4x2): stat tiles for queries in the last
  hour with a per-minute sparkline (the "Total" dataset of
  `mainChartData`), blocked and cached answers, clients, and the total
  number of zones visible to that user (`POST /api/zones/list`, one zone
  per page, total only).
- **Top domains**, **Top blocked domains** (4x4): `topDomains` and
  `topBlockedDomains` as ranked rows with hit counts and bars.
- **Top clients** (4x4): `topClients` with the host name as the title and
  the address as secondary text.

Verified against `technitium/dns-server:15.6.2` on 2026-12-09: the token
connection test, all four widgets (the "Total" dataset gives the 60
per-minute points), a blocked domain and a zone count.

Verified from:

- [Upstream v14.3.0 API reference](https://github.com/TechnitiumSoftware/DnsServer/blob/v14.3.0/APIDOCS.md) ("Get Stats", "List Zones")

UNVERIFIED: releases before v14.3, cluster aggregation and live reverse proxies.

## Tailscale

Enable Provider internet access in Settings → Integrations (or from the
picker card that needs it). Leave the API
URL at https://api.tailscale.com and enter your tailnet (or `-` for the
token’s tailnet) and an API access token. A device-read Bearer token with
`devices:core:read` is sufficient. Replace the token when it expires.
Hobnail sends it only to the origin it was saved for.

Widgets (each reads the API v2 device list once and refreshes at
intervals of ten minutes or longer):

- **Tailnet devices** (recommended, 4x4): up to twelve devices, online
  first, each with an online/offline dot, its first Tailscale address and
  operating system, and "Online" or a relative last-seen time.
- **Tailnet summary** (4x2): tiles for devices online and offline, keys
  expiring within 30 days and clients with an update available.
- **Expiring device keys** (4x3): up to ten device keys expiring in the
  next 30 days, earliest first, with "in N days" (red within a week).

Verified from:

- [Upstream authentication reference](https://tailscale.com/docs/reference/tailscale-api)
- [Upstream device-read scope](https://tailscale.com/docs/reference/trust-credentials)
- [Upstream device list client](https://github.com/tailscale/tailscale-client-go-v2/blob/f9e92a86ee85097dbabd255384403cb32b94f7c0/devices.go)
- [Upstream OpenAPI](https://api.tailscale.com/api/v2?outputOpenapiSchema=true) (`Device`: `addresses`, `os`, `updateAvailable`, `connectedToControl`, `lastSeen`)

UNVERIFIED: OAuth token renewal, live responses and large tailnets. Use the default `-` for account aliases containing `@`.

## WireGuard (wg-easy)

Enter the wg-easy Web UI URL and password. For v15 also enter the username
of the account whose peers you want to see. A regular v15 user can see
their assigned peers. An administrator can see all peers. v14 exposes the
shared Web UI password and has no narrower scope.

Hobnail exchanges credentials for a session cookie. It uses the v14
password-only login with `connect.sid`, or the v15 username/password login
with `wg-easy`, then reads `GET /api/wireguard/client` (v14) or
`GET /api/client` (v15).

Widgets:

- **WireGuard peers** (recommended, 4x4): up to ten peers, connected ones
  first. A peer counts as connected when its latest handshake is under
  three minutes old (WireGuard renews sessions every two minutes under
  traffic). Each row shows the relative handshake time, received and sent
  bytes, and "Disabled" for switched-off peers.
- **WireGuard summary** (4x2): tiles for peers, connected peers and total
  data received and sent.

Verified from:

- [Upstream v14 session routes](https://github.com/wg-easy/wg-easy/blob/v14/src/lib/Server.js)
- [Upstream v14 peer metrics](https://github.com/wg-easy/wg-easy/blob/v14/src/lib/WireGuard.js) (`enabled`, `latestHandshakeAt`, `transferRx`, `transferTx`)
- [Upstream v15.1.0 session and client routes](https://github.com/wg-easy/wg-easy/tree/v15.1.0/src/server/api)
- [Upstream v15.1.0 cookie and peer metrics](https://github.com/wg-easy/wg-easy/tree/v15.1.0/src/server/utils) (`clientStatus.ts` merges handshake and transfer into each client)

UNVERIFIED: v14 without a password, v15 accounts with two-factor authentication, other releases and live instances; that v15 clients carry `enabled` (read as enabled when absent).

## Nginx Proxy Manager

Enter the admin UI URL, account email and password. A regular user with
View on Proxy Hosts and SSL Certificates is sufficient for the records
visible to that account. Hobnail exchanges the credentials for a Bearer
token and verifies it using the account endpoint.

The test signs in and reads the account profile. Access to the proxy host
and certificate lists is checked when the widget refreshes.

**Proxy hosts and certificates** counts visible proxy hosts and certificates
and lists up to ten certificate expiration dates. The two lists have no
documented page controls in v2.12.3. An oversized list shows Unavailable
for its own data while the other list remains usable.

Verified from:

- [Upstream v2.12.3 endpoint schemas](https://github.com/NginxProxyManager/nginx-proxy-manager/tree/v2.12.3/backend/schema/paths)
- [Upstream v2.12.3 token exchange](https://github.com/NginxProxyManager/nginx-proxy-manager/blob/v2.12.3/backend/internal/token.js)
- [Upstream v2.12.3 list permissions](https://github.com/NginxProxyManager/nginx-proxy-manager/tree/v2.12.3/backend/lib/access)

Verified against `jc21/nginx-proxy-manager:latest` (2.17.1, SQLite) on
2026-12-09, as the administrator and as a regular user with View on proxy
hosts and certificates: the token exchange, the counts and a custom
certificate's expiry. NPM answers a wrong email or password with 400
`error.invalid-auth`, which Hobnail reported as a non-success status before
this check; fixed, with a test built from the live response.

UNVERIFIED: Let's Encrypt certificates, accounts with two-factor
authentication, MySQL/MariaDB display formats and live reverse proxies.

## Glances

Enter the Glances web server URL. If authentication is enabled, enter both
the username and password for HTTP Basic authentication; they are sent only
in the `Authorization` header. Glances does not expose a plugin-specific
account scope. Hobnail uses the REST API v4, then v5, then v3, whichever
answers the CPU route (`/api/<version>/cpu`, also the connection test);
Glances 5 serves only `/api/5`.

- **Host resources** (recommended, 4×3): meters for CPU, memory and swap
  (when the host has swap) and the three fullest filesystems, with
  used-of-total detail (`cpu`, `mem`, `memswap`, `fs/top/10`).
- **CPU, memory and load** (4×2): tiles for CPU and memory use with a
  sparkline of their last 24 history points, and the 1, 5 and 15-minute
  load averages with the core count, amber when the 5-minute load exceeds
  it (`cpu`, `mem`, `load`, `cpu/total/history/24`,
  `mem/percent/history/24`; on v5 `cpu/history?nb=24&field=total` and
  `mem/history?nb=24&field=percent`). A server that keeps no history, or
  refuses the history request, shows the tiles without a trend line.
  Glances 4.5 keeps no CPU `total` history, so its CPU tile has no trend
  line; v5 does.
- **Top processes** (4×4): the ten busiest processes with PID, user, CPU
  and memory share (`processlist/top/10`).
- **Sensors** (4×3): up to ten temperature, fan and battery readings with
  units, and a dot from Glances' own warning and critical thresholds when
  it reports them (`sensors/top/10`).

Missing optional plugins (404, or v4's "Unknown plugin" 400) and oversized
responses show as Unavailable or are left out.

Verified from:

- [Upstream v4.3.3 REST API](https://github.com/nicolargo/glances/blob/v4.3.3/docs/api.rst)
  (shapes of `fs`, `load`, `memswap`, `processlist`, `sensors`; `/top/<n>`;
  `/<plugin>/<field>/history/<n>`)
- [Upstream v4 REST API](https://glances.readthedocs.io/en/latest/api/restful.html)
- [Upstream v3.4.0 REST API](https://glances.readthedocs.io/en/v3.4.0/api.html)

Verified against `nicolargo/glances:latest` (5.0.0) and
`nicolargo/glances:4.5.10` on 2026-12-09: all four widgets, with
temperature and battery sensors. Before this check Hobnail could not
connect to Glances 5 (it has no `/api/4` and moved history to
`/<plugin>/history?nb&field`), and the v4.5 memory trend was missing (4.5
sends a field's history as a bare list); both fixed, with tests built
from the live responses. The v5 plugin shapes match v4 apart from added
`_levels` keys.

UNVERIFIED: Basic authentication against a live server, v3, platform-specific
plugins and live reverse proxies; that the process list arrives busiest
first (Hobnail sorts the ten it receives by CPU); sensor unit codes other
than `C`, `%` and `R`.

## Beszel

Enter the Beszel hub URL (port 8090 by default) and the email and password
of a Beszel user; a read-only user sees the systems shared with it.
Hobnail exchanges them for a PocketBase auth token
(`POST /api/collections/users/auth-with-password` with `identity` and
`password`), sends the token as the bare `Authorization` value PocketBase
documents, and signs in again once when it is rejected. A wrong email or
password (PocketBase answers 400) reads as an authentication failure. The
connection test signs in and lists the systems. The hub is detected from
the `henrygd/beszel` image; the agent image is not a hub and is skipped.

Widgets read `GET /api/collections/systems/records` (up to 50 systems,
sorted by name, only `name`, `status` and `info`):

- **Systems** (recommended, 4x3): up to twelve systems with a status dot
  (up, down, paused or pending), "CPU · RAM · Disk" percentages, uptime,
  and a bar for the fullest of the three.
- **System resources** (4x3): CPU (with cores, or threads from agents
  that no longer report cores in `info`), memory and disk meters for
  up to four systems that are up; one system's rows are just CPU, Memory
  and Disk.
- **Fleet summary** (4x2): systems up, down and paused, and the average CPU
  of those up.
- **Machine** (4x5): one system, named exactly as Beszel shows it, with its
  uptime beside the name. Each row has a switch in the tile's settings. CPU,
  memory, disk (with used and total size), network speed, disk activity,
  temperature, load and GPU are on by default; swap and battery are off. A row
  whose value Beszel does not report stays hidden. Windows has no load average
  of its own. Beszel estimates one there, which can stay at zero, so Load can be
  switched off. The "Extra disks" switch, on by default, adds a row for each
  other disk Beszel reports (`efs`, such as a second drive), sorted by name, at
  most six with a note of how many more; a long name is cut with an ellipsis.
  The Disk row and the Disk I/O tile are the root disk only, as Beszel's `dio`,
  `dr` and `dw` are. Network and disk activity are tiles beside temperature and
  load, with one direction on each line. A GPU row shows usage, plus memory and
  power when Beszel has them. Up to four GPUs are shown, lowest id first, with a
  note of how many more there are. A system that is down, paused or pending
  shows only its state. The widget searches up to 1,000 systems and reads the
  chosen one's newest `1m` record from
  `GET /api/collections/system_stats/records`, asking only for the fields its
  rows need.

Verified from:

- [PocketBase records API](https://pocketbase.io/docs/api-records/) (auth with password, list records, `Authorization: TOKEN`)
- [Beszel `system.Info`](https://github.com/henrygd/beszel/blob/main/internal/entities/system/system.go) (`u`, `cpu`, `mp`, `dp`, `c`)
- [Beszel hub system records](https://github.com/henrygd/beszel/blob/main/internal/hub/systems/system.go) (`status`, `info`, `name`)
- [Beszel `system.Stats`](https://github.com/henrygd/beszel/blob/v0.21.2/internal/entities/system/system.go) (`g`, `swap`, `s`, `su`, `bat`, `efs`)
- [Beszel GPU charts](https://github.com/henrygd/beszel/blob/v0.21.2/internal/site/src/components/routes/system/charts/gpu-charts.tsx) (GPU memory units)

Verified against `henrygd/beszel:latest` and `henrygd/beszel-agent:latest`
(0.21.1) on 2026-12-09: all three widgets with an agent that is up, an
unreachable system (down) and a paused one, and a wrong password. 0.21.1
moved cores (`c`) out of `info` to a separate details record and keeps
threads (`t`), so the CPU meter now says "of 4 threads"; before this check
it showed no count. Fixed, with a test built from the live record.

UNVERIFIED: hub releases before 0.18, users with multi-factor
authentication or OAuth-only sign-in, and API tokens (tokens expire, so
Hobnail signs in with the password instead).

## Plex

Enter your Plex Media Server URL and a Plex access token for that server
(in Plex Web: an item's ⋯ menu → Get Info → View XML, then the
`X-Plex-Token` value in the address). An owner token is needed for full
session visibility. Hobnail sends the token only in `X-Plex-Token` and
requests JSON.

| Widget | Shows | Source |
|---|---|---|
| **Now playing** (recommended, id `streams`) | Up to ten sessions: title (`Show · SxxEyy`, `Artist · Track`), user and player, progress from `viewOffset` / `duration`, time left, or Paused / Buffering. | `GET /status/sessions` |
| **Library counts** | A tile per library (up to six) with its item count and a glyph for its type (movie, show, artist, photo), from first-page count metadata. | `GET /library/sections`, `GET /library/sections/<key>/all` (page size 1) |
| **Recently added** | Ten items: title, the episode title, album artist or library, and the year. | `GET /library/recentlyAdded` (page size 10) |

An oversized response leaves independent data available and marks the
affected widget or count unavailable.

Verified from:

- [Upstream Media Server API reference](https://developer.plex.tv/pms/) (session and recently-added response samples: `grandparentTitle`, `parentIndex`, `index`, `duration`, `viewOffset`, `User.title`, `Player.title`/`product`/`state`, `librarySectionTitle`, `year`; library section `type`)
- [Upstream Media Server diagnostic trace for the global recently-added route](https://forums.plex.tv/t/library-scan-not-recognizing-video-files-after-update/898898)

Verified against `plexinc/pms-docker:latest` (1.43.6.11212) on 2026-12-09,
partly: the server was not claimed (claiming needs a plex.tv account), so
it was reached from an allowed network where Plex ignores the token. All
three widgets worked with a movie library and a client session reported
playing, then paused. Plex applies the allowed-network bypass only to IP
addresses: by host name the same request got 401.

UNVERIFIED: real owner and shared-user tokens and their privileges;
`Player.state` values other than playing, paused and buffering (shown as
playing); the pagination of the global recently-added route.

## Immich

Enter your Immich server URL and an API key from an administrator account
(Account Settings → API Keys). Grant only `server.statistics`,
`server.storage` and `job.read`. Hobnail sends the key only in the
`x-api-key` header.

The connection test verifies storage access. Library statistics and job
permissions are checked when a widget refreshes.

| Widget | Shows | Source |
|---|---|---|
| **Immich overview** (recommended) | Tiles: photos, videos, disk used "of" the disk size, and job activity (active, else waiting, else idle) with failed jobs as a warning. | `GET /api/server/storage`, `/api/server/statistics`, `/api/jobs` |
| **Storage by user** | A meter for the server disk, then up to eight users by library size: against their quota when one is set, otherwise their share of all media. | `/api/server/storage`, `/api/server/statistics` (`usage`, `usageByUser`) |
| **Background jobs** | The ten busiest job queues with active, waiting and failed counts; failures mark the row. | `/api/jobs` |

If a response exceeds the cap, the other endpoints can still supply their
data. A server that answers 404 for the deprecated `/api/jobs` route shows
the overview's jobs tile as unavailable and the jobs widget as "no job
queue route".

Verified from:

- [Upstream v2.5.6 OpenAPI schemas and permissions](https://github.com/immich-app/immich/blob/v2.5.6/open-api/immich-openapi-specs.json)
- [Upstream main OpenAPI (3.4.0-rc.0)](https://github.com/immich-app/immich/blob/main/open-api/immich-openapi-specs.json) (ServerStatsResponseDto `usage`, `usageByUser`; UsageByUserDto `userName`, `usage`, `quotaSizeInBytes`; QueueStatisticsDto `active`, `waiting`, `failed`)

Verified against `ghcr.io/immich-app/immich-server:v3.4.2` (machine learning
off) on 2026-12-09 with a key limited to `server.statistics`,
`server.storage` and `job.read`: all three widgets with one uploaded
photo. v3.4.2 still serves the deprecated `GET /api/jobs` (it also has
`/api/queues`).

UNVERIFIED: a release that removes `GET /api/jobs`, live reverse proxies,
and per-user quotas; queue names are shown by splitting their camelCase
keys.

## Transmission

Enter the Web UI origin, including any reverse-proxy prefix before
`/transmission/rpc`. Supply the RPC username and password if the daemon
uses HTTP Basic authentication; they are sent only in the `Authorization`
header. The RPC credential has no read-only scope. Hobnail sends the real
RPC on a cold connection and retries once with the session ID supplied by
an HTTP 409 response (`X-Transmission-Session-Id`).

- **Torrent activity** (recommended, 4×2): tiles for global download and
  upload speed and the active, paused and total torrent counts from
  `session-stats` (paused and total are left out if the daemon omits them).
- **Torrents** (4×4): `torrent-get` with the fields `name`, `status`,
  `percentDone`, `rateDownload`, `rateUpload`, `eta`, `totalSize` and
  `error`, for the `recently-active` subset (default; torrents that just
  stopped are dropped) or for all torrents. The ten fastest show as rows
  with a progress bar, state (green while downloading or seeding, red on a
  torrent error), size, time left while downloading, and the current
  speed. A list over the response cap shows "Torrent list too large".

Verified from:

- [Upstream 4.0.6 RPC specification](https://github.com/transmission/transmission/blob/4.0.6/docs/rpc-spec.md)
  (torrent fields, the status 0–6 table, `recently-active`,
  `pausedTorrentCount` and `torrentCount`)
- [Upstream 4.0.6 statistics and torrent selection implementation](https://github.com/transmission/transmission/blob/4.0.6/libtransmission/rpcimpl.cc)

Verified against `lscr.io/linuxserver/transmission:latest` (transmission-daemon
4.1.4) on 2026-12-09: the 409 session handshake with Basic credentials, both
widgets and both filters, with a seeding torrent and a metadata-only magnet.
4.1.4 still serves the legacy RPC Hobnail uses.

UNVERIFIED: Nonstandard RPC path suffixes, releases that remove legacy RPC
and live reverse proxies; the raw `eta` values -1 (not available) and -2
(unknown), which the live magnet showed as no time left.

## SABnzbd

Enter the SABnzbd Web UI URL and the full API Key from Config → General.
The NZB Key lacks queue access. Hobnail uses only the queue and history
read calls and sends the key in the form body (`apikey`), never in a header
or the URL.

- **Download queue** (recommended, 4×2): tiles for download speed (green
  while downloading, amber with "Paused" when the queue is paused), the
  total number of queued jobs, data left with the estimated time left, and
  free space on the incomplete-download drive. It requests only one queue
  entry and reads the summary (`mode=queue&limit=1`).
- **Queued jobs** (4×4): the next ten jobs with a progress bar, state,
  category, size and time left (`mode=queue&limit=10`).
- **Recent history** (4×4): the last ten finished jobs with state (green
  when completed, red with the failure message when failed, amber while
  post-processing), category and size (`mode=history&limit=10`).

A wrong or missing key is reported as an authentication failure, whether
SABnzbd answers 403 with a plain message (4.5.x) or a JSON
`{"status":false,"error":"API Key Incorrect"}` report. Any other JSON
error report is an unexpected response.

SABnzbd checks the host name in the URL against Config → Special →
`host_whitelist` before it reads the key. If you enter a host name (such
as a Compose service name) that is not listed there, it answers 403
"Hostname verification failed" and Hobnail reports a non-success status:
add the name to `host_whitelist`, or use the IP address.

Verified from:

- [Upstream queue API reference](https://sabnzbd.org/wiki/advanced/api)
- [JSON error reports (`report`)](https://github.com/sabnzbd/sabnzbd/blob/develop/sabnzbd/api.py)
- [Upstream v4.5.5 queue response, slot fields and units](https://github.com/sabnzbd/sabnzbd/blob/4.5.5/sabnzbd/api.py)
- [Upstream v4.5.5 history fields](https://github.com/sabnzbd/sabnzbd/blob/4.5.5/sabnzbd/database.py)
- [Upstream v4.5.5 API key validation](https://github.com/sabnzbd/sabnzbd/blob/4.5.5/sabnzbd/interface.py)

Verified against `lscr.io/linuxserver/sabnzbd:latest` (5.1.3) on 2026-12-09:
the queue tiles running and paused, the queued-jobs list, an empty
history, 403 `API Key Incorrect` for a wrong key and for the NZB key, and
the host-name check above (reported as an authentication failure before
this check; fixed, with a test built from the live response).

UNVERIFIED: history rows for completed and failed jobs (no news server was
available), the full set of post-processing status strings (shown as in
progress) and live reverse proxies.

## Home Assistant

Enter the Home Assistant URL and a long-lived access token from your profile
(Profile → Security → Long-lived access tokens). Use an account that can read
the selected entities. The connection test checks `GET /api/` with the token
in the Bearer header.

Both widgets take up to 16 distinct entity IDs such as `sensor.temperature`,
one per line, and read each with `GET /api/states/<entity_id>`. Missing and
oversized entities appear as unavailable while other readings remain
visible; a state answering for a different entity is refused.

- **Entity states** (recommended, 4x2): one tile per entity, named by its
  `friendly_name` (else the ID), with the state and any unit of measurement,
  a glyph from the entity domain (lock, media player, person, camera ...)
  and a highlight when on or unavailable.
- **Entity list** (4x4): the same entities as rows with on/off dots, the
  entity ID as secondary text, led by the on / off / unavailable counts.

Verified from: [Home Assistant REST API](https://contributors.home-assistant.io/core/internals/rest-api/),
[developer REST API reference](https://developers.home-assistant.io/docs/api/rest/)
and [Core 2025.11.0 API source](https://github.com/home-assistant/core/blob/2025.11.0/homeassistant/components/api/__init__.py).

Verified against `ghcr.io/home-assistant/home-assistant:stable` (2026.12.1)
on 2026-12-09 with an owner access token (the same Bearer token type as a
long-lived one): both widgets with on, off, unit-bearing, locked,
unavailable and unknown entities and a missing entity ID, and a wrong
token (401).

UNVERIFIED: non-owner users and the permissions of custom authentication
providers.

## Nextcloud

Enter the Nextcloud URL, an administrator’s username and an app password.
Enable Nextcloud’s Monitoring app (`serverinfo`). Hobnail uses HTTP Basic
auth and the OCS request header on the OCS v2 serverinfo endpoint.

**Storage and activity** shows free space as reported by Nextcloud, total
users, active users in the last 5 minutes, hour and day, and total shares.
The serverinfo response has no equivalent aggregate used-space field and
provides activity counts in place of an event feed.

Verified from: [serverinfo API and example](https://github.com/nextcloud/serverinfo)
and the [Nextcloud 32 controller](https://github.com/nextcloud/serverinfo/blob/672a40b96e9a502122e6217fcd326b72b559d651/lib/Controller/ApiController.php).

Verified against `nextcloud:latest` (35.0.3, serverinfo 7.0.0, SQLite) on
2026-12-09 with an administrator app password: free space, users, the three
activity windows and a public share; a regular user and a wrong password
are refused (401). The Users figure is serverinfo's `num_users`, which
counts only accounts that have signed in at least once (an account created
with `occ` appeared after its first sign-in).

UNVERIFIED: other Nextcloud generations and storage backends, quota-derived
used space and the separate Activity app.

## Syncthing

Enter the GUI URL and the API Key from Settings → GUI. The key has Syncthing
GUI API access. Hobnail sends it only in `X-API-Key` and checks
`GET /rest/system/status`.

- **Synchronization** (recommended, 4×2): tiles for online peer devices
  and folders in sync (green when all, amber when some, red when none). It
  checks the first ten configured folders in ID order and notes how many
  are configured when there are more. A folder is locally in sync when
  idle with no pending changes or errors; paused folders count as checked
  but not in sync. It keeps the device count if the folder list is
  oversized, and the folder count if the device list is oversized
  (`/rest/system/connections`, `/rest/config/folders`,
  `/rest/db/status?folder=<id>`).
- **Folders** (4×4): the first ten folders with their state as a dot
  (in sync green; changes pending or working amber; error red; paused or
  unavailable plain), file count, a completion bar from `globalBytes` and
  `needBytes`, and the data left or the folder size.
- **Devices** (4×3): up to ten remote devices, connected first, named from
  `/rest/config/devices` (else the first block of the device ID), with the
  address and client version while connected, red when disconnected and
  plain when paused.

Verified from: [REST API](https://docs.syncthing.net/dev/rest.html),
[`/rest/system/connections`](https://github.com/syncthing/docs/blob/main/rest/system-connections-get.rst),
[v2.0.11 API source](https://github.com/syncthing/syncthing/blob/v2.0.11/lib/api/api.go)
and [folder summary](https://github.com/syncthing/syncthing/blob/v2.0.11/lib/model/folder_summary.go).

Verified against `syncthing/syncthing:latest` (v2.2.0) on 2026-12-09, with
two paired instances: all three widgets with a shared folder in sync, a
paused folder, a folder in error ("folder marker missing"), a connected and
a never-reachable device, device names from `/rest/config/devices`, and a
wrong key.

UNVERIFIED: releases before v2 and remote-device folder completion.

## Duplicati

Enter your Duplicati 2.1 server URL and its web interface password. Hobnail
sends the password in JSON to `POST /api/v1/auth/login`, uses the returned
JWT as a Bearer token, and tests `GET /api/v1/serverstate`. Duplicati web
credentials permit server administration. The provider makes read requests
after login.

Duplicati refuses host names it does not allow (`--webservice-allowed-hostnames`,
or `DUPLICATI__WEBSERVICE_ALLOWED_HOSTNAMES` in its container) with 403
"Invalid hostname" before it checks the password; Hobnail reports that as a
non-success status. Add the name you use in the URL, or use the IP address.

**Recent backups** reads `GET /api/v1/backups` and shows the latest recorded
completion and examined source size for up to ten jobs. An oversized backup
list is shown as unavailable. A recorded completion alone cannot establish a
job's success, warning or error result.

Verified from Duplicati 2.1.0.5 [login](https://github.com/duplicati/duplicati/blob/d41bac323831c7490b27c8ae1a8028d81a524417/Duplicati/WebserverCore/Endpoints/V1/Auth.cs),
[backups](https://github.com/duplicati/duplicati/blob/d41bac323831c7490b27c8ae1a8028d81a524417/Duplicati/WebserverCore/Endpoints/V1/Backups.cs)
and [metadata writer](https://github.com/duplicati/duplicati/blob/d41bac323831c7490b27c8ae1a8028d81a524417/Duplicati/Library/RestAPI/Runner.cs).

Verified against `duplicati/duplicati:latest` (2.4.1.2) on 2026-12-09: the
password login, a job that ran (completion and source size) and one that
never ran, a wrong password (401), and the host-name refusal above, which
Hobnail reported as a wrong password before this check (fixed, with a test
built from the live response).

UNVERIFIED: job result (the backup metadata has no authoritative per-run
result), legacy 2.0 authentication and deployments using a pre-shared key.

## Proxmox VE

Enter the Proxmox VE URL (typically HTTPS on port 8006), full token ID
(`USER@REALM!TOKENID`) and token secret. Grant the token `Sys.Audit` on
the monitored nodes, `VM.Audit` on the monitored guests and
`Datastore.Audit` on the storages to show. A propagated `PVEAuditor` grant
on `/` covers the cluster. Privilege-separated tokens also require the
underlying user to have the corresponding grants. For self-signed TLS,
check the server's SHA-256 fingerprint and confirm the matching leaf pin in
Hobnail. Requests carry `Authorization: PVEAPIToken=<id>=<secret>` only.

The connection test reads `/api2/json/version`. Every widget reads one
filtered `/api2/json/cluster/resources?type=…` list, which shows only what
the token may audit. A list over the response cap shows a message instead
of failing the widget.

- **Cluster overview** (recommended, 4×2): tiles for online nodes (green
  when all are online, amber when some, red when none), running VMs and
  running containers out of all of each, excluding templates
  (`type=node`, `type=vm`).
- **Node resources** (4×3): CPU (with the CPU count), memory and root disk
  meters for up to four nodes, by name; an offline node shows as Offline
  (`type=node`: `cpu`, `maxcpu`, `mem`, `maxmem`, `disk`, `maxdisk`).
- **Virtual machines and containers** (4×4): up to ten guests, running
  first then by ID, with ID and name, VM or container, node, uptime or
  state, and CPU and memory while running. Templates are left out. Choose
  all guests or only running ones (`type=vm`: `vmid`, `name`, `type`,
  `node`, `status`, `uptime`, `cpu`, `mem`, `template`).
- **Storage** (4×3): used space of up to eight storages, fullest first,
  labelled with their node unless shared; a shared storage is listed once;
  a storage whose status is not `available` is marked Unavailable
  (`type=storage`: `storage`, `node`, `status`, `disk`, `maxdisk`,
  `shared`).

Verified from: [Proxmox VE token and role docs](https://pve.proxmox.com/pve-docs/chapter-pveum.html),
[API schema (`/cluster/resources` return fields and type filter)](https://pve.proxmox.com/pve-docs/api-viewer/apidoc.js),
[version API](https://github.com/proxmox/pve-manager/blob/d147600a85186460650b5c45c453948230e6a0fb/PVE/API2.pm)
and [cluster API source](https://github.com/proxmox/pve-manager/blob/d147600a85186460650b5c45c453948230e6a0fb/PVE/API2/Cluster.pm).

UNVERIFIED: live clusters and releases with different resource schemas;
status strings other than `available` for storages and `running`/`stopped`
for guests (the schema types `status` as a free string).

## TrueNAS SCALE

Enter the TrueNAS SCALE URL and API key. The key needs read access to
`disk.query`, `pool.query`, `alert.list` and `smart.test.results`. On
24.10, a standard UI-generated legacy API key has broad appliance access.
Hobnail sends it only as a Bearer token and tests a one-entry disk query.
Widgets refresh at most once a minute (default every five minutes).

- **Storage health** (recommended, 4×4): rows for the non-dismissed alert
  count (green at zero, amber otherwise), up to ten pools with a status dot
  (ONLINE green, DEGRADED amber, FAULTED, OFFLINE, UNAVAIL or REMOVED red),
  free space and a used-space bar, and up to ten disks with their latest
  reported SMART self-test (passed green, failed red, aborted amber).
  Missing results stay unknown. The provider reads the test log and does
  not start a test. Oversized lists leave independent rows visible. If the
  SMART results route answers 404, each disk reads "SMART results
  unavailable" and the other rows stay visible.
- **Pool usage** (4×2): used space of up to ten pools as meters, from
  `pool.query` `allocated` and `size`; pools without a known size are left
  out.
- **Alerts** (4×3): up to ten non-dismissed alerts, most severe first,
  with their formatted text and level (critical and above red, warning
  amber).

Endpoints: `GET /api/v2.0/alert/list`, `/pool?limit=11&sort=name`,
`/disk?limit=11&sort=name`, `/smart/test/results?limit=10&sort=disk`.

Verified from [24.10.2 REST v2.0](https://www.truenas.com/docs/scale/24.10/api/scale_rest_api.html),
[Bearer auth source](https://github.com/truenas/middleware/blob/TS-24.10.2/src/middlewared/middlewared/restful.py),
[SMART results source](https://github.com/truenas/middleware/blob/TS-24.10.2/src/middlewared/middlewared/plugins/smart.py),
[pool fields](https://github.com/truenas/middleware/blob/TS-24.10.2/src/middlewared/middlewared/plugins/pool_/pool.py),
[alert fields](https://github.com/truenas/middleware/blob/TS-24.10.2/src/middlewared/middlewared/plugins/alert.py)
and [alert levels](https://github.com/truenas/middleware/blob/TS-24.10.2/src/middlewared/middlewared/alert/base.py),
and [TrueNAS 26 API removal notes](https://www.truenas.com/docs/scale/26/gettingstarted/versionnotes/).

The REST API is deprecated in 25.04 and 25.10, and removed in TrueNAS 26.
TrueNAS 26 requires JSON-RPC over WebSocket, which the provider connection
contract does not support.

UNVERIFIED: live appliances, 25.x REST compatibility and disk health
beyond the latest SMART self-test result; whether an alert's `formatted`
text can carry markup (shown as plain text).

## Gitea / Forgejo

Enter the forge URL and a personal access token with `read:repository`,
`read:user` and access to the selected repos. Hobnail sends `Authorization: token …`.
The connection test checks `/api/v1/version`, then a one-item
`/api/v1/user/repos` request to verify the token.

**Repository activity** counts repositories visible to the token and shows
separate issue and PR counts for up to eight configured `owner/repository`
names. It reads the most recent Actions run on Gitea 1.26 and Forgejo 15.
If the run endpoint is absent, it reads the latest Actions task when
available (including on Gitea 1.24), and labels it as a task. A repository
that answers 403, 404, 410 or 451 shows "Repository unavailable" without
failing the other rows.

Verified from the [Gitea 1.26 API](https://github.com/go-gitea/gitea/blob/v1.26.0/templates/swagger/v1_json.tmpl),
[Gitea 1.24 Actions API](https://docs.gitea.com/api/1.24/operations/list-action-tasks/)
and [Forgejo 15 API](https://codeberg.org/forgejo/forgejo/src/tag/v15.0.0/templates/swagger/v1_json.tmpl).

Verified against `gitea/gitea:latest` (28.4.0) and
`codeberg.org/forgejo/forgejo:17` (17.0.2) on 2026-12-09 with a scoped token:
the visible repository count (including a private repository), issue and
pull request counts, the latest Actions run (no runner, so Gitea reported
it `queued` and Forgejo `waiting`), and "Repository unavailable" for a
missing repository.

UNVERIFIED: the Actions task fallback on Gitea 1.24, older API releases and
custom token middleware.

## GitHub

GitHub contacts only `https://api.github.com` and requires the public
internet setting, which is off by default. Leave the token blank for public
repos, or use a fine-grained token with Metadata, Pull requests and Actions
read permissions for the selected repos. Hobnail uses Bearer authentication
and tests `/user` with a token or `/rate_limit` without one.

**Repository activity** shows stars, open issues and PRs, and the latest
workflow status for up to eight configured `owner/repository` names. It
bounds the pulls and runs requests to one result each. If the PR count is
unavailable, it displays GitHub's combined issue and PR count. For public
widgets, the minimum interval is ten minutes. GitHub defaults to 30 minutes.
Anonymous requests share GitHub's 60 requests per hour per IP. Multiple
widgets or shorter intervals can exhaust that budget. Rate-limited responses
retain stale data and suppress further requests until the cooldown expires.
Anonymous and authenticated cooldowns are tracked separately in memory.

Each repository takes three sequential requests, each on a new connection,
and the whole refresh must finish within the 5-second provider deadline.
After about 4.25 seconds Hobnail stops starting requests and shows the rows
fetched so far. The remaining rows read "Not checked this refresh (time
limit)" until a later refresh reaches them. If not even the first repository
completes, the widget reports a timeout. Rows are fetched in configured
order, so on a slow link the last repositories can stay unchecked. List
fewer repositories, or the most important ones first.

Verified from GitHub's [repositories](https://docs.github.com/en/rest/repos/repos#get-a-repository),
[pull requests](https://docs.github.com/en/rest/pulls/pulls#list-pull-requests),
[pagination](https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api),
[workflow runs](https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-repository)
and [rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)
REST API documentation.

UNVERIFIED: live tokens, enterprise policy behavior and concurrent changes
to issue and PR counts between the two requests.

## Paperless-ngx

Enter the Paperless-ngx URL and an API token from your Paperless account.
Grant the account view permission for the documents and inbox tags you
want counted. Hobnail sends the token in `Authorization: Token …`; the
connection test reads `GET /api/statistics/` (3.5 redirects `GET /api/` to
its schema viewer).

**Documents and inbox** reads `GET /api/statistics/` for the visible document
total and inbox count. It reports when the account has no visible inbox tag.
The provider reads counts without listing or downloading documents.

Verified from the [Paperless-ngx REST API](https://paperless-ngx-docs.readthedocs.io/en/latest/api.html),
[v2.20.15 routes](https://github.com/paperless-ngx/paperless-ngx/blob/v2.20.15/src/paperless/urls.py)
and [statistics source](https://github.com/paperless-ngx/paperless-ngx/blob/v2.20.15/src/documents/views.py).

Verified against `ghcr.io/paperless-ngx/paperless-ngx:latest` (3.5.1) on
2026-12-09 with the administrator's token: two consumed documents in the
inbox, and a wrong token (401). Before this check the connection test
failed on 3.5.1, because `GET /api/` answers 302; fixed, with the test now
built on the live statistics response.

UNVERIFIED: accounts with limited permissions, older API versions and
reverse-proxy auth.

## SSL certificate expiry

Configure one TLS hostname per integration as `https://host[:port]`. The
widget runs a TLS handshake from Hobnail and reports time remaining, expiry
urgency (14 and 7 days by default), issuer, subject, DNS/IP SANs, hostname
match and the public trust or configured pin verdict. An expired or
untrusted leaf is still displayed. LAN targets use the normal outbound policy.
Public targets require the provider internet switch.

Verified from: [RFC 9525](https://www.rfc-editor.org/rfc/rfc9525.html) and
[rustls name verification](https://docs.rs/rustls/latest/rustls/client/fn.verify_server_name.html).

UNVERIFIED: Live certificate chains and TLS endpoints.

## Reachability

Choose one TCP, HTTP or DNS check per integration. TCP connect replaces ICMP
ping, which requires additional privileges on some hosts. TCP shows connect
time, HTTP checks an inclusive status range (200–299 by default), and DNS
uses the server resolver for A/AAAA addresses with an optional expected IP.
HTTP checks stop at the first response status. Admins can probe private
hosts and ports reachable from Hobnail. See [http.allow_hosts](../configuration.md)
for explicit exceptions to HTTP destination policy. Public destinations
require the provider internet switch.

Verified from: [TCP](https://www.rfc-editor.org/rfc/rfc9293.html),
[HTTP semantics](https://www.rfc-editor.org/rfc/rfc9110.html) and
[DNS AAAA](https://www.rfc-editor.org/rfc/rfc3596.html).

UNVERIFIED: Live endpoints and system resolver configurations. The resolver
uses the system lookup directly and the fixture exercises a literal address.

## RSS / Atom

A widget only: in the picker, **Feed items** asks for the feed's HTTP(S)
URL, which is the tile's own option (change it in **Customize**). Public
addresses require the provider internet switch. **Name** is optional: left empty, the integration goes by the feed's
own title from its last good fetch, then by its host, on the integration
card, the widget's head, board suggestions and the board editor. A name you
type wins. (Stored, an unnamed feed keeps the provider's name "RSS / Atom";
the API adds `display_name`.)

The widget shows up to 20 RSS 2.0 items or Atom 1.0 entries in feed order.
Everything it shows comes from the response itself, never from code for a
particular site:

| What | RSS 2.0 | Atom 1.0 |
|---|---|---|
| Feed title (120 B) | `channel/title` | `feed/title` |
| Site link | `channel/link` | `feed/link[rel=alternate]` |
| Icon | `channel/image/url`, `itunes:image`, else `<site>/favicon.ico` | `feed/icon`, `feed/logo`, else the same favicon |
| Entry image | `media:thumbnail`, image `media:content`, an image `enclosure`, else the first `<img src>` of the description or `content:encoded` | `media:thumbnail`, an image `link[rel=enclosure]`, else the first `<img>` of `content`/`summary` |
| Category (40 B) | first `category` | first `category` (`label`, else `term`) |
| Author (60 B) | `dc:creator`, `author` (the name in its parentheses) | `author/name` |
| Time | `pubDate` (RFC 822, zones and two-digit years) | `published`, else `updated` (RFC 3339) |

Titles keep 160 bytes, summaries 240 (after markup is removed; Atom
`content` stands in for a missing summary), links 512. Images declared 1×1
(tracking pixels) and any URL that is not absolute http(s) without
credentials are skipped; a root-relative icon resolves on the site. Twenty
entries at every cap stay within the 32 KiB widget budget (a test builds that
worst case).

**Images go through Hobnail.** The page's CSP stays `img-src 'self' data:`
and the browser never contacts a feed host. The body carries opaque media
ids, not URLs; `GET /api/v1/feed-media/<id>` serves each one from the map of
the feed's last good fetch, so the route never fetches a URL it was given.
The server image cache holds at most 1 MiB and is released after ten minutes
without connected viewers (checked once a minute while idle). Connected viewers
do not expire it; browsers still cache served images privately for a day.
The fetch follows the feed connection's own rules (`[http] allow_hosts`, the
restricted-address check, the internet switch, at most three redirects each
checked again, 5 s), keeps at most 256 KiB while it streams, and serves only
bytes that sniff as PNG, JPEG, GIF, WebP or ICO: never SVG, whatever the
response's `Content-Type`. A viewer needs the integration and a board it is
on, like the widget itself. Anything that fails is a 404 and the tile shows
the feed's letter instead. See `docs/api.md` for the headers and limits.

The UTF-8 reader keeps at most the first 128 KiB and stops downloading
there. For a longer feed it shows the entries that end within that prefix and
ignores the rest, so a feed with very long entries can show fewer than 20.
If no entry ends within 128 KiB, the widget reports an unexpected response.
XML depth is capped at 24. Each text field is read whole, up to 16 KiB,
redacted, and only then shortened for display, so a cut never leaves the
start of a credential; a longer field is not shown at all. A link or image
whose URL names a credential is dropped whole. An attribute value over
1 KiB, such as an inline image, is skipped rather than rejecting the feed.
It supports CDATA, predefined XML entities and numeric references. DTDs and
external entities are rejected.

RSS descriptions and Atom summaries marked `type="html"` are HTML, often
entity-escaped. Hobnail shows their text: it drops tags, comments and
script or style content, and decodes common HTML entities. Atom text
summaries are shown as written. Summaries never render as HTML.

The tile (see [boards](boards.md#feeds)) lays itself out by its own size,
from 2×2 up; its head holds the feed's icon (or letter), its name linking to
the site, and a refresh button.

Verified from: [RSS 2.0](https://www.rssboard.org/rss-specification),
[Atom 1.0](https://www.rfc-editor.org/rfc/rfc4287.html) (including
[text constructs](https://www.rfc-editor.org/rfc/rfc4287.html#section-3.1)),
[RSS best practices on HTML in descriptions](https://www.rssboard.org/rss-profile#element-channel-item-description),
[Media RSS](https://www.rssboard.org/media-rss) and
[XML 1.0](https://www.w3.org/TR/xml/). Fixtures: hand-written feeds in the
shape of a large news site's RSS, an Atom blog with icon, logo and HTML
content, and a text-only Atom feed (`src/providers/feed/tests.rs`,
`web/e2e/fake-providers.mjs`).

UNVERIFIED: Live feeds other than the one recorded in
`docs/plans/rss-feed-widget.md`. Non-UTF-8 encodings, JSON Feed and relative
article links are unsupported. Some CDNs refuse image requests without a
`Referer`; Hobnail sends none.

## Weather (Open-Meteo)

A widget only. With provider internet access enabled (the picker offers the
switch when it is off), enter latitude and longitude in decimal degrees when
adding the tile; they are the tile's options, changed in **Customize**, so
two tiles can show two places. A tile without a location asks for one and
contacts nothing. Hobnail contacts only `api.open-meteo.com` and uses the free API in
the location's own time zone: the temperature now, what it feels like, the
conditions, humidity and wind, the next 24 hours (temperature, chance of rain
and conditions per hour) and seven days (conditions, high, low and chance of
rain). The widget draws it as a weather card: the sky as an icon (gently
animated, still with reduced motion), the temperature large, today's high and
low; a medium tile adds humidity, wind and the chance of rain and a curve of
the next 24 hours with ticks every six hours; a tall or wide one adds the
week, each day with a low-to-high bar on the week's scale (today's marks the
temperature now). **Week ahead** (on by default) can turn the week off.
**Place name** labels the card; left empty it shows the city of the
location's time zone. Choose Celsius or Fahrenheit; Fahrenheit gives the wind
in mph, Celsius in km/h. Refresh is at least 15 minutes, so the tile shows no
Live badge (a stale or failing read still says so); when it was read is in the
card's tooltip.

Verified from: [Open-Meteo Forecast API and WMO code table](https://open-meteo.com/en/docs).

UNVERIFIED: Live API responses, quota behavior and location coverage.

## Clock and calendar

The widget is called **Clock** and adds to a board in one click. Enter up
to eight zones, one per line: `local` (the default) is the viewer's own
browser zone, anything else an IANA zone name or `UTC`. Add an optional
label after `|`, for example `America/Chicago | Home`; without one a zone is
labelled by its city. The first zone is shown large with its weekday and
date (seconds smaller), the others as rows with their offset from the first
("+3 h"); a zone listed twice under the same name shows once. The time
scales with the tile: a narrow tall tile stacks time, date, zones and
calendar; a wide short one puts the zones beside the time; a large one puts
the month calendar beside it. Zones that do not fit are left out whole, the
calendar is hidden rather than cut, and the clock never scrolls. Choose a
12- or 24-hour clock and an optional month calendar for the first zone. The clock uses the browser's
own time and zone database, pauses while the tab is hidden, and shows
minutes only with reduced motion enabled. It makes no external requests.

Verified from: [IANA Time Zone Database](https://www.iana.org/time-zones)
and [Intl.DateTimeFormat](https://tc39.es/ecma402/#datetimeformat-objects).

UNVERIFIED: Zone availability in browser builds outside the Chromium fixture.

## Link list

The widget options use one row per link: Name, URL and optional Icon. Add or
remove rows and use Move up / Move down with a pointer or keyboard; **Apply
links** validates every row and focuses the first invalid field. Bare host
addresses use HTTP, following the guided setup address field. Old pipe-separated
lines remain the stored format and are preserved until their row is edited;
the raw editor continues to accept them. Links without icons get a local letter
plate, with no remote request or hover motion.

(Formerly Bookmarks.) A widget only: add up to 16 links when adding the tile,
and edit them in **Customize**; give the tile a title for a group label. Raw
options retain the line format `Name | https://example.com | optional-icon`.
Config-file `[[bookmarks]]` were moved once onto the Home board as Link list
tiles, one per bookmark group in a "Bookmarks" section (bookmarks whose name
or URL contains `|` are left out). The config entries are kept and still
appear in the palette's search; Settings has no Bookmarks tab. Only
HTTP(S) navigation addresses without credentials are accepted; bare addresses
are expanded to HTTP. An optional dashboard-icons slug uses the existing opt-in icon system. The widget never
fetches or checks the saved URLs.

Verified from: [URL Standard](https://url.spec.whatwg.org/) and Hobnail's
[icon configuration](../configuration.md).

UNVERIFIED: Third-party dashboard-icons slug availability.

## Markdown note

Notes are local and limited to 8 KiB, 64 blocks and 160 inline spans or
empty list entries. Use `#` through `###` headings, blank lines between
paragraphs, and ordinary newlines for visible line breaks. Consecutive
`- item`, `+ item` or `* item` lines form a bulleted list. Use `1. item` for
numbered lists. Use `**bold**`, `*italic*` (or underscores), backticks for
inline code, triple-backtick fences for code blocks and `[label](URL)` for
absolute HTTP(S) or mailto links. Inline markup is single-line and
non-nesting. Fenced code and HTML display as literal text. Images, relative
links and other Markdown constructs are outside this subset.

Verified from: [CommonMark 0.31.2 syntax](https://spec.commonmark.org/0.31.2/).

UNVERIFIED: Other Markdown dialects and their extensions.

## GitHub releases watcher

Select the releases widget on a GitHub integration after enabling provider
internet access. Enter up to ten lines in the form `owner/repo | v1.2.3`.
Current versions are manual. The widget queries GitHub's latest published
full release for each repository, with the shared GitHub cooldown and stale
data behavior. A fine-grained token is optional for public repositories.
Use Contents read access for private repositories.

The comparison ignores a leading `v`, compares one to three numeric version
components, and ignores valid build metadata. Unknown versions, including
prerelease suffixes, are displayed beside the latest tag without a comparison.
The refresh interval is one hour. Like repository activity, the watcher
returns the repositories checked within the provider deadline and marks the
rest "Not checked this refresh (time limit)". A repository that answers
403, 404, 410 or 451 (other than a rate limit) shows "Latest release
unavailable" without failing the other rows.

Verified from: [latest GitHub release](https://docs.github.com/en/rest/releases/releases#get-the-latest-release),
[GitHub REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)
and [SemVer precedence](https://semver.org/).

UNVERIFIED: Live repositories, private repository permissions and GitHub quota behavior.

## Credentials and transport

Connection forms focus the first empty required field, then the name when
everything is filled. Enter in a connection input runs Test, then Next when
adding widgets. Untested settings and failed tests show a warning before Save;
an unavailable service can still be saved for later repair.

Hobnail stores credentials in SQLite by integration and schema field, each
with its exact origin (scheme, hostname and port). Same-origin path changes
keep the bindings. On an origin change, replace or clear each saved field.
Forms show the saved origin and reopen with blank password inputs. API
responses expose each field's presence and binding. An omitted credential
field keeps its value, a string replaces it, and null clears it. Protect the data volume and backups, which hold
credentials in plaintext. HTTP sends credentials unencrypted.

By default HTTPS verifies the peer against public certificate roots and checks
the hostname. To use a self-signed service, compare the fingerprint presented
by the failed test with a SHA-256 fingerprint obtained directly from the
service. Confirm it in the dialog, test again, and save. You can also enter a
known fingerprint manually. When pinned, the exact leaf certificate must
match and the peer must prove possession of its private key. A new certificate
will require a new pin. Pins are stored per integration and the editor clears
the draft pin when the URL's origin changes. Adding or changing the pin of an
integration with saved credentials requires entering them again (or clearing
them) in the same save, as for an origin change, so they never follow a new
key unconfirmed. Removing the pin keeps them. Only confirm a fingerprint you
can verify independently.

Provider requests stop at redirects. Hobnail resolves the hostname once,
checks the resulting addresses and connects using those same addresses.
Private LAN destinations pass the default address policy. Loopback, link-local,
metadata and other reserved addresses are blocked unless the server operator
lists the host by exact name in `[http] allow_hosts` (a glob such as `*` never
exempts them). With a nonempty `[http] allow_hosts`, only matching
hosts can be used. The operator is trusting exactly listed hosts' DNS answers
for the address-policy exemption. See [Outgoing HTTP](../configuration.md#outgoing-http).

## Internet access and polling

**Settings → Integrations → Provider internet access** starts off. The section
states what each provider contacts. A provider declared as public is disabled
while the switch is off. Generic HTTP accepts LAN destinations by default and
checks every resolved address before an HTTP connection. Private, loopback,
link-local and unique-local addresses count as LAN destinations, as does the
100.64.0.0/10 shared range that Tailscale uses for its nodes (except the
100.100.100.200 metadata address). Public destinations require the switch even
if the hostname is in `allow_hosts`. Hostname
resolution still uses the server's DNS. The switch is for catalog providers,
independent of file-configured widgets or dashboard-icons.

Provider widgets require access to both the board and the integration. A board
viewer without the integration grant sees a neutral **Widget unavailable**
placeholder. That viewer's live stream does not receive widget data or start
polling. An integration tile is likewise shown as **Integration unavailable**,
without its integration ID or custom title; a scoped editor saving the board
keeps the tile as it was. Removing the integration grant also removes access on open streams.
An admin can add a provider widget only when granted access to its integration
and the board.

Provider widgets refresh only while a live board subscription includes them.
Multiple viewers share a fetch with the same effective inputs. Closing the
last subscription stops polling and cancels its in-flight fetch. Hobnail
allows four provider operations at once. Each operation has five seconds
total, including logins, DNS, TLS and retries. Each step caps the response
body at 128 KiB and the request body at 16 KiB. Changing the outbound
policy, service URL, credentials or TLS pin cancels affected operations
and closes their upstream sockets. The standard widget refresh defaults to
60 seconds and ranges from 15 seconds to one hour. Public-internet providers
have a ten-minute minimum. So does any widget whose last fetch resolved its
destination to a public address, such as an RSS feed, Generic HTTP check,
SSL expiry or reachability check aimed at an internet host: after the first
such fetch it refreshes at most every ten minutes, whatever interval was
chosen. The widget options still show the chosen interval. The floor is
re-evaluated on each fetch, so moving the URL to a LAN host drops it after
the next fetch. A destination that fails before its name resolves (for
example a DNS error) is not known to be public and retries on its normal
interval. A failed refresh keeps the last good data with its
stale timestamp and error. After a change to an integration's URL,
credentials or TLS pin, the internet switch or `[http] allow_hosts`, its
widgets keep showing their last data, marked stale, and refetch on the next
tick; public-internet providers and widgets whose last fetch reached a
public address wait for their minimum instead, to protect the service's
quota. Saving other settings or editing `config.toml` leaves
provider widget data in place. Output shares the 32 KiB per-widget and 256 KiB aggregate cache with
file-configured widgets, with up to 128 provider fetch slots. Browser background
tabs release their subscriptions after the normal live-stream delay.

Providers may cache up to 16 sessions, each at most 1 KiB (16 KiB of session
material plus keys and metadata). This budget keeps process-local session
reuse small within the 20 MiB application budget. A session belongs to
one integration, canonical origin and revision. Credential and pin changes
rotate that revision. Edits, deletion and changes to provider internet
access evict affected sessions. A rejected session can be renewed and retried
once within the operation deadline.

## How to add a provider

Use [Generic HTTP](../../src/providers/generic.rs) as the reference. In a new
module under `src/providers/`, declare one static `Provider` with its metadata,
connection fields, test function and widget descriptors. Add it to `REGISTRY`
in `src/providers/mod.rs`. Document the actual destinations in `contacts` and
set `public_internet` if the provider intrinsically requires a public service.

Declare write-only secret fields alongside the URL, enabled flag and provider
options. Local providers omit the URL and credentials. Settings and Guided
Setup render the same schema. Keep sensitive
values out of ordinary options. Test and Fetch receive a `Conn` for the whole
operation. Fetch also receives the effective widget options, with the refresh
interval handled by the scheduler.

Use `Conn::request(Step)` for HTTP. An empty path uses the exact saved endpoint.
A provider-relative path appends to the saved prefix. Supply query parameters
separately and select only the response headers you need. Use
`TargetHeader::Origin` and `TargetHeader::Referer` in `Step::target_headers`
for CSRF checks that require the saved origin or URL.

| Pattern | Recipe |
| --- | --- |
| API-key header | Pass `Auth::Header("x-api-key", Input::Credential("api_key"))` to the step. |
| Bearer | Pass `Auth::Bearer(Input::Credential("token"))`. Use `Auth::Authorization` for a service-specific authorization prefix. |
| Basic | Pass the username and password fields as separate `Input::Credential` values to `Auth::Basic`. For OCS APIs, set `Step::ocs_api_request` to request the fixed `OCS-APIRequest: true` header. |
| Query key | Add the field to `Step::query` as `Input::Credential`. The upstream and its proxies may record the query in their access logs. |
| Form login and cookie | POST a `Body::Form` containing the credential fields and select `set-cookie` in `response_headers`. After a successful login, pass the expected cookie name to `Conn::session_cookie`. Use `Auth::Cookie(&session)` on later steps and add typed CSRF headers when required. |
| 409 session challenge | Call `retry_session(|| async { Ok(None) }, request)`. Send the real RPC with the optional cached session. Select the challenge header and return `Fault::session_conflict(conn.session_header(&response, header)?)` on 409. The helper stores the challenge and retries the RPC once. |
| Token exchange | Send the login step using `Body::Json` or `Body::Form`, handle errors, and turn the response token into an opaque session with `Conn::session`. Return `Some(session)` from the login closure in `retry_session`, then use `Input::Session` with the service's auth header or Bearer scheme. |
| Streamed JSON | For a response that can exceed the 128 KiB step cap (a full torrent list, every heartbeat), call `Conn::scan(step, sink)` and feed the sink to `json_scan::Scanner` with a visitor that keeps only bounded state, such as a counter. Chunks are dropped after the visitor sees them, so memory stays at one chunk (under 64 KiB, measured) plus the fixed-size scanner. A streamed body may carry up to 16 MiB before it fails as too large, and the operation deadline still applies. Non-2xx responses are collected as usual so their status can be mapped. |
| Credential-free probe | Call `dns_lookup`, `tcp_probe`, `tls_leaf`, or `http_status` for the saved target. Each uses the same destination policy, request permit, deadline, and revision as HTTP steps. |

The system resolver exposes up to 64 A/AAAA addresses, including results from
the local hosts database. Other DNS record types require a dedicated resolver.
TCP connect reports reachability and connect time. Use it in place of ICMP
ping, which is outside this contract because it can require extra privileges.
The HTTP status probe gets the status and latency without waiting for the
response body or following redirects. The TLS probe performs only a TLS
handshake. It verifies the handshake signatures and reports the leaf subject,
issuer, validity in Unix seconds, SANs, SHA-256 fingerprint, and certificate
verification verdict even when normal trust or pin verification rejects the
leaf. A certificate inspection does not relax verification on HTTP requests.

Give the provider a brand `color` (`#rrggbb`, the logo's main colour) and an
`icon` slug; add the logo to `src/http/brand/` (optimised, under 10 KiB, with
its source and licence in `NOTICE.md`) and to `BRANDS` in
`src/http/icons.rs` with the same colour. A field can declare `when` to apply
only for one value of another field, such as an API version.

Each widget declares a `description`, `default_size` and `min_size` in board
grid units (12 columns, rows of about 80 px; summaries are usually 4 × 2 and
lists 4 × 4) and a `sample`: a small, static, fictional `StructuredBody` in
JSON for the gallery, in the same shape the widget returns. Mark exactly one
widget per provider `recommended`. The registry test checks all of these.

Return a typed `Fault`. Keep raw responses, credentials and sessions out of
errors and logs. A widget returns a `StructuredBody` with display data. Choose
among a stat, stat grid, status list, item list, meter, table, clock, rich text
or unavailable message, or the richer meters (labelled bars), tiles (a value
with a generic glyph, a delta, a tone and an optional sparkline series), rows
(status dot, secondary text, trailing value, progress and recent status
bars) and agenda (dated entries the client groups by day). The React client
renders every shape generically, with no code per provider.
The shared output boundary redacts credentials and known sessions, including
textual escapes and standard or URL-safe Base64. Redact JSON before truncating
or formatting it so an encoded credential cannot survive as a partial display
value. The redactor checks up to 128 KiB per string, 32 distinct secret values
up to 16 KiB apiece, and three layers of percent, JSON and common HTML escapes.
It withholds a string or link that exceeds the applicable bounds.
Matching is exact, so the redactor does not detect every echo of a secret. It
misses a secret whose letter case was changed or that was re-encoded in hex.
It also misses a secret Base64-encoded inside a larger blob, unless the secret
starts the encoded data on a 3-byte boundary, because the surrounding bytes
change its encoding. A provider must not display fields that can carry such
echoes.
Every saved credential field is a redaction needle, including usernames
stored as secrets (qBittorrent, AdGuard Home, wg-easy, and the optional
HTTP Basic users of Transmission, Glances and Nextcloud). A short or common username such as `admin` is therefore
replaced with `<redacted>` wherever it appears in display text, for
example inside a torrent, client or monitor name. This fails safe: labels
can be mangled, but no credential is shown. Use a distinctive username if
the mangling gets in the way.
A provider that splits, joins, strips markup from, decodes or folds upstream
text before display can reshape a secret so the final pass misses it. Build
such text with `OutputRedactor::transformed`, which withholds the whole
value when any source matches and redacts the result before any
truncation. Pi-hole client labels and feed titles, dates and summaries use it.
Exercise connection tests and fetches against a local fake service.

See [Boards](boards.md), [Login and security](login.md) and [API](../api.md).
