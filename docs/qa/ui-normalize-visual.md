# UI normalize: visual-system audit

Branch `ui-normalize`, commit `29f68e1`, image `hobnail-ui:29f68e1`, fake
instance on port 3441 (`FEED_FIXTURES=1`, 150 fake containers). Audit only:
nothing under `src/` or `web/src/` was changed.

- **Script:** `web/e2e/ui-audit-visual.mjs`. It takes the screenshots and
  collects the computed-style measurements into `measure.json`.
- **Screenshots:** 264 PNGs in
  `/tmp/claude-1000/-home-dev-projects-rust-homepage/97cc9391-0549-4b2c-938f-f5da7e301e68/scratchpad/audit-visual/shots/`,
  named `<width>-<scheme>-<page>.png`. `-full.png` files are full-page
  captures (up to 5000 px). An earlier 1440-only trial run is in `../trial/`.
- **Theme:** `auto`, with the colour scheme set through the
  `prefers-color-scheme` media emulation. Ember and contrast were not checked.
- **Viewports:** 1440×900 and 390×844 (mobile emulation with touch), plus one
  900 px tablet shot (`*-tablet-900-containers.png`).

Severity scale: **major** means the owner will see it at a glance or it breaks
a rule in `web/src/ui/README.md`. **minor** means it is visible on a careful
look. **polish** means consistency work. All line numbers refer to `web/src/…`.

---

## 1. Findings

### 1.1 Shell, top bar and sidebar

| ID | Sev | What you see | What it should be | Where | Screenshot |
|---|---|---|---|---|---|
| V-1 | major | The page title appears twice: the top bar says "Containers", "Host", "Settings" … and the page header repeats it as a 30 px H1 right below. On a board the top bar says **"Board"** while the H1 says **"Home"**. | Pick one. Either use the top bar for breadcrumbs only (as on container pages) and keep the H1, or drop the H1 and use the top bar title. At minimum the two must use the same word. | app/App.tsx:56, app/Shell.tsx:393-400, styles/shell.css:129 | 1440-dark-home.png, 1440-dark-containers.png |
| V-2 | major | The sidebar has five different left gutters. The nav item background starts at 8 px (`.nav` padding), the "Stacks" label at 16 px, the filter input at 10 px, tree rows at 6 px plus 24 px indent, and the footer at 14 px. Nothing lines up on one vertical line. | One gutter: 8 px container padding, 8 px item padding, so icons and labels share x = 16 px everywhere (shadcn `SidebarGroup p-2`, `SidebarMenuButton px-2`). | styles/shell.css:16,22,23,31,34,39,54,63 | 1440-dark-home.png |
| V-3 | minor | The sidebar uses four row heights: nav items 32 px, stack headers 28 px, tree items 26 px, logs icon 24 px. The filter input is 32 px. Fonts are 14 px/500 for nav, 12.5 px/600 sans for stacks and 12.5 px mono for items. | Nav and tree rows both 32 px (or nav 32 and tree 28). A 13 px tree font in both stack and item rows. The 12.5 px size is not on the type scale. | styles/shell.css:23,43,54,60-62 | 1440-dark-home.png |
| V-4 | minor | The active nav item is shown by background only (`--muted`, rgb 39 39 42 in dark), the same colour as hover. An active tree item uses the same fill. In the dark theme the active item is hard to tell from a hovered one. | The active item keeps the fill plus weight 600 (already there) and gets a 2 px inset indicator or stronger foreground. Hover should be lighter than active (e.g. `--accent` at 50 %). | styles/shell.css:25-26,55-56 | 1440-dark-containers.png |
| V-5 | minor | Collapsed rail: nav buttons are 39 px wide inside a 56 px rail. The 1 px right border makes them sit off-centre. The rail toggle keeps its pressed background (`aria-pressed=true` → `--accent`) for as long as the rail is collapsed, so it looks like a stuck hover. | Rail width 48 px with 32 px square items centred (shadcn `--sidebar-width-icon: 3rem`). The toggle should show no pressed state (the icon flip is enough). | styles/shell.css:80,92; styles/ui.css:35 | 1440-dark-sidebar-collapsed.png |
| V-6 | polish | Rail tooltips are hand-made `::after` labels (black on white, 3×8 px padding, radius 4). The real Tooltip wrapper is `.tooltip` (radius 6, 4×8, shadow). Two tooltip styles exist, and the hover shot did not catch the rail one (the pointer was between items). | Use one tooltip look: the `Tooltip` wrapper, or copy its tokens. | styles/shell.css:88,101 vs styles/ui.css:308 | 1440-dark-sidebar-collapsed-tooltip.png |
| V-7 | polish | Top bar: the title is 15 px/600 (`1.0714rem`), the brand is 15 px/650 and the brand subtitle is 10 px. None of these sizes is on the type scale. The top bar is 56 px tall and so is the sidebar head, which is good. | Title 14 px/600 (or 16), brand 14 px/600, subtitle 12 px. | styles/shell.css:17,21,129-131 | 1440-dark-home.png |
| V-8 | polish | The vitals chips use 10 px uppercase labels and 13 px values with a 3 px sparkline. They are dense and differ from every other label on the page (11–12 px). | 11–12 px labels, or drop the label and keep the sparkline. | styles/shell.css:141-146 | 1440-light-host.png |

### 1.2 Page layout, headers and spacing rhythm

