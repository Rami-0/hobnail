# Redesign review (branch `redesign`, head 4be554d, against 957b24a)

Independent final review of `git diff 957b24a..HEAD`, done on 2026-11-29 against
the real app: image built from the head, fake instances with 150 containers on
ports 3395 to 3398, headless Chromium, and the pre-redesign image
(`957b24a`) beside it for every before/after claim.

## Verdict: ship after fixes

The redesign reaches the sketch. Layout, type, themes and motion are visibly
new on every page, and every flow I exercised still works. Layers open and
close with motion and survive fast toggling, Escape mid-animation and
navigation. I found no blocker and no permission or injection problem.

Three major findings should be fixed before it ships:

- an unfolded stack tree buries the main navigation (R-01);
- the usage rings keep the main thread animating on every desktop page (R-02);
- route changes on a phone take about twice as long as before (R-03).

There are also 9 minor and 8 polish findings.

## Major

### R-01 An unfolded stack tree pushes Host, Logs, History, Alerts and Settings out of reach

- **Reproduce:** 1440x900, 150 containers. In the sidebar press "Stacks 128/150".
  The tree unfolds inside the nav pane, between Containers and Host.
- **Measured:** the pane is 650 px tall with 5150 px of content. The Host link
  sits at y = 5024, Logs at 5062, Settings at 5214. The state is stored
  (`rh-tree-open` = 1), so it stays that way after navigation and reload.
- **Before:** at 957b24a the page links were on top and the tree had its own
  area below them.
- **Impact:** with the tree open, five of the seven destinations need a scroll
  past every container. A 30-container host is enough to push them off screen.
- **Where:** `web/src/app/Sidebar.tsx` (tree inside the main pane, about lines
  620 to 650); `web/src/styles/shell.css:86-87` (`.tree-wrap{flex:none}`).
- **Fix:** give the tree its own scroll area (for example `max-height: 40vh;
  overflow: auto`), or keep the links after it pinned. Start stacks folded when
  there are more than a screenful.

### R-02 The usage rings animate almost continuously: idle main-thread time is 10 to 17 times higher on desktop

- **Reproduce:** desktop, any page with the sidebar, leave it idle. Every system
  sample starts a 960 ms `stroke-dashoffset` transition on `.rings .fill`. That
  property cannot run on the compositor, so each frame is style and paint on the
  main thread.
- **Measured** (`Performance.getMetrics`, TaskDuration over 8 s idle, desktop,
  unthrottled, software rendering):

  | Page | Head | Head, ring transition switched off | 957b24a |
  |---|---|---|---|
  | Containers | 1848 to 2401 ms (114 to 141 style recalcs) | 192 ms (4 recalcs) | 135 to 242 ms |
  | Settings › General | 541 ms | 32 ms | not measured |
  | Host | 1225 ms | 367 ms | not measured |

- The Host page also restarts `height` transitions on the per-core bars with
  every sample.
- This is also why perf-check's desktop "busy" time for the container list went
  from about 720 ms to about 1900 ms.
- Phones are not affected (no sidebar): idle time there equals 957b24a.
- This breaks GOAL.md's rule that only the problem pulse, the sky and skeletons
  may keep animating.
- **Where:** `web/src/styles/shell.css:135`.
- **Fix:** remove the transition, or shorten it to about 200 ms and skip changes
  under one point. The same applies to the per-core bars in `host.css`.

### R-03 Phone: a route change takes about twice as long, and the list's load task crosses its budget

- **Reproduce:** phone profile (390x844, touch, 4x CPU). On Home tap a count
  cell in Needs attention; it opens the container list.
- **Measured, tap to next paint:**

  | | 957b24a | Head |
  |---|---|---|
  | Tap duration | 184 to 200 ms | 376 to 432 ms (perf-check: 424 and 456) |
  | Longest task | 130 to 168 ms | 298 to 341 ms |
  | Script | about 840 ms | about 840 ms |
  | Style recalculation | 358 to 423 ms | 677 to 705 ms |
  | Layout | 56 to 63 ms in 18 to 20 passes | 113 to 126 ms in 37 to 43 passes |

