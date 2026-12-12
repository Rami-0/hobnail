# Boards

Boards, sections, items, layout and private edit drafts are stored in SQLite.
Create an empty board in Settings → Boards, then use edit mode to add content.
There is no automatic All containers board. Discovery supplies suggestions;
it never inserts a service without a choice. The Containers page remains a
separate discovered inventory, filtered by account scopes.

A board has a name, icon and position. Sections have a title and ordered items.
Item kinds are container, link, widget and integration. Container targets use
Compose project/service where available, otherwise the container name. Widget
items show an existing configured widget's structured read model, or a provider
widget's data. Provider widgets are placed from an integration's "Choose
widgets" dialog (or the guided setup), and each placement keeps its own widget options
and refresh interval while sharing the saved connection; switching a placed
widget off in that dialog removes it from the board in the same board revision.
Integration tiles show connection metadata and the outcome of a manual
connection test. A deleted or missing target remains visible as missing
instead of silently vanishing.

A reader who can see the board but not an integration on it gets placeholders:
that integration's provider widgets read "Widget unavailable" and its
integration tile reads "Integration unavailable", with neither the integration
ID nor its custom title in the response. A scoped editor's save maps the
placeholders back, so saving the board keeps those items.

Each section is a canvas of 12 columns and fixed-height rows (80 px, or
64 px when the board is compact). Live updates redraw only the affected tile. A tile is a rectangle on it: drag a tile
anywhere and the others move out of the way, with a placeholder showing
where it lands; tiles always float up so the canvas has no holes. Drag a
tile's bottom-right corner to resize it in whole cells, down to the widget's
minimum size. On a touch screen, press and hold a tile before dragging it.
From the keyboard, focus a tile's grip: arrow keys move it one cell and
Shift + arrow keys resize it, and each step is announced. Sections have a
title, can be moved up and down, and can be collapsed (collapsed sections
start folded; readers can unfold them). On a phone the board is one column
in reading order (top to bottom, then left to right), and editing there is
limited to reordering with Move earlier and Move later. Ctrl+Z and
Ctrl+Shift+Z (or Ctrl+Y) undo and redo within an edit session.

Add puts the chosen item in the first free slot of the section. A tile's
**Customize** panel sets its title, icon, link, accent colour, size and
section, and whether it shows its status and metrics. **Style** sets the
board's name and icon, a background preset, compact or comfortable
spacing, the tile style (solid, glass or outline) and the board's accent.
Backgrounds are built-in gradients: the page's CSP allows only same-origin
images, so custom image URLs are not offered. A document has at most 64
sections and 512 items; there are at most 64 boards. Server IDs retain
identity across edits. Boards saved before the canvas keep every section
and item: each item was placed, in saved order, in the first free slot of
its old size.

Save commits one versioned board document, including the name, icon and style; Cancel discards that edit. Private
server drafts are saved separately while editing. Leaving with unsaved work
offers to keep the draft; resuming and discarding are explicit choices. A 409
never silently overwrites another edit: reload or rebase and review. In-session
conflicts use a three-way merge. A stale recovered draft has no historical base,
so it preserves server additions and may need old removals applied again.

Settings → Boards creates (and then opens), renames, orders and deletes
boards, and chooses the **Home board**: what the sidebar's Home entry shows
and what `/app` opens (one setting; an older separate default board is only
a fallback). A deleted board clears the reference. The editor's Style panel
sets only how a board looks; its name and icon are set in Settings → Boards. The Owner
can grant access to individual boards and integrations. Viewers read; Admin and
Owner edit. Scoped Admins edit granted documents but cannot create or delete
boards or integrations. Scoped containers are the union of container targets
on granted boards; host-wide pages are unavailable. Suggestions require Admin
and obey visibility. See [login.md](login.md) and [api.md](../api.md).

## Adding widgets