| ID | Sev | What you see | What it should be | Where | Screenshot |
|---|---|---|---|---|---|
| V-9 | major | The page-level gap between sections changes per page: **24 px** on Home and Settings, **16 px** on Containers, Host, History, Alerts and Account, **12 px** on Logs and Setup. The container overview mixes 10, 12, 16 and 18 px gaps on one page (measured). | One page rhythm: 24 px between page sections, 16 px inside a section, 8 px between a heading and its content. | styles/shell.css:155 (`.page` 16), routes/board/board.css:1 (24), routes/settings/settings.css:1,6 (24), routes/logs/logs.css:22 (12), routes/container/container.css:35-37 (10) | 1440-dark-container-overview.png |
| V-10 | major | There is no spacing between a heading and its content in several places. Container *Inspect*: the H3 "Inspect" touches the first key/value row, and "Network addresses" sits directly under the last row with 0 px above. Settings → Users: "Invitations" H2 sits 2 px above its button. Settings → Integrations: the description touches "Add integration". | 8 px between a heading and its body, and 24 px above a new heading. Use `.card-header` and `.card-content` instead of bare `h3` inside `.panel`. | routes/container/Tabs.tsx:96-117, routes/settings/Users.tsx:128, routes/settings/index.tsx (integrations section), styles/ui.css:297 | 1440-light-container-inspect.png, 1440-light-settings-users.png, 1440-dark-settings-integrations.png |
| V-11 | major | **Setup page** (`/app/setup`) has no rhythm. "Step 1 of 5", the H2 "Appearance" and the description are stacked with 0 px gaps. The label "Default theme" is inline. The heading carries a square 2 px focus outline at rest, because it is focused programmatically and `tabIndex=-1` still shows `:focus-visible`. The page has no shell and no logo. | Use the login/onboarding card (24 px padding, 16 px field gap, header gap 4 px) with the `Steps` component on top. Hide the outline on `[tabindex="-1"]:focus`. | routes/setup/setup.css:1-7, routes/setup/GuidedSetup.tsx:376-377 | 1440-dark-setup.png |
| V-12 | minor | The H1 is 30 px/600 (`--fs-display`) on every app page. Login and onboarding use 24 px and the board editor bar uses 14 px. For a calm dashboard, 30 px plus a repeated top-bar title is loud. | 24 px/600 (shadcn `text-2xl font-semibold tracking-tight`) on app pages, with a 14 px muted description and 4 px between them. | styles/tokens.css:71, styles/global.css:11 | 1440-dark-containers.png |
| V-13 | minor | The page-header height depends on the page: 60 px (title plus description), 38 px on Settings (no description) and 112 px on the container page (tabs inside). The content therefore starts at a different y on every page. Settings puts a lone outline button, "Replay board tour", in the header, where pages normally put their primary action. | Every page header has a title and a description. Page actions are right-aligned and the primary action comes last. "Replay board tour" belongs in Settings → Boards. | routes/settings/index.tsx:76 | 1440-dark-settings-general.png |
| V-14 | minor | Settings sub-nav is a vertical list of `.tab` links. The active item gets a 2 px **underline** under a full-width row, which is the horizontal-tab style turned sideways. Items are 36 px with 8 px padding, while the main sidebar uses 32 px with 10 px padding. | A vertical nav should use the same fill as the sidebar for the active item (shadcn settings layout). Keep the underline only for horizontal tabs. | routes/settings/settings.css:5, styles/ui.css:183-185 | 1440-light-settings-containers.png |
| V-15 | minor | The width of form controls is arbitrary. In Settings → General and Account, inputs stop at about 590 px inside a full-width card, leaving an empty right half. Settings → Containers has a 224 px search input. The dialog uses a 2-column grid. | Either cap the card at the form width (`max-width: 42rem` on the card, not on the form), or let fields fill the card. | routes/settings/settings.css:14 (`.settings-form` max 42rem), routes/account/index.tsx | 1440-light-account.png |
| V-16 | polish | `.page.set` is capped at 1240 px while every other page is 1480 px. Settings therefore has a different right edge. | One `--page-max`. | routes/settings/settings.css:1 | compare 1440-*-settings-* with 1440-*-host |

### 1.3 Controls: variants, sizes and hierarchy

| ID | Sev | What you see | What it should be | Where | Screenshot |
|---|---|---|---|---|---|
| V-17 | major | **More than one primary per view.** Board picker: **12** filled "Add" buttons, one per widget card, as `default` and full width. Home: "Edit board" and the tour's "Next" are both filled. Settings → Containers: "Add pattern" is outline and "Add group" is filled, although they are peer actions. | One `default` per view (README). Picker cards: `outline sm` or `ghost` "Add". Peer "Add …" buttons share one variant. | routes/board/Editor.tsx:565,570; routes/board/index.tsx:146; routes/settings/Containers.tsx | 1440-dark-board-picker.png, 1440-light-settings-containers.png |
| V-18 | major | At 1440 px, buttons come in **eight heights**: 24, 28, 30, 32, 36, 40, 52 and 62 px. There are 23 variant×height combinations (table 2.2). The README allows 32, 36 and 40. Board-only sizes: drag handle and tile tools 28, swatches 30, "Add section" 52, background swatches 62. | 32, 36 and 40 only. The tree toggles (24) and swatches (30) become 32 or 28 hit boxes with the visual inside. | routes/board/board.css:153,157,175,188,193,196; styles/shell.css:44 | 1440-dark-board-inspector.png |
| V-19 | major | **At 390 px every control is 44 px tall** (measured: 693 buttons, all inputs, selects, tabs and seg items). Examples: the chart legend "Average/Max" toggles become 44 px boxes, each container row's "Logs" button is 44 px, the port chips are 44 px tall bordered boxes and the toggle rows sit 60 px apart. Phone pages look clunky and are twice as tall as needed. | Keep the visual size (32/36) and extend the **hit area** with a pseudo-element or padding (`--hit`). Only primary form controls (inputs, the main buttons) go to 40–44 px. This is what shadcn and iOS do. | styles/tokens.css:57-59 (sets `--ctl-h-sm`, `--ctl-h`, `--ctl-h-lg` all to 44), styles/ui.css:263-266, routes/containers/containers.css:9 | 390-dark-history.png, 390-dark-containers.png, 390-dark-container-overview.png |
| V-20 | major | The README says Switch is for immediate binary settings and Checkbox is for selection, but **Switches are used for selection.** Logs picker: a switch in front of every container (150 switches) to pick panes. Settings → Containers: "Select visible containers" and each row's selector are switches. | `Checkbox` for picking or selecting rows. | routes/logs/index.tsx:105, routes/settings/Containers.tsx:79-97 | 1440-dark-logs.png, 1440-light-settings-containers.png |
| V-21 | major | Containers table: every row has a bordered `outline sm` "Logs" button and a separate external-link icon (300 bordered or icon controls in view). Ports are bordered chips that look like buttons. The table reads as a wall of boxes, and the Name column truncates ("Servic…") to make room. | Row actions as `ghost` icon buttons (logs, open), shown at rest at `--muted-foreground`. Ports as plain mono text or a quiet `badge-outline`. Give the space back to Name. | routes/containers/parts.tsx, routes/containers/containers.css:9,29-38,74 | 1440-dark-containers.png |
| V-22 | minor | Segmented controls come in **four implementations**: `.seg` (ui.css: 32 px items in a 2 px muted track), `.segmented` (board.css: min 30 px items), the picker tabs (ghost `sm` buttons with `aria-pressed` in a track) and the Alerts "Alert log" period. The last one renders as a **full-width** grey bar because `.history-controls{display:flex}` overrides `.seg{display:inline-flex}`. | One `seg` primitive: a 36 px track with 3 px padding and 30 px items (shadcn `TabsList`). | styles/ui.css:187-190, routes/board/board.css:192-194, routes/history/history.css:1, routes/alerts/index.tsx:73 | 1440-light-alerts.png, 1440-dark-board-picker.png |
| V-23 | minor | Tab heights: container tabs 40 px (`--ctl-h-lg`), settings tabs 36 px and the range `TabNav` 32 px. Tab label weight jumps from 500 to 600 when active, so the labels shift width. | Underline tabs 36 px. Keep the active weight at 500 and use colour plus underline for the active state (avoids reflow). | styles/ui.css:182,185; routes/settings/settings.css:5 | 1440-dark-container-overview.png |
| V-24 | minor | Three icon-button systems with different hovers: `.icon-btn` (`--surface-2`), `.ia` (`--tint-2`, transform on press) and `Button size="icon"` (`--accent`). The top-bar theme, reload and account buttons are `.icon-btn` and the board tools are `btn-icon`. | One `Button size="icon"` in sm and default sizes. Delete `.icon-btn` and `.ia`, or make them aliases. | styles/ui.css:39,48-55, styles/shell.css:196 | — |
| V-25 | minor | The History toolbar mixes a segmented range, ghost text buttons with typographic arrows ("‹ Earlier", "Later ›"), a checkbox and a muted hint on one row, with no grouping. | Range `seg`, then a ghost icon-button group (chevron-left, zoom-in, zoom-out, chevron-right), then the "Compare" checkbox. 8 px between controls in a group and 16 px between groups. | routes/history/index.tsx:86 | 1440-light-history.png |
| V-26 | minor | Integrations card footer: Edit is `ghost`, Test is `outline sm`, Add widget is `outline sm` and Remove is `ghost`. That is two variants and two sizes in one row. | All `ghost sm`, with Remove last and in danger colour, or all `outline sm`. | routes/settings/index.tsx:203 | 1440-dark-settings-integrations.png |
| V-27 | polish | There are two label patterns. Most fields stack the label above (13 px/600). The Select wrapper puts it inline at 13 px/500 muted ("Default theme", "Section" in the Inspector). In the Inspector, "Width − + Height − +" is a third pattern. | Labels always above (shadcn `Label` 14/500 or 13/500) with an 8 px gap. Inline labels only inside toolbars. | styles/ui.css:60,75-76; routes/board/Inspector.tsx | 1440-dark-select-open.png, 1440-dark-board-inspector.png |
| V-28 | polish | Disabled `default` buttons ("Save" when nothing changed, "Side by side") render as a solid mid-grey block, which reads louder than an outline button next to it. | Disabled is opacity .5 on the normal style (shadcn), not a grey fill. | styles/ui.css:43 combined with `--primary` | 1440-dark-settings-general.png, 1440-dark-logs.png |

