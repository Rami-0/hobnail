# UI normalize: information architecture audit

Branch `ui-normalize`, commit 29f68e1, image `hobnail-ui:29f68e1`. Audit and
proposal only: nothing under `src/` or `web/src/` was changed.

**How this was checked.** I read the docs and the client and server code
named in the brief. Then I clicked through the flows in Chromium at
1440×900 (and 390×844 for the bottom bar and drawer) against a throwaway
fixture (`FEED_FIXTURES=1 web/e2e/fake-instance.sh start hobnail-ui:29f68e1 3442`:
150 fake containers, Open-Meteo allowed). The walk is scripted in
`web/e2e/ui-audit-ia.mjs`. It onboards a new owner, skips setup, then
runs 26 journeys from the Home board. For each journey it counts clicks
and typed fields, records the outcome, and takes 52 screenshots.
Re-run it with:

```
FEED_FIXTURES=1 web/e2e/fake-instance.sh start hobnail-ui:29f68e1 3442
HB_PASSWORD=... OUT=<dir> scripts/e2e.sh web/e2e/ui-audit-ia.mjs http://127.0.0.1:3442
web/e2e/fake-instance.sh stop 3442
```

The final run had no CSP violations, console errors, exceptions or failed
requests. A "click" is one pointer click, or one Enter that picks a result.
Typing into a field is counted separately as a field. Every count starts on
the Home board.

---

## 1. The concepts as they are today

| Word | What it is in the code | What a user meets |
|---|---|---|
| **Integration** | A row in SQLite: a provider kind, a name, optional `base_url`, credentials and options. *Every* provider widget hangs off one, including Hobnail's own data, Clock, Markdown note, Bookmarks, Weather and RSS. | Settings › Integrations shows a card per integration: status, URL, "N widgets on boards", Edit, Test, Add widget, Remove. The built-in **Hobnail** card shows up after setup as "Not tested · No connection test recorded · 9 widgets on boards", with Test and Remove (IA-10). Removing it would empty Home. |
| **Provider** | The catalog entry (Sonarr, Weather…). Its fields and its widget kinds. | Shown as "integration" or "service" in the catalog. The word leaks out as "Provider internet access" and "What each provider contacts". |
| **Service** | Not a model. | "Connect a service" (picker), "Choose a service" (dialog step), "Add a service" (empty board, which actually opens the container/link picker), "Services" (default section name), "Containers show their status without one". |
| **Widget** | Three unrelated things: (a) a config-file `[[widgets]]` entry (`custom-api` / `command`); (b) a provider widget kind; (c) a placement of (b) on a board, i.e. a tile. | Settings › **Widgets** holds only (a), plus a "Built-in widgets › Host vitals" switch. That switch is `[system] enabled`, which turns host sampling on or off for the whole app (top-bar vitals, Host widgets), not a widget. The board picker's "**Hobnail widgets**" tab lists (b): Hobnail, Clock, Note and Bookmarks, plus any (a) as suggestions. Every install from the integration dialog creates a new board section titled "**Widgets**". |
| **Tile** | A board item: container, link, widget or integration. | "Add a tile" (editor bar), "Remove tile", "13 tiles in 6 sections". |
| **Board** | A SQLite document with sections, a 12-column canvas and a style. | Sidebar "Boards" list (other boards only), Settings › Boards, "Edit board", the editor's "Style" panel. |
| **Home board** | The `home_board` setting. A separate `default_board` setting decides what `/app` opens. | Sidebar "Home". The top-bar title reads **"Board"**, not "Home". `/app/overview` is an alias. In the palette Home appears twice ("Page · Home" and "Board · Home"). Settings › Boards has *two* selects, "Home page" and "Default board"; the empty option of "Default board" is labelled "Home". |
| **Bookmark** | Three things: (a) config `[[bookmarks]]` (Settings › Bookmarks, palette search); (b) the **Bookmarks provider** (an integration whose "Bookmark group" widget lists links); (c) a board **link** tile. | (a) does not appear on any board after setup. It shows up only as a suggestion labelled "Bookmark" in the picker's **Links** tab and as palette results. (b) opens a "Connect Bookmarks" dialog with "Test connection" for a list of links (IA-43). (c) is "Add a link". |
| **Group** | Config `[[groups]]` for containers (Settings › Containers and groups; per the docs their icon and card size are saved but not drawn). | Also: the bookmark "Group" field, "one Bookmarks integration per group", board **sections** (setup calls them "Section… Defaults to Services"), and compose **stacks** in the sidebar. Four groupings, three words. |
| **Alert rule / notification channel** | Config `[[alerts]]` / `[[channels]]`. | Managed on **Alerts** (sidebar) *and* on Settings › **Notifications**. Both use the same `Notifications` component and the same `?add=` / `?edit=` URLs. |
| **User / account** | Accounts and sessions in SQLite. | Avatar menu › **Account** (password, sessions). Settings › **Security** (recent sign-ins, *the same Sessions list again*, a link "Account and password", and a link "Manage users"). Settings › **Users** (owner). |
| **Appearance** | Per-browser theme, default theme, `custom.css`, per-board style. | Top-bar theme button (cycles through 5 themes), palette "Theme: X", Settings › Appearance (default theme + CSS), the setup "Appearance" step, and the editor's "Style" panel (background, density, tile style, accent; it also renames the board). |

