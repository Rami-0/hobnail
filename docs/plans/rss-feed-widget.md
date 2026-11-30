# RSS / Atom feed widget: responsive, branded, interactive

Status: built 2026-11-25 (phases 1–4, uncommitted on `finish-hobnail`).
Written 2026-11-25. See "Done" at the end for what was built and where it
differs from this spec.

## Problem

The RSS widget is a generic text list (`item_list`: one title line plus one
secondary line). Setup and presentation have four weaknesses:

1. Every feed is labelled "RSS / Atom". The integration has no name, and the
   feed's own title is never read.
2. Nothing identifies the source: no icon, no accent, no thumbnails.
3. The tile looks the same at every size.
4. Rows are plain text with little interaction.

## Goals

- A feed looks like its source (BBC, Hacker News, a blog) using **only what
  the response contains**. No per-site code.
- The layout adapts to the tile's size, from 2x2 up to a full-width tile.
- Outside icons and thumbnails are shown and the feed is interactive.
- Missing data degrades to a clean layout. It never leaves holes.

## Non-goals

- Per-site themes or hostname special cases.
- A full reader: no folders, search, or server-side read history.
- Feeds other than RSS 2.0 and Atom 1.0. JSON Feed and non-UTF-8 stay out.
- Fetching article pages or scraping HTML for metadata.

## 1. Data: what the server extracts

The scanner in `src/providers/feed/xml.rs` matches on local names. Extend it
to capture the following. Everything is optional.

| Field | RSS 2.0 source | Atom 1.0 source |
|---|---|---|
| `title` (feed) | `channel/title` | `feed/title` |
| `site_link` | `channel/link` | `feed/link[rel=alternate]` |
| `icon` | `channel/image/url`, `itunes:image`, else `https://<site host>/favicon.ico` | `feed/icon`, `feed/logo`, else same favicon fallback |
| item `image` | `media:thumbnail`, `media:content[medium=image]`, `enclosure[type=image/*]`, first `<img src>` in the HTML description | `media:thumbnail`, `link[rel=enclosure][type=image/*]`, first `<img src>` in `content`/`summary` |
| item `category` | first `category` | first `category[term]` |
| item `author` | `dc:creator`, `author` | `author/name` |

The first-`<img>` rule reuses the existing HTML-stripping pass. The pass
records the first `src` and discards the rest. The page is never rendered.

Every captured value goes through the existing redactor and byte caps.

### New structured body

Add `StructuredBody::Feed` rather than overloading `ItemList`. Other
providers keep `ItemList` unchanged.

```text
Feed {
  title: Option<String>,        // channel title, <= 120 B
  site_link: Option<String>,    // absolute http(s) only
  icon: Option<String>,         // opaque media id (section 2), not a URL
  items: Vec<FeedItem>,
}
FeedItem {
  title: String, link: Option<String>, time: Option<u64>,
  summary: Option<String>, image: Option<String>,  // opaque media id
  category: Option<String>, author: Option<String>,
}
```

Regenerate the ts-rs types (`RH_UPDATE_TYPES=1 scripts/cargo.sh test`).

**Size budget.** Widgets are capped at 32 KiB each. Twenty items at today's
limits can exceed that. The worst case is a 160 B title, 240 B summary, a
768 B link, and the new fields. Set caps so 20 items fit with margin:
link 512, summary 240, category 40, author 60. Media ids are short hashes.
Add a test that builds a 20-item worst-case body and asserts it is under the
cap.

## 2. Outside icons and thumbnails: media proxy

The page CSP is `img-src 'self' data:`, so the browser cannot load another
origin's images. Do **not** loosen the CSP. The browser would also leak the
user's IP to every feed host. Instead the server fetches, validates, and
re-serves images from the same origin.

- Endpoint: `GET /api/v1/feed-media/{id}`. The `id` is an opaque hash.
- The client never supplies a URL. The server keeps an id-to-URL map built
  from the integration's last good fetch, so the endpoint cannot be used as
  an open fetcher (SSRF guard).