### 1.4 Cards, surfaces and data display

| ID | Sev | What you see | What it should be | Where | Screenshot |
|---|---|---|---|---|---|
| V-29 | major | Card padding varies: `.panel`, `.settings-row`, `.board-tile` and `.alerts` use 16 px. The container stat strip cells use 12 px. Chart cards ("CPU", "Memory") use 12 px. `.widget-preview` uses 12 px. Login and onboarding use 24 px. Editor sections use 12/16/16/16. `.note` uses 10/12 and toast 6/6/6/14. Radii: tables, strip, log panes and log-picker groups are 8 px, while panels, tiles and dialogs are 12 px. | Card: 16 px padding (24 for auth or empty cards), 12 px radius, 1 px `--border`. Inner tiles: 12 px padding, 8 px radius. Tables inside a card have no second border. | styles/shell.css:157; routes/container/container.css:20-21; routes/containers/containers.css:27; routes/logs/logs.css:6,28; charts/charts.css | 1440-dark-container-overview.png |
| V-30 | major | Board "Since you last looked": the three 0/0/0 stat boxes stretch to about 210 px tall, filling the tile with empty grey blocks, at both 1440 and 390. | Stat cells should hug their content (`align-content:start`), or the tile's default height should shrink. | routes/board/board.css:430-441 (`.hw-activity .hw-count`) | 1440-dark-home.png |
| V-31 | minor | Big numbers use three styles: 24 px/600 sans on container tiles, 26 px **mono** on Host ("65 %", "3.6 GiB"), 30.8 px on the attention counts and 16 px/600 in the host widget cells. | One "metric" style: 24 px/600, tabular numbers, sans (README: "tabular 24 px summary values"). | routes/host/host.css:5, routes/board/board.css (`.hw-count`), routes/container/container.css:25 | 1440-light-host.png |
| V-32 | minor | Host meters use `--primary` (black in light, white in dark) as a 4 px bar. In light mode they are the heaviest marks on the page. The container sparklines and charts use the indigo and violet chart tokens. | Use the matching `--ch-cpu` or `--ch-mem` token, or `--muted-foreground` at reduced opacity, on a `--muted` track. | styles/ui.css:227-228 (`.meter rect{fill:var(--s,var(--primary))}`) | 1440-light-host.png |
| V-33 | minor | Host "Pressure stall" table: a short leftover rule sits under the last row's `th` ("I/O"). The last-row rule removes the `td` border but not the `th` border. | `.tbl tr:last-child :is(td,th){border-bottom-color:transparent}`. | styles/ui.css:314 | 1440-light-host.png |
| V-34 | minor | Empty states differ. Containers uses the `EmptyState` component (icon circle, title, text, button). Alerts, Settings → Containers and Users use a bare sentence ("No alert rules configured.", "No entries yet."). Container timeline: "No events recorded for this container yet." | `EmptyState compact` everywhere a list can be empty. | routes/alerts/index.tsx, routes/settings/Collection.tsx | 1440-light-alerts.png, 1440-dark-empty-containers.png |
| V-35 | minor | Board section header (view mode): a 3 px accent bar, a chevron, the title in 13 px uppercase tracking and a count pill. In edit mode the same section shows the title as a 14 px/600 input, with the chevron 36 px away from it and the count pill floating mid-row. | One section-header layout: chevron, title, count, a flexible spacer, then actions, with 8 px gaps. Title in sentence case 14 px/600. | routes/board/board.css:24-33,109-117 | 1440-dark-board-inspector.png, 390-light-board-editor.png |
| V-36 | minor | Board editor tile tools (drag handle top-left, tools top-right) cover the tile title ("Since you last looke"). | The tool overlay should reserve space (title padding) or sit outside the tile, as the phone layout already does. | routes/board/board.css:153-158 | 1440-dark-board-inspector.png |
| V-37 | polish | Tiles carry a 3 px coloured top border (`[data-accent]::before`) and a warm brand-tinted gradient (integration cards, catalog cards). The rest of the app is neutral zinc. | Fine as a board feature. Settings cards should drop the gradient for a calm, neutral surface. | routes/settings/settings.css:30, styles/ui.css:428,449,458 | 1440-dark-settings-integrations.png |

### 1.5 Overlays: dialog, palette, menu, toast, tour

| ID | Sev | What you see | What it should be | Where | Screenshot |
|---|---|---|---|---|---|
| V-38 | major | **Dialogs have no backdrop.** The Edit dialog, the palette, the board picker and the shortcuts sheet float over an undimmed, fully legible page. At 390 the bottom sheet also has no scrim. The SDK ships `[data-slot="dialog-backdrop"]`, but the wrapper never renders it. The phone drawer *does* have a scrim (`--scrim` .55). | Render the SDK backdrop with `--scrim` (shadcn uses black at 50 %), fading in with the dialog. | ui/Dialog.tsx:151 (no Backdrop part), styles/ui.css:271 | 1440-dark-dialog-edit.png, 1440-dark-palette.png, 390-dark-dialog-edit.png |
| V-39 | major | The board tour popover covers the Home header actions and the "Needs attention" counts at 1440. At 390 it covers the section header. Its "Next" is a second filled primary (V-17). | Anchor it below the target with an arrow, inside the viewport, and keep the content readable. Make "Next" the only primary and render "Edit board" as outline while the tour is open, or drop the tour on first paint. | routes/board/board.css:252, routes/board/Tour.tsx | 1440-dark-home.png, 390-dark-home.png |
| V-40 | minor | Dialog header: a 20 px H2 plus a 32 px close button. The palette repeats the pattern ("Search and commands" 20 px plus X), which costs about 70 px above the input. The palette input is 40 px with a 2 px ring at open. | Palette: no title row (sr-only title) with the input on top, as in shadcn `CommandDialog`. Dialog title 18 px/600. | app/palette.css:1-7, styles/ui.css:129-131 | 1440-dark-palette.png |
| V-41 | polish | The Edit dialog opens with the visible focus ring on the **close** button, so the first thing highlighted is "×". | Initial focus on the first field. The README says "else the body's first control", but this dialog lands on Close. | ui/Dialog.tsx (initialFocus), routes/container/EditDialog.tsx | 1440-dark-dialog-edit.png, 390-dark-dialog-edit.png |
| V-42 | polish | The "Hide" switch row in the dialog: the label "Hide this container" sits about 8 px below the switch's centre (1440) and is offset 10 px right with a 12 px vertical drop (390). The `.sw` box is `--hit` tall, but the label is aligned to the `.cb` baseline. | `.cb{align-items:center}` with the switch hit box equal to the row height; the label left edge 8 px after the track. | styles/ui.css:77,81-84 | 1440-dark-dialog-edit.png, 390-dark-dialog-edit.png |
| V-43 | polish | Menu, select and toast radii are 8 px, the dialog 12 px and the tooltip 6 px. The toast is 44 px tall with padding 6/6/6/14. Menu items are 36 px (README hierarchy suggests 32 on desktop). | Popover and menu 8 px radius with 4 px padding and 32 px items. Toast: 12 px radius like a dialog, 16 px padding. | styles/ui.css:156,167,173,273 | 1440-dark-menu-account.png, 1440-dark-toast.png |

