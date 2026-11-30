// The RSS / Atom feed tile in a real browser: three fixture feeds from
// web/e2e/fake-providers.mjs (an image-rich RSS 2.0 feed, a text-only Atom
// feed, a broken one) at every size tier, through the media proxy, with
// naming, read state, refresh, keyboard and error checks and dark and light
// screenshots. Run after board-check (which onboards the owner) against a
// throwaway fake-instance started with FEED_FIXTURES=1, on 3395–3399:
//   FEED_FIXTURES=1 web/e2e/fake-instance.sh start <image> 3396
//   HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/feed-check.mjs http://127.0.0.1:3396
// E2E_ENV=LIVE LIVE=1 also adds the BBC's world feed (needs internet access
// from the instance) and screenshots it.
import fs from "node:fs";
import path from "node:path";
import { launch, input, recorder, sleep, q, CSP_LISTENER } from "./cdp.mjs";

const base = (process.argv[2] ?? "").replace(/\/+$/, "");
const target = new URL(base);
if (!/^339[5-9]$/.test(target.port) || !process.env.HB_PASSWORD || !process.env.OUT) {
  throw new Error("usage: HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/feed-check.mjs http://127.0.0.1:3396");
}
const PW = process.env.HB_PASSWORD, OUT = process.env.OUT, origin = target.origin;
const FIXTURES = "http://127.0.0.1:8082/feeds";
fs.mkdirSync(OUT, { recursive: true });
let checks = 0, failed = 0;
const check = (ok, message) => { checks++; if (!ok) failed++; console.log(`${ok ? "ok" : "FAIL"} ${message}`); return ok; };

