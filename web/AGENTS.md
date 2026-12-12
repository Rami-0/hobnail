# web/: the Hobnail React client

Read the repository's own instructions first (`../AGENTS.md` / `../CLAUDE.md`
if present), then this file. Binding documents:
`../docs/decisions/react-client-and-dashboard.md` (the decision) and
`../docs/plans/react-port.md` (the plan). Do not edit either from here.

React 19, TypeScript, Vite. The Rust server embeds `web/dist` and serves it:
`/app`, `/app/*` → `index.html`; `/assets/*` → hashed files; `/api/v1/*` →
the JSON API. Same origin, no Node in production.

## Layout

| Path | What |
|---|---|
| `index.html` | the document; no inline script or style |
| `src/main.tsx` | entry: styles, stored theme, motion and rail, session, React root |
| `src/app/` | shell (`Shell.tsx`, `Sidebar.tsx` with its usage rings and `sidebar.ts`, account, motion choice, shortcuts sheet), router (`paths.ts` pure, `router.ts` History API: `useRoute()` with `path`, `params`, `search`, `setSearch`), theme, keyboard map (`keys.ts`), remembered shell state (`prefs.ts`) |
| `src/live/` | the live layer: one `EventSource` per tab (`stream.ts`, pure), stores and frame scheduler (`store.ts`), reducers (`reducer.ts`), the app's wiring (`runtime.ts`) and hooks (`hooks.ts`; import from `live/index.ts`) |
| `src/routes/` | one component per page; `containers/` and `container/` are lazy chunks (default exports) |
| `src/api/client.ts` | the only fetch wrapper: typed `ApiResult`, CSRF, retry |
| `src/api/session.ts` | `GET /api/v1/session` store, `useSession()`, the `api` client |
| `src/api/gen/` | TypeScript types generated from Rust by ts-rs; never edit by hand (`RH_UPDATE_TYPES=1 scripts/cargo.sh test` rewrites them) |
| `src/ui/` | the wrapper folder for interactive primitives (see below) |
| `src/charts/` | the usage and history charts, plain SVG (no chart library); reached only by a lazy `import()` from a chart-bearing route |
| `src/styles/` | `global.css` (imported once by main.tsx) imports `tokens.css` (tokens and themes), `ui.css` (the primitives of `src/ui/`) and `shell.css` (sidebar, top bar, bottom bar) |
| `scripts/guard.mjs` | source guard run by `npm run check` |

## Rules

- **Wrapper folder.** Every interactive primitive (button, dialog, select,
  tabs, switch, menu, toast, tooltip …) comes from `src/ui/` (`import {
  Button } from "../ui/index.ts"`), never from a library directly. Only
  `src/ui/` may import `@ui-sdk/…` or any other primitive library; only
  `src/main.tsx` imports `@ui-sdk/core/web.css`. `scripts/guard.mjs` enforces
  it. See `src/ui/README.md`.
- **CSP.** The document is served with `script-src 'self'; style-src 'self'`
  (plan 4.3). So: no inline `<script>` or `<style>` in `index.html`, no
  `dangerouslySetInnerHTML`, no `.innerHTML`/`.outerHTML`/`insertAdjacentHTML`,
  no `eval(`, no `new Function(`, no `document.write`. React's `style={…}`
  prop sets CSSOM properties and is allowed by CSP, but prefer classes and
  tokens. Keep `<meta property="csp-nonce" />` in `index.html` (UI SDK's
  switch to constructed style sheets).
- **Styles.** Hand-written CSS on the tokens in `src/styles/tokens.css`
  and no Tailwind. `global.css` starts with `@layer ui-sdk;`. Themes are
  `<html data-theme>` (`auto` | `dark` | `light` | `ember` | `contrast`),
  stored in `localStorage["rh-theme"]`; the motion setting is `<html
  data-motion>` (`lively` | `calm` | `off`), stored in `localStorage["rh-motion"]`.
- **Imports.** Relative imports carry the explicit `.ts`/`.tsx` extension
  (Node's test runner strips types but does not resolve extensionless
  paths). Type-only imports use `import type` (`verbatimModuleSyntax`).
  Only erasable TypeScript (no `enum`, no parameter properties).