### 1.6 Phone (390 px)

| ID | Sev | What you see | What it should be | Where | Screenshot |
|---|---|---|---|---|---|
| V-44 | major | Containers card rows overflow: "Memory 22.0 MiB" runs past the card's right edge (clipped). Each row is about 140 px tall because of the 44 px Logs button and the 44 px port chip. | The stat row wraps. Ports are text. The Logs action is an icon (V-19, V-21). | routes/containers/containers.css:104-118 | 390-dark-containers.png |
| V-45 | major | Home header: "Add integration", "Add widget" and "Edit board" (3 × 44 px buttons) are squeezed into one row. The first button's icon sits against the left edge and the H1 block is pushed up against them. | On phones: one primary ("Edit board") plus an overflow menu for the add actions. | routes/board/index.tsx:144-146 | 390-dark-home.png |
| V-46 | minor | Horizontal tabs are cut off with no affordance: container tabs end at "Processe" and settings tabs at "Bookmar". There is no fade or scroll hint. | Edge fade mask, or a `Select` for settings sections on phones. | styles/ui.css:181 | 390-dark-container-overview.png, 390-dark-settings-general.png |
| V-47 | minor | Container logs page at 390: a stray muted "Logs" eyebrow above the container header. The header actions "Open / Edit / Side by side" are three ghost texts with no icons on this page, while the overview has icons. The log pane is followed by a summary row that collides with the bottom bar ("Errors and warnings" under "Home"). | The same header as the container overview. The bottom bar must not overlap content: `main` padding-bottom must include the bar height when a pane is height-constrained. | routes/logs/ContainerContext.tsx, routes/logs/logs.css:7 | 390-dark-container-logs.png |
| V-48 | minor | History at 390: the "Compare with yesterday" label sits 30 px to the right of its checkbox, because the checkbox's 44 px hit box is all visual padding. | The hit area extends with negative margin or a pseudo-element, so the label is 8 px from the box. | styles/ui.css:88-89 | 390-dark-history.png |
| V-49 | polish | Bottom bar: 48 px items, 10.5 px labels (`calc(10.5rem/14)`) and an 8 px radius on the active pill. The top bar has a 44 px search icon button next to two other icons. This is consistent with itself, but 10.5 px is off-scale. | 11 or 12 px labels. | styles/shell.css:168 | 390-dark-home.png |

### 1.7 Focus rings and contrast

| ID | Sev | What you see | What it should be | Where | Screenshot |
|---|---|---|---|---|---|
| V-50 | minor | Focus is a 2 px solid `--ring` outline with a 2 px offset everywhere (measured on every Tab stop sampled). On inputs that sits outside the already-highlighted `--ring` border, so a focused input shows a **double** white frame (login, palette, editor title). Tiles use `outline:none` on the link and outline the tile, which is good. Tabs and menu items use an inset (-2 px) offset. | shadcn style: on inputs, border `--ring` plus a 3 px ring at 50 % alpha (box-shadow) and no outline. Elsewhere keep the 2 px outline. | styles/tokens.css:79, styles/ui.css:70 | 1440-light-login-error.png, 1440-dark-palette.png |
| V-51 | polish | Contrast: computed contrast of every visible text node against its composited background found **no text below 4.5:1 (or 3:1 for large text)** on any page in either scheme at either width. Disabled controls and placeholders were excluded. Disabled "Later ›" and disabled Save are visibly faint, which is acceptable for disabled controls. The light theme's green state dots (#166534) on white are dark and close to the stopped-dot grey at 8 px. | Consider `--success` 600 instead of 800 for the 8 px dots in light. | styles/tokens.css:9 | 1440-light-host.png (sidebar dots) |

---

## 2. Measured values

All values come from `getComputedStyle` and `getBoundingClientRect` in the
browser. At 1440 the dark and light values are identical in size, so they are
listed once. Raw per-page data: `shots/measure.json` (157 page measurements).

### 2.1 Page frame

| Property | Distinct values | Source | On system? |
|---|---|---|---|
| `main` padding | 24 / 24 / 48 / 24 (desktop), 16 / 16 / 84+safe / 16 (phone) | shell.css:153,161 `--page-pad` | yes; the 48 bottom is ad hoc |
| page max width | 1480 (most), 1240 (settings), 760 (`.narrow`), 420 (login) | shell.css:155-156, settings.css:1, global.css:9 | 1240 is off |
| page section gap | 24 (board, settings), 16 (most), 12 (logs, setup) | shell.css:155, board.css:1, settings.css:1, logs.css:22 | **3 values** |
| nested gaps seen | 10, 12, 16, 18, 24, 32 | container.css:35-37, `.sec` 10 | 10 and 18 off |
| page header height | 38, 60, 78, 101, 112 | `.page-header` gap 12; description optional | varies by content |
| H1 | 30/600 −0.75 px (26 pages), 24/600 (auth), 14/600 (editor bar) | tokens.css:71, global.css:11, board.css:93 | 3 sizes |
| top bar | 56 px tall, padding 24 / 24, gap 10 | shell.css:125 | gap 10 off |

### 2.2 Controls at 1440

| Control | Heights seen (count) | Fonts | Radius | Padding X |
|---|---|---|---|---|
| `.btn` | **32 (722), 24 (429), 36 (354), 28 (81), 30 (16), 62 (7), 52 (3), 40 (2)** | 13/500, 12/500, 13/400, 12.5/600, 13/600, 12/600, 14/500 | 6, 8, 50 % | 0, 4, 8, 12, 12/8, 8/12 |
| variant → height | ghost 24 / 32 / 36 / 62; sm 32; outline 36 / 52; outline-icon 32; ghost-icon 28 / 30 / 36; default 36; default-sm 32; default-lg 40; link 36; destructive 36 (23 combos) | | | |
| input | 36 (44), 32 (33, sidebar filter), textarea 312 | 14/400, 14/600 (section title) | 6 | 10, 28/10, 32/10 |
| select trigger | 36 | 14/400 | 6 | 10 |
| tab (underline) | 40 (container), 36 (settings), 32 (range) | 13/500 → 13/600 active | 0, 6 | 12, 8 |
| seg item | 32 | 13/500, 12/500 | 6 | 12, 8 |
| switch | 24 hit, 20 track | — | pill | — |
| menu item | 36 | 13 | 6 | 8 |

