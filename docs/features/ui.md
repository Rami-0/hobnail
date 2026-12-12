# The interface

A React client (TypeScript, Vite), served by Rust from the same binary.
UI SDK primitives are wrapped in `web/src/ui/`; Lucide supplies icons,
Recharts full charts and plain SVG the small graphics. No web fonts or CDN. Dark first, light follows the
OS, the ◐ button overrides it per browser.

- **Sidebar:** pages, then every compose stack with running/total counts and its
  containers (status dots; pulsing while starting or restarting; stopped ones
  dimmed), each with its logs icon. A stack's name opens it in the table; its
  chevron folds it. Filter box: the text stays while you move between pages
  (until cleared), Enter opens the first match, Down moves into the list. The
  open container's item is scrolled into view. Over 1100 px the toggle
  collapses it to an icon rail (remembered); from 700 to 1100 px it is a rail
  that the toggle opens over the page (the page keeps its place under the
  scrim). The rail's "Stacks" item opens the sidebar with the filter focused.
  The foot has the live indicator, Hobnail's own memory ("Hobnail · 4.1 MiB",
  VmRSS of its own process from `/proc/self/status`, shown with the usage
  rings to accounts that see them; it moves only for a change of 0.1 MiB or
  once a minute; it takes only the room left beside the version and shows
  whole or not at all), the shortcuts button and the version, which is never
  shortened.
- **Phones (under 700 px):** a bottom bar (Home, Containers, Logs,
  Alerts, More). "More" opens the drawer with the account menu, Sign out
  and theme controls. "More" is marked current on Host, History and
  Settings. A closed drawer is out of the tab order; an open one makes the
  page behind inert, has a Close button, and Esc or Back closes it (Forward
  then opens it again).
- **Top bar:** breadcrumb, search, CPU / MEM / DISK chips with sparklines
  (they open the Host page), theme, account. On phones the top bar keeps
  the page name, page actions and search. Signed out the account control
  is a plain "Sign in" link back to the page; signed in a menu with who you
  are and Sign out.
- **Command palette:** `Ctrl/⌘ K`. Pages, bookmarks, containers, settings
  sections and actions. A container opens its Hobnail page; under it come
  "Logs: X", "Open service ↗" (when it has a link) and, signed in, "Edit X"
  (its display name, group, icon, link). Signed in, "Add bookmark", "Add
  widget", "Add channel" and "Add alert rule" open those dialogs (in place
  when the page has them). One action per theme ("Theme: Light", …), plus
  "Keyboard shortcuts" and "Sign in" or "Sign out". Matching runs from
  whole name, to name start, to word start, to anywhere in the name, to
  keywords; last come names holding the typed letters in order (2 or more:
  "nxc" finds Nextcloud), which never rank above any earlier tier. With no
  query, the last 5 picks still on offer come first under **Recent**; the
  browser keeps up to 20 (`localStorage["rh-palette-recent"]`, never sent
  to the server; web searches are not kept; with storage blocked they last
  until the page reloads). A query
  that matches nothing selects nothing: Enter does not send it to the search
  engine; arrow down to the "search the web" row (`page.search_url`; a typed
  `http(s)://` address opens as it is). Home,
  End, Page Up and Page Down move in the list. Escape closes the palette
  without asking to discard the query. On touch it has a close button.