- Fetch rules, mirroring the feed connection:
  - Honour the provider internet switch.
  - Apply the same resolver and private-address policy.
  - Allow at most 3 redirects, each re-checked.
  - Apply a 5 s timeout.
- Accept `image/png`, `jpeg`, `webp`, `gif` and `x-icon`, sniffed from the
  bytes, not the header. **Reject SVG.**
- Cap at 256 KiB per image. Anything larger is dropped and the layout falls
  back.
- Serve with `Cache-Control: private, max-age=86400` and
  `X-Content-Type-Options: nosniff`. Keep a small LRU in memory (for example
  64 images, 8 MiB). A miss re-fetches.
- Auth: same session and scope rules as the widget's own data endpoint.
- Failure serves 404. The UI hides the image and shows the fallback tile.

## 3. Naming

- Add an optional **Name** field to the RSS integration.
- The displayed name resolves in this order: Name field, then the feed's
  channel title, then the host.
- Use the resolved name in the integration card, the widget header, the
  widget picker and board edit mode. This is an instance name on top of the
  fixed provider name "RSS / Atom".
- Fallback icon: a rounded tile with the name's first letter, on the accent
  colour. This replaces the generic `RA`.

## 4. Look: derived from the response

- **Accent colour** is the dominant colour of the feed icon, with a fallback
  of a stable hue hashed from the host. Compute it in the browser by drawing
  the same-origin proxied icon to a canvas. This needs no image decoding in
  Rust. Cache the result per media id in memory. Clamp lightness and
  saturation so it works in light and dark themes and keeps text contrast at
  or above 4.5:1.
- Use the accent sparingly: the header icon ring, the unread dot, link hover
  and focus, and the category chip. Never use it as a background fill.
- Build from the in-house primitives in `web/src/ui` only. No new libraries.
  The `@ui-sdk` imports stay in `web/src/ui`.
- Follow the polish bar in [[hobnail-ui-direction]]: one coherent hierarchy,
  consistent control heights, shadcn-level restraint.

## 5. Responsive layouts

Layout depends on the **tile's rendered size**, not the viewport. Use
container queries on the tile (`container-type: size`), so the same widget
works in a narrow rail or a wide board. Grid sizes are in board cells.

| Tier | Roughly | Layout |
|---|---|---|
| XS | up to 2x2 | Header (icon + name). The latest headline, 3-line clamp. Time. |
| S | 3 wide, 3 tall | Header. Compact rows: headline (2 lines) and relative time. No images. |
| M | 4x4 | Header. Rows with a 56 px square thumbnail on the right. Headline (2 lines), then source and time. |
| L | 6 wide or more, 4 tall | Rows with a 96x64 thumbnail, headline, 2-line summary, category chip, author, time. |
| Tall | 4+ wide, 6+ tall | **Hero** first item (16:9 image, headline over a gradient) followed by M-tier rows. |
| Wide | 8+ wide | Two columns of L rows, or a card grid when most items have images. |

Rules that apply in every tier:

- Rows without an image reuse the no-image layout for that tier. The
  headline takes the freed space, and a missing image never leaves a gap.
- If more than half the items have no image, drop thumbnails for the whole
  feed so the rows align.
- The number of rows shown follows the available height. The list scrolls if
  more items exist, with the scrollbar styled to match.
- Lower the widget's `min_size` from 3x3 to 2x2 so XS is reachable.
- Reserve image space with `aspect-ratio` so rows do not jump as thumbnails
  load. Use a skeleton shimmer while loading and the lettered tile on error.

## 6. Interaction

- **Rows are links.** Click, Enter or middle-click opens the article. Use
  `target="_blank"` with `rel="noopener noreferrer"`. Links are absolute
  http(s) only, as today.
- **Hover and focus:** a visible focus ring and a hover wash. In M and above,
  the headline underlines and the arrow nudges.
- **Unread state:** a dot in the accent colour. Opening an item marks it read
  and dims it slightly. Read ids are kept per feed in the browser (try/catch
  around storage, capped at about 200). This is per viewer by design and is
  never sent to the server.
- **Header actions:** clicking the name or icon opens `site_link`. A refresh
  button triggers a fetch now. Show a spinner and last-updated time in a
  tooltip.