Every tile is added from one picker: **Add widget** on a board's read page
(it opens the picker over the board, saves the one addition and closes),
or **Edit board → Add widget** and a section's **Add widget** (the addition joins the
edit). Tiles go into the section the picker was opened for (from the read
page, the first; a board without sections gets one); nothing makes a new
"Widgets" section. The palette's **Add widget** and **Add link** open it on
the current board, else on Home. Tabs:

| Tab | Holds |
|---|---|
| **Widgets** | **This host** (Hobnail's widgets, below), **Utilities** (Clock, Markdown note, Link list, Weather, RSS / Atom), **Your services** (the widgets of saved connections, one click each), **Connect a service** (detected services first, then the catalog; the connect form opens here, see [integrations.md](integrations.md)) |
| **Apps** | web apps detected on this host, as branded link tiles |
| **Containers** | container status tiles |
| **Links** | a single link tile; config-file bookmarks as suggestions |

A widget that needs a value first (a weather tile's location, a feed's URL,
a note's text, a list's links) asks for it inside its card and adds with
**Add**; everything else adds in one click. Weather and a feed say
so when they need provider internet access and it is off, with the switch.
A widget's options are changed only in its tile's **Customize** panel.

## Hobnail widgets

Live widgets drawn in the browser from data Hobnail already collects, so
they need no service, credential or extra server memory. They belong to the
built-in `hobnail` integration, created the first time one is added and
never listed under Settings → Integrations. The picker draws each one live
from this host (inert, with its default options), not an example, except
Docker disk, which only describes itself there so browsing never makes
Docker measure. **Add** puts it on the board at once.

| Widget | Shows | Data |
|---|---|---|
| Containers at a glance (12x3) | what needs you in a sentence over a ribbon of every container (one block each, wider for more memory; needs you, running fine, stopped); names and blocks open the container | containers and stats |
| Since you last looked (4x3) | the greeting set in Settings › General (else the local date) and the time, and the starts, crashes and alerts since your last visit to a page showing it (the last 24 h on a first visit, or one under five minutes ago); it says which window it counts | `/api/v1/overview?since=` and `localStorage["rh-seen"]` |
| Needs attention (8x4) | running, stopped, problem and firing-alert counts, the containers that need you and firing alerts, clean stops, alerts of the last 24 h | `/api/v1/overview` (refreshed on alerts and every 15 s) |
| Host overview (6x3) | eight equal cells: CPU, memory, the fullest disk with what is free, network, then swap, load, uptime and temperature (or "No sensor"); every value over time has its live trend, the disk a meter | the `system` stream |
| Stack health, last 24 h (12x4) | each stack's running of total and its 24 h strip (15-minute cells: running, restarted, problem, stopped) | `/api/v1/strips` and the container list |
| Memory by container (6x4) | a treemap of running containers' memory, coloured by stack, filling the tile; small ones fold into "others" | the `stats` stream |
| Host charts, last hour (12x4) | CPU, memory and network in/out over the last hour with event markers; drag to open that window in History | `/api/v1/overview` (Recharts, loaded lazily) |
| Top containers (4x4) | the busiest running containers by CPU or memory (3–12), each linked to its page, with a trend of its last samples | the `containers` and `stats` streams |
| Stacks (4x4) | each compose stack, running of total, a pip per container in its state, linked to the stack filter | the container list |
| Recent events (4x4) | what happened, newest first (5–20; new ones arrive at the top, read again when a container changes): started, exited (code), stopped, health, out of memory; a crash or out-of-memory is red; each container links to its page and its logs at that time. Option: include clean starts and stops (on) | `/api/v1/history?metric=none&events=all` |
| Log tail (6x4) | the last 5–30 lines of one container, every 20 s (empty: the busiest running container) | `/api/logs/download?tail=` |
| Docker disk (4x3) | what could be reclaimed (as Docker reports it) and the largest reclaimable kinds (images, containers, volumes, build cache), Docker's whole footprint and when it was measured; it opens the Host page's Docker disk section with the commands. Asked when the tile is drawn and again every 10 minutes while it shows (every minute after a failure), never by the server on a schedule; Hobnail never removes anything | `/api/v1/docker/disk` (kept 10 minutes) |
| History chart (6x3) | one series (CPU, memory, disk, load, network in/out, temperature, swap) over 1, 6 or 24 h: the value now, the peak marked with its time, the scale and the first and last sample times | `/api/v1/history?metric=` |

### Sizes

Every widget fills its tile at any size the grid allows and steps down as
the tile shrinks, by its own width and height: secondary words go first,
then rows become one line, then the least important cells (the host keeps
CPU, memory, disk and network). A label never shows without its value and a
row is never cut in half: lists draw the rows that fit and link the rest as
"+N more" to the page that lists them all. Only the log tail and the host
charts scroll. A tile cannot be resized below its widget's minimum (most
Hobnail widgets 3x2), with the corner handle, the keyboard or the Customize
panel, and a new tile arrives at its widget's default size (the sizes in the
table). On a phone tiles grow with their content instead.