- **Not the animation:** Motion Off gives the same figures (click 336 to 376 ms).
- **Trace with selector statistics:** 3905 element style resolutions per rule
  against 2311, and one recalculation of 926 elements against 330 at most.
- **Cold load of the list on a phone:** style 326 to 502 ms, layout 87 to
  154 ms. The largest load task went from 144 to 163 ms to 196 to 206 ms
  (budget 200); the interaction's longest task from 96 to 161 ms.
- **Cause, as far as I took it:** the cost is all style and layout, none of it
  script. I did not isolate one selector. Candidates, in the order I would test
  them:
  1. The first synchronous commit of the new page is about three times larger.
  2. New rules that every element is tested against: `:root[data-motion="off"]
     *`, `::before` and `::after` in `tokens.css:114`, and `:where(td, .num,
     .tick, .cnt, .tree-cnt)`.
  3. More pseudo-elements per phone row (`:is(.btn, .icon-btn, .ia)::after`
     matched 352 times).
  4. Twice the layout passes: something reads layout after mount (the sidebar
     glide observer, segmented thumbs, the ribbon's ResizeObserver).
- **Fix:** paint the shell first and mount the route in a transition. Scope the
  Motion Off rule to the elements that animate. Re-run the selector-stats trace
  (`review-runs/final/pf3.mjs` shows how) after each change.

## Minor

### R-04 a11y-check fails on the head: History's severity chips are too close on touch

- **Reproduce:** `scripts/e2e.sh web/e2e/a11y-check.mjs <url>`. It failed two
  runs out of two: `FAIL 390 /app/history: target div.chips>button … incidents
  82x30`, 54 audits, 1 violation. GOAL.md records 0.
- **Cause:** commit d75e711 added the `history-controls` class to the chips
  group. `.history-controls:not(.seg)` (`routes/history/history.css:4-5`) then
  overrides the touch gap that `sheet.css:143` gives `.sec .chips`.
- **Where:** `routes/history/index.tsx:123`.
- **Fix:** use a `data-testid` for perf-check's hook instead of the class, or
  exclude `.chips` in history.css.

### R-05 A scrolled layer jumps back to its top while it leaves

- **Reproduce:** Add widget, scroll the tray (`.dlg-b`) down 400 px, press
  Escape. The leaving copy has `scrollTop` 0 (measured), so the tray shows its
  first rows again while it slides away. The same holds for any scrolled dialog,
  peek or expanded list.
- **Where:** `web/src/ui/presence.ts:43-62` (`cloneNode` does not carry scroll
  offsets).
- **Fix:** after `place()`, copy `scrollTop` and `scrollLeft` from each scrolled
  descendant recorded in `copyOf`.

### R-06 Some expanded tiles show nothing more than the tile

- "Since you last looked" expands to a 940x600 panel (a full-height sheet on a
  phone) that holds the same three counts and is otherwise empty.
- "Needs attention" expanded stops at 8 rows with "13 more problems", although
  about 130 px are free and the panel could scroll. GOAL.md says expanded lists
  show every row they have.
- **Where:** `web/src/boards/HobnailWidget.tsx` (Activity, Attention).
- **Fix:** give Activity real content when expanded (the events behind the
  counts) or no expand button. Let Attention list all rows.

### R-07 The Add widget tray stutters as it opens and closes

- **Measured**, desktop, unthrottled: long tasks of 123 to 205 ms fall inside
  the 480 ms opening, and 108 to 205 ms inside the closing. 14 to 30 animation
  frames ran in the first 700 ms.
- The work is the editor mounting under the tray and unmounting again. It cost
  the same at 957b24a (tasks of 82 to 237 ms), but there was no animation for it
  to interrupt.
- **Where:** `routes/board/index.tsx`, `routes/board/Editor.tsx`.
- **Fix:** open the tray first and mount the editor in a transition after the
  animation, or do not switch the page to edit mode for Add widget.

### R-08 Three checks are stale, and GOAL.md explains two of them wrongly

- **m2-check, "first board contains four chosen items": not a product bug.**
  - The wizard adds the four chosen items to the built-in Home board, which
    already holds nine widgets, so the board has 14 tiles and the check wants
    exactly 4.
  - The 957b24a image with its own copy of the check fails at the same step,
    with the same 14 tiles and the same sections.
  - With the count relaxed, both images pass on to the same later failure
    ("stale integration evidence is visible on the board").
  - The earlier failure ("Select what to include", then "Could not load this
    content") is the check's two browsers reaching the per-peer connection limit
    of 12 (`src/http/server.rs:124`): lazy chunks get 503. With the first
    browser closed before the second opens it does not happen. This is a harness
    problem, not the error boundary GOAL.md describes.
- **feed-check, integration card name and icon: not a defect.** Feed connections
  are widget-only and deliberately left out of the list
  (`src/api/integrations.rs:796-799`). `/api/v1/integrations` is empty after the
  check on both images, and 957b24a fails the same two steps. GOAL.md's "last
  fetch wins" explanation is wrong.
- **logs-check** failed once on "four-pane burst 102 ms exceeds 100 ms" on a
  phone under load, and once on a 401 from sharing its instance with another
  check. It is too close to its budget to be a gate.
- **perf-check** has no usable "before" for Home: its ready selector does not
  match 957b24a.
- **Fix:** update m2-check (count the chosen items, one browser at a time) and
  drop feed-check's two card steps. Correct the Status notes.

### R-09 Host: the CPU card is half empty

At 1440 px the CPU card stretches to the Memory card's height and leaves about
250 px blank under the per-core bars (`routes/host/host.css`). Do not stretch
it, or put the CPU history there.

### R-10 Keyboard focus falls to the page after three closings (same at 957b24a)

Escape from Add widget, Cancel in the editor and Escape from the palette all
leave `document.activeElement` on `body`. The opener is re-created when edit
mode ends. Return focus to the Add widget, Edit board and Jump to buttons.

### R-11 Container page on a phone: LCP about 200 ms later

perf-check, chart target, phone: LCP 1356 to 1384 ms before, 1560 to 1584 ms
after. Builders attribute it to the web font swap; I did not isolate it.

### R-12 Setup step 3: 150 unlabelled-looking checkboxes in a run (same at 957b24a)

Each checkbox touches the previous item's label ("Service 1 ☐ svc002"), so it
reads as belonging to the wrong name. The new card makes it more noticeable.
Use a grid with fixed cells (`routes/setup/setup.css`).

## Polish

- **R-13** The peek for a container without health says "restarting restarting"
  (pill and text are the same word). `boards/Peek.tsx`.
- **R-14** "Replay board tour" floats beside every Settings title. On a phone it
  squeezes the description into three lines.
- **R-15** Container page at 390 px: five facts in two columns leave a sixth,
  lighter, empty cell. The tab strip cuts "Processes" with no hint that it
  scrolls.
- **R-16** A link named with markup characters gets the plate "E<". The initials
  should skip punctuation. The name itself is rendered as text.
- **R-17** Logs viewer: the list says "1 of 4 selected" but the selected
  container is off screen. Its filter box has a heavier border than the search
  box beside it.
- **R-18** Settings › Integrations at 390 px: the "Advanced: custom JSON widgets
  from the config file" fold wraps with a double line gap.
- **R-19** Setup review: "Fix Unfinished integration" wraps onto its own line
  while "Fix Unfinished link" sits inline.
- **R-20** After eight fast open and close cycles of an expanded tile, focus
  ends on `main` instead of the expand button.

## Checked and found fine

- **Checks on the head image** (fresh instance): app-check, pages-check,
  board-check (171 checks: drag, keyboard move and resize, undo and redo,
  drafts, leave guard, 409 conflict and rebase, phone reorder),
  board-motion-check, shell-check, csp-check, logs-motion-check, gallery-check
  and settings-check pass.
- **First run:** onboarding and the five setup steps reach the first board with
  no console error, exception, failed request or CSP report.
- **Permissions:** an unscoped viewer, a viewer scoped to one board and one
  scoped to none were compared against 957b24a.
  - Same API calls and the same pages refused.
  - No headline, ribbon, rings, Host sparkline, History or Alerts for scoped
    accounts; no host uptime in the subline.
  - The palette lists only what it listed before, plus the Motion actions.
  - The 404 page draws no ribbon for them.
  - The new bootstrap field `tiles` is computed only for boards the account can
    list (`src/api/bootstrap.rs`, `boards::tile_widths`) and carries widths
    only.
- **Injection and CSP:** hostile log lines and a link title with tags render as
  text. The diff adds no `innerHTML`-style sink, and the CSP header is
  unchanged.
- **Layers:** expand, peek, tray, phone drawer and sheets open and close with
  motion.
  - After fast toggles, a double click, Escape during the opening and a route
    change while open there was no leftover copy, backdrop, `inert`, scroll
    lock or click-blocking overlay.
  - The leaving copies are `inert`, `aria-hidden`, without ids, and ignore the
    pointer.
- **Motion Off and reduced motion:** no running animation anywhere I looked, and
  no leaving copies.
- **Live updates:** no entrance animation replays in 8 s on Home. The only loop
  at idle is the problem pulse on the ribbon.
- **Sidebar:** glide, tree fold (also toggled quickly), Settings drill-in and
  back, the rail, and the phone drawer (also toggled quickly).
- **Layout:** no sideways scroll on 20 pages at 390 px. 1024, 900, 1440 and
  1920 px look right, as do dark, light, ember and contrast on Home, the
  container list, a container and logs.
- **Performance that did not regress against 957b24a:** the phone list's layout
  shift (0.072 against 0.074), Home's idle cost on a phone, and live-update
  tasks on the list. Home's phone live-update tasks are 33 to 55 ms on the head;
  the recorded 131 ms did not reproduce.

## Not checked

- setup-check, m3-check, slice-check and integrations-check: they need fixture
  arguments I did not set up.
- Alert rules and channels end to end, and connecting a real service from the
  tray. board-check's Generic HTTP connect steps did pass.
- Account password change and session revocation. I looked at the pages only.
- The "auto" theme as its own case, and board looks (backgrounds).
- Firefox and Safari, a real phone, and GPU compositing. All timings are from
  headless Chromium with software rendering.
- Screen-reader output, and text contrast by measurement (a11y-check's contrast
  audits passed).
- Bundle sizes (`run size`), unit tests, cargo tests and clippy were not re-run.
- Two things I suspect in the leaving copies but did not verify: charts whose
  SVG gradients or clips are referenced by id (ids are stripped), and a layer
  that leaves while a second dialog is still open.

Scripts and raw output are in `/home/dev/hobnail-design/review-runs/final/`.

## Fixes (2026-11-30)

Fixed on `redesign` after this review, by Claude Opus 5.5. Final image
`hobnail-redesign:0831a24`; later commits change checks and docs only.
Measurements: headless Chromium, software rendering, fresh fake instances
with 150 containers, 957b24a and the final image back to back.

### Major

- **R-01: fixed in ce538bb.** The opened tree takes the room left
  between Containers and Host and scrolls in its own area; a long tree
  keeps a floor (its head, the filter and a row; a row and a half on
  touch). Windows 521-760 px tall tighten the sidebar, and there and in
  the phone drawer the usage card steps aside while the tree is open (it
  comes back when the tree folds; Host has the same numbers). At 1440x650
  with an extra board, Host, Logs, History, Alerts and Settings stay in
  the 440 px pane (before: Host at y = 4978); in the 390x844 drawer the
  tree shows four 44 px rows with every link in view. Arrows keep the
  focused row in the tree's view, the open container is revealed inside
  it (also while it unfolds), and the glide watches the tree so it stays
  on the current link. shell-check checks all of it at both sizes.
- **R-02: fixed in 9060b32** (and 7a95636: the core bars' class collided
  with the sidebar's `.glide` rules). A trace showed every animated frame
  on the list repainting the whole 1440x4900 document and re-layerizing
  it (~13 ms), so no main-thread glide per sample is cheap there: the
  rings land on each sample (their colour still eases on a level change;
  the numbers beside them tick). Host's core bars are a `scaleY`
  transform (compositor) that glides only when a core moves five points
  or more. Idle main-thread time, 8 s, desktop:

  | Page | Review head | 957b24a | Final |
  |---|---|---|---|
  | Containers | 1848-2401 ms | 153-168 ms | 189-217 ms |
  | Host | 1225 ms | 115-192 ms | 142-230 ms |
  | Settings › General | 541 ms | 29-48 ms | 14-36 ms |

  shell-check fails if any transition or animation starts during 8 s of
  live samples on the list, or anything but the core bars' transform on
  Host.
- **R-03: fixed in e07a850.** The candidates, tested one at a time (three
  runs each): the first commit after the tap adds 6-7 elements on both
  images (not larger); without the Motion Off and tabular rules style was
  637-641 ms against 655-704 (a few percent); without the hit-area
  pseudo-elements 627-662 ms (none). The causes found by invalidation
  traces and by deleting rules in the page:
  1. the boards' scrollbar rule set the inherited `--sb-thumb` on every
     hovered element, and a tap hovers every box from the tile up: each
     tap restyled whole subtrees (100-200 ms of style on Home, against
     6-55 ms at 957b24a). It now sets `scrollbar-color` on the hovered
     element itself;
  2. the UI SDK registers `--available-height/width` (positioned popups:
     the Sort select) and four `--drawer-*` properties at idle after the
     first paint, and each registration restyles the whole document: one
     166-189 ms task as the list finished. `ui/sdkProps.ts` registers them
     at boot with the SDK's definitions;
  3. the sidebar glide measured and animated its height inside the closed
     phone drawer on every route change (twice the layout passes); it is
     not measured while the drawer is closed.

  Phone, 4x CPU, tap a Needs attention count on Home (957b24a 8 runs;
  final 8 runs; review head from the review):

  | | Review head | 957b24a | Final |
  |---|---|---|---|
  | Tap (click event) | 376-432 ms | 152-192 ms | 184-216 ms |
  | Longest task | 298-341 ms | 102-141 ms | 92-183 ms |
  | Style | 677-705 ms | 312-381 ms | 340-418 ms |
  | Layout | 113-126 ms, 37-43 passes | 50-73 ms, 18-20 | 94-133 ms, 21-23 |
  | List cold load, longest task | 196-206 ms | 51-198 ms | 78-194 ms (median 89) |
  | List cold load, style | 326-502 ms | 228-313 ms | 179-210 ms |

  perf-check's phone list load task: 146.8 ms at 957b24a, 30.5 ms now.
  Layout per pass is still higher (the richer phone rows); the tap and
  the load task are back in 957b24a's range. shell-check traces a tap on
  a 48-tile board (under 150 elements restyled; 595 without the fix) and
  the phone list load (no property registration after the first
  contentful paint); a unit test covers sdkProps.

### Minor

- **R-04: fixed in 9cd71d3.** The chips have `data-testid="history-severity"`;
  perf-check's ready signal and History interaction accept it or the old
  class. a11y-check: 54 audits, 0 violations, twice.
- **R-05: fixed in 9cd71d3.** The leaving copy gets its scrolled boxes'
  offsets back; board-motion-check checks the tray in every frame.
- **R-06: fixed in 9cd71d3.** "Since you last looked" has no expand
  control (three counts at any size). Needs attention expanded lists every
  problem: the overview's eight rows, then every other container the live
  list marks as a problem, from its own row (same reason, severity and
  wording the server derives; no time or probe it does not have).
  Unit tests and board-motion-check.
- **R-07: fixed in 7a95636.** For one addition the editor draws only its
  picker and dialogs over the read board, so nothing mounts or unmounts
  under the tray; a failed save or a conflict switches to the whole
  editor, keeping its state. board-check and board-motion-check.
- **R-08: fixed in 337ce8f and 0831a24.** m2-check: one browser at a time
  (the 12-connection limit per peer), the four chosen items once each
  plus the new connection's own widget (five tiles, as at 957b24a), the
  "empty" scenario on today's Home board, the board's integration tile
  showing stale evidence its own way ("Failing", the error, the last
  success with its latency). Both scenarios now pass. feed-check asserts
  that feed connections stay out of the integrations list and the
  Settings page. GOAL.md's explanations are corrected. logs-check's
  deliberate session removal also allows the stream's 401 (dcab339; it
  failed once in the gate on that race). perf-check's Home before-figure
  is still not usable (its ready selector does not match 957b24a).
- **R-09: fixed in 7a95636.** The CPU card's core bars take its height
  beside the taller Memory card.
- **R-10: fixed in 7a95636.** Add widget returns focus to its button (the
  read board stays mounted); the editor's Cancel and Save focus Edit
  board; the palette opened with nothing focused focuses Jump to.
  board-motion-check.
- **R-11: not fixed; isolated.** Phone container page, warm runs: LCP
  912-980 ms with the font, 880-912 ms with the woff2 blocked, 768-804 ms
  at 957b24a. About 60 ms is the web font's shaping and layout (the
  approved font), the rest a later FCP (larger first-route CSS and JS) and
  the richer header; the data is already prefetched. perf-check chart
  phone LCP: 1460 ms against 1380 ms.
- **R-12: fixed in 7a95636 and 0831a24.** Suggestions are a grid of cells
  (two columns on a phone), each box beside its own name; setup-check
  checks the geometry. A first version with its own scroll area clipped
  the Continue button; caught by setup-check and fixed.

### Polish (7c8eca3)

- **R-13 fixed:** the reason beside the peek's pill is left out when it
  repeats it (unit test).
- **R-14 fixed:** on a phone "Replay board tour" sits under the
  description. Not covered by a check.
- **R-15 fixed:** an odd last fact takes its row on a phone; the tab strip
  fades at its right edge with a spacer for the last tab. Not covered by
  a check.
- **R-16 fixed:** plates take each word's first letter or digit ("EB",
  not "E<"; unit test).