### Same word, different things

- **"Add widget"** has four meanings. On the board header it opens the editor's picker. On an integration card it opens that integration's widget chooser with a board select. In Settings › Widgets and in the palette it opens the `custom-api` form (ID, URL, Method, Refresh…; IA-37).
- **"Widgets"** is a Settings tab (config-file JSON fetchers), a picker tab ("Hobnail widgets"), an auto-created section name, and a step ("Choose widgets").
- **"Edit"** on a Settings › Boards row renames the board; "Edit board" opens the layout editor.
- **"Add a service"** (empty board) opens containers/links. **"Connect a service"** (picker) opens the integration catalog.
- **"Built-in widgets › Host vitals"** is host metric collection, not a widget.

### Different words, same thing

- Add integration (board header, Settings) = Connect an integration (empty board) = Connect a service (picker) = Add an integration (setup select).
- Section (board) ≈ Group (setup hint, bookmarks, container groups).
- Home = Overview (`/app/overview`, palette, docs) = "Board" (top-bar title).
- Notifications (Settings tab) = Alerts (page) for rules and channels.

---

## 2. Path map

✱ marks a duplicate: a second place that does the same job.
≠ marks a path that reaches a *subtly different* version of the flow.

### Integrations and widgets

| Function | Every entry point today |
|---|---|
| **Add an integration** | (1) Board header **Add integration** → catalog → connect → *Choose widgets* → saved straight to that board, no editor Save. (2) ✱≠ Editor › Add › **Integrations** tab › **Connect a service** → same dialog, but its catalog is filtered to providers with a URL. Afterwards the editor says "Its widgets are on the board; review them and choose Save" while the draft header reads "No changes", and the tile is *not* in the section the picker was opened for (IA-31). (3) ✱ Settings › Integrations › **Add integration** → the board select defaults to the *first* board, not the one you came from. (4) ✱ "Detected on this host" **Connect** cards, in three places: the picker's Integrations tab, Settings › Integrations, and inside the catalog. (5) ✱ Empty board › **Connect an integration**. (6) ✱≠ Editor › Add › Hobnail widgets › **Bookmarks** / **Markdown note** cards: the same dialog titled "Connect Bookmarks", with the catalog filtered to providers *without* a URL. (7) ≠ Guided setup › Select › "Add an integration" select: a different form, plus a "Reuse X / Add anyway" choice that the other paths don't offer. |
| Edit an integration | Settings › Integrations › card › **Edit** (the connection form, which also has "Choose widgets"). No path from a tile. |
| Test an integration | Card › **Test**; dialog › **Test connection**. A successful dialog test is *not* stored: every card read "Not tested" after a passing test (IA-32). |
| Remove an integration | Card › **Remove** only. This deletes its widgets; tiles become "missing". |
| **Add a widget (tile)** | (1) Board header **Add widget** → editor with the picker on "Hobnail widgets". (2) ✱ Editor bar **Add**, section **Add item**, section **Add** (one picker, three buttons). (3) ✱≠ Integration card **Add widget** → "Add to a board" with a board select and per-widget options, saved without the editor (IA-33). (4) ✱≠ The integration dialog's "Choose widgets" step (all integration paths above). (5) ≠ Settings › Widgets / palette **Add widget** → a *config-file* `custom-api` widget, which places nothing; it shows up later as a picker suggestion. (6) Empty board › Add a service / Browse containers. (7) Setup. |
| **Configure a widget** | (1) Editor › tile › **Customize** › "Widget options" (autosaves; Cancel does not undo them). (2) ✱≠ Integration card › **Add widget** or **Edit › Choose widgets**: the same options, per placement, inside the integration dialog, saved with "Save widgets to board". (3) Integration-wide fields (weather latitude/longitude, the feed URL) are only on **Edit** in Settings, even though a user thinks of them as the tile's options. |
| Move / resize a widget | Editor only: drag, keyboard, Customize › Size / Section. One path. |
| **Remove a widget** | (1) Editor tile trash. (2) ✱ Customize › Remove tile. (3) ✱≠ Integration dialog › switch the widget off (saved immediately, outside the editor). (4) ≠ Remove the integration (removes all its widgets). |

### "I want a weather tile": every route, as clicked

