# Host page (`/app/host`)

Everything the kernel reports about this machine, from the read-only host
`/proc` and `/sys` mounts. Live numbers refresh every 3 s while the tab is
visible; history comes from the database (1 h … 30 d, 1 h by default). The
history charts move and zoom like the History page: "Earlier", "Zoom in",
"Zoom out", "Later", or a drag across a chart, with incidents as markers.
Without those mounts (a bare `docker run`, or Docker Desktop, where they would
describe Docker's Linux VM) the page shows one note saying so and how to mount
them, instead of empty cards; the sidebar's usage rings leave out what is unknown.

- **CPU:** per core, user/system/iowait/irq/steal, load.
- **Pressure stall (PSI):** share of time tasks waited for CPU, memory or I/O —
  the most honest "is this machine suffering?" signal.
- **Memory:** used, buffers, cache, available, slab, shared, dirty, major faults, swap
  and **swap activity** (in/out per second).
- **Disks:** file systems (used/free only for the one holding `/data`; others
  show their size: `statvfs` on other mounts needs privileges) and per-device
  throughput, IOPS and %util.
- **Network:** per interface rates, errors, drops, link speed; bridges summed,
  container `veth` links hidden.
- **Sensors:** every hwmon temperature and fan with high/critical limits.
- **Who is using the host:** CPU and RAM by container (top 10) and the top 15
  processes mapped to their container. Process command lines require Admin/Owner. A container's name
  opens it; a logs icon beside it opens its logs, only for containers whose
  logs may be read (never for an excluded one).

Rates are averages since the previous reading (the intro says so once). Every
table fits its panel at 390 px: labels wrap, a rate's unit goes under its
number on a phone, and the process tables cut long names with "…" instead of
widening. A GPU panel appears only when the kernel lists a DRM device: the
card, its driver and, where the driver exports it (amdgpu), busy %.

Not available without privileges (deliberately not added, and not shown on
the page): S.M.A.R.T. (needs raw access to the disks under `/dev`; drive
temperatures appear under Sensors when the kernel exposes them), GPU busy %
on Intel and NVIDIA (needs perf or device access), systemd failed units
(needs the system D-Bus socket).

The page, its host topic and Docker disk require login and unrestricted access. Scoped
accounts cannot read host-wide data. The host topic is released on leaving
the page; open disclosures and focus survive JSON updates.

## Docker disk: what can I reclaim?

Under Sensors, **Docker disk** shows what Docker's images, containers,
volumes and build cache take and how much of it could be reclaimed, as
Docker reports it. Docker 29 and later (API 1.52+) send their own totals for
each kind, and those are the figures, as `docker system df` prints them;
with the containerd image store they differ a lot from the older arithmetic.
From an older daemon the lists are summed the way `docker system df` sums
them: images count shared layers once and only what no image in use holds;
a container's writable layer is reclaimable unless it runs (or is paused or
restarting); a volume when nothing mounts it; build cache when it is
neither in use nor shared. Sizes Docker did not compute (`-1`) are left out
and the headline says "at least". Then the ten largest unused images (tag, the space only that image
holds, age) and the commands to copy: `docker image prune -a`,
`docker builder prune`, `docker container prune` and `docker volume prune`
(anonymous volumes only; named volumes can hold data, so `--all` is left to
you). Only those with something to reclaim are listed. **Hobnail never runs
them**: Docker stays read-only (`GET /system/df` and nothing else).

`/system/df` sizes every layer and volume and can take seconds on a big host,
so it is asked for only when the section comes into view (never before the
page's first paint), by the Docker disk board tile while it shows, or by
**Measure again**. The server keeps one summary for 10 minutes and asks
Docker once however many people look (a request that arrives while Docker
is being asked waits for that answer); Measure again is honoured once the
summary is a minute old (until then the button is off and says so). A
failure is kept for a minute too, but **Try again** (or Measure again)
asks Docker again once the failure is ten seconds old; until then the
button waits and says so. A Measure again that fails while the last
summary is still fresh tells only the person who asked; every other page
and tile keeps that summary. Nothing measures in the background, so a host
nobody is looking at never pays for it. When Docker does not answer within
60 s the section says Docker took too long (and keeps the last figures
when there are some); without a Docker socket it says Docker is not
reachable, and when Docker answers with an error or a summary over 16 MiB
it says the answer could not be read. Behind a socket proxy that does not
allow `/system/df` (`tecnativa/docker-socket-proxy` without `SYSTEM=1`) it
says so and names the setting, with no retry: asking again does not help. The palette's **Docker disk** item
and the tile open `/app/host#docker-disk`. With `[docker] enabled = false`
the section and the palette item are not shown, the tile says discovery is
off, and the route refuses (`docker_disabled`) without asking the socket.

Container names in Top processes and Process usage by container open that
container's Logs tab directly.

Live host and container sampling uses one dedicated worker (256 KiB stack).
A sample taking longer than two seconds leaves the last completed readings
visible; later ticks skip the busy worker until it returns. Filesystem reads,
including disk usage on a stalled mount, do not hold response-cache locks or
block the request event loop.