### 2.3 Controls at 390

| Control | Heights seen (count) |
|---|---|
| `.btn` (every variant and size) | **44 (693)**, 48 (bottom bar, 30), 52 (1) |
| input / select / tab / seg / switch | **44** across the board |

The whole touch override is in tokens.css:57-59. Every size token becomes 44.

### 2.4 Type

| Property | Distinct values | Notes |
|---|---|---|
| font sizes (computed, all pages) | **17**: 10, 10.8, 11, 11.4, 11.5, 12, 12.5, 12.9, 13, 14, 15, 16, 20, 24, 26, 30, 30.8 | the scale defines 11, 12, 13, 14, 16, 20, 24, 30 |
| size/weight pairs | **37** | |
| weights | 400, 500, **550**, 600, **650**, 700 | 550/650 in board.css, shell.css:17, logs.css:29 |
| font-size declarations in CSS | 43 distinct expressions, 27 `calc(Nrem/14)` literals | table 3.3 |
| H2 in main | 16/600 (most), 14/600 (tour), 13/600 uppercase +0.52 px (board sections) | |
| H2 in dialog | 20/600 −0.3 px | |
| H3 | 16/600, 14/600 | H4 14/**700** in Inspect |
| line-heights | 1.2, 1.25, 1.3, 1.35, 1.4, 1.45, 1.5, 14px, 16px, 18px, `var(--hit)` | 14 distinct in CSS |

### 2.5 Surfaces

| Property | Values | Source |
|---|---|---|
| card padding | 16 (panel, settings-row, tile, alerts, integration card); 12 (strip cell, widget preview, chart card); 24 (auth); 12/16/16/16 (editor section); 10/12 (note); 6/6/6/14 (toast); 0 (table wrap, log pane, lpick group) | shell.css:157 and others |
| card radius | 12 (panel, tile, dialog, inspector, settings-row), 8 (tablewrap, strip, log pane, lpick group, menu, toast), 6 (note) | |
| all radii on screen | 6 (25 177 elements), 50 %, 999, 4, 12, 8, 2, 3 | 8 values |
| border colours | dark `rgb(63 63 70)` = `--border`; light `rgb(228 228 231)`; `--input` `rgb(113 113 122)` / `rgb(161 161 170)` on fields; group header rows use `--line` (same as border). Consistent. | tokens.css:6 |
| border widths | 1 px (all), 2 px (tab underline, focus, placeholder), 1.5 px (canvas-empty, dot rings), 3 px (`cd-why` left, tile accent) | |
| shadows | `--shadow-xs` (tiles, seg), `--shadow-sm` (popover, toast), plus 22 one-off ring shadows in board.css | |

### 2.6 Sidebar (1440, expanded 240 px / rail 56 px)

| Part | Height | Padding X | Gap | Font | Icon | Radius |
|---|---|---|---|---|---|---|
| head | 56 | 16 / 12 | 8 | brand 15/650, site 10/500 | logo 24 | — |
| nav container | — | 8 | 2 | — | — | — |
| nav item | 32 | 10 / 10 | 10 | 14/500, active 14/600 | 16 | 6 |
| "Stacks" head | 23 | 16 / 16 | — | 11/600 label, 12 mono count | — | — |
| filter input | 32 | 28 / 10 (margin 10) | — | 14/400 | 14 | 6 |
| stack header | 28 | 0 / 8 | 6 | 12.5/600 | chevron 12 | 6 |
| tree item | 26 | 24 / 8 | 8 | 12.5/400 mono | dot 8 | 6 |
| tree logs icon | 24 | — | — | — | 14 | 6 |
| foot | 49 | 14 / 14 | 8 | 11/400 | 15 | — |
| rail nav item | 32 × **39** | 0 | — | — | 16 | 6 |
| drawer (390) nav item | 44 | 10 | 10 | 14/500 | 16 | 6 |

---

## 3. CSS inventory

The counts exclude comments. Custom-property definitions are not counted as
"raw", nor are 0, 1 and 2 px in border declarations. Media-query breakpoints
*are* in the px count.

### 3.1 Raw values that bypass tokens

| File | Lines | Raw px | Raw rem/em | Raw colours | `calc(Nrem/14)` | transitions | animations | @keyframes |
|---|---|---|---|---|---|---|---|---|
| app/palette.css | 8 | 3 | 0 | 0 | 0 | 0 | 0 | 0 |
| charts/charts.css | 38 | 24 | 0 | 0 | 0 | 0 | 0 | 0 |
| routes/alerts/alerts.css | 11 | 7 | 0 | 0 | 0 | 0 | 0 | 0 |
| routes/board/board.css | 644 | **388** | 29 | **30** | 0 | 18 | 11 | 7 |
| routes/container/container.css | 92 | 61 | 2 | 0 | 3 | 0 | 1 | 1 |
| routes/containers/containers.css | 132 | 79 | 3 | 2 | 5 | 1 | 0 | 0 |
| routes/history/history.css | 16 | 5 | 3 | 0 | 0 | 0 | 0 | 0 |
| routes/host/host.css | 28 | 28 | 4 | 0 | 2 | 0 | 0 | 0 |
| routes/logs/logs.css | 49 | 93 | 0 | 0 | 1 | 0 | 0 | 0 |
| routes/settings/settings.css | 51 | 23 | 1 | 0 | 0 | 0 | 0 | 0 |
| routes/setup/setup.css | 8 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| styles/global.css | 23 | 8 | 1 | 0 | 0 | 0 | 0 | 0 |
| styles/shell.css | 197 | **159** | 4 | 0 | **16** | 7 | 0 | 0 |
| styles/tokens.css | 92 | 15 | 2 | 0 | 0 | 0 | 0 | 0 |
| styles/ui.css | 503 | **235** | 6 | 3 | 0 | 13 | 8 | 7 |
| ui/feed.css | 99 | 51 | 0 | 6 | 0 | 5 | 3 | 0 |
| **total** | | **1179** | 56 | 41 | 27 | 44 | 23 | 15 |

- **Most common raw px:** 6 px ×99, 2 px ×84, 8 px ×80, 4 px ×66, 14 px ×61,
  16 px ×59, 12 px ×59, 10 px ×48, 24 px ×31, 3 px ×28, 32 px ×24, 44 px ×24,
  28 px ×22, 18 px ×19. Many of these are spacing values that duplicate
  `--s-1`…`--s-6`. The 6, 10, 14 and 18 px values have no token.
- **Raw colours:** board backgrounds (`#f59e0b`, `#ec4899`, `#6366f1` …, 30 in
  board.css); `#fff` ×5 (the container avatar letter colour
  `containers.css:4`, feed avatar plate `ui.css:494`); feed.css ×6.
- **Hard-coded px in `font-size`:** `11px`, `12px` and `13px` in logs.css:6,9,14,
  plus 27 `calc(Nrem/14)` literals for sizes that are not on the scale:
  12.5, 11.5, 10, 10.5, 9 and 15.
- **CSS property spread:** 43 font-size expressions, 20 border-radius
  values, 40 gap values, 84 padding values, 72 height values, 14 line-heights
  and 29 box-shadows.

### 3.2 Duplicate or competing rules

| What | Where | Effect |
|---|---|---|
| `.seg` vs `.segmented` vs picker tabs vs `.history-controls.seg` | ui.css:187, board.css:192, Editor.tsx:552, history.css:1 + alerts/index.tsx:73 | four segmented controls; Alerts renders full width (V-22) |
| `.icon-btn` vs `.ia` vs `.btn-icon` | ui.css:39, 48, 52 | three icon buttons, three hovers (V-24) |
| `.badge`/`.pill` vs `.status-pill` | ui.css:14-21, 324-331 | two status chips: `.status-pill` has a tinted border and a 6 px dot, `.badge` has none |
| Rail rules written twice (≥1101 px with `data-side=rail`, and 700–1100 px) | shell.css:85-97 and 98-107 | 12 rules duplicated verbatim; one drifts (`.live-t` lives in a different selector) |
| `.ctbl .c-*` widths vs bare `.c-*` widths | containers.css:29-38 vs 52-74 | `.c-stack` 90 px vs 12 %, `.c-image` 160 px vs 18 %, `.c-act` `calc(100px + hit)` vs 112 px, `.c-up` 72 vs 80 px |
| `.ov-form .grid-2` re-declares `.grid-2` | container.css:87-89 vs ui.css:78-79 | gaps 12/16 vs 16/20 |
| `.board-tile{overflow:hidden}` twice | board.css:41, 88 | redundant |
| `.hx-more summary` twice | host.css:24, 26 | split rule |
| `.lpick-f .search-in` duplicates `.ct .search-in` | logs.css:43-45, containers.css:20-22 | two copies of the search-input-with-icon |
| `.board-heading` (board.css) reused in Settings → Users | Users.tsx:128 | depends on board CSS being loaded; it rendered stacked, not space-between (V-10) |
| `.tbl` vs `.host-table` padding (`.3rem .5rem`) vs `.hx-t th` | ui.css:311-316, host.css:7-12, 19 | three table densities |
| prefers-reduced-motion handled in 6 places | tokens.css:61 (global), board.css:212,577,640, ui.css:244, feed.css:98 | the global rule already zeroes durations; the local ones are redundant |

### 3.3 Dead or suspect selectors

The script checked every class name in the CSS against all `.ts`, `.tsx` and
`index.html` files. Classes built with template strings (`btn-${variant}`,
`badge-…`, `status-${tone}`) are in use. These have no reference at all:

- `.p-link` (tokens.css:76, ui.css:287)
- `.overview-counts` and `.sec-h` (ui.css:287, Overview leftovers)
- `.picker-filters` (board.css:220)
- `.widget-choice-head` (ui.css:498)
- `.dlg-bd` (ui.css:248)

`.nojs` is used, by index.html. The `.badge-*` and `.btn-lg` variants are
reachable only through props. Whether `btn-secondary`, `btn-lg`,
`badge-info` and `badge-default` are actually used was not checked.

### 3.4 Motion inventory (everything in use)

**Transitions (44 declarations):**

| Group | Where | Duration and easing | Keep? |
|---|---|---|---|
| hover colour, background and border on controls | ui.css:28,53,67; shell.css:141,183; feed.css:12 | `--dur-1` 90 ms, ease-out (the button omits the easing) | **keep** (one set) |
| switch track and thumb | ui.css:83-84 | `--dur-2` 160 ms, no easing | keep, add the easing |
| dialog in and out (opacity, translateY 12 px, scale .97, display, overlay) | ui.css:125-128,140-141 | 160 ms ease-in out, 240 ms ease-out in | keep opacity; drop the scale and shrink the translate to 4–8 px |
| toast, menu, live-off pill enter (opacity + translateY) | ui.css:157,168; shell.css:177 | 160 ms | keep |
| drawer slide, scrim fade | shell.css:73,114-115 | 160 / 240 ms | keep |
| chevron rotate | shell.css:45; board.css:30; containers.css:83 | 160 ms (three easings) | keep, one easing |
| **canvas layout** (`left`, `top`, `width`, `height`) and placeholder | board.css:36,40,142 | 240 / 160 ms | edit mode only; cut in view mode |
| **tile hover lift** (`translateY(-1px)` + shadow + border) | board.css:49,51,61,63 | 160 ms | **cut** the lift and the icon nudge; keep the border colour |
| drag handle, tile tools, resize handle opacity | board.css:154,156,162 | 160 ms | keep |
| tile-details, catalog card, editor section, bg swatches | board.css:75,107,237,399,634; ui.css:449 | 160 ms | keep colour only; drop box-shadow |
| `trend-now` dot (`top`, `left`) | ui.css:237 | 240 ms | **cut** (animates layout every sample) |
| meter bar width (`inline-size`) | ui.css:365 | 240 ms | optional; cut for calm |
| health strip rect opacity | ui.css:225 | 160 ms | keep |
| feed.css chip and more (`.15s` literals) | feed.css:25,41,42 | 150 ms hard-coded | tokenise |

**Animations and @keyframes (15 keyframes):**

| Keyframes | Where | Use | Keep? |
|---|---|---|---|
| `spin` | ui.css:47 (.7 s), board.css:639 (.9 s) | busy spinner, tile refresh | keep, one duration |
| `sk`, `sk-in` | ui.css:207-209; feed.css:31,93 | skeleton shimmer 1.6 s infinite | keep, or switch to an opacity pulse (calmer) |
| `pulse` | ui.css:12-13 | warning dot ring, 1.4 s **infinite** | **cut** (constant motion on the dashboard) or limit to 3 iterations |
| `sw-wait` | ui.css:94-95 | busy switch thumb | keep |
| `err-in` | ui.css:64-65,136 | field error and dialog guard slide-in | keep (opacity only) |
| `tick-in` | ui.css:242-243 | every live number change fades and moves 1 px | **cut**: live numbers twitch constantly |
| `ev-flash` | container.css:54-55 | 1.6 s highlight of a jumped-to event | keep (meaningful), 600 ms |
| `tile-in` | board.css:136-137 | new tile scale .94 + 6 px ring, 1.6 s | shorten to 200 ms opacity |
| `panel-in` | board.css:178-179 | inspector slide 12 px | keep at 150 ms or cut |
| `row-new` | board.css:447-448 | 2.4 s new event row highlight | shorten to 600 ms |
| `wx-turn`, `wx-drift`, `wx-fall`, `wx-flash` | board.css:569-576 | weather icons spin (60 s), drift (7 s), fall (2.8 s) and flash (5 s), **all infinite** | **cut** for "almost no animation" |

Durations in use: 90, 150, 160, 240, 600 (none), 700, 800, 900 ms, and 1.4,
1.6, 2.4, 2.8, 5, 7 and 60 s. Easings in use: `--ease-out`, `--ease-in`,
`--ease-io`, `--ease` (= ease-out), `ease-in-out`, `linear`, `ease`, and the
default when none is given.

---

## 4. Proposed normalized scale

Based on what most of the app already does: zinc tokens, 6 px control
radius, 12 px card radius, the 16 px panel padding and the 32/36/40 control
sizes from the README. Sized in the spirit of shadcn's defaults. The root
stays at 14 px.

### Spacing (`--s-*`)

Use only **4, 8, 12, 16, 24, 32 and 48** (`--s-1 --s-2 --s-3 --s-4 --s-6 --s-8 --s-12`).

- 2 px is allowed only inside composite controls (seg track gap, tool groups).
- Retire 3, 5, 6, 10, 14, 18 and 20 px. Map 6 → 8, 10 → 8 or 12, 14 → 12 or 16, and 18/20 → 16 or 24.

| Use | Value |
|---|---|
| page padding | 24 desktop / 16 phone (unchanged) |
| page sections (header → content, card → card) | **24** |
| inside a card or section (blocks) | **16** |
| heading → its body; label → field; toolbar items | **8** |
| between toolbar groups | 16 |
| inline icon → text | 8 (buttons), 6 is retired |

### Control heights

| Size | Height | Use |
|---|---|---|
| sm | **32** | toolbars, table row actions, seg items in dense bars, sidebar rows |
| default | **36** | buttons, inputs, selects, underline tabs |
| lg | **40** | auth forms, phone form inputs |
| icon | 32 / 36 square | `Button size="icon"`; one implementation |
| seg / TabsList | 36 track with 3 px padding, 30 px items | one `seg` primitive |

**Touch:** do not inflate visual heights. Keep `--hit: 44px` as the
*hit-area* size (an `::after` with `inset:-6px` or padding) for sm and icon
controls under `(pointer:coarse)`. Only inputs go to 40 px with 16 px text on
phones (prevents iOS zoom).

### Radii

| Token | Value | Use |
|---|---|---|
| `--r-sm` | **6** | buttons, inputs, menu items, tree and nav rows, seg items |
| `--r` | **8** | popovers, menus, selects, toasts, inner tiles (`sw-tile`, `hw-cell`), seg track |
| `--r-lg` | **12** | cards, panels, board tiles, dialogs, inspector, tables-in-card |
| `--r-pill` | 999 | badges, status pills, switch |
| `--r-xs` | 4 | `kbd`, tiny marks only |

Retire 2, 3 and 5 px, and the 8 px radius on table wraps and log panes (they are cards, so 12).

### Type scale (14 px root)

| Token | Size / line-height | Weight | Use |
|---|---|---|---|
| `--fs-xs` | 12 / 16 | 400–500 | meta, badges, table headers, captions, sidebar counts |
| `--fs-sm` | 13 / 20 | 400–500 | buttons, labels, table cells, descriptions, tree items |
| `--fs-body` | 14 / 20 | 400–500 | body, inputs (desktop), nav items |
| `--fs-title` | 16 / 24 | 600 | card titles, dialog title on phone |
| `--fs-h2` | 18–20 / 28 | 600 | dialog title, section heading if needed |
| `--fs-value` | 24 / 32 | 600, tabular | page H1 **and** metric values |
| mono | same sizes | 400–500 | IDs, ports, log lines (no 12.5 / 11.5) |

- Weights: **400, 500 and 600 only**. Retire 550, 650 and 700.
- Retire 10, 10.5, 10.8, 11.4, 11.5, 12.5, 15, 26 and 30.8. Keep 11 px only for `kbd` if needed.
- Use `--fs-display` 30 only for login, or drop it.
- One letter-spacing for headings: −0.01em. Uppercase eyebrow labels (`--track-label`) only where they are a deliberate style, not for section titles.

### Page and card padding

- Card: padding **16**, radius 12, 1 px `--border`, `--card` background, no shadow (or `--shadow-xs`).
- Card header: title 16/600 + description 13 muted, **4** gap; header → content **12**; footer with top border, padding-top 12.
- Auth and empty-state cards: padding **24**.
- Inner stat tile: padding **12**, radius 8, `--muted` background.
- Tables inside a card: no extra border. Rows 40 (`--row`), header 36, cells 12 px horizontal.

### Sidebar metrics

| Part | Value |
|---|---|
| width | 240 expanded / **48** rail (shadcn 3 rem); drawer 280 |
| outer padding | 8 (container); **one text edge at x = 16** |
| head | 56 high (matches the top bar), brand 14/600, subtitle 12 muted |
| nav item | **32** high, padding-x 8, gap 8, icon 16, 14/500 (13/500 also fine), radius 6 |
| nav active | `--accent` fill + 600 weight (+ optional 2 px indicator); hover a lighter tint |
| group label ("Stacks") | 32 high, padding-x 8, 12/500 muted, count right-aligned 12 mono |
| filter | 32 input inside the 8 px gutter |
| tree rows | **28** high (stack and item), 13 px, item indent 24, logs action 28 square ghost |
| foot | 48 high, padding-x 16, 12 px |
| rail | items 32 × 32 centred, tooltip = the `Tooltip` wrapper |

### Motion set

| Token | Value | Allowed for |
|---|---|---|
| `--dur-fast` | **100 ms** | `color`, `background-color`, `border-color`, `opacity` on hover, focus and press |
| `--dur-base` | **150 ms** | popover, menu, select, tooltip, toast enter and exit (`opacity` + `transform: translateY(4px)`), chevron rotation, switch thumb |
| `--dur-slow` | **200 ms** | dialog and drawer, sidebar collapse (`opacity`, `transform`), backdrop fade |
| `--ease` | **cubic-bezier(.2, 0, 0, 1)** | everything (one easing; exits may reuse it) |

Allowed properties: `color`, `background-color`, `border-color`, `opacity`
and `transform` (translate or rotate, never scale-pop). No transitions on
`box-shadow`, `left`, `top`, `width`, `height` or `inline-size` outside the
board editor's drag and resize.

No infinite animations except the busy spinner and the skeleton (or make the
skeleton a static muted block). Cut `pulse`, `tick-in`, `wx-*`, the tile
hover lift and the `trend-now` slide. Shorten `tile-in`, `row-new` and
`ev-flash` to at most 600 ms of opacity or colour. The global
`prefers-reduced-motion` rule in tokens.css already zeroes everything, so
the per-file duplicates can go.

---

## 5. What was not checked

- **Themes:** ember and contrast. Only auto, with the colour scheme emulated, was covered.
- **Widths:** 700–1100 px only at 900 px on the containers page. 1100–1440 and 400–700 were not covered.
- **Hover states:** only the rail tooltip attempt, which missed its target.
- **Keyboard focus:** sampled only on Home (14 Tab stops, 1440 dark), and the board tour captured the first stops. Focus on other pages is inferred from shared CSS.
- **Contrast:** checked on text nodes only, at rest. Not checked: placeholders, disabled controls, focus rings against backgrounds, chart lines, status dots and borders (non-text 3:1).
- **Not opened:** the integration setup dialog, the shortcuts sheet at 390, the widget gallery, board tiles beyond the seeded Home board, feed and weather widgets, invite acceptance, not-found, the "new version" and Docker banners, the stopped-live pill, the Collection delete-undo toast, and the destructive confirm dialogs.
- **Side effect on the fixture:** the trial run's toast step replaced the General → Title value with "x" on the first throwaway fixture. That fixture was discarded, and the final run started on a fresh one. In the final run the step typed one character, saved and saved again. The title was back to "homelab" when checked after the run.
- **Overlap with the information-architecture audit:** the information architecture itself (what lives where, navigation paths) is left to the other auditor. V-1 and V-13 touch it only in their visual aspect.

---

## 6. Outcome

The approved scale (§4, now `docs/DESIGN.md` §12) is in `web/src/styles/tokens.css`
and the CSS uses it. Commits on `ui-normalize`: `edc40ee` tokens, primitives and
the motion cut; `fb38784` shell; `161ecec` pages; `ecb0a6a` dead CSS;
`fbea98f` touch and rhythm gaps found by the after-audit. After shots and
`measure.json` (image `hobnail-vis:fbea98f`, same script, same matrix) are in
`…/scratchpad/audit-visual/after/`.

### 6.1 Measured, before → after (all pages, both schemes)

| Property | Before | After |
|---|---|---|
| `.btn` heights at 1440 | 24, 28, 30, 32, 36, 40, 52, 62 (8) | 28 (tree toggles), 30 (seg items), 32, 36, 40, 64 (board background tiles) |
| `.btn` heights at 390 | 44 (693 of 695), 48, 52 | 32, 36, 40 visible; 44 only as a box for seg items and stacked rows; 48 bottom bar |
| inputs at 390 | 44 | 40 visible in a 44 target |
| seg items | 32 (four implementations) | 30 in a 36 track (one) |
| tabs | 32, 36, 40 | 36 underline, 32 Settings nav rows |
| font sizes | 17 (10 … 30.8) | 12, 13, 14, 16, 20, 24 plus two UA-derived (11.4 in a badge, 12.6 in `code`) |
| size/weight pairs | 37, weights 400–700 incl. 550/650 | 15, weights 400/500/600 |
| radii | 2, 3, 4, 6, 8, 12, 999, 50 % | 4, 6, 8, 12, 999, 50 % |
| page section gap | 12, 16, 24, 32 | 24 (12 only card header → content on sign-in) |
| animations on screen | `tick-in` (120 nodes), `panel-in` | `panel-in` (200 ms) |
| gzip total / first-route CSS | 494 261 B / 15 105 B | 493 862 B / 14 820 B |

### 6.2 Findings

| ID | Outcome |
|---|---|
| V-1 | fixed `fb38784`: the top bar no longer shows the page title; container pages keep the breadcrumb. |
| V-2 | fixed `fb38784`: one 8 px gutter, labels at x = 16. |
| V-3 | fixed `fb38784`: nav 32, tree 28, 13 px tree type. |
| V-4 | fixed `fb38784`: hover is the lighter `--tint`, active `--accent`. No inset indicator added. |
| V-5 | fixed `fb38784`: 48 px rail, centred 32 px items, no pressed state on the toggle. |
| V-6 | fixed `fb38784`: rail labels use the Tooltip's look (still a CSS label, not the wrapper). |
| V-7 | fixed `fb38784`. |
| V-8 | fixed `fb38784`: 12 px labels. |
| V-9 | fixed `fb38784`, `161ecec`: 24 px on every page. |
| V-10 | fixed `161ecec`. |
| V-11 | partly `161ecec`: card, rhythm, stacked label, no ring on the script-focused heading (`edc40ee`). Deferred: the `Steps` component and shell/logo, which change the setup markup and flow. |
| V-12 | fixed `edc40ee`: H1 24/600. |
| V-13 | partly `fb38784`: every page header has the same height. Deferred: moving "Replay board tour" into Settings → Boards (a Settings flow change, on `ui-normalize-ia`). |
| V-14 | fixed `161ecec`. |
| V-15 | fixed `161ecec`: a single-form card is as wide as its form. |
| V-16 | fixed `161ecec`. |
| V-17 | partly `161ecec`: picker Add buttons are outline; during the tour Edit board is drawn outline. Deferred: Settings → Containers "Add pattern"/"Add group" (Settings markup, other branch). |
| V-18 | fixed `edc40ee`, `161ecec`. Left: the board background swatches (64 px preview tiles, not buttons in the scale's sense) and the 28 px tree toggles the sidebar spec asks for. |
| V-19 | fixed `edc40ee`. |
| V-20 | fixed `161ecec` (logs picker, Settings → Containers; the browser checks now look for `role=checkbox`). |
| V-21 | fixed `161ecec`. |
| V-22 | fixed `edc40ee`, `161ecec`; Alerts' period is no longer full width. |
| V-23 | fixed `edc40ee`. |
| V-24 | fixed `edc40ee`: `.icon-btn` and `.ia` are aliases of the 32 px ghost icon button. |
| V-25 | partly `edc40ee`, `161ecec`: 8 px in a group, 16 between groups. Deferred: icon chevrons instead of "‹ Earlier"/"Later ›" (markup). |
| V-26 | fixed `161ecec` (all ghost sm, Remove last in danger colour). |
| V-27 | partly `edc40ee`: labels above, inline only in toolbars. The Inspector's size steppers keep their row. |
| V-28 | fixed `edc40ee`: disabled is opacity .5 on the normal style. |
| V-29 | fixed `161ecec`. |
| V-30 | fixed `161ecec`. |
| V-31 | fixed `161ecec`. |
| V-32 | fixed `161ecec`. |
| V-33 | fixed `edc40ee`. |
| V-34 | partly `161ecec`: Alerts. Deferred: Settings collections and Users (other branch) and the container timeline sentence. |
| V-35 | fixed `161ecec`. |
| V-36 | fixed `161ecec`. |
| V-37 | fixed `161ecec`. |
| V-38 | fixed `edc40ee` (SDK backdrop, `--scrim`, 200 ms). |
| V-39 | partly `161ecec`: Next is the only filled action. Deferred: re-anchoring the popover (Tour.tsx positioning). The tour still covers the Home header, which is also why `/app/overview` keeps the same hit-target failures as before (37 before, 38 after: the same tour-covered links). |
| V-40 | fixed `edc40ee`: no palette title row, input on top; dialog titles 16/600 (18 is not on the scale). |
| V-41 | fixed `fb38784`. |
| V-42 | fixed `fb38784`. |
| V-43 | fixed `edc40ee`. |
| V-44 | fixed `161ecec`. |
| V-45 | partly `161ecec`, `fbea98f`: the two add actions are 36 px icons on phones. Deferred: an overflow menu (a flow change). |
| V-46 | fixed `edc40ee`, `161ecec`: edge fade on phone tabs and the Settings nav. |
| V-47 | partly `fb38784`: `main` keeps the bar's height plus 24 px below content. Deferred: the logs header markup (eyebrow, icons). |
| V-48 | fixed `edc40ee`. |
| V-49 | fixed `fb38784`. |
| V-50 | fixed `edc40ee`: inputs show the ring colour plus a 3 px soft ring, no outline. |
| V-51 | deferred: no text failed contrast; changing `--success` is a colour decision outside this pass. |

### 6.3 Checks

`scripts/web.sh run check`, `run test` (202 pass), `run build`, `run size`
(all budgets met) before every commit. `a11y-check.mjs` could not run: its
sweep fixture's board `PUT` is rejected with 400 (`invalid JSON body`)
before any page loads, on this image and independently of this pass. The
same target rule (`hit-targets.mjs` `MEASURE`, 44 px at 390 with touch,
24 px at 1440) was run on 15 routes against `hobnail-vis:fbea98f` and the
pre-pass image: every route passes at both widths except `/app/overview`,
whose failures are the links under the board tour popover, unchanged from
before.