Weather is a *provider with a `base_url`* (Open-Meteo), and latitude and
longitude are *integration* fields. So the client classes it as an
integration, not a widget (`hasUrl`, Editor.tsx:57). It needs **Provider
internet access**, which is **off by default**. `docs/features/boards.md`
says weather opens from the Hobnail widgets tab; that is not what happens.

| # | Route | Clicks + fields | What happens |
|---|---|---|---|
| A | Board header **Add widget** → type "weather" | 2 + 1 → **dead end** | The Hobnail widgets tab shows "Nothing matches 'weather'". The Integrations tab shows only "Connect a service · 33 services with live widgets" (IA-19, IA-20). |
| B | Board header **Add integration** → search → Weather → latitude, longitude → **Test** (internet off, the default) | 3 + 3 → **dead end** | "Hobnail could not connect. Public internet access is off. Enable it in Settings → Integrations." The footer offers only Save connection, no Choose widgets (IA-22). Saving here creates a connection with no tile. |
| — | Fix: Settings › Integrations › **Allow provider internet access** | 3 | Then start again. |
| C | Board header **Add integration** → search → Weather → lat/long → Test → **Choose widgets** → **Save widgets to board** | **5 + 3** | The tile appears on Home, in a **new section "Widgets"**. |
| D | **Edit board** → **Add** → **Integrations** tab → **Connect a service** → search → Weather → lat/long → Test → Choose widgets → Save widgets → **Save** | **9 + 3** | Also a new "Widgets" section, not the section the picker was opened for. |
| E | Settings (sidebar) → Integrations → **Add integration** → … → Save widgets to board | **6 + 3** (+1 to go Home and see it) | The board select defaults to the first board. Another "Widgets" section. |
| F | An existing weather connection: Settings › Integrations › card **Add widget** → Save widgets | 3 | "Add to a board". Another placement of the same connection. |

**First-time owner, realistic: about 13 clicks + 6 fields** (B, then the
internet switch, back to Home, then C). After C, D and E the fixture had
**three identical "Weather (Open-Meteo)" integrations**, every one "Not
tested", and Home had **three sections all titled "Widgets"**. No route
offered to reuse the existing connection.

### Bookmarks and links

| Function | Entry points |
|---|---|
| Add a bookmark | (1) Settings › **Bookmarks** › Add bookmark → config `[[bookmarks]]`; it does **not** appear on Home or any board (checked). (2) ✱ Palette **Add bookmark** → the same Settings dialog. (3) ≠ Editor › Add › **Links** tab › Add a link → a board link tile; config bookmarks are listed there as "Bookmark" suggestions (IA-42). (4) ≠ Editor › Add › Hobnail widgets › **Bookmarks** → "Connect Bookmarks" integration dialog → a Bookmark group widget. (5) ≠ The setup Select step: "Add a link". |
| Open a bookmark | Palette (config bookmarks), board link tiles, Bookmark group tiles. |

### Containers, logs, host, history

| Function | Entry points (all reach the same page) |
|---|---|
| Containers | Sidebar, bottom bar, palette, `g c`, the stack name in the tree, Hobnail widget "+N more" links, the container breadcrumb. |
| A container's logs | Sidebar tree logs icon (1), Containers row "Logs" (2), Logs page picker (2), container page tab / `l`, Needs attention logs icon (1), Alerts and History rows, palette "Logs: X", memory map. All go to `/app/containers/X/logs`. These are accelerators into one page, which is fine. |
| Why a container is unhealthy | Needs attention row → container page "Why is this red?" (1 click). The reason is already inline on the row. One path. |
| Edit a container's display name, group, icon | Container page **Edit**, Logs › container context **Edit**, palette "Edit X", Settings › Containers and groups. All use the same `EditDialog`, so these are accelerators, not separate flows. |
| Host | Sidebar, top-bar vitals, palette, Host widget title. |
| History | Sidebar, palette, chart drag and markers in widgets, event links. |

### Alerts, appearance, account, boards, config, setup