### One look for data

- A value over time (CPU, memory, swap, load, network, temperature, a
  container's CPU or memory, a history series, the next hours' temperature)
  is a **trend**: the same sparkline everywhere, a 1.5 px line in the
  series colour over a soft area, with a dot on "now".
- A share of a fixed total (a disk, a provider's meter) is a **meter**: a
  6 px rounded bar that turns amber from 80 % and red from 90 %.
- N of M things (the containers of a stack) are **pips**, one per thing in
  its state's colour.
- Status over time is a **health strip** (15-minute cells).
- Colours mean the same everywhere: green ok, amber warning, red problem,
  grey stopped or unknown. Numbers that tick use tabular figures and fade in
  when they change (not with reduced motion).

A healthy tile carries no badge. Only a problem (Stale, Error, Missing)
or a live connection that is not delivering (Connecting, Reconnecting,
Paused) shows one. Host cells, Top
containers, Stacks, Memory, Needs attention and Since you last looked follow
the live streams; the counts and events are read again soon after a
container changes; a History chart ends at the live sample between its
minutely reads.

The server only validates the options and names the view
(`{"kind":"hobnail","view":…,"options":…}`), and draws that body at once
instead of through the background fetch (as it does for the clock, notes
and bookmarks). Viewers see what their role and scopes allow on the pages
these widgets draw from.

Tiles: a Hobnail tile has its view's glyph in the brand colour, a short
caption ("This host, live", "Top 5 by CPU", "CPU · last 6 h") and its
title links to the page with the full data (Host, Containers, History,
Alerts, Logs) unless the tile has its own link. Provider tiles are titled
by the widget ("Clock", "Host overview"), prefixed with the integration's
name only when that integration was renamed or the provider has several
widget kinds. The read page leaves out sections with no tiles; the editor
keeps them.

### Widget options on the board

A provider widget's own options (History: metric and range; Top containers:
sort and count; Log tail: container, chosen from the containers that exist,
and lines; Recent events: count and clean starts; Clock: zones, 12-hour,
calendar) are at the top of the tile's **Customize** panel. They save to the
widget's placement as they change (`PUT /api/v1/providers/placement`) and
the tile redraws; the board's Save and Cancel do not apply to them, and the
panel says so. A widget not saved on the board yet cannot change options.
Admins only; a scoped admin needs the board and the widget's integration.

The clock sits on the same tab and also adds in one click (its zones
default to `local`, the browser's own zone). Widgets that need something
typed first (the Markdown note, bookmarks, weather, RSS) open their setup
dialog. Third-party integrations come after them.

### Feeds

An RSS / Atom tile (`ui/FeedWidget.tsx`, a lazy chunk) looks like its
source because of what the feed itself says: its title, icon, images,
categories and authors. Its one-line head is the feed's icon (or its first
letter on its accent, never the generic badge), its name linking to its site
in a new tab, and a quiet refresh button (`r` while focus is in the tile; a
spinner, and "Updated HH:MM" in its tooltip). Healthy, it carries no badge.

