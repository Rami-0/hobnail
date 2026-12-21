# src/ui: the wrapper folder

Every interactive primitive (button, dialog, select, tabs, switch, menu,
toast, tooltip, popover, checkbox, radio, text field …) is imported by the
app **only from `src/ui/`** (`import { Button } from "../ui/index.ts"`),
never from a component library directly. `scripts/guard.mjs` fails the check
when a file outside this folder imports `@ui-sdk/…` or another UI primitive
library.

Why: one place decides how a primitive looks, which tokens it uses, how it
behaves under CSP, and which library (if any) implements it. Swapping or
upgrading the library touches this folder only.

## Installed SDK

`@ui-sdk/react` and `@ui-sdk/core` are pinned to `0.1.0-beta.10` under
D2's explicit age exception (see `web/AGENTS.md` for publication metadata).
The installed docs were read before adapting the wrappers. Imports use
individual entries, only here. `main.tsx` imports `@ui-sdk/core/web.css`
once; the global layer declaration and CSP meta tag remain in place.

| Wrapper | Implementation |
|---|---|
| Button | SDK Button; preserves busy and token styling |
| Dialog | SDK Dialog, Backdrop (dimmed with `--scrim`), Content, Title, Description; Hobnail guard and Back handling |
| Field / TextInput | SDK Field, Label, Description, Error and Input |
| Select | SDK Select, Trigger, Content and Item |
| Switch | SDK Switch; button semantics and controlled checked value |
| Checkbox | SDK Checkbox with an explicit check indicator |
| ChoiceCards | Platform: native radios drawn as cards, one explained choice out of a few (an alert rule's kind) |
| Tooltip | SDK Tooltip with its trigger and content |
| Badge / Card / PageHeader / Separator / Skeleton | Shared dashboard presentation |
| Menu | SDK Menu, Trigger, Content and Item |
| Toaster | SDK ToastRegion, Toast, Title, Action and Close; keeps the app's dialog queue |
| TabNav | Platform links: URL navigation uses aria-current, not role=tab |
| Note / Banner / EmptyState | Platform status and content markup |
| ServiceIcon | Platform image / letter avatar; opt-in same-origin icon endpoint |
| Sparkline / HealthStrip / Meter | Platform SVG and meter markup |
| SegThumb | Platform: the segmented control's sliding thumb |
| Presence (+ motion.ts, presence.ts) | Platform: layer entry and exit with the Web Animations API |
| sdkProps.ts | Platform: registers the CSS properties the SDK would register after the first paint (each late registration restyles the whole page); called once from `main.tsx`. Check its list when the SDK is upgraded |
| useGlides.ts | Platform: a live mark glides only on a change of five points or more (`stepGlide` in svg.ts) |

No SDK component has been kept on a platform fallback due to a release defect.
The wrappers use the tokens in `src/styles/tokens.css` and the shared
component styles in `src/styles/ui.css`.

Behaviour notes:

- **Dialog.** Focus moves to `initialFocus`, else the body's first control,
  and returns to the opener on close. Esc, Close, a backdrop click and Back
  ask `guard()` first; with unsaved input the footer becomes "Discard your
  changes? Keep editing / Discard". The dialog adds no history entry: a
  page whose URL is the dialog (`?edit=…`) has one already. On Back with
  input it restores its URL and asks; without, `onClose("cancel")` runs
  after the URL changed (remove `edit` with `replace`, never go back
  again). Ctrl/⌘ Enter submits the first `<form>` inside; footer buttons
  submit it with `form="<id>"`. Toasts wait while any dialog is open
  (`layers.ts`).
- **CSP.** No inline style attributes in markup, no injected `<style>`:
  React's `style` prop (CSSOM) is used only for computed values (a meter's
  width, a sparkline's `--s` colour).
- **Touch.** Visible sizes never change on touch. Buttons, icon buttons and
  icon links reach a 44 px tap area with an invisible centred `::after`
  (`--hit`, ui.css); segmented items and stacked rows get a 44 px box with
  the visible part drawn inside. Only text inputs grow, to 40 px with 16 px
  text (`--ctl-in`, `--fs-input`), inside a 44 px target.
- **Motion** (DESIGN.md §12.6). `motion.ts` holds the setting (Lively /
  Calm / Off, `rh-motion`, `<html data-motion>`; reduced motion wins) and
  every layer's entry keyframes. `<Presence kind>` is rendered first inside
  a layer (the dialog content, a toast): it plays the entry when the layer
  mounts and, from its layout-effect cleanup, has `presence.ts` copy the
  layer while React is removing it; the copy (inert, `aria-hidden`, no ids,
  roles or test ids, `[data-leaving]`) plays the entry backwards and goes.
  The real layer has already left, so focus return, Escape, scroll lock and
  the unsaved-changes guard behave as before. All dialogs slide in from the
  right and leave by the same edge. Use the standard 430 px drawer for
  details, actions and simple forms. Use `wide` (680 px) for multi-column
  editors and galleries. Both become bottom sheets below 700 px. Keep
  actions in `footer` so they stay visible while the body scrolls.
  `motion.ts` also has the FLIP
  helpers (`flipFrom`, `glide`, `popIn`, `shrinkOut`) the board editor uses
  (`boards/flip.ts`). Menus, select
  lists and tooltips animate in CSS on the SDK's `data-starting-style` /
  `data-ending-style`. `SegThumb` inside a `.seg` slides one thumb to the
  chosen item. Buttons give to .95 on press.
- Pure logic is in `svg.ts`, `toast.ts` and `motion.ts`, unit-tested by `*.test.ts`.

## Dashboard hierarchy

The scale (spacing, sizes, radii, type, motion) is the contract in
`docs/DESIGN.md` §12; the tokens are in `src/styles/tokens.css`.

- Use one `default` (filled) action per view or dialog when there is a clear
  next step; peers of it are `outline`. `secondary` is a quiet filled action.
  Use `ghost` for row and toolbar actions, `link` for navigation, and
  `destructive` for destructive confirmations or menu actions.
  Action heights are 32 (`sm`), 36 and 40 (`lg`) px. `icon` is one 32 px
  square (`.icon-btn` and `.ia` are the same look); give it an accessible
  label. Touch gets 44 px tap areas without bigger controls.
- Use `TabNav` with `underline` (36 px) for page sections and the one
  segmented control, `.seg` (a 36 px track with 30 px items, with a
  `<SegThumb />` inside), for ranges, filters and view switches. Use Select for longer lists, Switch only for an
  on/off setting that takes effect immediately, and Checkbox for selecting
  things (rows, panes, targets).
- Start pages with PageHeader (24/600 title, 13 px description), then
  summary metrics and content cards or tables, 24 px apart. Cards have 16 px
  padding, a 12 px radius and 12 px from header to content. Use muted 13 px
  labels above fields and the 24/600 tabular metric style for summary
  values. Explicit numeric table columns use `num` and align to the end.
- Pair status colors with readable labels. Use Badge variants for state and
  severity. Put descriptions and validation in Field, labels and actions in
  CardHeader, and secondary actions before the primary in Dialog footers.
  An empty list is an `EmptyState compact`, not a bare sentence.