| Function | Entry points |
|---|---|
| Add a channel / send a test | (1) Alerts › **Add channel** → `/app/alerts?add=channel`, footer "Save and send test". (2) ✱ Settings › **Notifications** › Add channel. (3) ✱ Palette "Add channel" → **Settings** (not Alerts). |
| Add an alert rule | (1) Alerts › **Add rule**. (2) ✱ Settings › Notifications › Add rule. (3) ✱ Palette "Add alert rule" → Settings. Logs and container pages link "Add a log alert" to Alerts. |
| Theme, this browser | Top-bar button (cycles through 5 themes: 1 to 4 clicks), palette "Theme: X". |
| Default theme | Settings › Appearance; setup step 1. |
| Board look | Editor › **Style** (background, density, tile style, accent, **and name and icon**). |
| Password | Avatar › **Account** (2 clicks to the form). ✱ Settings › Security › "Account and password" link. |
| Sessions | Account page; ✱ Settings › Security (the same component, `Sessions`). |
| Users | Settings › Users (owner); ✱ Security › "Manage users" link. |
| Create a board | Settings › Boards › Create board. You stay on Settings; the new board appears in the sidebar. No other path. The palette has no "New board". |
| Rename a board | Settings › Boards › **Edit**; ✱ Editor › **Style** › Name. |
| Delete / reorder a board, set Home | Settings › Boards only. |
| Switch board | Sidebar "Boards" list, palette, Settings › Boards row links. Home is not in the Boards list; it has its own entry. |
| Config file | Settings › Config file (and the palette's tab list). |
| Setup | Only on first sign-in (redirect from `/app`). Skipped capabilities "later" are scattered across all the paths above. "Replay board tour" is in the Settings header and in Keyboard shortcuts. |

### Shell inventory (as rendered)

- **Sidebar:** Home · Containers · Host · Logs · History · Alerts · Settings · *Boards* (other boards) · Stacks tree. The top bar shows the page title ("Board" on Home), Search or jump to…, vitals, theme, reload and the avatar.
- **Bottom bar (390 px):** Home · Containers · Logs · Alerts · More (the drawer = the whole sidebar).
- **Settings tabs (12):** General · Containers and groups · Bookmarks · Widgets · Notifications · Appearance · History and data · Config file · Security · Boards · Integrations · Users.
- **Board header (admin):** Add integration · Add widget · Edit board. Empty board adds: Add a service · Browse containers · Connect an integration.
- **Picker tabs:** Hobnail widgets · Apps · Integrations · Containers · Links.
- **Palette with no query:** 7 pages, 1 board (Home again), Add bookmark, Add widget, Add channel, Add alert rule, 5 themes, Shortcuts, Sign out, then containers. With a query, the 12 Settings tabs also match. There is no Add integration, New board or Add link.

### Duplicate-path list

1. **Adding an integration: 7 entries, 3 variants** of one dialog: board header, picker Integrations tab, Settings, detected cards ×3, empty board, picker Hobnail-widgets local cards, setup.
2. **Adding a provider widget: 4 flows.** The editor picker, the integration card's "Add widget", the integration dialog's "Choose widgets", and the setup review.
3. **Configuring a widget: 2 UIs.** The Customize panel (autosave) and the integration dialog (explicit save), plus connection-level "options" (weather location, feed URL) only in Settings › Integrations › Edit.
4. **Removing a widget: 3 ways**, one of them outside the editor's undo.
5. **"Add widget" in the palette and Settings** means a config-file `custom-api` widget, a different object with the same name.
6. **Bookmarks: 3 objects** (config, Bookmarks provider, link tile). Adding one through the palette or Settings never reaches a board.
7. **Alert rules and channels:** Alerts page and Settings › Notifications. The palette sends you to the Settings copy.
8. **Sessions** on Account and on Settings › Security; password and users links in Security.
9. **Board name and icon** in Settings › Boards › Edit and in the editor's Style panel.
10. **Home** twice in the palette. `home_board` vs `default_board` as two settings for nearly the same thing.
11. **Theme:** per-browser cycle in the top bar vs the default in Settings. Defensible, but nothing says which is which.
12. **Host vitals** switch under Widgets vs Recording under History and data. Both are "what Hobnail collects".

---

## 3. Click counts today (from Home, 1440 px; clicks + typed fields)

| Task | Today | Notes |
|---|---|---|
| Add a weather widget to Home | **5 + 3** (fastest, internet already on); **≈13 + 6** for a new owner (internet off by default) | Measured routes C and B. The obvious route ("Add widget") is a dead end. |
| Connect a new integration and show it | **5** header / **9** editor / **7** Settings (+ fields) | Measured with Weather; the same dialog serves every provider. |
| Edit a widget's options | **4** (Edit board, Customize, change, Done/Cancel) | Or 5 via Settings › card › Add widget. |
| Open a container's logs | **1** (tree icon, Needs attention icon) / **2** (Containers, Logs page) | |
| See why a container is unhealthy | **1** (0 for the one-line reason) | Needs attention row → "Why is this red?" |
| Add a bookmark | **3 + 3** (palette → Settings dialog; *not shown on any board*) / **5 + 2** for a link tile on Home (Edit board, Add, Links, Add link, Save) | |
| Add a rule and a channel and send a test | Channel: Alerts, Add channel, type select (≈2), Save and send test ≈ **5**. Rule: Add rule, Save = **2**. Total **≈7** | Dialogs opened in 2 clicks (measured). The field choices are counted from the dialog fields; I did not fill them, and there is no real channel destination. |
| Change the theme | **1 to 4** (top-bar cycle) / 2 (palette); default theme **4** | |
| Change the password | **3 + 3** (avatar, Account, Change password) | |
| Switch board / create a board | Switch **1**. Create **4 + 1**, then 1 more to open it (it stays on Settings). | |

---

## 4. Proposal: one clear path per function

### The rule

> **One home per function; accelerators may only open that home.**
> A palette entry, an empty-state button, a toast link or an in-widget link
> is fine *if it opens the same flow, with the same UI, as the canonical
> path*. A second UI or a second list of the same objects is a duplicate.

> **An integration is a connection, a widget is a tile.**
> - An **integration** is a saved connection to a service you run or an
>   account you hold: URL plus credentials. Its home is
>   **Settings › Integrations**, which lists, edits, tests and removes
>   connections, and nothing else. There is no board select and no widget
>   chooser there.
> - A **widget** is a tile on a board. Its one home is the **board's Add
>   picker** (to add) and the tile's **Customize** panel (to configure,
>   resize, move or remove). All of a widget's options live in Customize,
>   including location for weather and the URL for a feed.
> - When a widget needs a connection, the picker asks for one *inside the
>   add flow*. If one exists it is used (or you choose it); if none exists,
>   the connect form (the same component Settings uses) opens inline. The
>   connection is saved to Settings › Integrations; the tile goes into the
>   section the picker was opened for. This is the decision record's
>   required sequence (Choose service → credentials → Test → widgets → Add to
>   board), started from the board.
> - Things with nothing to connect (Hobnail's own widgets, Clock, Note, Link
>   list, Weather, RSS/Atom) are **widgets only**. Their hidden
>   per-provider integration stays an implementation detail and is **not
>   listed** in Settings › Integrations, so nobody can "Test" or "Remove"
>   Hobnail.

