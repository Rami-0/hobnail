// Board widgets at their minimum, a middle and a large size: one board,
// one section per widget, screenshots of each section (dark; a few light)
// with real scrollbars. It checks that no list tile scrolls or cuts a row,
// that no tile but the log tail and host charts shows a scrollbar, and that
// the clock and the weather fill their tiles. Run after board-check (which
// onboards the owner) against a throwaway fake-instance, through
// scripts/e2e.sh, on 3395–3399:
//   HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/widget-sizes.mjs http://127.0.0.1:3396
// SURFACE (solid, glass or outline; default the board's own) sets the tile
// surface, WIDTH (default 1440) the viewport width; pass them with
// E2E_ENV="SURFACE WIDTH".
// The weather tiles read api.open-meteo.com (public; fixed coordinates).
import fs from "node:fs";
import path from "node:path";
import { launch, recorder, sleep, q, CSP_LISTENER } from "./cdp.mjs";

const base = (process.argv[2] ?? "").replace(/\/+$/, "");
const target = new URL(base);
if (!/^339[5-9]$/.test(target.port) || !process.env.HB_PASSWORD || !process.env.OUT) {
  throw new Error("usage: HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/widget-sizes.mjs http://127.0.0.1:3396");
}
const WIDTH = Number(process.env.WIDTH || 1440);
const PW = process.env.HB_PASSWORD, OUT = process.env.OUT, origin = target.origin;
fs.mkdirSync(OUT, { recursive: true });
let checks = 0, failed = 0, boardId;
const check = (ok, message) => { checks++; if (!ok) failed++; console.log(`${ok ? "ok" : "FAIL"} ${message}`); };

