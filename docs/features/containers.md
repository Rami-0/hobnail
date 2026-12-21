# Containers (Docker discovery)

Every container on the host is discovered from the Docker socket (mounted
read-only; the app only ever sends `GET`), grouped by compose project, with no
config at all. The Docker events stream keeps the list current within ~0.3 s.
While a page is open, Hobnail also checks every 15 s that Docker still
answers (`GET /_ping`), so a hung daemon shows the Docker banner within about
20 s.

## Pinning and ordering

Use the pin beside a stack to keep it above other stacks. A pinned container
stays at the top of its stack, even when collapsed, and at the top of Flat
view. Filters still apply.

Choose **Reorder** and drag the handle beside a name. Other rows slide aside
to show where it will land. Press Escape to cancel the drag. You can also
use the up and down buttons. When you finish,
choose **Done**. You can arrange pins among themselves. Flat view keeps a
separate manual order. Select **Custom** in the Sort menu to return to your
arrangement after sorting by a column. Pins and positions are saved for your
account in this browser.

## Container details

- State, health, uptime, published ports, compose project/service, image.
- Live CPU and memory from cgroup v2 files (no Docker stats API calls); history
  from the database.
- Links: ports on `0.0.0.0` use the address you opened the page on; ports on
  specific IPs prefer a non-loopback one; loopback-only shows "local";
  database/mail ports are plain badges. Logs and metrics are in the app (the
  container's Logs and Metrics tabs); there are no links to Dozzle or Beszel.
- Logs are one click from every place a container is named: "Logs" in the
  table row (first action), a logs icon on each sidebar item (and on a stack,
  for compose projects), on the Home board's Needs attention rows, on Host,
  History and Alerts rows, and in Settings ›
  Containers and groups. The container page's Logs tab is the viewer.
- Why a container is red is one click from the Home board's Needs attention. Admin/Owner can see
  probe diagnostics and recent health checks; Viewers never receive them.
  Since-times are clamped to the current container start.
- Commands (container page header, for anyone signed in): copy-paste shell
  commands to run on the host. Hobnail never runs them; the Docker socket stays
  read-only. `docker restart`, `docker logs -f --tail 200`, `docker exec -it
  … sh` (running containers only), and for a Compose container either
  `docker compose -p <project> --project-directory <dir> -f <file> … pull <svc>
  && docker compose … up -d <svc>` (Admin/Owner, who receive the project
  folder and files, `com.docker.compose.project.working_dir` and
  `.config_files`: the stack as it was started, every `-f` file, from any
  directory) or `docker compose -p <project> restart <svc>` (everyone else,
  or no folder or files label). A name outside `[A-Za-z0-9_.-]` is
  single-quoted; one that cannot be quoted safely (empty, control
  characters, a leading dash) drops the command. The palette (Ctrl+K)
  offers "Copy restart command" for a container when the query names it
  ("restart", "restart db"); a Recent pick of it copies for the same
  container, not another with the same title. Every copy in the app goes
  through `web/src/ui/clipboard.ts`, which falls back to the selection copy
  on a plain-HTTP LAN page; its toast quotes what was copied.
- Overrides (config or Settings → Containers and groups): name, group, icon,
  url, description, hide, order; `[docker] exclude` globs; `[[groups]]`.
  `size` is still accepted in older configs and preserved when editing, but is
  omitted from the dialog because it has no effect on the table.
- Labels on containers: `hobnail.hide`, `.name`, `.group`, `.icon`, `.url`
  (the older `rust-homepage.*` labels still work; `hobnail.*` wins).

The React inventory is `/app/containers`; data requires login and respects
account scopes. Scoped accounts see only containers targeted by granted boards.
Discovery does not populate new boards automatically. Inspect environment
values and process commands require Admin/Owner. No role reads the
environment values of Hobnail's own container (it holds `secrets.env`), and
its Processes and Host tables show each program without its arguments;
Inspect also withholds its configured commands. On any container,
the value of a variable the configuration reads a secret from (a `*_env`
key) is shown as hidden.

## Problems

One rule decides what counts as a problem, and every number that says
"problem" or "need you" uses it: a container is a problem when it needs its
owner. Red: unhealthy, restarting, dead. Amber: health check still starting,
paused, stopped with a non-zero exit code, or two or more exits in the last
hour. Without repeated exits, a container that stopped cleanly (exit 0)
or was created and never started is not a problem. The rule lives once on each side
(`CardView::attention` in `src/read_model/mod.rs`; `web/src/live/problems.ts`).

These all show the same number: the tab title and favicon badge (also while
the tab is hidden), the Containers table's Problems chip and filter, the Home
headline and ribbon ("N need you"), and Needs attention's "problems". A stack
in the sidebar has a dot in the colour of its worst problem. Needs attention's
"more problems" link counts only current container problems; extra alerts
and recovered events are labelled as other items in the expanded view.

Firing alerts are a different count: they are labelled "alerts" or "firing"
(the Alerts badge in the sidebar and phone bar, Needs attention's "alerts")
and are never added to the problem count. The sidebar's containers strip
counts status dots and names its states ("2 unhealthy", "1 starting, paused
or restarting"), not problems.

Container Logs keeps the same identity, stack, short ID and Commands header as
the other container sections, with Containers highlighted in navigation. Edit
uses an outline action so the incident's Logs action remains prominent.

Long container headings and log-pane names are ellipsized to one line; their
full text remains in the accessible name and title. Container section tabs show
a horizontal scrollbar when they overflow on a phone (and support arrow keys).

Flat and grouped inventories show published ports at the same desktop width.
