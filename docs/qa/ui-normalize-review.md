# ui-normalize: final review

Reviewed `git diff 29f68e1..f12f33e` (branch `ui-normalize`), by reading the
code and by running image `hobnail-review:f12f33e` on throwaway fixtures
(ports 3445, 3446, 3395–3397; never 3200 or 3300). Review only: no source
file was changed.

Evidence is in
`/tmp/claude-1000/-home-dev-projects-rust-homepage/97cc9391-0549-4b2c-938f-f5da7e301e68/scratchpad/review/`
(not durable): `visual/` (256 shots plus `measure.json`), `probe/` (my own
shots of an upgraded instance and of the picker), `ia/`, one folder and one
`.log` per check, and `tools/` (the scripts I wrote). Paths below are
relative to that folder.

## Verdict

**Ship after fixes.** No blocker, eight major findings.

The direction is right and mostly delivered. The one-path navigation works:
one picker, Settings › Integrations only manages connections, Alerts is the
only home of rules and channels, and old links redirect. The scale is
applied consistently in the CSS. The server migration of weather locations
and feed URLs is correct.

What stops it shipping as it is:

- Two more CSS rules broke shared layouts in the same way the badge did.
  The status pill lost its base rule, and two new Settings selectors
  out-rank the wrappers' own rules.
- The editor now saves an unsaved draft without being asked.
- Upgrading an existing install duplicates its bookmarks and can strand a
  disabled weather tile.
- Board-scoped accounts can no longer be granted any built-in widget.
- setup-check fails at its default 390 px width.

Each of these was reproduced, not inferred.

## Findings

### Major

**M1. The status pill lost its base rule (the badge bug again).**
- Seen: `board-check/board-1440-dark.png` ("Healthy" is a bare green
  rectangle) and `probe/P1-home-upgraded-1440-dark-full.png` ("Disabled",
  "Error"). Computed style of `.status-pill` on the running page:
  `display:block; padding:0; border-radius:0; font-size:14px`.
- Where: `web/src/styles/ui.css:332-338` keeps `.status-dot` and the
  `.status-*` tones, but the `.status-pill{display:inline-flex;…}` rule that
  was at `ui.css:324` on the base is gone. Dropped by `edc40ee`.
- Why: every board tile's state (containers, integrations, widgets) and the
  Settings › Integrations cards use `StatusPill`.
- Fix: restore the rule, or add `.status-pill` to the `.badge,.pill` rule at
  `ui.css:11` and keep `flex:none`. The badge itself is fine now: pills
  render correctly in Containers, container detail, Users, Alerts and the
  picker.

**M2. Collection "Add …" buttons are full-width bars.**
- Seen: `visual/1440-dark-alerts.png` (Add channel, and a white full-width
  Add rule), `visual/1440-dark-settings-containers.png` (Add pattern, Add
  group). The base had right-aligned buttons:
  `../audit-visual/shots/1440-dark-settings-containers.png`. Same at 390
  (`probe/M2.png`).
- Where: `web/src/routes/settings/settings.css:22`,
  `.settings-section>header{display:grid}`, is new on this branch and
  out-ranks `.card-header{display:flex}` (`ui.css:306`). `Collection.tsx:123`
  renders a `CardHeader` inside `.settings-section`.
- Why: this is the Alerts admin view and three Settings lists. A 1118 px
  filled button is the most off-system control in the app.
- Fix: scope the rule to `.settings-section>header:not(.card-header,.board-heading)`.

**M3. Settings row actions stack vertically.**
- Seen: `visual/1440-dark-settings-boards.png`. The Home row is 180 px tall
  with ↑, ↓, Rename and Delete in a column. The base had one inline row
  (`../audit-visual/shots/1440-dark-settings-boards.png`). At 390 it also
  fails the hit-target rule (6 controls, `hit-targets.log`).
- Where: `settings.css:26`, `.settings-row>div{…display:grid}`. The
  `display:grid` is new and out-ranks `.settings-actions{display:flex}`
  (`settings.css:27`).
