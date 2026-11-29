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
- [ ] Tokens and five themes from the sketch; vendored font
- [ ] Motion tokens, motion setting (per browser), reduced motion
- [ ] Shared primitives move like the sketch: button press, segmented thumb,
      switch, dialog / drawer / sheet / menu / toast / tooltip enter and exit
- [ ] Canvas-and-sheet layout; page transition on route change only
- [ ] Sidebar: sliding selection and hover, board miniatures, containers strip,
      host sparkline, alerts badge, folded stack tree, Settings drill-in,
      collapse to rail, usage rings; footer with live state
- [ ] Top bar with theme button (colours spread from it); phone drawer and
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
