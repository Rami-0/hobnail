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
- [ ] Home headline and container ribbon (all fine, one, many, loading,
      Docker unreachable, no containers)
- [ ] Every real tile kind and widget state restyled to the sketch
- [ ] Expand a tile (grows from the tile and returns to it); container peek
- [ ] Edit mode: lift, tool pill, tiles make room while dragging, remove and
      undo animate; sections fold smoothly
- [ ] Add widget tray with previews; Customize and Board style panels

### 3. Containers and logs
- [ ] Container list, including phone rows
- [ ] Container page and all its tabs
- [ ] Logs: single, side by side, stack; all existing controls

### 4. Everything else
- [ ] Host, History, Alerts
- [ ] All Settings pages, Account, sign-in, setup, 404
- [ ] Command palette, shortcuts, tour, banners, empty and error states

### 5. Acceptance
- [ ] Screenshot comparison of every screen against the sketch, in dark and
      light, desktop and phone
- [ ] All e2e checks, a11y-check and perf-check
- [ ] Independent review (Fable) with all major findings fixed
- [ ] `docs/DESIGN.md` updated; pull request opened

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