- Why: by the same selector it applies to every Collection row
  (`Collection.tsx:138`): rules, channels, patterns, groups and JSON widgets.
  I saw it on Boards only; the fixtures had no collection entries.
- Fix: `.settings-row>div:not(.settings-actions)`.

**M4. Adding a widget into a new section saves the whole unsaved draft, and
Cancel no longer cancels.**
- Proven on the running app (`probe.mjs`, step "ensureSection commits
  draft"): Edit board → remove "Since you last looked" → Add section → Add
  item → Clock. Without Save, the server board went from `Now:6` to
  `Now:5, …, New section:1` (version 6 → 8). The header read "Draft saved ·
  No changes". Cancel left the tile deleted.
- Where: `web/src/routes/board/Editor.tsx`, `ensureSection` (added in
  `573088b`), which does `PUT` of `latest.current`, the entire draft.
- Why: the editor's contract is that nothing is kept until Save. An
  unrelated removal is committed as a side effect of adding a widget.
- Fix: save only the new section (PUT the base document plus that section,
  then rebase the draft on it), or let `/providers/install` create the
  section by title. If the full save stays, say so and disable Cancel.

**M5. Upgrading an install with `[[bookmarks]]` gives two "Bookmarks"
sections.**
- Proven by upgrading real data: base image `hobnail-ui:29f68e1` with three
  config bookmarks, then `hobnail-review:f12f33e` on the same data
  directory. The log says "moved config bookmarks onto the Home board,
  tiles 2". Home then has the old section (three link tiles) and a new one
  (two Link list tiles): `probe/P1-home-upgraded-1440-dark-full.png`.
- Where: `src/api/home.rs`, `migrate_bookmarks_in`. The base `seed_in`
  already put bookmarks on Home as link tiles, and the migration does not
  look for them. The test at `src/http/dashboard_tests.rs:3946` only covers
  a fresh install.
- Fix: skip a bookmark whose URL is already a link tile on the board, or
  replace the seeded section when its tiles still match the config. Add an
  upgrade test.
- Also seen: the migrated Link list tiles and the picker's Link list card
  show an empty icon square.

**M6. A disabled widget-only connection is stranded.**
- Proven on the same upgrade: a weather connection saved with
  `enabled:false` keeps its tile as "Disabled", but
  `GET /api/v1/integrations` returns `[]` and Settings › Integrations says
  "No integrations yet" (`probe/P9-…png`). Nothing in the UI can enable it.
- Where: `src/api/integrations.rs` (the list drops `widget_only` kinds).
  `local_connection` in `src/api/provider_widgets.rs` returns a disabled
  connection when it is the only one, so a new weather tile would be
  disabled too. That second part is from the code, not run.
- Applies to every widget-only kind (clock, note, link list, feed, Hobnail);
  all still carry the `enabled` field.
- Fix: migration 17 sets `enabled=true` on widget-only connections, and
  `local_connection` re-enables what it returns.

**M7. Board-scoped accounts cannot be granted any built-in widget.**
- Proven: with Hobnail, weather, feed and clock tiles on Home,
  Settings › Users › Create invitation › "Selected boards and integrations"
  lists "Integrations | No integrations available."
  (`probe/P8-users-invite-scope-1440-dark.png`). A viewer invited with the
  Home board then gets "Widget unavailable" for all 15 widget tiles; only
  link tiles resolve.
- Where: `web/src/routes/settings/Users.tsx:79` fills the scope form from
  `GET /api/v1/integrations`, which now hides widget-only connections, while
  `src/api/boards.rs:798` and `:829` still require a grant for each.
- On the base the owner could tick Hobnail or Clock. The IA outcome notes
  that the grant is still needed; it missed that the grant can no longer be
  given.
- Not checked: whether saving an existing scoped user through the form
  drops grants it cannot display.
- Fix: stop requiring a grant for widget-only connections when the board is
  granted (check what Hobnail's own tiles reveal first), or give the owner's
  scope form an unfiltered list.

**M8. setup-check fails at 390 px, every time. Cause not established.**
- 3 of 3 runs on fresh `--m2-fixtures` instances stop at
  `Value reached [data-testid="setup-selection"] input[id$="-group"]`. The
  Section field reads "stack01Home tools": the old value is not cleared
  (`setup-check/390-light-setup-failure.png`).
- `WIDTHS=1440` passes all 35 checks. The base image passes this step at
  390 and fails later, on an assertion this branch changed.
- Uncertain: I did not find out whether the product re-fills the field on
  touch or whether the check's select-all breaks on the new input. The IA
  outcome records setup-check as passing; that does not hold at the default
  width on `f12f33e`.

### Minor

- **m1. Home fails the hit-target rule with the tour dismissed.** 43 of 119
  controls fail at 390: the Needs attention name and logs links (44 × 44
  boxes that overlap in their rows) and the feed's "Show summary" buttons.
  At 1440 three "+N more" links are 22 px high. All other routes pass apart
  from M3. The visual outcome attributes Home's failures to the tour only.
  Not compared with the base.
- **m2. Several filled buttons in the picker.** Under Utilities every card
  has a filled Add (five in view) and a filled Add to board, while This host
  uses outline (`probe/P4-…png`; `Editor.tsx` `widgetCard`,
  `variant="default"`). The spec allows one filled action per view.
- **m3. The Feed items preview card is broken.** It shows only "+3 more"
  with a rule through it and a large gap (`probe/P4-…png`, `probe/M2.png`).
- **m4. One function, three names.** "Add widget" on the read page, "Add" in
  the editor bar and "Add item" on each section open the same picker
  (`visual/1440-dark-board-editor.png`).
- **m5. Container Overview and Logs have different headers.** Logs adds a
  "Logs" eyebrow, drops the icons from Open and Edit, and puts the title
  48 px lower (`visual/1440-dark-container-logs.png` against
  `…-container-overview.png`). Deferred as V-47; still a visible jump.
- **m6. A fourth segmented style.** The log level filter is a bordered chip
  group, not `.seg` (`visual/1440-dark-container-logs.png`).
- **m7. The scope form uses Switch to select things** (`Users.tsx:43`).
  DESIGN §12.2 says Checkbox.
- **m8. Guided setup at 390 is cramped.** Suggestion labels run into the
  next checkbox ("Fixture reading▢ svc002▢"), "Add a link" does not line up
  with the labelled select beside it, and the theme select wraps to two
  lines. Not compared with the base.
- **m9. Empty states are mixed.** Collections say "No entries yet." as plain
  text; the Alert log beside them uses `EmptyState`.
- **m10. Stale docs.** `web/AGENTS.md:207` still lists
  `[data-testid="integration-create"]`. `docs/features/ui.md:147-150` and
  `docs/DESIGN.md:585` still describe `--dur-1…4`.
- **m11. Dead code left by the removed paths.**
  - `ui.css`: `.catalog-card`, `.catalog-grid`, `.catalog-filters`,
    `.catalog-count`.
  - `board.css`: `.icon-field`, `.suggestion-new`, `.suggestion-new-icon`.
  - `ProviderDialog`: the `internet` prop is declared but never read.
- **m12. Install changes server memory inside the transaction.** It adopts
  or clears integration checks (`provider_widgets.rs`, `install`), so a
  later validation error rolls back the rows but not the check. Low impact.
- **m13. Palette "New board" does nothing for some accounts.** It is listed
  for any non-viewer, but the dialog opens only when `manage` is true
  (`settings/index.tsx`, `Boards`). Code read only.

### Polish

- "Since you last looked": the three stat boxes no longer fill the tile, so
  about 150 px is empty under them (`visual/1440-dark-home.png` against the
  before shot).
- `ui/feed.css` still has raw 6, 7, 9, 10 and 36 px values. The busy spinner
  is a literal `.8s` (`ui.css:46`, `board.css:617`).
- The 390 toast sits over the bottom bar (`probe/M3.png`).
- The 390 Containers filter wraps "Problems" onto a second line of the track.
- Settings › Data collection: the Database facts are an unstyled `dl`.
  "Replay board tour" is still in every Settings tab's header (deferred).
- Settings › Integrations: "Add a widget" is a raw `a.btn.btn-outline`, not
  the Button wrapper, and sits under the description, unlike other headers.
- `var(--font-mono…)` at `board.css:477` names a token that does not exist
  (the fallback applies; it was there before).

### Checked and correct

- **Migration 17.** On the upgraded data both weather tiles got their own
  latitude and longitude, the feed tile got its URL, and the connections'
  options were emptied. A tile's own value wins. The migration is
  idempotent (unit test).
- **Bookmark migration.** It runs once and is transactional. The fault is
  only the duplicate against seeded tiles (M5).
- **Permission checks.** Every write in `install`, `rehome` and the
  placement update runs inside `db.dashboard`, which is one transaction. A
  scoped account's refusal after `local_connection` or after the options
  `UPDATE` therefore rolls back.
- **Redirects.** All five old links land where the docs say:
  - `/app/settings/notifications?add=rule` → `/app/alerts?add=rule`, dialog open.
  - `/app/settings/widgets?add=widget` → Integrations, dialog open.
  - `/app/settings/widgets?edit=widget:x` → Integrations, query kept.
  - `/app/settings/bookmarks` (with or without a query) → Config file.
- **Picker.** Sections are This host, Utilities, Your services and Connect
  a service. A weather card asks for its two values inline. Connect opens
  Connect → Choose widgets, with Next disabled until a test. Escape from
  the quick picker returns to the read page.
- **Motion.** No looping animation remains except the busy spinner, which
  the spec allows. Reduced motion is handled once in `tokens.css:74-76`.
  No raw duration, weight or radius is left outside the two noted above.
- **Themes.** The scale lives only on `:root`. No custom property is used
  without a definition except the one noted. Dark and light were looked at;
  auto, ember and contrast were not rendered.
- **CSP.** app-check, board-check, settings-check, integrations-check and
  the IA walk reported no violations, console errors or failed requests.

### The known open items

| Item | Result |
|---|---|
| settings-check "Save keeps the staged order" | **Does not reproduce.** Two full runs on fresh fixtures pass, exit 0, all four profiles including 1440-light. |
| gallery-check, m3-check, matrix/flows click the removed Add integration | Confirmed by reading: `gallery-check.mjs:104-105`, `m3-check.mjs:87,125`, `matrix/flows.mjs:421-422`. Not run. |
| a11y-check sweep fixture gets 400 on a board PUT | Confirmed: the same PUT returns `400 invalid JSON body`. `sweep-fixture.mjs` sends the old `spans` item shape and still lists the three removed Settings tabs. |
| Tour popover covers the Home header | Confirmed at 1440 (`visual/1440-dark-home.png`, over the problems and alerts counts) and at 390 (`probe/M4.png`). |
| Guided setup does not reuse the picker's connect dialog | Confirmed: `GuidedSetup.tsx` keeps its own "Add an integration" select; the branch only filters widget-only providers out of it. |
| `.badge` base rule (e1c9a67) | Fixed: badges are pills everywhere I looked. The same loss hit `.status-pill` (M1). |

## Check results

All on `hobnail-review:f12f33e`, through `scripts/e2e.sh`.

| Check | Result |
|---|---|
| `docker build` (cargo tests; web check, test, build, size) | pass; 623 Rust tests, 0 failed |
| app-check | pass, 74 checks. A first run on the instance the visual audit had just used failed with a login 429; that was my reuse of the instance, not the build. |
| board-check | pass, 170 checks, 0 failures |
| settings-check | pass twice, exit 0 |
| integrations-check (`--services`) | pass |
| setup-check, default 390 | **fail**, 3 of 3 (M8) |
| setup-check, `WIDTHS=1440` | pass, 35 checks |
| ui-audit-visual | completed, 153 measurements, 256 shots |
| ui-audit-ia | completed, exit 0. The "second weather tile" row still reads `false` (the script's known race). |
| hit-target rule, 19 routes, 390 and 1440 | 17 routes pass at both widths. Home: 43 fail at 390, 3 at 1440. Settings › Boards: 6 fail at 390. |
| a11y-check, gallery-check, m3-check, matrix/flows | not run; broken as listed above |

## What I did not check

- The ember and contrast themes, and auto as distinct from dark and light.
- Reduced motion in a browser (read in CSS only).
- A scoped admin in the browser. The scoped viewer was tested through the
  API only.
- Collection rows with entries (rules, channels, patterns), real
  notification delivery, and the Alerts page with a firing alert.
- A real third-party service: connections were opened and tested against
  fixtures, and none was saved from my own probe.
- The feed tile with a working feed on the upgraded instance (I gave it a
  URL the fixture does not serve, so its "Error" there is mine).
- Keyboard-only paths, the tablet width beyond one shot, and every `-full`
  screenshot. I looked at about 40 of the 256 shots, chosen to cover each
  page type at 1440 and 390 in dark and a sample in light.
- Whether m1, m8 and the Data collection `dl` are new or were already on
  the base.
- The owner's instances on 3200 and 3300 were not touched or read.

## Fixes

On `ui-normalize` after `f12f33e`. Verified on image `hobnail-fix:f719aab`
with fresh fixtures on the throwaway ports 3396 and 3397 (the checks
accept only 3395–3399; 3200 and 3300 were not touched).

### Major

| Finding | Status |
|---|---|
| M1 status pill base rule | Fixed `af76b1b`: `.status-pill` shares the badge's base rule. Computed on a board tile and an integration card: 22 px high, `border-radius: 999px`, 0 8 px padding, 12 px text. |
| M2 Collection "Add …" full-width | Fixed `af76b1b`: `.settings-section>header:not(.card-header,.board-heading)`. Add channel 102 px wide, Add pattern 99 px (were 1118 px). |
| M3 row actions stacked | Fixed `af76b1b`: `.settings-row>div:not(.settings-actions)`. Boards row actions are one 36 px row at 1440 and 390, and so is a Collection row with an entry (a seeded config-file widget). |
| Sweep of edc40ee, fb38784, 161ecec, ecb0a6a, fbea98f | Done: every selector of the base compared with the branch, per declaration. Apart from `.badge` (e1c9a67) and `.status-pill` (M1), the dropped selectors were rewritten into `:is()` lists or shared rules, or were deliberate redesigns (`.port`, the picker checkbox). The new element-qualified selectors that out-ranked wrappers were the two in M2 and M3. |
| M4 `ensureSection` saved the draft | Fixed `fda510d`, `a1192d5`: it saves the base document plus the empty new section, adopts the section's id into the draft and sends the server's section index to install and connect. Cancel discards the other edits. Unit tests in `document.test.ts`; board-check reproduces the review's case (8 new checks, `fda510d`, `1a903c2`). gallery-check then found that the adopted section did not compare equal (key order), which left the quick editor open; fixed in `a1192d5`. |
| M5 bookmarks duplicated on upgrade | Fixed `1624517`: a bookmark whose URL is already a link tile on the board is skipped, and the move is recorded even when nothing is left to add. Upgrade test from the old seed's layout, run twice. |
| M6 disabled widget-only connection | Fixed `5c52a1e`: migration 17 enables widget-only connections (the kinds are checked against the registry in a test), and `local_connection` re-enables what it returns (HTTP test). |
| M7 board-scoped accounts | Fixed `c3c8e82`: `Principal::can_use_connection` accepts a widget-only connection on a board the account can see; real connections still need a grant. Hobnail's tiles read containers and host data through the stream and APIs, which keep the account's scope. Install, placement and widget options accept a board grant at the gate, and the handlers still check the board and connection. The Users scope form lists real integrations only, says that widget-only ones come with the boards, and uses Checkbox (m7). Tests in `access.rs` and a gate test: a board-only viewer sees the clock, not the service; a board-only admin installs a clock on its board (201), not on another (404), not without a board (403), and gets 403 for the service. In `29a831e` the picker lets a scoped editor add Hobnail and utility widgets. |
| M8 setup-check at 390 | Check at fault, fixed `38974f7`: when the field scrolls into view before the tap, the tap's last events land after the touch calls return and undo a select-all pressed at once. Waiting for the tap made the same steps pass. 390 passes 3 of 3, plus 1440 (35 checks each). |

### Confirmed leftovers

| Item | Status |
|---|---|
| gallery-check, m3-check, matrix/flows | Moved to the picker's connect path (`51a15f0`). gallery-check passes. m3-check passes, 264 checks, after it learned the tile's number format (`f719aab`). matrix/flows was not run: it needs the Playwright matrix setup. |
| a11y-check sweep fixture | Fixed `51a15f0` (canvas item shape, removed tabs). It now runs to the end; it also scrolls lazily mounted charts into view (`641e9c9`). |
| Tour covering the Home header | Fixed `29a831e`: the card docks bottom-right like the toasts (above the phone bar), and the ring stays on the control. Seen at 1440 and 390. |
| Home hit targets 390 (43) and 1440 (3); Settings › Boards 390 (6) | Fixed `29a831e`, `641e9c9`, `f719aab`: Needs attention rows are 44 px on touch, the feed chevron has a 44 px tap area, "+N more" is 24 px, Stacks rows are 45 px on touch, and clustered icon buttons sit 12 px apart on touch. The rule (19 routes, 390 and 1440) now finds 5 failures, all Home's Top containers rows at 390: their stretched link is the row's top line and the rule measures from that line's centre. The rule printed only 8 groups per route, so these may have been hidden in the base's 43. The fresh fixture had no feed tile, so the chevron fix was not measured. |

### Minor and polish

| Item | Status |
|---|---|
| m1 | Fixed with the hit targets above, apart from the Top containers rows. |
| m2 | Fixed `29a831e`: a widget card's Add is outline; only "Add to board" in its inline form is filled. |
| m3 | Fixed `11a043e`: the Feed items preview has a sized frame, as the weather preview has. |
| m4, m5, m6 | Deferred: naming and the Logs header and filter are design decisions (V-47) beyond these fixes. |
| m7 | Fixed `c3c8e82` (Checkbox in the scope form). |
| m8 | Deferred: guided setup layout at 390 needs its own pass. |
| m9 | Fixed `11a043e`: an empty Collection shows a compact EmptyState. |
| m10 | Fixed `29a831e`: AGENTS.md selectors, the §12.6 motion tokens in ui.md and DESIGN.md. |
| m11 | Fixed `29a831e`: the catalog, icon-field and new-suggestion rules and ProviderDialog's `internet` prop are gone. |
| m12 | Deferred: low impact; moving the check into a post-commit step touches install's error paths. |
| m13 | No change needed: the palette lists its add actions only when the account is an unscoped admin or owner, which is the same condition as `manage`. |
| Polish | Deferred: the "Since you last looked" gap, raw feed.css values, the toast at 390, the Containers filter wrap, the Data collection `dl`, the Integrations "Add a widget" link and `--font-mono`. The Link list icon square (M5's "also seen") is deferred too. |

### Still open from a11y-check

54 audits, 13 violations at 390. The 5 Top containers rows (as above), the
7 Processes table header sort buttons (36 px buttons in 36 px header
cells), and the editor's Section title input, which a neighbouring tool's
tap area overlaps. These routes were not audited before, because the
sweep fixture failed first.

### Check results (`hobnail-fix:f719aab`)

| Check | Result |
|---|---|
| `docker build` (cargo tests; web check, test, build, size) | pass |
| web check, test, build, size (host) | pass; 209 tests; 493.9 of 495 KB gzip, first route 145.7 of 180 KB |
| cargo test, clippy `-D warnings`, fmt `--check` | 626 passed; clean; clean |
| app-check | pass, 74 checks |
| board-check | pass, 180 checks |
| settings-check | pass, all four profiles |
| integrations-check (`--services`) | pass |
| gallery-check (`--services`) | pass |
| setup-check | pass at 390 and 1440, 35 checks each |
| m3-check (`--m2-fixtures`) | pass, 264 checks, 28 screenshots |
| a11y-check | runs; 54 audits, 13 violations (above) |
| hit-target rule, 19 routes | 5 failures, Home's Top containers rows at 390 |
| matrix/flows | updated, not run |