const login = async () => {
  const r = await fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ username: "admin", password: PW }) });
  if (!r.ok) throw new Error("API login failed");
  return { cookie: r.headers.get("set-cookie").split(";")[0], csrf: (await r.json()).csrf };
};
const owner = await login();
const api = async (method, route, body) => {
  const r = await fetch(base + "/api/v1" + route, { method, headers: { "Content-Type": "application/json", Origin: origin, Cookie: owner.cookie, "X-RH-CSRF": owner.csrf }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await r.text(); let data; try { data = JSON.parse(text); } catch {}
  if (!r.ok) throw new Error(`${method} ${route}: ${r.status} ${text.slice(0, 200)}`);
  return data;
};

// [section title, provider, widget, options, [w, h] sizes]
const SHEET = [
  ["Since you last looked", "hobnail", "activity", {}, [[3, 2], [4, 3], [6, 4]]],
  ["Needs attention", "hobnail", "attention", {}, [[4, 2], [6, 3], [12, 4]]],
  ["Host overview", "hobnail", "host", {}, [[3, 2], [4, 3], [5, 5], [12, 2], [6, 3]]],
  ["Stack health", "hobnail", "strips", {}, [[4, 2], [6, 3], [12, 4]]],
  ["Memory by container", "hobnail", "memory", {}, [[3, 2], [4, 4], [8, 5]]],
  ["Host charts", "hobnail", "charts", {}, [[6, 3], [12, 4]]],
  ["Top containers", "hobnail", "containers", { sort: "cpu", count: 8 }, [[3, 2], [4, 4], [6, 5]]],
  ["Stacks", "hobnail", "stacks", {}, [[3, 2], [4, 4], [6, 5]]],
  ["Recent events", "hobnail", "events", { count: 12 }, [[3, 2], [4, 4], [8, 5]]],
  ["Log tail", "hobnail", "logs", { lines: 30 }, [[3, 2], [6, 4]]],
  ["History chart", "hobnail", "history", { metric: "cpu", range: "1h" }, [[3, 2], [4, 3], [8, 4]]],
  ["Clock", "clock", "clock", { zones: ["local", "UTC | UTC", "UTC", "Asia/Tokyo", "America/New_York"], calendar: true }, [[2, 2], [3, 5], [12, 2], [6, 4]]],
  ["Weather", "weather", "forecast", { units: "°C", outlook: true }, [[2, 2], [3, 2], [4, 3], [6, 4], [3, 6]]],
];

/** Shelf packing on 12 columns, in order. */
function pack(sizes) {
  let x = 0, y = 0, row = 0;
  return sizes.map(([w, h]) => {
    if (x + w > 12) { x = 0; y += row; row = 0; }
    const r = { x, y, w, h }; x += w; row = Math.max(row, h); return r;
  });
}

const browser = await launch({ scrollbars: true });
const tab = await browser.tab(); const rec = recorder(tab, origin);
try {
  for (const domain of ["Page", "Runtime", "Network", "Log"]) await tab.send(`${domain}.enable`);
  await tab.send("Runtime.addBinding", { name: "__hbCsp" });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: CSP_LISTENER });
  for (const b of await api("GET", "/boards")) if (b.name === "Widget sizes") await api("DELETE", `/boards/${b.id}`);
  await api("PATCH", "/settings", { provider_internet: true });
  boardId = (await api("POST", "/boards", { name: "Widget sizes" })).id;
  let doc = (await api("GET", `/boards/${boardId}`)).document;
  doc.sections = SHEET.map(([title]) => ({ title, position: 0, collapsed: false, items: [] }));
  await api("PUT", `/boards/${boardId}`, doc);
  // Widget-only providers: the server finds their connection; a weather
  // tile's location is its own option.
  for (const [s, [, provider, widget, options, sizes]] of SHEET.entries()) {
    const integration = { kind: provider, name: provider, base_url: "", enabled: true, options: {}, credentials: {} };
    const values = provider === "weather" ? { latitude: "38.72", longitude: "-9.14", ...options } : options;
    for (let n = 0; n < sizes.length; n++) {
      await api("POST", "/providers/install", { integration, board_id: boardId, section: s, add: true, widgets: [{ id: widget, options: values }] });
    }
  }
  doc = (await api("GET", `/boards/${boardId}`)).document;
  doc.sections.forEach((section, s) => { const rects = pack(SHEET[s][4]); section.items.forEach((item, i) => Object.assign(item, rects[i])); });
  if (process.env.SURFACE) doc.appearance = { ...doc.appearance, surface: process.env.SURFACE };
  await api("PUT", `/boards/${boardId}`, doc);

  const split = owner.cookie.indexOf("=");
  await tab.send("Network.setCookie", { name: owner.cookie.slice(0, split), value: owner.cookie.slice(split + 1), url: base, httpOnly: true, sameSite: "Strict", path: "/" });
  await tab.send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height: WIDTH < 700 ? 844 : 900, deviceScaleFactor: 1, mobile: WIDTH < 700 });
  await tab.send("Page.navigate", { url: `${base}/app/boards/${boardId}` });
  check(await tab.until(`document.querySelectorAll('[data-testid="board-tile"]').length === ${SHEET.reduce((n, s) => n + s[4].length, 0)}`, 20000), "every sized tile is on the board");
  if (await tab.ev("!!document.querySelector('.board-tour')")) await tab.ev("[...document.querySelectorAll('.board-tour button')].find((b) => b.textContent.includes('Skip'))?.click()");
  await tab.until(`document.querySelectorAll('.wx').length >= 5 || document.querySelectorAll('[data-kind=widget] .status-pill.status-bad').length > 0`, 20000);
  await sleep(6000); // live samples, trails and history reads arrive

  // Lists fit whole rows and never scroll; nothing but logs and charts scrolls.
  const fits = await tab.ev(`[...document.querySelectorAll('.canvas-item .fit')].map((box) => {
    const b = box.getBoundingClientRect(); const rows = [...box.querySelectorAll('[data-row]')];
    return { view: box.closest('.board-tile').querySelector('h3')?.textContent, ok: rows.every((r) => r.getBoundingClientRect().bottom <= b.bottom + 0.5), n: rows.length };
  })`);
  check(fits.length > 20 && fits.every((f) => f.ok), `every fitted list shows only whole rows (${fits.filter((f) => !f.ok).map((f) => f.view).join(", ") || fits.length + " lists"})`);
  const scrollers = await tab.ev(`[...document.querySelectorAll('.canvas-item .board-tile *')].filter((el) => {
    const s = getComputedStyle(el); return /auto|scroll/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1;
  }).map((el) => el.className.baseVal ?? el.className)`);
  check(scrollers.every((c) => /hw-log|hw-charts/.test(c)), `only the log tail and host charts scroll (${scrollers.join(", ") || "none"})`);
  const cut = await tab.ev(`[...document.querySelectorAll('.canvas-item .board-tile')].filter((tile) => {
    const t = tile.getBoundingClientRect(); const body = tile.querySelector('.widget-content'); if (!body) return false;
    const b = body.getBoundingClientRect(); return b.bottom > t.bottom - 4;
  }).map((tile) => tile.querySelector('h3')?.textContent)`);
  check(cut.length === 0, `no widget body runs past its tile's padding (${cut.join(", ") || "none"})`);
  const host = await tab.ev(`[...document.querySelectorAll('[data-testid="hobnail-host"]')].map((dl) => [...dl.querySelectorAll('.hw-cell')].filter((c) => c.offsetParent).every((c) => {
    const v = c.querySelector('.hw-cell-value'); return v && v.getBoundingClientRect().height > 0 && v.getBoundingClientRect().bottom <= c.getBoundingClientRect().bottom + 0.5;
  }))`);
  check(host.every(Boolean), "every host cell that shows its label shows its value");
  check(await tab.ev(`[...document.querySelectorAll('.clock')].every((c) => c.scrollHeight <= c.clientHeight + 1)`), "no clock overflows its tile");
  check(await tab.ev(`(() => { const clock = document.querySelectorAll('.board-section')[11]; const names = [...clock.querySelectorAll('.clock-place, .clock-zone-name')].map((n) => n.textContent); return clock.querySelector('.clock-zones') !== null && names.filter((n) => n === "UTC").length <= 1 * clock.querySelectorAll('.clock').length; })()`), "a zone saved twice shows once");
  check(await tab.ev(`[...document.querySelectorAll('[data-testid="board-tile"] .status-pill')].every((p) => p.textContent !== "Live" || document.querySelector('[data-testid="live-status"]')?.dataset.state === "live")`), "a tile says Live only while the stream is live");
  const weather = await tab.ev(`document.querySelectorAll('.wx').length`);
  check(weather === 5, `the weather tiles draw the forecast card (${weather} of 5; needs api.open-meteo.com)`);

  const sections = await tab.ev(`[...document.querySelectorAll('.board-section')].map((s) => s.querySelector('h2')?.textContent)`);
  // The app scrolls inside its main pane, so captureBeyondViewport paints
  // what lies outside the pane black (and a resized viewport does not
  // repaint in time): scroll the section through the window and save each
  // visible slice, -a, -b, ... for a section taller than the pane. Clips are
  // in document coordinates, hence the scroll offsets.
  const shoot = async (file, i) => {
    const section = `document.querySelectorAll('.board-section')[${i}]`;
    const scroller = `((el) => { for (let n = el.parentElement; n; n = n.parentElement) { const o = getComputedStyle(n).overflowY; if ((o === "auto" || o === "scroll") && n.scrollHeight > n.clientHeight) return n; } return document.scrollingElement; })(${section})`;
    await tab.ev(`${section}.scrollIntoView({ block: "start" })`); await sleep(500);
    for (let slice = 0; slice < 8; slice++) {
      const box = await tab.ev(`(() => { const r = ${section}.getBoundingClientRect(); const pane = ${scroller}; const p = pane === document.scrollingElement ? { top: 0, bottom: innerHeight } : pane.getBoundingClientRect();
        const top = Math.max(r.top - 8, p.top, 0), bottom = Math.min(r.bottom + 8, p.bottom, innerHeight);
        return { x: Math.max(0, r.left - 8) + scrollX, y: top + scrollY, width: Math.min(r.width + 16, innerWidth), height: Math.max(1, bottom - top), more: r.bottom > bottom + 1, step: Math.max(100, bottom - Math.max(p.top, 0) - 40) }; })()`);
      const r = await tab.send("Page.captureScreenshot", { format: "png", clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 } });
      const name = box.more || slice ? file.replace(/\.png$/, `-${"abcdefgh"[slice]}.png`) : file;
      if (r.result?.data) fs.writeFileSync(path.join(OUT, name), Buffer.from(r.result.data, "base64"));
      if (!box.more) break;
      await tab.ev(`${scroller}.scrollBy(0, ${box.step})`); await sleep(400);
    }
  };
  for (const theme of ["dark", "light"]) {
    await tab.ev(`document.documentElement.dataset.theme = ${q(theme)}`); await sleep(500);
    for (const [i, title] of sections.entries()) {
      if (theme === "light" && !["Host overview", "Weather", "Clock", "Top containers"].includes(title)) continue;
      await shoot(`size-${String(i + 1).padStart(2, "0")}-${title.toLowerCase().replace(/[^a-z]+/g, "-")}-${theme}.png`, i);
    }
  }
  // the log tail scrolled a little: its scrollbar, hovered
  await tab.ev(`document.documentElement.dataset.theme = "dark"; document.querySelector('.hw-log')?.scrollBy(0, 40)`);
  await sleep(300);
  check(rec.csp.length === 0 && rec.exceptions.length === 0, `no CSP violations or exceptions (${rec.csp.length}, ${rec.exceptions.length})`);
} catch (error) { failed++; console.error(error.stack); await tab.shot(path.join(OUT, "sizes-failure.png")); }
finally {
  if (boardId && !process.env.KEEP) await api("DELETE", `/boards/${boardId}`).catch(() => {});
  await tab.close(); browser.quit();
}
console.log(`${checks} checks; ${failed} failures; screenshots: ${OUT}`); process.exitCode = failed ? 1 : 0;