### Target sitemap

**Sidebar** (bottom bar unchanged):

```
Home                     ← the Home board; top-bar title says its name
Boards                   ← other boards (unchanged)
Containers
Logs
Alerts                   ← incidents, rules, channels (the only home)
Host
History
Settings
— Stacks tree
```

Logs and Alerts move up next to Containers (the phone bottom bar already
orders them that way). This is a small change; the order is optional.

**Board** (read page): one admin button, **Add widget**, which opens the
picker over the page, plus **Edit board**. Remove **Add integration**. The
empty state becomes **Add widget** · **Browse containers**.

**Picker** (the same component from the read page and from the editor). Tabs:

| Tab | Contents |
|---|---|
| **Widgets** | Hobnail (live host data), Utilities (Clock, Note, Link list, Weather, RSS/Atom), **Your services** (widgets of connected integrations: one click places another), **Connect a service** (catalog, detected services first; picking one runs connect → choose widgets inline) |
| **Apps** | Detected web UIs, as link tiles |
| **Containers** | Status tiles |
| **Links** | A single link tile; config `[[bookmarks]]` offered as suggestions |

From the read page, Add commits that tile at once (as the header "Add
integration" does today). From the editor it joins the draft and is saved
with the board. Always add to the section the picker was opened for; never
auto-create a "Widgets" section.

**Settings tabs** (12 → 9):

| Tab | Holds | Change |
|---|---|---|
| General | title, greeting, search URL, show stopped, live CPU | — |
| Appearance | default theme for everyone, custom CSS | Top-bar button labelled "Theme (this browser)" |
| Boards | create (lands in the new board's editor), rename and icon, order, delete, **Home board** | One "Home board" select replaces Home page + Default board (owner question). The editor's Style panel loses Name and Icon. |
| Integrations | connections: edit, test (result stored), remove, *Internet access*; "Custom JSON APIs (config file)" section with today's custom-api form and the read-only command widgets | Remove Add integration, card **Add widget**, Choose widgets and the board select. Add "Used by N tiles on: Home, Media" (links). |
| Containers and groups | — | — |
| Data collection (was History and data) | **Host metrics** on/off (moved from Widgets), Recording, interval, export, clear | Rename |
| Config file | raw editor, revisions | `[[bookmarks]]` are edited here |
| Security | recent sign-ins | Drop the Sessions copy and the two links |
| Users | owner | — |

Removed: **Widgets** (custom-api moves to Integrations, the host switch to Data collection), **Bookmarks** (links are added on boards), **Notifications** (Alerts is the home).

**Palette:** Home once. "Add widget" → the picker on the current board (Home when not on a board). "Add link" → the picker's Links tab. "New board" → Settings › Boards create. "Add channel" and "Add alert rule" → `/app/alerts?add=…`. Remove "Add bookmark" (or point it at "Add link").

### Before and after

| Task | Today | Proposed | Proposed path |
|---|---|---|---|
| Weather tile on Home | 5 + 3 (≈13 + 6 first time) | **3 + 2** (6 + 2 if internet access is off) | Add widget → Weather **Add** (Customize opens on Location) → Done. Off: the card says so and links Settings › Integrations › Internet access. |
| Connect a new integration and show it | 5 / 7 / 9 | **5** | Add widget → Sonarr under Connect a service → credentials, **Test** → **Next** (widgets, recommended on) → **Add**. |
| Another tile from an existing connection | 3 (Settings card) or 9 (editor) | **2** | Add widget → the widget under Your services → Add. |
| Edit a widget's options | 4 (or 5 via Settings) | **4** | Edit board → Customize → change → Done (one UI only). |
| Open a container's logs | 1 / 2 | 1 / 2 | Unchanged. |
| See why unhealthy | 1 | 1 | Unchanged. |
| Add a bookmark | 3 + 3 (and it never reaches a board) / 5 + 2 | **3 + 2** | Add widget → Links → Add link (commits from the read page). |
| Rule + channel + test | ≈7 | ≈7 | Unchanged; the Settings copy goes. |
| Change theme | 1–4; default 4 | 1–4; default 4 | Unchanged; labels say "this browser" vs "everyone". |
| Change password | 3 + 3 | 3 + 3 | Unchanged; the Security links go. |
| Switch / create a board | 1 / 4 + 1 | 1 / **4** | Create lands in the new board's editor. |

### What to remove or redirect

- Board header **Add integration**, the empty-state **Connect an integration**, the Settings **Add integration** button, the integration card **Add widget**, and the dialog's **Choose widgets** step when opened from Settings. The connect form moves into the picker flow.
- Detected-service cards appear only in the picker's Connect a service list. In Settings they become a one-line hint linking to Home's picker.
- Settings tabs **Widgets**, **Bookmarks**, **Notifications**.
- Palette duplicates: Home twice, and Add widget/Add bookmark pointing at config objects.
- Editor Style › Name/Icon, *or* Settings › Boards › Edit. Keep one; I recommend Settings, so the editor is content and look only.
- Hide local-provider integrations (hobnail, clock, markdown_note, bookmarks, weather, feed) from the integrations list and API listing.
- **Not IA, but surfaced by the walk:** store the dialog's successful test as the integration's check ("Not tested" after a pass); reuse an existing connection instead of silently making identical duplicates; insert into the picker's section rather than a new "Widgets" section.

### Server changes this implies

- Weather latitude/longitude, the feed URL and bookmark links move from integration fields to **widget options**, with a migration that copies them into each existing placement. Until then the client can show the integration fields inside Customize for single-placement local providers, as a stop-gap.
- `providers/install` takes a target section for every caller (the editor's `addInstant` already does).
- The integration list hides local providers.

### Migration risk

- **Deep links:** `/app/settings/widgets` (and `?add=widget`, `?edit=widget:id`), `/app/settings/bookmarks` (`?add=bookmark`, `?edit=bookmark:N`), and `/app/settings/notifications` (`?add=channel|rule`, `?edit=channel:…|rule:…`). `matchRoute` currently returns *not_found* for an unknown settings tab, so redirects must be added: notifications → `/app/alerts` keeping the query; widgets → integrations; bookmarks → config. Also the remembered tab in `localStorage` (`settingsHref` falls back to General already). Keep `/app/overview`.
- **Palette:** `ADD` in `Palette.tsx` and `palette.test.ts`.
- **e2e checks that break:** `integration-create` is used by board-check, m3-check, gallery-check, integrations-check, csp-check and matrix/flows. "Choose widgets" by gallery-check and flows. `board-add-widget` by board-check. `picker-tab-integrations` by integrations-check. `settings/widgets|bookmarks|notifications` by settings-check, csp-check and ui-audit-visual. Setup checks are unaffected unless setup's "Add an integration" is unified (it should reuse the picker's connect step).
- **Docs:** boards.md (the Hobnail widgets / weather text is already wrong), integrations.md (the intro and "Detected on this host"), settings.md (tabs), widgets.md, notifications.md, configuration.md:80 ("Settings › Widgets › System tiles"), ui.md (catalog), DESIGN.md §11.10–11.11 and QA.md click tables (they describe Overview headers that no longer exist).
- **Users:** owners who manage config bookmarks or custom-api widgets in Settings lose the Bookmarks form (it moves to the raw editor) and find the custom-api form under Integrations.
- **Decision record:** compatible. The integration sequence is kept, now started from a board; the decision's "skipped capabilities available later through the same normal configuration interface" is better served.

### Alternative (close call): connection-first, strictly

Settings › Integrations is the **only** place a connection is ever created
(it keeps Add integration and detected cards, but loses the board select
and widget step). The board picker only lists widgets of existing
connections plus local widgets. A service with no connection shows "Connect
Sonarr in Settings" (a link). This matches the owner's example wording
exactly and gives the simplest mental model. The cost: new service → tile
is about **10 clicks** (Settings, tab, Add, card, Test, Save, Home, Add
widget, the widget, Done), against 5 today and 5 in the recommendation. It
also inverts the decision record's "choose widgets after connecting".
Choose this if "connections only in Settings" matters more than the
first-tile path.

---

## 5. Open questions for the owner

1. **Widget-first (recommended) or connection-first (alternative)?** In other words, may a connection be created inside the board's Add flow, as long as it is then managed only in Settings?
2. Are **Weather and RSS/Atom** "widgets" (no visible integration; location or URL in Customize) or "integrations"? This needs the server move of those fields.
3. **Config bookmarks** (`[[bookmarks]]`): keep a form for them, keep them file-only (suggested in Links and searchable in the palette), or retire them in favour of link tiles and Link-list widgets?
4. **custom-api widgets vs Generic HTTP:** keep both (custom-api under Integrations as "config file") or migrate custom-api into Generic HTTP?
5. **Home page vs Default board:** is there a real case for `/app` opening a board other than Home? If not, merge them into one "Home board".
6. **Provider internet access** defaults to off, so the first weather or feed tile fails. Should adding a public-API widget offer the switch in place (a second home for that control), or only link to it?
7. Board **name and icon**: edit in Settings › Boards (recommended) or in the editor?
8. Sidebar order: move Logs and Alerts up next to Containers?

## 6. What I did not check

- Viewer and scoped-admin roles. All journeys ran as the owner. The scoped "Settings › Boards/Integrations only" path and the placeholders are code-read only.
- Real notification delivery. Channel and rule dialogs were opened, not saved; their click counts are estimated from the dialog fields.
- Any third-party provider other than Weather. The fixture had no `--services`, so only the Hobnail and Weather integrations were exercised, and detected-service cards were not seen in this run (they are covered by integrations-check).
- Phone flows beyond the bottom bar and drawer (no click counts at 390 px), keyboard-only paths (`g` keys), and the tour.
- `/app/setup` after setup is finished, and the setup "Select → Configure connections" steps with real selections (all steps were skipped).
- Visual spacing (the other audit's scope).
- Screenshots and `ia.json` are in the session scratchpad (`audit-ia/`), which is not durable. Re-run the script to regenerate them.

---

## Outcome (branch `ui-normalize-ia`)

The owner chose **widget-first** (section 5, question 1) and answered the
other open questions as listed in the brief. What changed:

**Server.**
- Hobnail, Clock, Markdown note, Link list (the Bookmarks provider, renamed),
  Weather and RSS / Atom are `widget_only` providers. Their connections are
  internal: `GET /api/v1/integrations` leaves them out, and an install finds
  or makes the provider's connection itself (a feed's per URL). Nobody can
  Test or Remove Hobnail any more (IA-10).
- A weather tile's latitude and longitude and a feed tile's URL are widget
  options. Migration 17 copies them from each connection onto every tile;
  duplicate "Weather (Open-Meteo)" connections keep their tiles, new tiles
  reuse the first. Changing a feed tile's URL moves it to that URL's
  connection and drops an unused one (refused for scoped admins).
- Config `[[bookmarks]]` move once onto the Home board as Link list tiles,
  one per group (`bookmarks_migrated`); the config is still read (palette
  search, Links suggestions).
- Setting `home_board` also sets `default_board`: one **Home board**.
- A connection saved exactly as last tested keeps that test as its check:
  no "Not tested" after a passing test (IA-32).
- `POST /providers/install` takes `integration_id` alone to place another
  tile of a saved connection without re-saving it. Install from the picker
  always passes the picker's section (IA-31: no new "Widgets" sections).

**Client.**
- One **Add widget** picker. Tabs: Widgets (This host · Utilities · Your
  services · Connect a service, detected first), Apps, Containers, Links. A
  widget that needs a value asks for it in its card; weather and feeds say
  when provider internet access is off and offer the switch in place. From
  the read page the picker opens over the board, saves the one addition and
  closes (no editor Save). Picking a service runs the connect form
  (Connect → Choose widgets → Add to board) into the picker's section.
- Removed: the board header's Add integration, the empty board's Connect an
  integration, the picker's Integrations tab, the Hobnail-widgets
  Bookmarks/Note cards that opened integration dialogs, detected cards in
  Settings (now one line linking to the picker), Settings' Add integration,
  the card's Add widget and the dialog's Choose widgets from Settings, the
  palette's Add bookmark and its Add widget that opened the config-file form.
- Settings: 12 → 9 tabs. Bookmarks, Widgets and Notifications are gone and
  redirect (Notifications → `/app/alerts`, Widgets → Integrations, Bookmarks
  → Config file, queries kept where they still mean something). History and
  data is **Data collection** with the **Host metrics** switch (was Widgets ›
  Host vitals). The config-file JSON widgets are an advanced section of
  Integrations. Boards has one Home board select, Rename instead of Edit,
  and opens a new board after Create. Security keeps recent sign-ins only.
  The editor's Style panel no longer renames the board.
- Alerts is the only home of rules and channels; for admins it now carries
  the full lists (enable, reorder, delete, send a test), which before were
  only on the removed Settings tab.
- Palette: Home once (the Home board), Add widget and Add link open the
  picker on the current board (else Home), New board opens Settings › Boards'
  create dialog, Add channel / Add alert rule open the Alerts dialogs.
- A board's top-bar title is its name ("Home", not "Board").

**Measured again** with `web/e2e/ui-audit-ia.mjs` (updated to the new
paths) against `hobnail-ia:f5a4586`, and again on `hobnail-ia:a6f5337` with
the same counts, on a throwaway fixture
(`FEED_FIXTURES=1`, port 3444), 1440 px, from the Home board. The run had no
CSP violations, console errors, exceptions or failed requests.

| Task | Before (clicks + fields) | After | After, path |
|---|---|---|---|
| Weather tile on Home, internet access off (first time) | ≈13 + 6, two dead ends | **4 + 2** | Add widget → the card's internet switch → Add → latitude, longitude → Add to board |
| Weather tile, internet on | 5 + 3 | **3 + 2** | Add widget → Add → two fields → Add to board |
| Feed tile | (Add integration route, 5 + 2) | **3 + 1** | Add widget → Add → URL → Add to board |
| Connect a new service and show it | 5 / 9 / 7 (+ fields) | **5 + 2** | Add widget → Sonarr → URL, key → Test → Next → Add to board |
| Another tile from an existing connection | 3 (Settings) or 9 | **2** | Add widget → the widget's Add |
| Edit a widget's options | 4 (or 5) | 4 | Edit board → Customize → change → Cancel/Save; one UI |
| Open a container's logs | 1 / 2 | 1 / 2 | unchanged |
| See why unhealthy | 1 | 1 | unchanged |
| Add a link tile to Home | 5 + 2 | **3 + 2** | Add widget → Links → title, URL → Add link |
| Add a bookmark (config) | 3 + 3, never on a board | — | removed; a Link list is **3 + 1** (Add widget → Add → lines → Add to board) |
| Add a channel / a rule (dialog open) | 2 / 2 | 2 / 2 | Alerts → Add channel / Add rule; palette Add alert rule: 1 + Enter (was → Settings copy) |
| Change the theme / default theme | 1–4 / 4 | 1 / 2 | unchanged paths (counts from the walk) |
| Change the password | 3 + 3 | 2 to the form | Avatar → Account |
| Create a board | 4 + 1, stays on Settings | **4 + 1**, opens the new board | Settings → Boards → Create → name → Save |
| Old deep links | not found | redirect | `/app/settings/notifications?add=rule` → `/app/alerts?add=rule`, `/widgets?add=widget` → Integrations, `/bookmarks` → Config file |

Settings tabs after: General · Containers and groups · Appearance · Data
collection · Config file · Security · Boards · Integrations · Users. Picker
tabs: Widgets · Apps · Containers · Links. Settings › Integrations after the
walk listed one card (Sonarr, "Connected", actions Edit · Test · Remove):
no Hobnail, Weather or feed card, none "Not tested".

**Browser checks on `hobnail-ia:a6f5337` / `2d94b0b`, throwaway port 3395.**
app-check, board-check (170 checks, 0 failures), setup-check and
integrations-check pass. settings-check still fails: the revision-list text
expected "bookmarks" (fixed in the script afterwards, not re-run) and, in
the 1440-light profile, "Save keeps the staged order" on the config-file
widgets list, which the earlier dark profile also edits; not investigated.
ui-audit-ia's "second weather tile" row reads `false` because its tile
count check races the save; the tile is added (Now went from 3 to 4 tiles).
setup-check's four-tile count and integrations-check's widget count and
host selector were stale before this branch and were corrected.

**Not done or open.**
- Guided setup keeps its own Select/Configure steps (it uses the same
  `SchemaForm` fields and now leaves widget-only providers out of its
  integration list); it does not open the picker's connect dialog.
- gallery-check, m3-check and matrix/flows still drive Settings' removed
  Add integration and were not updated or run.
- The sidebar order is unchanged (owner decision). The visual work is on
  `ui-normalize`; this branch adds only three local picker rules in
  `board.css`.
- Scoped accounts: widget-only connections still need a grant like any
  integration to show their tiles (unchanged behaviour); the picker's
  utilities are hidden from scoped admins.