const r = await fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ username: "admin", password: PW }) });
if (!r.ok) throw new Error("API login failed");
const owner = { cookie: r.headers.get("set-cookie").split(";")[0], csrf: (await r.json()).csrf };
const api = async (method, route, body) => {
  const res = await fetch(base + "/api/v1" + route, { method, headers: { "Content-Type": "application/json", Origin: origin, Cookie: owner.cookie, "X-RH-CSRF": owner.csrf }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch {}
  if (!res.ok) throw new Error(`${method} ${route}: ${res.status} ${text.slice(0, 200)}`);
  return data;
};

// [section, feed URL, sizes]; tiers are expected in this order.
const SIZES = [[2, 2], [3, 3], [4, 4], [6, 4], [4, 6], [8, 4], [8, 6]];
const TIERS = ["xs", "s", "m", "l", "tall", "wide", "wide"];
const SHEET = [
  ["Image feed", `${FIXTURES}/news.xml`, SIZES],
  ["Text feed", `${FIXTURES}/notes.atom`, SIZES],
  ["Broken feed", `${FIXTURES}/broken.xml`, [[4, 3]]],
];
if (process.env.LIVE) SHEET.push(["Live feed", "https://feeds.bbci.co.uk/news/world/rss.xml", [[4, 6], [8, 5]]]);
function pack(sizes) {
  let x = 0, y = 0, row = 0;
  return sizes.map(([w, h]) => { if (x + w > 12) { x = 0; y += row; row = 0; } const rect = { x, y, w, h }; x += w; row = Math.max(row, h); return rect; });
}

const browser = await launch({ scrollbars: true });
const tab = await browser.tab(); const inp = input(tab); const rec = recorder(tab, origin);
// A missing favicon and the broken feed's retry are expected answers.
rec.allow(({ url, status }) => status === 404 && /\/api\/v1\/feed-media\//.test(url) ? "a feed icon that is not served (lettered fallback)" : false);
rec.allow(({ url, status }) => status === 429 && /\/providers\/refresh/.test(url) ? "refreshed moments ago" : false);
const refreshes = [];
tab.on("Network.responseReceived", ({ response }) => { if (/\/api\/v1\/providers\/refresh$/.test(response.url)) refreshes.push(response.status); });
let boardId;
try {
  for (const domain of ["Page", "Runtime", "Network", "Log"]) await tab.send(`${domain}.enable`);
  await tab.send("Runtime.addBinding", { name: "__hbCsp" });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: CSP_LISTENER });
  for (const b of await api("GET", "/boards")) if (b.name === "Feeds") await api("DELETE", `/boards/${b.id}`);
  // Feeds are widgets: their connections are not listed, and go with their boards' tiles.
  await api("PATCH", "/settings", { provider_internet: !!process.env.LIVE });
  boardId = (await api("POST", "/boards", { name: "Feeds" })).id;
  let doc = (await api("GET", `/boards/${boardId}`)).document;
  doc.sections = SHEET.map(([title]) => ({ title, position: 0, collapsed: false, items: [] }));
  await api("PUT", `/boards/${boardId}`, doc);
  for (const [s, [, url, sizes]] of SHEET.entries()) {
    // Unnamed: each goes by its feed's own title, or its host. The URL is
    // the tile's option; tiles of one URL share its connection.
    const integration = { kind: "feed", name: "RSS / Atom", base_url: "", enabled: true, options: {}, credentials: {} };
    for (let n = 0; n < sizes.length; n++) {
      await api("POST", "/providers/install", { integration, board_id: boardId, section: s, add: true, widgets: [{ id: "items", options: { summaries: true, url } }] });
    }
  }
  doc = (await api("GET", `/boards/${boardId}`)).document;
  doc.sections.forEach((section, s) => { const rects = pack(SHEET[s][2]); section.items.forEach((item, i) => Object.assign(item, rects[i])); });
  await api("PUT", `/boards/${boardId}`, doc);

  const split = owner.cookie.indexOf("=");
  await tab.send("Network.setCookie", { name: owner.cookie.slice(0, split), value: owner.cookie.slice(split + 1), url: base, httpOnly: true, sameSite: "Strict", path: "/" });
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const open = async () => {
    await tab.send("Page.navigate", { url: `${base}/app/boards/${boardId}` });
    await tab.until(`document.querySelectorAll('[data-testid="board-tile"]').length === ${SHEET.reduce((n, s) => n + s[2].length, 0)}`, 20000);
    if (await tab.ev("!!document.querySelector('.board-tour')")) await tab.ev("[...document.querySelectorAll('.board-tour button')].find((b) => b.textContent.includes('Skip'))?.click()");
  };
  await open();
  const loaded = Date.now();
  check(await tab.until(`document.querySelectorAll('.board-section')[0]?.querySelectorAll('.feed[data-tier]').length === 7 && document.querySelectorAll('.board-section')[1]?.querySelectorAll('.feed[data-tier]').length === 7`, 30000), "both feeds draw at every size");
  check(await tab.until(`!!document.querySelectorAll('.board-section')[2]?.querySelector('.feed-state')`, 30000), "the broken feed draws its error state");
  const section = (i) => `document.querySelectorAll('.board-section')[${i}]`;
  const tiles = (i) => `[...${section(i)}.querySelectorAll('[data-testid="board-tile"]')]`;
  const scrollTo = async (i) => { await tab.ev(`${section(i)}.scrollIntoView({ block: "start" })`); await sleep(1500); };

  // Naming: the feed's own title, else its host.
  const titles = await tab.ev(`[...document.querySelectorAll('.board-section')].map((s) => [...new Set([...s.querySelectorAll('[data-testid="board-tile"] h3')].map((h) => h.textContent))])`);
  check(JSON.stringify(titles.slice(0, 3)) === JSON.stringify([["Example News - World"], ["Field Notes"], ["127.0.0.1:8082"]]), `tiles are named by the feed's title, else its host (${JSON.stringify(titles.slice(0, 3))})`);
  check(await tab.ev(`${tiles(0)}.every((t) => t.querySelector('h3 a')?.getAttribute('href') === 'https://news.example.test/world' && t.querySelector('h3 a')?.target === '_blank')`), "the name links to the feed's site in a new tab");

  // Icons and thumbnails through the proxy, by id.
  await scrollTo(0);
  const icons = await tab.ev(`${tiles(0)}.map((t) => { const img = t.querySelector('img.feed-avatar'); return img && img.complete && img.naturalWidth > 0 && /^\\/api\\/v1\\/feed-media\\/[0-9a-f]{32}$/.test(new URL(img.src).pathname); })`);
  check(icons.every(Boolean), `the image feed's icon loads through the media proxy (${icons.filter(Boolean).length}/${icons.length})`);
  check(await tab.until(`(() => { const imgs = [...${section(0)}.querySelectorAll('.feed-img img')].filter((img) => img.getBoundingClientRect().top < innerHeight); return imgs.length > 4 && imgs.every((img) => img.complete && img.naturalWidth > 0); })()`, 10000), "thumbnails load through the media proxy");
  check(await tab.ev(`[...document.querySelectorAll('img')].every((img) => !img.src || new URL(img.src).origin === location.origin)`), "no image is loaded from another origin");
  const tiers = await tab.ev(`${tiles(0)}.map((t) => t.querySelector('.feed')?.dataset.tier)`);
  check(JSON.stringify(tiers) === JSON.stringify(TIERS), `every size tier draws (${tiers.join(", ")})`);
  check(await tab.ev(`${tiles(0)}[6].querySelector('.feed[data-cards]') !== null && ${tiles(0)}[6].querySelectorAll('.feed-row[data-row]').length >= 6`), "a wide image feed shows a grid of whole cards");
  check(await tab.ev(`${tiles(1)}[5].querySelector('.feed[data-tier="wide"]:not([data-cards]) .feed-list')?.getBoundingClientRect().width > 600`), "a wide text feed shows two columns of rows");
  check(await tab.ev(`!!${tiles(0)}[4].querySelector('.feed-hero .feed-img')`), "the tall tile leads with a story over its image");
  check(await tab.ev(`${tiles(0)}[1].querySelectorAll('.feed-img').length === 0`), "small rows have no thumbnails");
  check(await tab.ev(`(() => { const m = ${tiles(0)}[2]; const rows = [...m.querySelectorAll('.feed-row[data-row]')]; return rows.some((r) => !r.querySelector('.feed-img')) || rows.length < 5; })()`), "a row without an image takes the no-image layout");
  await scrollTo(1);
  const textTiers = await tab.ev(`${tiles(1)}.map((t) => t.querySelector('.feed')?.dataset.tier)`);
  check(JSON.stringify(textTiers) === JSON.stringify(TIERS), `the text feed draws every tier too (${textTiers.join(", ")})`);
  check(await tab.ev(`${section(1)}.querySelectorAll('.feed-img, .feed-hero, .feed[data-cards]').length === 0`), "a text-only feed has no image slots, hero or cards");
  check(await tab.until(`${tiles(1)}.every((t) => t.querySelector('.feed-letter')?.textContent === 'F')`, 8000), "a feed without an icon gets its lettered tile");

  // Whole rows, no scrollbars, nothing past the tile.
  const cut = await tab.ev(`[...document.querySelectorAll('[data-feed] .fit')].filter((box) => { const b = box.getBoundingClientRect(); return [...box.querySelectorAll('[data-row]')].some((row) => row.getBoundingClientRect().bottom > b.bottom + 0.5); }).length`);
  check(cut === 0, `feed lists show only whole rows (${cut} cut)`);
  const scrollers = await tab.ev(`[...document.querySelectorAll('[data-feed] *')].filter((el) => { const s = getComputedStyle(el); return /auto|scroll/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1; }).length`);
  check(scrollers === 0, `no feed tile scrolls (${scrollers})`);
  const more = await tab.ev(`${tiles(0)}.map((t) => t.querySelector('.feed-foot')?.textContent ?? '')`);
  check(more.slice(1).some((m) => /^\+\d+ more$/.test(m)), `entries that do not fit are counted (${more.join(" | ")})`);

  // Read state: an opened entry loses its dot, also after a reload.
  await scrollTo(0);
  const mTile = `${tiles(0)}[2]`;
  check(await tab.ev(`!${mTile}.querySelector('.feed-row')?.hasAttribute('data-read') && !!${mTile}.querySelector('.feed-row .feed-dot')`), "entries start unread, with a dot");
  await tab.ev(`${mTile}.querySelector('.feed-row a.feed-link').dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true }))`);
  check(await tab.until(`${mTile}.querySelector('.feed-row')?.hasAttribute('data-read') && !${mTile}.querySelector('.feed-row').querySelector('.feed-dot')`, 3000), "opening an entry marks it read");
  check(await tab.ev(`Object.keys(localStorage).some((k) => k.startsWith('rh-feed-read:'))`), "read state is kept in this browser");
  await open();
  check(await tab.until(`${tiles(0)}[2]?.querySelector('.feed-row')?.hasAttribute('data-read')`, 15000), "read state survives a reload");

  // Keyboard: a roving tabindex, arrows move, Right and Left open a summary.
  await scrollTo(0);
  await tab.ev(`${mTile}.querySelector('.feed [data-i="0"]').focus()`);
  await inp.key("ArrowDown");
  check(await tab.ev(`document.activeElement?.dataset.i === "1" && document.activeElement.tabIndex === 0 && ${mTile}.querySelectorAll('.feed [tabindex="0"]').length === 1`), "Down moves focus to the next entry (one tab stop)");
  await inp.key("End");
  const last = await tab.ev(`document.activeElement?.dataset.i`);
  check(Number(last) > 1, `End jumps to the last whole entry (${last})`);
  await inp.key("Home");
  check(await tab.ev(`document.activeElement?.dataset.i === "0"`), "Home returns to the first");
  await inp.key("ArrowRight");
  check(await tab.until(`${mTile}.querySelector('.feed-row .feed-more')?.getAttribute('aria-expanded') === 'true' && !!${mTile}.querySelector('.feed-row .feed-sum')`, 2000), "Right opens the summary");
  await inp.key("ArrowLeft");
  check(await tab.until(`${mTile}.querySelector('.feed-row .feed-more')?.getAttribute('aria-expanded') === 'false'`, 2000), "Left closes it");

  // Refresh: `r` in the tile, the spinner, a new fetch.
  const before = (await api("GET", `/boards/${boardId}`)).resolved.find((x) => x.widget?.provider === "feed" && x.widget.title === "Example News - World")?.widget?.fetched_at;
  await sleep(Math.max(0, 31_000 - (Date.now() - loaded)));
  await tab.ev(`${mTile}.querySelector('.feed [data-i="0"]').focus()`);
  await inp.key("r");
  check(await tab.until(`${mTile}.querySelector('.tile-refresh')?.hasAttribute('data-busy')`, 2000) || refreshes.includes(202), "r refreshes the feed (spinner)");
  await tab.until(`!${mTile}.querySelector('.tile-refresh')?.hasAttribute('data-busy')`, 12000);
  const after = (await api("GET", `/boards/${boardId}`)).resolved.find((x) => x.widget?.provider === "feed" && x.widget.title === "Example News - World")?.widget?.fetched_at;
  check(refreshes[0] === 202 && after > before, `the refresh fetched again (${refreshes.join(",")}; ${before} → ${after})`);
  check(await tab.ev(`/^Updated \\d/.test(${mTile}.querySelector('.tile-refresh')?.title ?? '')`), "the refresh button tells when the feed was updated");

  // Error state with Retry.
  await scrollTo(2);
  check(await tab.ev(`/Could not read this feed/.test(${tiles(2)}[0].querySelector('.feed-state')?.textContent ?? '') && !!${tiles(2)}[0].querySelector('.feed-state button')`), "a broken feed says so, with Retry");

  // Healthy tiles carry no Live badge; problems still show.
  check(await tab.ev(`[...${section(0)}.querySelectorAll('.status-pill')].length === 0 && [...${section(1)}.querySelectorAll('.status-pill')].length === 0`), "healthy feed tiles show no badge");

  // Screenshots: every tile, dark and light.
  const shoot = async (file, selector) => {
    const box = await tab.ev(`(() => { const e = ${selector}; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + scrollX - 6, y: r.top + scrollY - 6, width: r.width + 12, height: r.height + 12 }; })()`);
    await sleep(400);
    const shot = await tab.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...box, scale: 1 } });
    if (shot.result?.data) fs.writeFileSync(path.join(OUT, file), Buffer.from(shot.result.data, "base64"));
  };
  for (const theme of ["dark", "light"]) {
    await tab.ev(`document.documentElement.dataset.theme = ${q(theme)}`); await sleep(500);
    for (const [i, name] of [[0, "image"], [1, "text"]]) {
      for (const [n, tier] of TIERS.entries()) {
        await shoot(`feed-${name}-${n === 6 ? "wide-cards" : tier}-${theme}.png`, `${tiles(i)}[${n}].closest('.canvas-item')`);
      }
    }
    await shoot(`feed-error-${theme}.png`, `${tiles(2)}[0].closest('.canvas-item')`);
    if (process.env.LIVE) {
      const live = await tab.until(`${section(3)}?.querySelectorAll('.feed-row, .feed-lead').length > 0`, 25000);
      check(live, "the BBC's world feed draws (internet access from the instance)");
      await shoot(`feed-bbc-tall-${theme}.png`, `${tiles(3)}[0].closest('.canvas-item')`);
      await shoot(`feed-bbc-wide-${theme}.png`, `${tiles(3)}[1].closest('.canvas-item')`);
      if (theme === "dark") {
        const bbc = await tab.ev(`(() => { const t = ${tiles(3)}[1]; return { name: t.querySelector('h3')?.textContent, icon: !!t.querySelector('img.feed-avatar')?.naturalWidth, images: [...t.querySelectorAll('.feed-img img')].filter((i) => i.naturalWidth).length, error: t.querySelector('.feed-state')?.textContent ?? null }; })()`);
        console.log("live BBC:", JSON.stringify(bbc));
      }
    }
  }
  await tab.ev(`document.documentElement.dataset.theme = "dark"`);
  // Feed connections are widget-only: nothing to edit, test or remove, so
  // Settings › Integrations does not list them (src/api/integrations.rs),
  // although the board's feed tiles use them.
  const listed = await api("GET", "/integrations");
  check(Array.isArray(listed) && !listed.some((i) => i.kind === "feed"), `the integrations list leaves feed connections out (${JSON.stringify(listed?.map?.((i) => i.kind))})`);
  await tab.send("Page.navigate", { url: `${base}/app/settings/integrations` });
  check(await tab.until(`!!document.querySelector('[data-testid="settings-integrations"]')`, 15000), "Settings › Integrations opens");
  await sleep(800);
  check(await tab.ev(`![...document.querySelectorAll('[data-testid="integration-row"]')].some((c) => (c.textContent.includes('Example News') || c.textContent.includes('RSS / Atom')))`), "no feed card on Settings › Integrations");
  await tab.ev(`document.documentElement.dataset.theme = "dark"`); await sleep(500);
  await shoot("integration-cards-dark.png", `document.querySelector('[data-testid="settings-integrations"]')`);
  // The Home board at 1440, dark: compact headers to review.
  await tab.send("Page.navigate", { url: `${base}/app` });
  await tab.until(`document.querySelectorAll('[data-testid="board-tile"]').length > 0`, 15000);
  if (await tab.ev("!!document.querySelector('.board-tour')")) await tab.ev("[...document.querySelectorAll('.board-tour button')].find((b) => b.textContent.includes('Skip'))?.click()");
  await tab.ev(`document.documentElement.dataset.theme = "dark"`);
  for (let y = 0; y < 4000; y += 600) { await tab.ev(`scrollTo(0, ${y})`); await sleep(400); }
  await tab.ev(`scrollTo(0, 0)`); await sleep(4000);
  const full = await tab.ev(`({ width: 1440, height: Math.min(4000, document.documentElement.scrollHeight) })`);
  const shot = await tab.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, ...full, scale: 1 } });
  if (shot.result?.data) fs.writeFileSync(path.join(OUT, "home-1440-dark.png"), Buffer.from(shot.result.data, "base64"));
  check(rec.csp.length === 0, `no CSP violations (${rec.csp.length}: ${rec.csp.slice(0, 3).join(" | ")})`);
  check(rec.exceptions.length === 0, `no exceptions (${rec.exceptions.slice(0, 3).join(" | ")})`);
  if (rec.failed.length) console.log("failed requests:", rec.failed.slice(0, 8).join(" | "));
} catch (error) { failed++; console.error(error.stack); await tab.shot(path.join(OUT, "feed-failure.png")); }
finally {
  if (boardId && !process.env.KEEP) await api("DELETE", `/boards/${boardId}`).catch(() => {});
  await tab.close(); browser.quit();
}
console.log(`${checks} checks; ${failed} failures; screenshots: ${OUT}`); process.exitCode = failed ? 1 : 0;