- **Home:** the sidebar's first entry (and the bottom bar's) is the Home
  board, an ordinary board drawn by the board renderer, so it is edited,
  restyled, rearranged or deleted like any other (Edit, Style, Add). Every
  install gets one, created once at start: Host and Needs attention, then
  Top containers, Stacks and Recent events, then CPU and memory over the
  last 24 hours, and the config file's widgets and bookmarks
  ([boards.md](boards.md#the-home-board)). `/app/overview` opens it; it is
  not repeated in the sidebar's board list. `/app` opens the default board,
  which is Home unless another board was chosen (Settings → Boards sets
  both). Without a Home board the entry opens the default board.
- **Needs attention** (a Hobnail widget): running, stopped, problem and
  firing-alert counts, each a link to the filtered list; then the containers
  that need you with the reason inline ("unhealthy for 41 min", never longer
  than the container has been running, plus the first line of the failing
  health check for Admin/Owner; restarting, exited, recovered after a
  problem in the last hour) and the alerts firing about the host, a widget
  or a URL. The probe line is looked up for the first 5 unhealthy
  containers only (one `docker inspect` each, Admin/Owner only). It lists at
  most eight rows, then "N more problems"; its foot links clean stops and
  the alerts of the last 24 hours. "Problems" is the same count as the
  table's "Problems" filter and the tab title
  ([containers.md](containers.md#problems)).
- **Alerts:** firing incidents and the alert log link to their subject (the
  container, the Host page, the widget, the URL), name the rule and show a
  clock time ("since …" in one right-aligned column); rows about a container
  have their logs at that moment. For Admin/Owner, channels and rules are the
  shared settings lists and dialogs (their only home) ("Add channel", "Add rule",
  "Send test", the rule switches, edit, delete) and a firing rule's name
  opens its dialog; Viewers see the read-only tables.
- **A config change elsewhere** refetches affected data without reloading.
  Unsaved forms keep their input and report conflicts on save.
- **Requests:** JSON API requests time out after 30 seconds and offer a retry;
  live event and log streams stay open independently.
- **Caching:** configuration, sessions and probe JSON are `no-store`;
  the app document is `no-cache` without a session, and hashed assets are
  immutable. Authenticated responses are `no-store`.
- **Pages:** Home (the Home board), Containers
  (dense table: filter, sort, group by stack or flat; sort and grouping are
  remembered, filters are not; phones get stacked rows and a "Sort" select
  with a direction button in the toolbar; grouped and sorted by CPU or memory, the stacks
  follow their top row; states read "healthy 6 d" and are never cut; long
  stack names ellipsise with the full name on hover; the count says how
  many rows are in collapsed stacks), container detail (charts, timeline,
  ports and links, labels with Compose and image bookkeeping folded,
  matching alert rules), History, Alerts, Settings, Login.
- **Container detail** tabs: Overview, Logs (the log viewer itself, at
  `/app/containers/<name>/logs`, under the same header and tabs), Metrics
  (network, block I/O, PIDs, throttling, OOM), Inspect (env values, commands
  and health-check output only for Admin/Owner), Processes (commands require Admin/Owner), Events.
  The header has "Open" (when the service has a link) and, for Admin/Owner, "Edit";
  its sub-line is `name · image · stack · id` (the name only when a display
  name differs). Every tab link keeps the range, and a tab or range click
  keeps the scroll position. On a phone the tab strip scrolls with the
  current tab in view and a fade on the edge that has more; tables (ports,
  networks, mounts, processes) become label / value blocks, so nothing
  scrolls sideways. Tiles: State, CPU, Memory, Restarts (1 h) and, with a
  health check, Health check. A range that is mostly empty says how much history
  there is and links the shortest range that holds it; Metrics charts that
  stayed at zero are one line of text. Viewer Inspect values are redacted; signed-out requests go to sign-in.
  "Why is this red?" sits on top of every tab: for a failing health check,
  since when and how many in a row, "Logs around HH:MM" and, for Admin/Owner, the
  probe's first line and Docker's last five checks (folded on a phone);
  Viewers receive no probe output. "Since" is never before the container's own start: a
  container recreated under the same name does not inherit the old one's
  failing time.
- **Logs** one click from everywhere a container is named (see
  `docs/features/logs.md`); the Logs nav item is current on every logs page.
- **Keyboard:** `g` then `o c h l y a s` jumps to a page (Home,
  Containers, Host, Logs, History, Alerts, Settings), `j/k` moves in lists
  and Enter opens the row, `l` opens a container's logs, `/` filters the page
  where it has a filter (Containers, logs) and opens the palette elsewhere,
  `w` turns a board's wall mode on and off (see
  [Wall mode](boards.md#wall-mode)), `?` shows all shortcuts. They are off while you type in a field.
- **Themes:** Dark, Light, Ember, High contrast (the theme button opens a
  keyboard-accessible menu of all five choices, marks the current theme
  and announces a selection; the choice is kept per browser, and
  Settings → Appearance sets the default for browsers that have not chosen),
  all on the brand palette (`docs/BRANDING.md`). Auto follows
  the OS between Dark and Light. Ember is a deeper, redder dark with the
  lighter brand orange as its accent. Every theme is checked for WCAG
  contrast by a test, including a 3:1 control border (`--ctl-border`) on
  every surface.
- **Install:** "Add to Home Screen" from the browser menu (a manifest and
  icons; no service worker, so nothing works offline). The installed app has
  a reload button in the top bar. The tab title and favicon show the number
  of problems ([containers.md](containers.md#problems); firing alerts are not
  added), refreshed once a minute while the tab is hidden.
- **Live:** one SSE stream per tab carries JSON events. Topics follow the
  mounted page. The stream closes on pagehide and after ten seconds hidden;
  return reopens it. Whenever it opens again (a return, a dropped
  connection, a Hobnail restart or upgrade) the page reads its data again
  once, so nothing changed meanwhile stays wrong; a part of the page that
  failed while the server was away is drawn again, and the first data a
  page asks for is tried again until the server answers. New builds offer
  reload; a page whose code the upgrade replaced reloads by itself, once.
- **Charts:** drawn in the browser from JSON series; hover for values, drag
  to zoom, gaps stay gaps.
- **Theming:** every color is a CSS variable (the token list is in
  DESIGN.md §11.2); `data/custom.css` loads last (editable in Settings →
  Appearance). Moving onto the brand tokens renamed or re-pointed a few
  tokens; for an existing `custom.css`:
  - `--ctl`, `--border-2`, `--accent-bg`, `--glow`, `--pop` and `--fs-label`
    still **read** correctly (they alias `--ctl-border`, `--ctl-border`,
    `--accent`, `transparent`, `--shadow-2` and `--fs-micro`), but **setting**
    one of them no longer recolours anything: set the new name instead.
  - `--border` used to be every hairline. Panel outlines, table rows and
    dividers now use `--line`; `--border` is the stronger outline of dialogs,
    menus, the palette and the primary panel. A `custom.css` that set
    `--border` to recolour panels should set `--line` as well.
  - `--fs-micro` is now 11 px (uppercase labels; same as the old
    `--fs-label`); the old 12 px size is `--fs-xs`.
  - Settings › Appearance warns when the saved `custom.css` sets one of the
    retired names (or `--border` without `--line`) and names the token to set
    instead.
- **Components:** shared interaction wrappers live in `web/src/ui/` and
  styles in `web/src/styles/`. UI SDK is pinned exactly to 0.1.0-beta.10,
  published 2026-11-18 under the owner's sole seven-day age exception.

- **Motion:** three duration tokens and one easing (DESIGN.md §12.6):
  `--dur-fast` 100 ms colour, background, border and opacity on hover,
  focus and press; `--dur-base` 150 ms popovers, menus, toasts, chevrons,
  the switch thumb; `--dur-slow` 200 ms dialogs, their backdrop, the drawer
  and its scrim; `--ease` for all. A jumped-to row's highlight fades over
  3 × `--dur-slow`. No looping animation except the busy spinner.
  Only opacity and transform move; nothing animates per log line or per live
  tick (meters change at once). A `<details>` you open unfolds; a removed
  list row fades where it was and is out of the pointer's way at once.
  Navigation is client-side; the shell stays mounted. Reduced motion
  disables transitions and animation.
- **Page changes:** real `/app` URLs preserve route/range/dialog state;
  lazy routes load inside the persistent shell. JavaScript is required.
- **Loading:** a static loading mark appears before JavaScript starts.
  Content that comes after the page (a first sample, a
  widget's first answer, the first log lines) waits as a skeleton on a busy
  region; a skeleton shows only after 150 ms, so a fast answer never
  flashes, and keeps the size of what replaces it. A quiet
  container's live tail says "No lines yet" once connected. A full page
  load shows a 2 px line after 150 ms, and a page tab or range you click is
  marked at once; a navigation that does not happen (a dismissed "leave
  site?") clears it at the next press or after 10 s. Live regions are
  updated in place, every list item keyed (a container, a rule, a mount), so
  focus, a text selection, a sideways scroll and an open "Show N bridges"
  survive an update (the Host page's 3 s poll too); ranked lists (Top CPU,
  the memory map, the process tables) are re-used by position so a re-sort
  moves nothing on screen, and a focused row keeps its container. When the
  live stream stops, a pill at the bottom of the screen (above the tab bar
  on phones; clicks go through it) says since when; the page keeps
  reconnecting (5 s, then longer, up to a minute; not while hidden) and the
  pill goes when the stream is back. A log pane says "Disconnected,
  retrying" and the line counter adds it. A board tile that cannot be drawn
  says so in its own cell, with Retry, and the rest of the board stays; a
  part of the sidebar that fails vanishes and the sidebar stays.
- **Empty and error states:** one component (icon, one-line title, one
  sentence, at most one action), rendered by React: first use (no
  containers, widgets, bookmarks, events, rules), no match (the containers
  filter, the `/logs` list, a log filter that hides every line: "Clear
  filters"), good news ("Nothing is stopped", "No problems", "Nothing has
  fired yet"; not while Docker is unreachable, when container alerts cannot
  be evaluated) and errors. Docker unreachable is one banner on every page,
  with the raw error under "Details", that comes and goes with the live
  updates: a calm "Docker isn't connected" with a link to the install guide
  while Docker has never answered, a problem ("lost its connection") once it
  had, also when a Docker that is still connected stops answering (checked
  every 15 s while a page is open, so it shows within about 20 s); Needs attention then says the state is unknown
  instead of "all clear". A failing widget says the cause in plain words ("Refused:
  nothing is listening there", "No answer in time") with the raw error under
  "Details".
- **Controls:** every control has hover, pressed (shown at once), disabled
  (50 %) and the one 2 px focus ring (drawn inside parents that clip). The
  rule switches, System tiles, Recording and the reorder arrows save on
  change and show the new state at once (busy, not greyed out); a refusal
  puts them back, with a message. Too many sign-in attempts: the login says
  how long to wait, counts down and keeps the button off until then.

`page.columns` and per-group `columns` from v1 no longer have an effect (there is
no card grid); `layout = "list"` makes the flat table the default view.

## Setup and catalog

- **Guided setup:** after the owner account is created, four named steps
  (Look, Services, Connections, Finish; Connections only when something
  chosen needs an address) add the chosen services to the Home board,
  under its host widgets. The draft is saved in SQLite and resumes in
  another browser; Finish lists incomplete items; one commit saves the
  board. If setup cannot load or save, it offers Retry and
  Sign in. Details: [login.md](login.md#guided-setup).
- **Integration catalog:** a board's **Add widget** picker, under Connect a
  service, lists every provider with a connection (detected ones first); a
  new integration's form links to the provider's documentation (new tab).
  One schema-driven form per provider, a connection test, optional
  certificate pin confirmation, then its widgets, added to the picker's
  section. Settings → Integrations edits, tests and removes connections
  ([integrations.md](integrations.md)).

## Sizes, engines and touch targets

- Tested from **360 px** phone width up to 2560 px, at tablet portrait and
  landscape and at 200% zoom (emulated as 720 × 450 at device pixel ratio 2),
  in Chromium, Firefox and WebKit, light and dark, with and without reduced
  motion (`scripts/e2e-matrix.sh`). No page scrolls sideways at any of these
  sizes. Real phones, tablets and screen readers have not been checked yet.
- Touch targets are at least **44 px** on coarse pointers (touch) and below
  700 px, and at least **24 px** on a fine pointer (mouse) at 700 px and up;
  small controls get the larger hit area without changing their look. This
  rule is accepted pending owner sign-off (DESIGN.md §11.3).

## v3 design system (Wave 1)

Strict type scale with tabular numbers and calm zeros; primary / secondary /
ghost panels; **24 h health strips** per container and stack; charts with a
shared crosshair, drag-to-zoom (History, Host), event markers, a "yesterday" line and
legend toggles; ranked "Needs attention" on the Home board. Themes: Dark, Light, Ember, High contrast (contrast-tested).
Keyboard: `Ctrl/⌘ K` palette, `g` then `o c h l y a s` for pages, `j/k` rows,
`?` cheat sheet, `l` logs of the current container, `w` wall mode on a board. The tab title and favicon
show the number of problems. Installable as an app (manifest and icons; no
service worker, no offline page, no data caching); a bottom bar on phones. Decisions: DESIGN.md §10.

All application data requires login; scoped accounts see only granted data.
See [login.md](login.md). Boards and the Account page are also part of the shell.
The old UI is on `rust-only`; retired URLs return 404, with a link at `/`.

The command palette matches Settings controls and common terms (for example,
backup, invite and password), and `logs <container>` opens that container's
logs even when it has a different display title. Boards, including the home
board, are listed once under their saved names; searching “home” also finds
the current home board.

`web/e2e/findability-check.mjs` checks the static loading mark, home-board
selection and confirmation, setting and logs searches, keyboard theme
selection, shortcut groups at 1440 and 390 px, and the visible wall entry.
Run it only against a throwaway loopback instance with `HB_PASSWORD` and `OUT`.

Phone and touch sidebar stack toggles, log shortcuts and board-add controls use
44 px targets, matching the navigation rows.