- **R-17 fixed:** the ticked container is brought into the list's view;
  the list's filter and the search box share the 3:1 input border
  (logs-motion-check).
- **R-18 fixed:** wrapped fold titles keep normal lines (settings-check).
- **R-19 fixed:** each "Fix …" link sits on its own line (m2-check).
- **R-20:** on the review image the eighth fast pointer cycle's click
  landed on `<main>` while the expand control was not yet under the
  pointer; it does not happen on the final image for any tile.
  board-motion-check runs eight fast keyboard cycles and checks focus.

### Not checked before, now run

setup-check (36), m3-check, slice-check and integrations-check pass on
the final image. Alert rules and channels end to end: the new
`web/e2e/alerts-check.mjs` (7e8d2f3) adds a webhook channel and an HTTP
rule on the Alerts page, sees the rule fire and resolve, receives both
messages and the tests at the fixture, and deletes both (a channel in use
is refused). No product defect was found there.

### Final gate (image 0831a24, a fresh instance per check)

web check, test (231), build, size (572.4 KB gzip, first route 149.8 KB,
every chunk under 60 KB); cargo fmt --check, clippy -D warnings, test
(627): pass. app (74), shell, board (181) with widget-sizes,
board-motion, logs (after dcab339; before it one failure on the stream
401 race), logs-motion, a11y (54 audits, 0 violations, twice), pages,
settings, setup (36), m2 selected (181) and empty (101), m3, slice,
integrations, gallery, feed (38), csp, chunk, alerts: pass. perf-check,
957b24a and the final image back to back: 16 of 16 targets miss a budget
on both (LCP everywhere, as at every stage); see the tables above for the
figures that matter here. Still open: History's phone live-update task
(83-91 ms in one run against 47-50 ms), board desktop load task (165 ms
against 100 ms in one run), and phone layout per pass.