- **Summary reveal:** in S and M, a chevron expands the summary inline. In L
  and above it is already visible.
- **Keyboard:** the list is a roving-tabindex group. Up and Down move,
  Enter opens, `r` refreshes when the tile is focused.
- **Accessibility:** rows are real `<a>` elements. Images get empty `alt`
  because the headline already names them. The unread dot gets a visually
  hidden "unread" label. Respect `prefers-reduced-motion`.
- **States:** loading (skeleton), empty ("No entries"), stale (keep rows and
  show "Showing last update"), and error (message with a Retry button). The
  existing stale and refreshing semantics are unchanged.

## 7. Files expected to change

| Area | Files |
|---|---|
| Parser and provider | `src/providers/feed.rs`, `src/providers/feed/xml.rs`, `src/providers/mod.rs` (Name field) |
| Body type | `src/widgets/mod.rs`, then `web/src/api/gen/*` regenerated |
| Media proxy | new `src/http/feed_media.rs` (or under `src/api/`), route in `src/api/mod.rs` |
| React tile | `web/src/ui/StructuredWidget.ts` (dispatch), new `web/src/ui/FeedWidget.tsx` and `feed.css`, new `web/src/ui/feedTier.ts` (pure size-to-tier), `web/src/ui/accent.ts` |
| Naming | `web/src/routes/settings/ProviderDialog.tsx`, the widget picker and Inspector |
| Docs | `docs/features/integrations.md` (RSS section), `docs/features/widgets.md`, `docs/api.md` (media endpoint) |

## 8. Tests

**Rust**

- Parser fixtures for a BBC-style RSS with `media:thumbnail`. The fixture is
  hand-written and does not hit the network.
- An Atom feed with `icon`, `logo` and `content` HTML containing an `<img>`.
- A text-only feed with no media at all.
- The redactor covers every new field.
- The 20-item worst case stays under 32 KiB.
- Media proxy:
  - rejects a URL not in the widget's map;
  - rejects SVG, an oversized file, a disallowed content type, and a
    private-address redirect;
  - respects the internet switch;
  - returns the same bytes with the right headers when valid.

**Web**

- `feedTier` table test across the boundary sizes.
- Unread-state storage works and degrades when storage throws.
- Accent contrast clamp test.
- Component test for the no-image fallback, the more-than-half-missing rule
  and the keyboard model.

**Browser (port 3300 only, per [[hobnail-instance-ports]])**

- Screenshots in light and dark at XS, S, M, L, Tall and Wide, for three
  fixtures: image-rich, text-only, mixed.
- Zero CSP violations in the console.
- One live check against a public feed (BBC) once the internet switch is on.
  Record the result under the docs' UNVERIFIED convention until confirmed.

## 9. Delivery plan

| Phase | Content | Done when |
|---|---|---|
| 1 | Parser, `Feed` body, Name field, type regeneration, tests | `Feed` body appears in the API for a fixture feed |
| 2 | Media proxy and security tests | An icon loads in the browser with no CSP violation and every reject test passes |
| 3 | React tile: tiers, accent, interaction, states | Screenshots for all tiers look correct |
| 4 | Docs, live check, final review | Review items closed |

Execution follows [[hobnail-ui-direction]]. Opus 5.5 implements and runs the
gate reviews. Fable 5.2 does the final detailed review. Test builds deploy to
3300 only, and each phase ends with before and after screenshots.

## 10. Risks and open points

- **Proxy is the main attack surface.** The id-to-URL map, the SSRF policy
  and the byte caps need a dedicated review pass.
- **Favicon fallback `/favicon.ico` is a guess.** Some hosts do not serve it.
  The lettered tile covers that.
- **Dominant-colour extraction can look muddy** on multi-colour logos. The
  clamp helps. A manual accent override can be added later if needed.
- **Image-in-HTML extraction can pick a tracking pixel.** Skip images
  declared as 1x1 and any `src` that is not http(s).
- **Hotlink and referrer rules.** Some CDNs refuse requests without a
  `Referer` from the feed's own site. Send none first and add the feed's
  origin only if a real feed needs it.

