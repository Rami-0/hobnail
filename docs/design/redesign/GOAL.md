# Goal: the real app reaches the level of the approved sketch

Approved by the owner on 2026-11-29 ("I love this so much", then "make a goal
to reach that similar level on the real APP. GO"). Branch: `redesign`, based on
`ui-normalize`.

**Done** means a person moving between `sketch.html` and the real app sees the
same design and feels the same motion, with every real feature still working.

## The one rule that settles conflicts

`sketch.html` defines **look, layout and motion**. The real app defines
**features, fields, wording, permissions and behaviour**.

- Never remove or simplify a real feature because the sketch drew less of it
  (real connection forms, size steppers, error states, scoped-user limits…).
- Never add a feature the sketch only pretends to have. Mock-only in the
  sketch: its data, "Sketch options", simulated saves/tests/downloads, sample
  provider widgets, invented endpoints. Show real data or nothing.
- The ui-normalize decisions still hold: one path per function, widget-first,
  connections managed only in Settings › Integrations.

New behaviour the owner approved with the sketch (build these): the Home
headline and container ribbon; board miniatures and live hints in the sidebar;
usage rings at the bottom of the sidebar; Settings sliding inside the sidebar;
the stack tree folded under Containers; the container peek panel; expandable
tiles; the Add widget tray with previews; the motion setting
(Lively / Calm / Off).

## Rules for every stage

- All five themes (auto, dark, light, ember, contrast), taken from the
  sketch's tokens. Existing `custom.css` token names keep working as aliases.
- CSP is unchanged: `script-src 'self'; style-src 'self'; font-src 'self'`. No
  `<style>` injection, no style attribute strings in markup, no CDN. React
  `style={}`, CSSOM and the Web Animations API are fine. The sans font
  (Schibsted Grotesk, OFL) is vendored as a latin woff2 with its licence; mono
  stays the system stack.
- Motion: everything that opens also closes the way it came. Interruptible;
  never blocks input; focus management and Escape behave as before.
  `prefers-reduced-motion` and the Off setting stop all movement. Looping
  animation only for a problem-state pulse, the weather sky and skeletons, and
  none of it may run while the tab is hidden. Live updates must not replay
  entrance animations.
- Accessibility does not regress: keyboard paths, focus rings, names, 44 px
  touch targets, text contrast in all themes.
- Permissions do not regress: viewers and board-scoped users see nothing new
  that they could not see before (headline, ribbon, rings, miniatures, peek).
- UI primitives only in `web/src/ui/`; `scripts/guard.mjs` stays green. No new
  runtime npm dependency (motion is CSS + Web Animations).
- Budgets: the owner accepted more KB for useful things. Dist gzip 600 KB (was
  495; baseline 493.9), first route 180 KB unchanged (baseline 145.7), 60 KB
  per chunk unchanged. `perf-check` budgets unchanged.
- No personal data in the repo. Never touch the container on port 3200 or run
  `scripts/deploy.sh`.

This supersedes in `docs/DESIGN.md`: §1 "Fonts: system stacks only" and
§12.6 (motion). Update those sections as the stages land, and §12 values that
the sketch changes (radius, type, sidebar width).

## Stages

Each stage ends with: `scripts/web.sh run check`, `run test`, `run build`,
`run size`, `scripts/cargo.sh test` and clippy when Rust changed, the e2e
checks that cover the touched pages (updated where the design changed, never
weakened to pass), screenshots of the app next to the sketch, a commit, and a
deploy to port 3300 with the data backed up first.

### 1. Foundation: shell, themes, motion
- [x] Tokens and five themes from the sketch; vendored font
- [x] Motion tokens, motion setting (per browser), reduced motion
- [x] Shared primitives move like the sketch: button press, segmented thumb,
      switch, dialog / drawer / sheet / menu / toast / tooltip enter and exit
- [x] Canvas-and-sheet layout; page transition on route change only
- [x] Sidebar: sliding selection and hover, board miniatures, containers strip,
      host sparkline, alerts badge, folded stack tree, Settings drill-in,
      collapse to rail, usage rings; footer with live state
- [x] Top bar with theme button (colours spread from it); phone drawer and
      bottom bar

### 2. Boards
- [x] Home headline and container ribbon (all fine, one, many, loading,
      Docker unreachable, no containers)
- [x] Every real tile kind and widget state restyled to the sketch
- [x] Expand a tile (grows from the tile and returns to it); container peek
- [x] Edit mode: lift, tool pill, tiles make room while dragging, remove and
      undo animate; sections fold smoothly
- [x] Add widget tray with previews; Customize and Board style panels

### 3. Containers and logs
- [x] Container list, including phone rows
- [x] Container page and all its tabs
- [x] Logs: single, side by side, stack; all existing controls

### 4. Everything else
- [x] Host, History, Alerts
- [x] All Settings pages, Account, sign-in, setup, 404
- [x] Command palette, shortcuts, tour, banners, empty and error states

### 5. Acceptance
- [ ] Screenshot comparison of every screen against the sketch, in dark and
      light, desktop and phone
- [ ] All e2e checks, a11y-check and perf-check
- [x] Independent review (Fable) with all major findings fixed
- [x] `docs/DESIGN.md` updated; pull request opened

## Status

Update this section as stages land: what shipped, what differs from the sketch
and why, and what is left.

### Stage 1, Foundation (2026-11-29): built and checked, not deployed

Shipped: the sketch's palette for all five themes in `tokens.css` (every
older token name an alias); Schibsted Grotesk vendored (latin variable woff2
and OFL in `web/src/assets/fonts`); motion tokens and the Lively / Calm /
Off setting (`rh-motion`, Settings › Appearance, Account, palette; reduced
motion wins); layers that leave the way they came (`ui/motion.ts`,
`ui/presence.ts`, `<Presence>` in Dialog and Toaster), menus / select lists
/ tooltips on the SDK's starting and ending styles, button press, a sliding
thumb in every segmented control, the springing switch; the canvas-and-sheet
shell; the sidebar (Jump to…, board miniatures from the bootstrap's new
`tiles`, glide and hover pill, containers strip as one aggregate, Host CPU
line, alert count, stack tree folded under Containers, Settings sliding in
with a back row, rail, usage rings replacing the top bar's vitals, foot);
crumbs and the theme spread (View Transitions) in the top bar; the phone
drawer and bottom bar; the page rising on route changes only.
`web/e2e/shell-check.mjs` samples each motion frame by frame in real time,
with reduced motion and with Off.

Differs from the sketch, and why:
- The window still scrolls; a fixed frame keeps the sheet's corners round
  (keyboard scrolling, find in page, phone toolbars and the browser checks
  keep working).
- No blur behind dialogs (it cost ~300 ms per opening in software
  compositing) and no "page shrinks behind a layer" (a transform on the sheet
  would move its fixed children).
- The brand keeps the real Hobnail mark; Home stays "Home"; the live pill
  says the real state words; the version shows the version (build sha in its
  title).
- Light status and copper colours are a step darker (4.5:1 on the canvas);
  inputs keep a 3:1 border.
- Settings pages keep their "Settings" heading and section headings until
  stage 4; the sidebar is their menu (a page picker in the rail and on
  phones). No hamburger in the phone top bar: More in the bottom bar opens
  the drawer (one path per function); the top bar has a search button there.
- Tooltips animate in CSS only; the shell check does not sample them (only
  charts use them).

Left: the deploy to port 3300 (not done in this pass, by instruction); the
dialog's first frame on a 150-row page is still ~110 ms (as before the
redesign, ~55–80 ms, plus the larger font); phone LCP is ~100–200 ms later
than before (the web font swaps in). Pre-existing check failures, unchanged
by this stage (same on the pre-redesign image): csp-check's
`picker-connect` step, a11y-check's 13 target-size findings at 390 px,
pages-check's "Home draws the host after the first sample", and perf-check's
LCP and phone load-task misses (35 against 33 on the same run).

