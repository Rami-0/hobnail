# Host page (`/app/host`)

Everything the kernel reports about this machine, from the read-only host
`/proc` and `/sys` mounts. Live numbers refresh every 3 s while the tab is
visible; history comes from the database (1 h … 30 d, 1 h by default). The
history charts move and zoom like the History page: "Earlier", "Zoom in",
"Zoom out", "Later", or a drag across a chart, with incidents as markers.
Without those mounts (a bare `docker run`, or Docker Desktop, where they would
describe Docker's Linux VM) the page shows one note saying so and how to mount
them, instead of empty cards; the sidebar's usage rings leave out what is unknown.

The page has five tabs (`?tab=`), so no one screen holds everything:

- **Overview** (the default): one row of stat tiles, CPU, Memory, Load, Disk
  (the file system holding `/data`), the hottest Temperature and Battery,
  each with its figure, one line under it and the last hour as a sparkline.
  A tile opens a side sheet with the detail: the CPU time split as one bar
  and a bar per thread; memory as used, cache and free, swap and paging; load
  and pressure stall with a bar per resource and the full table; every
  temperature against its limits; the battery. Disk opens the Storage tab.
  History (the charts below) is unchanged.
- **Processes** (Admin and Owner): CPU by container as a bar list, then the
  top 15 processes. A long command line is cut to one row; select it for a
  sheet with the whole command, threads, memory and user.
- **Storage:** a card per disk (read and write rates with a short live
  sparkline each, busy and operations per second), file systems as usage
  bars (Admin and Owner), then Docker disk.
- **Network:** a card per interface: received and sent, a sparkline each,
  link speed, totals, errors and drops in the last window. Bridges Docker
  (or libvirt, CNI, Podman) created are not cards: **Container networks**
  lists the five busiest as bars, and **All N networks** opens the rest.
- **Hardware** shows machine specs, battery health, temperatures and fans.
  Select CPU or Memory for the same details as on Overview. Select a drive
  to open Storage, or a GPU for its driver, PCI ID and usage when available.

**Machine specs.** Hobnail reads model names from the existing host mounts.
The CPU drawer shows physical cores when Linux provides the topology and
counts each logical CPU as a thread. Memory is the total usable by Linux.
For GPUs, Hobnail uses the driver’s model name or looks up the device in
an offline list of PCI IDs. Unknown adapters keep their device identifiers.
A missing utilization reading means the driver did not expose one.

**Battery.** Read from `/sys/class/power_supply` (peripheral batteries, such
as a wireless mouse's, are left out). The tile shows the charge as a ring,
whether it is charging, on battery or plugged in but not charging (a charge
limit), and its health. Health is the capacity it holds when full in percent
of its design capacity: 80 % and above is **Good**, 60–80 % **Worn**, under
60 % **Replace soon**. The sheet and the Hardware tab add a bar of charge
now, room to full and capacity lost to wear (in Wh), power in or out, time
to empty or to full at that rate, charge cycles ("Not reported" when the
battery counts none), chemistry and model. Without a battery the tile says
**None**, "No battery, on mains power" when an adapter is online, else "No
battery found", and Hardware says so in one note. The charge and power of
each battery are recorded in history, under the **Battery** chip.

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

On the Storage tab, **Docker disk** shows what Docker's images, containers,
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

The headline and one bar split by kind (images, containers, volumes, build
cache) come first, with a row per kind giving its size and what of it is
reclaimable. **Unused images** and **How to reclaim** open the image table
and the commands in side sheets.

`/system/df` sizes every layer and volume: seconds on a quiet host, minutes
on a big one (about 100 s for 140 GB of images with the containerd image
store). So no request waits for it. The first request starts one
measurement in the background and gets `503 docker_measuring`; the section
says Docker is sizing its disk use and fills in on its own (it asks every
4 s). Once there is a summary it is always served at once; a view that finds
it over 30 minutes old, or **Measure again** once it is a minute old, starts
a new measurement in the background, and the section says "Measuring
again…" over the last figures until the new ones arrive. Docker is asked
once however many people look. A failure with no summary yet is kept for a
minute, but **Try again** asks again once it is ten seconds old. A failed
re-measurement keeps the last summary and the section says why. It is asked
only when the Storage tab opens, by the Docker disk board tile while it
shows, or by Measure again; nothing measures on a schedule, so a host
nobody is looking at never pays for it. When Docker does not answer within
5 minutes the section says Docker took too long; without a Docker socket it
says Docker is not reachable, and when Docker answers with an error or a
summary over 16 MiB it says the answer could not be read. Behind a socket
proxy that does not allow `/system/df` (`tecnativa/docker-socket-proxy`
without `SYSTEM=1`) it says so and names the setting, with no retry: asking
again does not help. The palette's **Docker disk** item and the tile open
`/app/host?tab=storage#docker-disk`. With `[docker] enabled = false` the
section and the palette item are not shown, the tile says discovery is off,
and the route refuses (`docker_disabled`) without asking the socket.

Container names in Top processes and Process usage by container open that
container's Logs tab directly.

Live host and container sampling uses one dedicated worker (256 KiB stack).
A sample taking longer than two seconds leaves the last completed readings
visible; later ticks skip the busy worker until it returns. Filesystem reads,
including disk usage on a stalled mount, do not hold response-cache locks or
block the request event loop.