## Done (2026-11-25)

**Phase 1 (data).** `src/providers/feed.rs` reads every field of section 1
(plus `dc:date`, Atom `content` as a summary fallback, `<img>` elements in
xhtml content); `StructuredBody::Feed(Box<FeedBody>)` in
`src/widgets/mod.rs`; caps link 512, summary 240, category 40, author 60,
feed title 120, media URL 1024. Dates are parsed (RFC 822 with zones and
two-digit years, RFC 3339) into `time`. Media ids are a keyed HMAC of the
URL (key drawn per process, 32 hex). The Name field already existed; for
feeds it is now optional in the dialog, and an unnamed feed (stored with
the provider's name) resolves to the feed title, then the host, through
`display_name` on integration views, the tile title and board suggestions.
`min_size` is 2×2. Tests: `src/providers/feed/tests.rs` (news-style RSS
fixture, Atom with icon/logo/content image, text-only Atom, redactor over
every new field, 20-entry worst case under the budget, dates, URL rules).

**Phase 2 (proxy).** `src/api/feed_media.rs`, route `GET
/api/v1/feed-media/<id>` (Viewer). The id-to-URL map is filled from each
good fetch (`provider_widgets::poll`) and taken out of the cached body;
forgotten on integration change or delete, and wholly on a policy or
switch change. Fetch: `client::send_step` per hop (allow-list,
restricted addresses, internet switch), ≤3 redirects each re-validated,
5 s, 256 KiB enforced in the streaming sink, type sniffed from bytes
(PNG/JPEG/GIF/WebP/ICO; SVG refused), pin only for the feed's own origin,
no Referer, 4 fetches at once, LRU 64 images / 8 MiB, failures remembered
10 min. Access: integration grant plus a visible board the feed is placed
on. Headers: sniffed `Content-Type`, `nosniff`, `default-src 'none'`,
`private, max-age=86400` (the server's API no-store override exempts this
route), CORP same-origin. Tests: `src/api/feed_media/tests.rs` (sniffing,
SVG/HTML/oversize/chunked, status, redirects capped and re-checked,
metadata/loopback/credential/javascript targets, public target with the
switch off, restricted addresses with no allow-list, deadline, map and
LRU bounds) and `feed_media_serves_only_mapped_ids_to_viewers_of_the_feed`
in `src/http/dashboard_tests.rs` (end to end, headers, URL in query or
path ignored, scoped viewers, 401, delete forgets). Added: `POST
/api/v1/providers/refresh` (refresh now, 30 s floor, 429).

**Phase 3 (tile).** `web/src/ui/FeedWidget.tsx` + `feed.css` (lazy chunk),
`feedTier.ts` (tiers, row model, fit, keyboard), `accent.ts`, `feedRead.ts`,
`FeedAvatar.tsx`; Tile head: icon or letter, name → site, refresh button.
Tiers measured from the body with a ResizeObserver; container queries tune
details. Differences from the spec: no scrolling in any tier (owner's
constraint): whole rows only and "+N more" to the site; the wide tier uses
cards whenever the feed has images and the tile is ≥280 px tall (8×4 shows
one row of four cards), else two columns; a card without an image shows the
feed's letter in its slot so the grid stays even. Unit tests:
`feedTier.test.ts`, `feedRead.test.ts`, `accent.test.ts`.

**Phase 4.** Docs (`integrations.md`, `boards.md`, `api.md`,
`web/AGENTS.md`). Browser check `web/e2e/feed-check.mjs` (40 checks, 0 CSP
violations) on a throwaway instance (port 3396, not 3300 as written above).
Live check: `https://feeds.bbci.co.uk/news/world/rss.xml` drew on
2026-11-25 as "BBC News" with its own icon and 20 proxied thumbnails.
Bundle: total gzip budget 486 → 495 KB (485,662 → 494,261 B); first route
unchanged at about 146 KB.

Open: Fable 5.2 final review; the accent can look muddy on multi-colour
logos (no manual override yet); hover-only chevrons rely on `(hover:hover)`.