### Stage 2, Boards (2026-11-29): built and checked, not deployed

Shipped: the Home board's headline and ribbon (`boards/headline.ts` holds
every sentence, unit-tested: loading, Docker unreachable, no containers,
all fine, one, two, many with "and N others"; stopped-cleanly containers
are not problems). The ribbon draws the containers this account already
sees, a cell per container sized by memory (square root, whole steps); when
they do not fit, problems keep their own cells and the rest merge by stack,
then into one; it is one listbox target and tab stop (arrows, Home, End,
Enter). A board-scoped account with no containers sees the board's name
instead. Names and cells open the container peek (`boards/Peek.tsx`: state,
CPU and memory with their recent samples, image, stack, uptime, health,
restarts, exit code, ports; Logs and Open full page). Tiles are surfaces
with a quiet title (a small service icon only for provider widgets), the
weather's sky, a note's paper, a link list's dock, stat cells, a centred
link, container and connection identity rows, widget states as the sketch
draws them; Add widget and Edit board sit in the top bar
(`app/TopTools.tsx`). Widgets and containers expand into a large view
grown out of the tile (lists show every row they already have; Top
containers up to 50, events 100, the log tail 100 lines). The host widget
turns its cells into tabs over one large chart with a crosshair when the
tile has room. Needs attention rows unfold (detail, probe answer, Open
logs, Details). The memory map glides when the shares really change.
Sections fold smoothly. Edit mode: lifted tiles with a copper edge, a tool
pill, a dotted canvas, FLIP glides (`boards/flip.ts`, transforms only) while
dragging, after keyboard moves, undo and redo, a dropped tile settling from
the pointer, Remove shrinking the tile, Undo popping it back; the picker is
a bottom tray of preview cards; the side panels enter and leave like
sheets. Dialog has `layout` focus / peek / tray (ui/Dialog.tsx). Fixed on
the way: every lift and float shadow was invalid (light-dark() around
shadow lists); the exit copy read a live computed style after the layer
left (no movement for some layers); the UI font is preloaded.