Its layout follows the tile's own size, never the viewport's:

| Tile | Layout |
|---|---|
| up to 2×2 | the latest headline (three lines) and its age |
| 3 wide, 3 tall | compact rows: headline (two lines), age at the end |
| 4×4 | rows with a 56 px square thumbnail on the right; category or author, age |
| 6×4 and wider | rows with a 96×64 thumbnail, the summary open, category chip, author, age |
| 4 wide, 6 tall | a lead story over its 16:9 image, then 4×4 rows |
| 8 wide | two columns of rows; when it is also tall and the feed has images, cards |

Thumbnails show only when at least half the entries have one, so rows line
up; a row without an image takes the no-image layout and its headline the
room. A text-only feed never gets image slots, a lead story or cards; tall,
it opens its summaries instead. Only whole rows show (never a scrollbar);
the rest is a "+N more" link to the site. Images keep their space while
they load (a shimmer) and show the feed's letter if they fail. The accent is
the icon's own colour, read from the proxied icon in the browser and
clamped to 4.5:1 on the tile in both themes (a hue from the name without
one); it marks only the unread dot, focus, the hover underline and the
category chip.

Rows are links (new tab, `noopener noreferrer`). Opening one (click, Enter
or middle-click) marks it read: its dot goes and it dims. Read entries are
kept per feed in this browser only (at most 200), never sent to the server.
The list is one tab stop: Up and Down move, Home and End jump, Right and
Left open and close a summary in the compact tiers, Enter opens. Loading
shows skeleton rows; no entries says so; a failed refresh keeps the rows
with "Showing last update"; a first failure says so with Retry. The tile's
minimum is 2×2.

## The Home board

The Overview page is now a board. Every install gets a **Home** board,
created once when the server starts (new and upgraded installs alike):

| Section | Tiles (12-column canvas) |
|---|---|
| Now | Containers at a glance (12x3), Since you last looked (4x4), Needs attention (8x4) |
| This host | Host overview (7x4), Memory by container (5x4) |
| Containers | Top 5 containers by CPU (4x4), Stacks (4x4), Recent events (4x4) |
| Widgets | the config file's `[[widgets]]`, when there are any |
| Bookmarks | the config file's `[[bookmarks]]` as Link list tiles, one per group (moved once, also onto an existing Home board) |

On a phone each section reads left to right, top to bottom: what changed
and what needs attention first, then the host and its last day, then the
containers. Installs seeded before these widgets existed keep their Home
board as it is; add the new widgets with **Add widget**. The widgets belong to the built-in Hobnail
integration (made if missing). A Log tail is not seeded: without a chosen
container it follows whichever container is busiest, which is not a stable
thing to look at first.

- A board already named Home (made by an older guided setup) is left as it
  is; the new board is then named Overview.
- `/app` opens it (the Home board setting; an older default board is used
  only when there is no Home board).
- It is an ordinary board afterwards: edit, restyle, rename, share with a
  scoped account or delete it. Deleting it clears the Home board setting and
  it is not created again; choose another board as Home board in
  Settings → Boards, or use **Set as home** on a board (unscoped Admin/Owner).
  A confirmation appears after saving, and Settings marks the home row.
  The sidebar uses the board’s saved name. A scoped account sees the Home entry only when the
  board is granted to it.
- `/app/overview` opens it.

## First board