- **Tests** run with `node --test` and type stripping: `src/**/*.test.ts`,
  no JSX, no DOM. Keep logic worth testing in plain `.ts` modules
  (`paths.ts`, `theme.ts`, `client.ts`) and keep components thin.
- **Dependencies: release-age policy** (owner decision D3). `web/.npmrc` sets
  `min-release-age=7` and `ignore-scripts=true`; versions are exact and
  `package-lock.json` is committed. No new dependency without the lead, and
  the sole age exception is the owner-authorized @ui-sdk/* install (D2).
  Check the locked set with `scripts/web.sh node scripts/ages.mjs`.

## Live data (src/live)

- One stream per tab: `GET /api/v1/stream?topics=…`, the topics being what
  the mounted hooks asked for (`useContainers` → `containers,stats`,
  `useSystem`/vitals → `system`). Closed on `pagehide` and after 10 s
  hidden, opened again on return; a stream the browser closed is retried
  after 5 s, doubling to a minute. Each time it opens again (a drop, a
  server restart, a return) bootstrap, containers and strips are refetched
  and `onConfigChange` and `onReconnect` listeners run, once per reopen
  (`live/resync.ts`: coalesced, 2 s doubling to 30 s while it flaps). The
  first bootstrap and containers fetches are retried (1 s doubling to
  30 s) until they get an answer. `useLiveStatus()`: `connecting` | `live` | `reconnecting` |
  `stopped` (paused, or no topic, or no EventSource).
- Stream messages are applied in one animation frame (at most one render
  per frame) and held while the user touches or scrolls.
- `config` and `resync` refetch bootstrap, containers and strips and call
  `onConfigChange` listeners: a page refetches its own data; nothing
  reloads. `hello` with another sha/content than the page's build shows
  the "new version" banner.
- Hooks: `useBootstrap`, `useContainers` (`{data, error}`), `useSystem`,
  `useVitalsRings`, `useStrips`, `useLiveStatus`, `useLiveInfo`,
  `useNewBuild`, `useNow` (server-corrected seconds, every 30 s),
  `useReached(at)` (true from that server second on), `serverNow()`,
  `onConfigChange(cb)`, `onReconnect(cb)` (a `LoadBoundary` that failed
  draws its part again; one that failed on a missing chunk reloads the
  page once, `ui/chunk.ts`).

## Commands (from the repository root; Node runs in a container)

```sh
scripts/web.sh ci                 # install exactly the lock (if node_modules is missing)
scripts/web.sh run check          # tsc --noEmit + oxlint (no warnings) + scripts/guard.mjs
scripts/web.sh run test           # unit tests (node --test)
scripts/web.sh run build          # vite build + gzip copies -> web/dist
scripts/web.sh run size           # bundle sizes
```

Dev server against a running Hobnail (the proxy target has no default; the
config refuses to start without `RH_DEV_BACKEND`):

```sh
RH_WEB_NET=host scripts/web.sh exec -c \
  'RH_DEV_BACKEND=http://127.0.0.1:3210 vite --port 5173 --strictPort'
# then open http://localhost:5173/app
```

`/api`, `/icons`, `/custom.css`, `/manifest.webmanifest`, the PWA icons and
`/healthz` are proxied with `changeOrigin: false`, so the server sees
`Host: localhost:5173` and a matching `Origin` and its same-origin write
check passes unchanged (plan 4.4). The dev server's RAM is never product
memory. Dev mode injects Vite's and React Refresh's scripts and sends no
CSP; check CSP against the built client served by Rust.

## Test selectors (agreed with the browser checks in `e2e/`; keep them exactly)

| Selector | When |
|---|---|
| `#root[data-ready="1"]` | booted: first render with a known session committed |
| `a[data-testid="signin"]` | on the invitation page; links to `/app/login` |
| `form[data-testid="login"]` with `input[name="username"]`, `input[name="password"]`, and `button[type="submit"]` | the login page |
| `form[data-testid="onboarding"]` | first owner setup, with username, password and confirmation |
| `form[data-testid="invite"]` | invitation acceptance, with username, password and confirmation |
| `[data-testid="login-error"]` | a failed sign-in (wrong password, rate limit countdown, …) |
| `[data-testid="user"]` (contains the user name) | signed in |
| `button[data-testid="user"]` | signed in: the account menu button (contains the user name); opens the menu |
| `button[data-testid="signout"]` | signed in, inside the account menu (open it first); posts `/api/logout`, returns to sign-in with the current page as the return target |
| `nav[data-testid="sidebar"]` | the sidebar's page list |
| `.tree-t[aria-expanded]` | the stack tree's fold under Containers (folded by default; `rh-tree-open`) |
| `[data-testid="tree-stack"][data-stack="<name>"]`, inside it `[data-testid="tree-count"]` | a stack of the sidebar tree (drawn once the tree is unfolded) and its running/total count |
| `[data-testid="live-status"][data-state="live\|reconnecting\|stopped\|connecting"]` | the live indicator (sidebar foot) |
| `[data-testid="live-stopped"]` | the "Live updates stopped at HH:MM" pill (after 4 s reconnecting) |
| `[data-testid="vitals"]` | the sidebar's usage rings (a link to Host; absent with `[system]` off, for board-scoped accounts and in the closed phone drawer) |
| `[data-testid="palette-open"]` | Jump to… (the sidebar's on wider screens; the top bar's search button under 700 px) |
| `.track.deep`, `.set-pane [data-testid="settings-tabs"]` | the sidebar slid to Settings, and its menu of Settings pages (only while shown) |
| `[data-testid="settings-pick"]` | the Settings page's own page picker, shown in the rail and on phones instead of the sidebar's menu |
| `[data-testid="motion-setting"]` | Lively / Calm / Off (Settings › Appearance, Account) |
| `.dlg[data-leaving]`, `.toast[data-leaving]` | the copy that plays a closed layer's way out (ui/presence.ts); never focusable, gone within a second |
| `button[data-testid="drawer-open"]` | phone bottom bar "More": opens the drawer |
| `[data-testid="shortcuts"]` | the shortcuts sheet (`?`) |
| `[data-testid="new-build"]` | the "new version" banner |
| `[data-testid="docker-banner"]`, `[data-testid="config-banner"]` | Docker unreachable; config error (signed in only) |

Also present: `[data-testid="theme"]` (theme button), `[data-testid="no-password"]`
(owner onboarding). The `[data-testid="user"]` element became the
account menu's button in Phase 1, so the sign-out check opens it before
clicking `signout`.

## UI SDK reading instructions (decision §1, rules 1–8)

UI SDK (`@ui-sdk/react`, `@ui-sdk/core`) is pinned to **0.1.0-beta.10**
under D2's owner override. Published 2026-11-18 at 09:45:28.252 UTC
(React) and 09:47:47.539 UTC (core), tagged `latest` and `beta`, Apache-2.0.
Neither has install lifecycle scripts; no transitive packages were added.
The project-local skill was skipped: `skills@latest` is 1.9.0, published
2026-11-16 10:30:48.447 UTC, younger than seven days.
Before using the installed SDK:

1. Read the repository instructions and this file. Before using UI SDK,
   follow its installed skill if available and read
   `web/node_modules/@ui-sdk/react/docs/llms.txt` for the installed version.
2. Import components from their documented individual entries
   (`@ui-sdk/react/<component>`, e.g. `@ui-sdk/react/dialog`; no root import),
   and only inside `src/ui/`. Use the shipped components for dialogs,
   selects, tabs, switches and similar interactions rather than recreating
   them by hand.
3. To create a new primitive, first search
   `web/node_modules/@ui-sdk/react/docs/core.md` by heading and read
   `rendering.md` alongside it. Read the relevant component and style
   documentation, not the entire SDK source tree.
4. Import `@ui-sdk/core/web.css` once, in `src/main.tsx`.
   `src/styles/global.css` declares `@layer ui-sdk;` at its top (already
   done). No Tailwind here, so the Tailwind ordering in the decision does
   not apply.
5. Install the project-local skill when the SDK goes in:
   `npx skills@latest add vercel-labs/ui --skill ui-sdk` (project-local,
   non-interactive options), through `scripts/web.sh`, with the lead.
6. Respect the release-age policy (`web/.npmrc`). D2 authorizes only the
   documented exact SDK exceptions in `scripts/ages.mjs`; all other packages
   must be at least seven days old.
7. Pin the reviewed set in `package-lock.json`. UI SDK was beta when chosen;
   validate the installed version's APIs instead of assuming examples for
   another version apply.
8. SDK behaviour and its optional default styles are not the product design.
   Wrap them in `src/ui/` with Hobnail's tokens (`tokens.css`) so the whole
   app reads as one design system (DESIGN.md §11).

## M2 boards and integrations

Board and Settings routes are lazy. Import specific wrapper modules from
`src/ui/` when possible; importing the barrel can eagerly evaluate SDK entries
and preload popup code onto the first route. No SDK imports outside wrappers.

`src/boards/document.ts` owns document actions, rebase, dirty tracking, icon
fallback and credential-origin comparison. New entries omit server IDs.
Board saves serialize the document only; drafts use the separate debounced
server draft endpoint. Never put credentials in drafts, URLs or storage.
`watchBoards` shares the existing stream and releases its topic on unmount.

| Selector | Meaning |
|---|---|
| `[data-testid="board"]`, `[data-testid="board-empty"]` | board read page and empty state |
| `[data-testid="board-tile"]` | a rendered board item, including missing targets |
| `button[data-testid="board-edit"]` | Admin/Owner edit entry |
| `[data-testid="board-editor"]` | active editor |
| `[data-testid="board-save"]`, `[data-testid="board-cancel"]` | explicit save / discard |
| `[data-testid="board-add-section"]`, `[data-testid="board-add-item"]` | add a section / open picker |
| `[data-testid="board-picker"]`, `form[data-testid="board-link-form"]` | searchable suggestions and manual link form |
| `[data-testid="board-suggestion"]` | one filtered suggestion action |
| `[data-testid="board-leave"]` | unsaved-navigation prompt; Keep editing / Leave and keep draft |
| `[data-section="<index>"][data-item="<index>"] .drag-handle` | a tile's grip: arrows (or Alt+arrows) move it one cell, Shift+arrows resize it; the live region announces each step |
| `.canvas-item` with `--x --y --w --h` style properties, inside `[data-canvas="<section>"]` | a tile's rectangle on its section's 12-column canvas (editor and read page) |
| `.resize-handle`, `.canvas-placeholder` | a tile's corner resize handle; where a dragged tile will land |
| `.tile-tools`, `[data-testid="tile-customize"]` | a tile's tool strip (Move earlier/later on phones, Customize, Remove) |
| `[data-testid="board-item-editor"]`, `[data-testid="board-panel"]`, `button[data-testid="board-style"]` | the tile Customize side panel, the board Style panel and its toggle |
| `button[data-testid="board-undo"]`, `button[data-testid="board-redo"]`, `button[data-testid="board-add-tile"]` | edit bar undo / redo (also Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y) and Add |
| `[data-testid="draft-status"]` | pending / saved / failed server draft status |
| `[data-testid="board-draft"]`, `[data-testid="draft-resume"]`, `[data-testid="draft-discard"]` | draft recovery choices |
| `[data-testid="board-conflict"]`, `[data-testid="board-rebase"]` | explicit conflict recovery |
| `[data-testid="settings-boards"]`, `[data-testid="board-create"]`, `[data-testid="board-form"]` | board management and dialog |
| `[data-testid="settings-integrations"]`, `a[data-testid="integration-add-widget"]`, `[data-testid="integration-form"]` | integration management (no Add there: the link opens a board's picker) and the connect / edit dialog |
| `[data-testid="picker-connect"][data-provider="<id>"]`, `[data-testid="provider-next"]`, `[data-testid="provider-add"]` | the picker's "Connect a service" cards; the connect dialog's Next (after a test) and Add to board |
| `[data-testid="integration-row"]`, `[data-testid="integration-test"]`, `[data-testid="integration-verdict"]` | connection and test evidence |
| `[role="dialog"][data-open][data-testid="edit-dialog"]` | existing container editor, now SDK dialog |
| `[data-testid="sort-select"] button`, `[role="option"][data-value="cpu"]` | SDK sort trigger and option |

`web/e2e/board-check.mjs` runs with `scripts/e2e.sh` against throwaway ports
3395–3399 (after it, `web/e2e/widget-sizes.mjs` draws every board widget at
its minimum, a middle and a large size, with real scrollbars), like app-check and slice-check. It writes screenshots and recorder
data to OUT. Saved link metadata never counts as health evidence. Widget tiles render
the structured widget read model and subscribe to its live updates.

`web/e2e/wall-check.mjs` checks wall mode (`?wall=1&cycle=<s>` on a board;
`<html data-wall>`, `[data-testid="wall-exit"]`, `boards/wall.ts`) on a
throwaway port: no shell, the exit control's fade, Esc priority, `w`, the
stream past 30 s, a 30 s cycle and the sign-in redirect of an ended session.

`web/e2e/board-motion-check.mjs` (after board-check, on the same instance)
samples in real time that an expanded tile, the peek and the Add widget tray
open and close with several frames and leave nothing behind, that focus
returns, that a pointer drag glides the other tiles, that Remove and Undo
animate and a section folds; with Off and reduced motion each lands at once.
It writes the stage 2 screenshots to OUT.

`web/e2e/feed-check.mjs` runs the feed tile against the fixture feeds of
`web/e2e/fake-providers.mjs` (start the instance with `FEED_FIXTURES=1
web/e2e/fake-instance.sh start …`, which serves them on 127.0.0.1:8082 inside
the instance's network and allows that host): naming, the proxied icon and
thumbnails, every size tier, read state, refresh, keyboard, the error state,
no CSP violation, dark and light screenshots. `E2E_ENV=LIVE LIVE=1` adds the
BBC's world feed.

When resuming a stale draft, the API supplies its document but no historical
base document. Recovery therefore preserves server additions and asks the
user to review the merge; old removals may need to be applied again. Ordinary
same-session conflicts use the original document for a three-way rebase.

| Selector | Meaning |
|---|---|
| `[data-testid="history"]` | History page |
| `[data-testid="history-severity"]` | History's incident severity chips (perf-check's ready signal) |
| `[data-testid="chart-cpu"] .ch-canvas` | CPU plot drag target |
| `#ev-<id>` | Timeline row opened by a chart marker |
| `[data-testid="palette-open"]` | Open the command palette |
| `[data-testid="palette"] [role="combobox"]` | Palette query and active option |
| `[data-testid="hobnail-attention"]`, `.hobnail-widget[data-view="<view>"]` | Needs attention, and any Hobnail widget, on a board (the Home board replaced the Overview page; `/app/overview` opens it) |
| `[data-testid="hobnail-activity"]`, `[data-testid="hobnail-host"] .hw-cell`, `[data-testid="hobnail-strips"]`, `[data-testid="hobnail-charts"]`, `[data-testid="hobnail-events"]`, `.hw-rows > li` | Since you last looked, the host's eight cells, stack strips, host charts, recent events, linked rows of Top containers and Stacks |
| `button[data-testid="board-add-widget"]` | read page (Admin/Owner): opens the editor with the picker on Hobnail widgets |
| `[data-testid="hobnail-widgets"] .widget-preview[data-live]`, `button[data-testid="hobnail-add"][data-widget]`, `button[data-testid="widget-add"][data-widget="<provider>:<widget>"]` | the picker's live gallery; one-click add of a Hobnail widget, or of a local one (clock) |
| `[data-testid="widget-options"]`, `[data-testid="widget-options-status"]` | a widget's own options in its Customize panel, and Saving… / Saved / Not saved |
| `.clock .clock-hm`, `.clock-zones li`, `.clock-cal` | the clock's large time, its further zones, its calendar |
| `.canvas-item .fit [data-row]`, `.hw-more` | a list that draws only the rows that fit its tile (ui/fit.ts), and its "+N more" link |
| `.trend`, `.trend-now`, `.pips` | the shared data marks (ui/trend.ts): a value over time with its "now" dot, N of M as segments |
| `.wx`, `.wx-hours`, `.wx-days [data-row]` | the weather card, its next-24-hours curve, its week |
| `[data-feed] .feed[data-tier="xs\|s\|m\|l\|tall\|wide"]`, `.feed[data-cards]`, `.feed-hero` | a feed tile's body, its size tier, its card grid and lead story (ui/FeedWidget.tsx, ui/feedTier.ts) |
| `.feed-row[data-row]`, `.feed-row[data-read]`, `.feed-dot`, `.feed-more[aria-expanded]`, `.feed [data-i]` | a whole feed row, one read in this browser, the unread dot, the summary chevron, the roving-tabindex entries |
| `img.feed-avatar`, `.feed-letter`, `.feed-img img`, `.tile-refresh[data-busy]`, `.feed-state`, `.feed-stale`, `.feed-foot` | the feed's proxied icon or its letter (head and integration card), a proxied thumbnail, the refresh button while it runs, the loading/empty/error state, "Showing last update", "+N more" |
| `[data-testid="board-greeting"]` | the Home board's greeting (`boards/greeting.ts` holds every line and the rules for writing one; the last visit it and "Since you last looked" count from is `boards/visit.ts`, `localStorage["rh-seen"]`) |
| `[data-testid="pulse"]`, `[data-testid="headline"]`, `.pulse-name`, `.rb[role=listbox]`, `.rb-c[data-state][data-name]` | the "Containers at a glance" widget's headline (wording in `boards/headline.ts`), a container named in it, the ribbon (one tab stop; arrows, Home, End, Enter) and its cells (merged cells have `data-count`, no `data-name`) |
| `.dlg.peek[data-testid="peek"]`, `[data-testid="peek-open"]`, `[data-testid="tile-peek"]` | the container peek (`boards/Peek.tsx`, opened by `openPeek(name)`), its Open full page, a container tile's Details |
| `[data-testid="tile-expand"]`, `.dlg.focus[data-testid="tile-focus"]` | a tile's expand control and the expanded view |
| `.board-tile[data-look="sky\|paper\|dock"]` | the weather's sky, a note's paper, a link list's dock |
| `.hw-hostv[data-chart]`, `.hw-pick[aria-pressed]`, `.hw-big` | the host widget's metric tabs over one chart (shown when the tile has room) |
| `.hw-attn-head[aria-expanded]` | a Needs attention row that unfolds (detail, probe, Open logs, Details) |
| `#top-tools` | the top bar's slot for a page's own actions (`app/TopTools.tsx`); Add widget and Edit board live there |
| `[data-testid="alerts"]` | Alerts read page |
| `[data-testid="host-sample"][data-sampled-at]` | Timestamp of the current Host sample |
| `[data-testid="host-disclosure"]` | A Host facts disclosure |
| `[data-testid="host-unavailable"]` | The Host page's one note when the host's /proc and /sys are not mounted (no cores, no CPU reading) |
| `svg.ch-svg`, `[data-testid="crosshair"]`, `[data-testid="chart-tooltip"]` | a chart's plot, and its hover layer (shown on every chart of a synced group); `web/e2e/host-history-check.mjs` checks the Host history against a copy of a real database |
| `[data-testid="container-inspect"]`, `[data-testid="reveal-env"]` | Inspect and the Admin environment toggle |
| `[data-testid="container-processes"]`, `[data-testid="container-events"]` | Container Processes and Events |

The Vite PostCSS pass trims rules scoped exclusively to unused SDK primitives
from the pinned stylesheet. Update its primitive list when introducing a new
SDK wrapper. Global SDK variables and shared styles remain in the import.

## React logs

`src/routes/logs/pane.ts` owns the descendants of one ref container per pane.
It inserts text nodes and spans, keeps a bounded data ring, and mounts only a
visible row window. Controls remain React components from `src/ui/`.

| Selector | Meaning |
|---|---|
| `[data-testid="logs-picker"]`, `[data-testid="logs-picker-row"]` | Filterable grouped picker (`/app/logs` with nothing chosen) and container row |
| `.lpick-side`, `.lpick-side .lpick-i [role="checkbox"]` | The viewer's list beside the panes (`/app/logs?c=…`, stack logs): a tick adds or removes that pane, a name opens it alone |
| `.log-panes > [data-pane]` | A pane's box (`data-pane` = container name, or `stack:<name>`); panes glide in and out (FLIP in `routes/logs/index.tsx`) |
| `[data-testid="logs-viewer"]` | Single, stack or split viewer |
| `[data-testid="log-container-head"]`, `[data-testid="ctr-tabs"]` | Container identity and its range-preserving section links |
| `[data-testid="log-pane"][data-state]` | Pane and stream state |
| `[data-testid="log-body"]` | Scrollable window, keyboard line selection |
| `[data-log-id][data-timestamp][data-level]` | One mounted log row; timestamp in milliseconds |
| `[data-testid="log-older"]`, `[data-testid="log-latest"]` | Older window and jump-to-latest actions |
| `[data-testid="log-matches"]` | Current match / total in this pane |
| `#logs-from`, `#logs-to` | Custom-range fields and field-local validation |
| `.log-current`, `.log-selected` | Current search/permalink result and line-action selection |
| `.log-actions` | Copy/link actions and keyboard focus return |
| `.log-levels .chip`, `.log-level-count`, `.log-name`, `.log-history-start` | Level chips (pressed = shown), retained level totals, stack chips and loaded-history boundaries |
| `.log-filters`, `.show-filters` | Under 760 px: the button that unfolds the list and the filters, and the page while they are shown |
| `.log-jump.leaving` | The inert copy of "Jump to latest" sinking out (no test id) |
| `a[download][href^="/api/logs/download"]` | Native authenticated text download link |

`[data-testid="log-body"]` also exposes `data-search-ms` (matching/filtering
work in the latest frame, measured with `performance.now()`) and
`data-search-lines` (retained rows searched). These are measurement attributes,
not the input-to-paint latency. `log-members` contains compose-member links.
The live and older queues share a maximum of 128 decoded lines per frame.
`web/e2e/logs-motion-check.mjs` samples in real time that a ticked pane
comes in while the others glide, a closed pane fades and leaves, JSON drops
open and lifts away, "Jump to latest" rises and sinks, and a container tab's
body rises; with Off and reduced motion each lands at once.
`web/e2e/stage3-shots.mjs` writes the stage 3 screenshots (containers,
container tabs, logs) to OUT.
`web/e2e/logs-check.mjs` defaults to both widths/themes; use `--log-fixtures`
when starting fake-instance and `E2E_ENV=LOG_FIXTURES LOG_FIXTURES=1` for its
real missing-container and read-error cases. The reconnect test dispatches an
EventSource error to the captured real source, then checks the subsequent real
request's cursor and backoff; it does not change the SSE protocol.

## React Settings and accounts

| Selector | Meaning |
|---|---|
| `[data-testid="settings-tabs"]`, `[data-testid="settings-pick"]`, `[data-testid="settings-locked"]` | The sidebar's Settings pages (when shown), the page's picker (rail and phones), access refusal |
| `[data-testid="settings-edit"]` | URL-named collection editor |
| `[data-testid="settings-<kind>-list"]` | Collection and row controls |
| `[data-testid="settings-containers"]` | Filterable overrides list and bulk bar |
| `[data-testid="account-page"]`, `[data-testid="account-password"]`, `[data-testid="account-sessions"]` | Account, password form and other sessions |
| `[data-testid="settings-users"]`, `[data-testid="user-row"][data-user-id]` | Owner management and its account rows |
| `[data-testid="invite-create"]`, `[data-testid="invite-row"]`, `[data-testid="invite-link"]` | Invitation creation, status rows and one-time copy field |

Run `web/e2e/settings-check.mjs` through `scripts/e2e.sh` on a throwaway port
3395–3399. It writes dark and light desktop and phone screenshots to OUT.

`web/e2e/alerts-check.mjs` runs alert rules and channels end to end on the
Alerts page against an instance started with `--m2-fixtures` (pass its URL
and the printed fixture control URL): a webhook channel added and tested
(the fixture server records deliveries at `/fixture/hook`), an HTTP rule on
the fixture reading that fires and resolves (both messages delivered), and
the deletes, including the refusal of a channel a rule still uses.