Differs from the sketch, and why:
- The board is the real 12-column canvas with rows: tiles keep their
  sizes; there is no "change width" cycle on the pill (Customize has the
  size steppers, the corner handle and Shift+arrows resize).
- On the default Home layout the host tile is too short for the chart, so
  it keeps its eight cells and marks; the chart shows in larger tiles and
  the expanded view (no value is dropped to make room).
- Memory map blocks are one colour by size (the sketch's look) instead of a
  colour per stack, which had no legend.
- No Undo toast after Remove: it covered controls at the foot of the page;
  Undo is in the edit bar and on Ctrl+Z. No drifting clouds on the sky
  (idle CPU); the sun stays.
- The Board style panel has no theme cards (the theme has one place,
  Settings › Appearance and the top bar button). The side panels stay
  non-modal beside the canvas on wide screens, as before.
- Top containers and Stacks rows still link to their pages; the memory map,
  the ribbon, the headline and container tiles open the peek.

Checks (image `hobnail-redesign:2662551`, fake instance, 150 containers):
board-check, board-motion-check (new), app-check, shell-check,
gallery-check, widget-sizes, setup-check, pages-check and csp-check pass
(pages-check and csp-check also needed stale steps fixed: class names of
the old host widget; picker-connect clicked a card in a closed picker).
a11y-check: 7 target-size findings at 390 px, all on the container
Processes table (stage 3), down from 13. feed-check: 2 failures on the
Settings integration card's feed name and icon, which fail the same way on
the stage 1 image. perf-check: 35 budget misses as at stage 1 (LCP on
every page, phone load tasks, live-update tasks on board, history and
Home); the Home target now measures (its ready selector was stale), with a
131 ms phone live-update task and a 424 ms phone INP (stage 1 image: 224
ms) that are left to look at.

Left: the deploy to port 3300 (not done, by instruction); Home's phone
live-update cost and INP above; the Add widget tray's first frame on a
throttled phone (the editor mounts under it, ~500 ms main-thread work, as
before the redesign); the dialog first frame and phone LCP noted at stage 1.

### Stage 3, Containers and logs (2026-11-29): built and checked, not deployed

Shipped: the container list as the sketch's card table (service plates
with initials or the served icon, a two-line name with the image, state
pills, the 24 h strip, CPU and memory with their sparklines, ports, Logs
and Open), state chips with counts, Stacks / Flat in the header, the stack
filter and Sort beside the search, stack rows with their strip and Stack
logs (compose projects), the count under the table; on a phone each row
shows name and state, the image, then CPU, memory and uptime with its
actions, no sideways scroll. The container page: plate, dot and name, the
sub line, Open and Edit; the tabs as one segmented control; "Why is this
red?" as the sketch's panel (title, since, detail, probe line, the last
checks in a fold, Logs around the moment) on every tab, as before; the
facts strip; the range bar (presets, Reset zoom, the chart layers as
chips); timeline, ports, alert rules and labels as cards of lines;
Metrics with its limits as facts, the charts and log levels; Inspect in
sections (image and process, runtime, network addresses, health-check
schedule, mounts, environment masked until Reveal); Processes with
sortable heads (44 px on touch); Events with chips, Older and Newest; a
tab's body rises in when the tab changes. Charts (container, Host,
History, the Home host tile): a card, the line over a soft fill, quiet
grid, event dots on the plot's floor, a copper brush while dragging; the
layers live in `ui/chartLayers.ts`. Logs: on the viewer (`?c=`, stack
logs) the containers list sits beside the panes and a tick adds or
removes a pane (panes glide, a new one comes in from the side, a closed
one fades and leaves); one toolbar (search with .* and Aa and its error,
Show, Range and the custom range, Wrap and Time switches, Pause, Download,
level chips with retained counts); panes with plate, Stack link, state,
match n/m with older/newer, Load older lines, Close, the stopped / error
/ not found / no access notes, line actions, level totals; two by two
for three or four panes on wide screens; "Jump to latest" rises and
sinks; JSON drops open and lifts away; the errors and warnings bars
unfold on a container's logs, with Side by side under them; under 760 px
the list and filters fold behind one button. A Logs crumb in the top bar
on the viewer. `web/e2e/logs-motion-check.mjs` samples every new motion
frame by frame in real time, and that Off and reduced motion land at
once; `web/e2e/stage3-shots.mjs` takes the screenshots.