[Guided setup](login.md#guided-setup) adds the owner's selection to the Home
board, as sections under its host section, and opens it. If the owner
selects nothing, Home opens with its Hobnail widgets. Without a Home board
setup creates one named Home from the selection, which then opens with Add
and Discover when empty. Those actions open the standard board editor and
picker.

There is no board tour: the board's controls (Add widget, Edit board) are
labelled and explain themselves.

## Wall mode

Wall mode shows one board on its own, full screen, for a TV or a tablet
on the wall: no sidebar, top bar or bottom bar, and nothing to edit.

- **Turn it on** with **Wall mode** on a board, with `w`, from the palette (**Wall mode**, or
  **Wall mode, cycling boards** when there is more than one board), or by
  adding `?wall=1` to a board's address:
  `/app/boards/<id>?wall=1`.
- **Cycle boards** with `&cycle=<seconds>`, from 30 to 3600
  (`/app/boards/<id>?wall=1&cycle=120`). The boards come in the order of
  the sidebar and wrap round. The next board is read before the swap, so
  it appears at once; if it cannot be read, the wall stays where it is and
  tries again next turn. A cycle outside 30 to 3600, or not whole seconds,
  is ignored: the wall shows its one board.
- **Leave it** with `w`, with Esc, or with **Exit wall mode** in the top
  right corner. The button shows when the pointer moves, the screen is
  tapped or it has keyboard focus (Tab once), and fades out again after 3
  seconds. Esc first closes whatever is open (the palette, a dialog, a
  menu) and leaves wall mode only when nothing is.
- The text is larger on wide screens (1400 px and up, again from 2200 px),
  and the tile rows grow with it; headings and big figures stay at 24 px at
  most, the top of the type scale. The board is for looking at: its tiles
  and section headings answer neither the pointer nor the keyboard (they
  are inert, so Tab reaches only Exit wall mode), sections cannot be
  folded, and the expand and refresh controls are hidden.
- **Back** after leaving goes where it went before wall mode: turning it
  on and off again (with `w`, the palette, Esc or the button) leaves the
  browser history as it was.
- Live updates keep coming over the one stream, as on any board.
- **The screen stays on** while the wall shows, where the browser allows
  it (the Screen Wake Lock API). Browsers offer it only on a secure page:
  HTTPS, or `localhost`. Over plain HTTP on a LAN address the screen
  follows the device's own sleep settings; turn those off on the device
  instead.
- **When the session ends** (signed out elsewhere, or expired), the wall
  notices on its next board read or when the live stream drops, and goes to
  the normal sign-in page. Signing in returns to the same wall address,
  cycle included.

## Refresh failures

When a configured widget refresh fails, its tile keeps the last successful
reading and shows a stale badge with its age and the latest failure reason.
A failure before the first successful refresh shows the error by itself.
The next successful refresh replaces the reading and clears the badge.

Generic HTTP integration tiles show evidence from manual connection tests.
A failed retest retains the timestamp and latency of the previous successful
test with a stale badge and the failure reason. See [Integrations](integrations.md).

Add widget saves one tile in place, keeps the other widgets live, and scrolls
the new tile into view with a brief static outline. The picker marks widgets
already on the board and uses saved service data where available; a connected
service without a tile shows a connection note instead of sample readings.

Customize closes with Escape even when the board contains the container ribbon;
an open choice list inside the panel takes Escape first. Long titles wrap,
and the title field reports its 80-character limit and any shortened paste.
Editor tools have their own row; phone editor titles wrap across the available
width. Cancel asks before discarding changed layout and its saved draft.

The widget-options save model remains separate: options are stored on provider
placements, outside `BoardDocument`. A single Save/Cancel/Undo model needs
validated option values in the draft and an atomic board-and-options save API,
including placement revisions for concurrent edits. Moving only the client
controls to board Save would risk partial saves and lost option changes.

Failed widget tiles offer Retry and, for administrators, their connection or
widget settings. Failure timestamps say Last attempt or Last success; they do
not claim a failed read updated the data. Retry uses the existing 30-second
refresh limit and checks that the widget belongs to a board the viewer can see.
Loading placeholders match the widget's cells, chart, list, ribbon, memory map
or log, and are static for every motion setting. Board controls have 44 px touch
targets on phones. The ribbon key distinguishes red problems and amber warnings.
New installs start with one host summary and one stacks summary; detailed host
charts and stack health remain available in Add widget. Saved boards stay intact.