Differs from the sketch, and why:
- Rows and names link to the container page (no peek from the list, one
  path); the image is a line under the name, not a column.
- No Yesterday chip on the container page: the container API has no
  yesterday series (History keeps it). Charts keep their axes and ticks
  (real scale and time); the sketch's "6 h ago … now" is the axis.
- Ports, the 24 h strip and the stack column are not on phone rows (the
  container page has them); Open and Logs stay.
- The logs picker page (`/app/logs` with nothing chosen) stays: tick up to
  four, Side by side, or open one; the sketch always has a selection. A
  single pane has no Close (the crumb goes back to the picker).
- Line actions float at the pane's corner rather than on the line (rows
  belong to pane.ts and are recycled while scrolling); Download is a direct
  link with its note in the tooltip, not a dialog. Wrap stays on by default
  (the stored preference).
- The search box keeps showing on phones; the list and the other filters
  fold behind "Containers and filters".

- Phone rows have no table head (sort is the toolbar's Sort, one path);
  measured, a visible head made every phone re-sort a 300 ms interaction.
- The 24 h strip is drawn without the sketch's hairline gaps (a mask per
  row cost paint while filtering 150 rows).

Checks (image `hobnail-redesign:6bc300f`, fake instance, 150 containers):
logs-check passes at both widths, dark and light (throttled phone: single
burst 52 ms, four-pane burst 64 ms; the stage 2 image 55 / 67 ms, and it
failed the check's last step for want of a Logs crumb link);
logs-motion-check (new) 18 steps, every motion sampled in real time with
Lively, Off and reduced motion; a11y-check 54 audits, 0 violations (the 7
Processes findings at 390 px fixed, and every new one); app-check (67),
pages-check, board-check (180), board-motion-check, shell-check, csp-check
(72 visits) and chunk-check pass. feed-check: only the 2 pre-existing
Settings integration card failures. Unit tests 225 pass. Size: dist gzip
564.0 KB (was 557.4), first route 148.0 KB, largest chunk 54.8 KB (the
charts vendor, unchanged); Recharts stays lazy.

perf-check, app / chart / logs, the stage 2 image and this one back to
back on fresh instances: 9 budget misses before, 12 after, all of them
near their limits and moving between runs (in three paired runs the
before side had 9 to 11). Measured differences that hold: logs desktop
load and live tasks unchanged; the four-pane log burst better (above);
phone CLS higher but under budget (containers 0.049 to 0.068, container
logs 0.027 to 0.054); Home desktop INP for filter-then-sort spread 136 to
248 ms after against 136 to 200 ms before. The misses after: LCP on every
page (as before), the phone load task of the list, chart and logs pages
(204, 291, 220 ms observer; before 215, 269, under 200 ms), one desktop
live-update task of 57.5 ms on the list.

Left: the deploy to port 3300 (not done, by instruction); the phone list's
CLS and load task and the desktop list's filter INP above, to bring back
under the stage 2 figures; a container's charts look sparse on a young
instance (real history only); Host and History still show each chart's own
layer toggles until stage 4 gives them a range bar.

### Stage 4, Everything else (2026-11-29): built and checked, not deployed

First, three defects from the stage 2 and 3 screenshots: running values read
"1 . 7 GiB", "05 : 05" because the vendored font's `tnum` swapped the
period, comma, colon, semicolon, percent and number sign for tabular-width
glyphs. The woff2's `tnum` now covers the ten digits only
(`web/src/assets/fonts/tnum-digits.py`, fontTools, run once), tabular
figures apply only to columns (td, `.num`, ticks, counts), and numbers are
in the UI font (mono stays for identifiers). The container list keeps Ports
at 1440 px with the sidebar open (hidden under a 1060 px page, 1160 in
Flat). The stack row's name cell drew a stronger bottom border than its
other cells (specificity), so the divider seemed to stop partway.

Shipped: `web/src/styles/sheet.css`, one page vocabulary lifted from the
container page (sections, cards of lines, label/value rows, folds, tables
in a card, the range bar, big numbers, skeleton shimmer), imported by the
lazy routes that use it. Host: CPU and memory cards with the big number,
meter, the CPU split as a coloured legend and a bar per core; memory facts
and Paging activity in an inset card; pressure, sensors (meter lines),
top processes, per-container use (meter lines) and the device groups as
tables (device by measure, else label/value lines); History with the range
bar and layer chips over the metric-group chips. History: the range bar
carries Average, Max and Yesterday (the old Compare checkbox and each
chart's toggles, now one place; Yesterday fetches and shows the comparison
together), the starts per day as day bars over their per-container lines,
the timeline as event lines with severity chips. Alerts: the firing count
as the hero, incidents, rules, channels and the log as cards of lines.
Settings: every page has its own title and the sketch's description
(`settingsDescriptions`); sections are cards whose lists run to the edges
(collections, revisions, boards, sessions, sign-ins); forms are field rows
with the Save bar at the foot; Appearance has theme preview cards for this
browser (the colours spread from the card pressed) and keeps the real
default theme as its own row ("New browsers, and browsers that have not
chosen, start with this"); Motion sits at its heading's end; Integrations
are cards with the service colour along the top, Edit / Test / Remove, and
Provider internet access, what each provider contacts and the advanced JSON
widgets as lines and folds of one card. Sign-in: the mark over one card, a
shake on an error. Setup: one card with the step count, a copper progress
line, the step sliding in, theme cards (and "Use the current default" for
the real null default). 404: the host's ribbon over "No such page" and the
two ways back. Shortcuts grouped as the sketch's inset cards; palette rows
name first; the tour card in copper rising with a spring, its target ringed
in copper; banners drop in once. `web/e2e/stage4-shots.mjs` takes the
screenshots.

Differs from the sketch, and why:
- Alerts keeps every section on one page (no Active / Log / Rules /
  Channels tabs): one URL per state, and the checks and links (`?add=`,
  `?edit=`) address sections that tabs would hide.
- Host keeps one metric group of history at a time (the real group chips)
  rather than all six groups at 90 px; Top processes and per-container use
  are no longer collapsible (sections, as in the sketch).
- Integrations' provider-internet switch is a line of its card with its
  state sentence, not in the toolbar; the toolbar's action is the real "Add
  a widget" (connections are made from a board), not "Add connection".
- The tour ring does not breathe (no loop outside GOAL's list).
- Settings keeps "Replay board tour" in its header (the check and the
  shortcuts sheet use it); the account menu is unchanged.
- The setup's theme step still saves a default (or none); there is no
  "Docker is connected" card beyond what the real discovery step shows.

Checks (images `hobnail-redesign:8acd8cb` … `9d44c6b`, fake instances, 150
containers): settings-check, pages-check, shell-check, csp-check,
chunk-check, board-check, board-motion-check, gallery-check,
logs-motion-check, logs-check, setup-check (35), m3-check, slice-check,
integrations-check (with `--services`) and app-check (74, on a fresh
instance; it fails after settings-check has run on the same instance, as
its order assumes) pass. a11y-check: 55 audits, 0 violations (its first
run found History's and Host's range moves and chips too close on touch;
fixed). feed-check: the same 2 integration-card failures. (Corrected after
the review: these steps were stale, not a "last fetch wins" question. Feed
connections are widget-only and deliberately left out of the integrations
list, `src/api/integrations.rs`; feed-check now asserts that.) m2-check
fails at "first board contains four chosen items", after the wizard.
(Corrected after the review: the wizard adds to the built-in Home board,
which already holds Hobnail's widgets, so the board never had exactly four
tiles, at 957b24a either; and the earlier "Could not load this content" at
"Select what to include" was not an error boundary in the app but the
check's two browsers reaching the server's 12 connections per peer, so lazy
chunks got 503. m2-check now runs one browser at a time and counts the
chosen items.) Unit tests pass. Size: dist
gzip 570.4 KB (was 564.0), first route 148.9 KB, every chunk under 60 KB.

perf-check, the stage 3 image (`6bc300f`) and this one back to back on
fresh instances: all targets 30 misses each side (LCP everywhere, phone
load tasks, Home phone INP and live update as before). Host and History,
after the chart placeholders stopped shimmering (they doubled the load's
main-thread time): Host phone busy 571 against 579 ms, History phone 1372
against 1349 ms, 11 misses against 10 (History phone live updates 50 to
65 ms against 47 to 61 ms). The earlier stages' regressions (phone list
CLS and load task, desktop filter-then-sort, Home phone INP ~450 ms) were
not reworked in this stage.

Screenshots (kept outside the repository; every page and
Settings tab at 1440 dark, a set in light, ember and contrast and at 390,
sign-in, setup, 404, palette, shortcuts; home, containers and a container
for the three defects).

Left: the deploy to port 3300 (not done, by instruction); m2-check's last
steps and feed-check's integration-card name; the phone list and Home
regressions above; Alerts' tabs (see above).

### Stage 5, Review fixes (2026-11-30): built and checked, not deployed

The independent review (`docs/qa/redesign-review.md`, its "Fixes"
section has each finding, its commit and the measurements) found 3 major,
9 minor and 8 polish findings. All three majors are fixed: the opened
stack tree scrolls in its own area and every link stays in the sidebar
(1440x650 and the phone drawer); live samples no longer animate the rings
(idle Containers 189-217 ms per 8 s against 153-168 at 957b24a; the
review measured 1848-2401); the phone route change and list load are back
in 957b24a's range (tap 184-216 ms against 152-192; the list's load task
78-194 ms, median 89, budget 200), after three causes were found (a hover
rule that restyled whole subtrees, the UI SDK registering CSS properties
after the first paint, the glide measured inside the closed drawer).
Minor and polish: all fixed but R-11 (the phone container page's LCP,
isolated: ~60 ms is the web font, the rest a later FCP), which stays as a
cost of the approved font and first route.

Differs from the sketch, and why:
- On windows 521-760 px tall and in the phone drawer, the usage card steps
  aside while the stack tree is open (there is no room for both and every
  link); short windows also tighten the sidebar's rows.
- The usage rings land on each sample instead of gliding: a main-thread
  glide repaints the whole page each frame on the container list.
- "Since you last looked" has no expand control.

Checks (image `hobnail-redesign:0831a24`, a fresh fake instance per
check): web check, test, build, size (572.4 KB gzip, first route 149.8
KB); cargo fmt, clippy, test; app, shell, board, widget-sizes,
board-motion, logs, logs-motion, a11y (0 violations, twice), pages,
settings, setup, m2 (both scenarios), m3, slice, integrations, gallery,
feed, csp, chunk and the new alerts-check pass. perf-check against
957b24a back to back: every target misses a budget on both images (LCP
everywhere, as before).

Left: the deploy to port 3300 (not done, by instruction); the screenshot
comparison against the sketch; `docs/DESIGN.md`; the pull request; R-11;
History's phone live-update task (83-91 ms in one run against 47-50) and
phone layout per pass (higher than 957b24a, from the richer rows).

### Delivered (2026-11-30)

The final build is deployed to port 3300 (data backed up first) and open as
pull request #6, stacked on #5.

Two boxes stay open. **Screenshot comparison:** the main screens of every
stage were compared with the sketch, but not every screen in both themes at
both widths. **All checks and perf-check:** every check passes except
perf-check, which misses at least one budget on every page, as the build
before the redesign also does. The review's fixes had no second independent
review. Also open: R-11 (a phone container page paints its largest content
about 200 ms later), History's phone live-update task and the desktop board
load task (one run each), and more layout work per phone route change.

