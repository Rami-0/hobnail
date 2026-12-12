// Failure recovery, static skeletons and board touch targets on a throwaway instance.
import fs from "node:fs";
import path from "node:path";
import { launch, input, sleep, q } from "./cdp.mjs";
const base = (process.argv[2] ?? "").replace(/\/+$/, ""), url = new URL(base);
if (!/^339[5-9]$|^3444$|^5244$/.test(url.port) || !process.env.HB_PASSWORD || !process.env.OUT) throw new Error("Use a throwaway fixture instance with HB_PASSWORD and OUT");
const browser = await launch(), tab = await browser.tab(), inp = input(tab), out = process.env.OUT;
fs.mkdirSync(out, { recursive: true });
const check = (ok, label) => { console.log(`${ok ? "ok" : "FAIL"} ${label}`); if (!ok) throw new Error(label); };
const wait = async (expr, label) => check(await tab.until(expr, 20000), label);
const login = await fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", Origin: url.origin }, body: JSON.stringify({ username: "admin", password: process.env.HB_PASSWORD }) });
if (!login.ok) throw new Error("Onboard the fixture with board-check first");
const cookie = login.headers.get("set-cookie").split(";")[0], csrf = (await login.json()).csrf;
const headers = { "Content-Type": "application/json", Origin: url.origin, Cookie: cookie, "X-RH-CSRF": csrf };
const api = async (method, route, body) => {
  const result = await fetch(base + "/api/v1" + route, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!result.ok) throw new Error(`${method} ${route}: ${result.status}`);
  return result.json();
};
const created = await api("POST", "/boards", { name: "Polish fixture" }), board = created.id;
const initial = await api("GET", `/boards/${board}`);
await api("PUT", `/boards/${board}`, { ...initial.document, sections: [{ title: "Fixtures", position: 0, collapsed: false, items: [] }] });
await api("POST", "/providers/install", { integration: { kind: "hobnail", name: "Hobnail", base_url: "", enabled: true }, board_id: board, section: 0, add: true, widgets: [{ id: "pulse" }, { id: "attention" }, { id: "host" }] });
let installed;
const paused = new Set();
try {
  // A real failing service, kept separate from the config-file fixture widget.
  installed = await api("POST", "/providers/install", { integration: { name: "Failure fixture", kind: "http", base_url: "http://127.0.0.1:8081/fixture/m2/reading", enabled: true }, board_id: board, section: 0, add: true, widgets: [{ id: "json", options: { paths: ["reading"] } }] });
  await api("POST", "/providers/install", { integration: { kind: "feed", name: "Feed fixture", base_url: "", enabled: true }, board_id: board, section: 0, add: true, widgets: [{ id: "items", options: { url: "http://127.0.0.1:8081/fixture/m2/reading" } }] });
  await tab.send("Page.enable"); await tab.send("Runtime.enable"); await tab.send("Network.enable");
  await tab.send("Network.setCookie", { name: cookie.split("=")[0], value: cookie.slice(cookie.indexOf("=") + 1), url: base });
  // Pause the overview's real response to inspect its loading shapes.
  tab.on("Fetch.requestPaused", ({ requestId }) => { paused.add(requestId); });
  await tab.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/v1/overview*", requestStage: "Response" }] });
  await tab.send("Page.navigate", { url: `${base}/app/boards/${board}` });
  await wait('!!document.querySelector("[data-testid=widget-loading]")', "a slow overview draws widget skeletons");
  check(await tab.ev('[...document.querySelectorAll(".widget-skeleton, .widget-skeleton *")].every(el => getComputedStyle(el).animationName === "none")'), "loading skeletons have no animation");
  await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  check(await tab.ev('[...document.querySelectorAll(".widget-skeleton, .widget-skeleton *")].every(el => getComputedStyle(el).animationName === "none")'), "reduced motion keeps skeletons static");
  await tab.shot(path.join(out, "loading-skeletons.png"));
  for (const requestId of paused) await tab.send("Fetch.continueRequest", { requestId });
  await tab.send("Fetch.disable");
  await wait('!!document.querySelector("[data-testid=widget-recovery]")', "failed tile offers recovery");
  await wait(`[...document.querySelectorAll('[data-testid=widget-recovery] a')].some(el => el.getAttribute('href') === ${q(`/app/settings/integrations#connection-${installed.id}`)})`, "failed provider tile resolves its connection link");
  const tile = await tab.ev(`(() => { const link = [...document.querySelectorAll('[data-testid=widget-recovery] a')].find(el => el.getAttribute('href') === ${q(`/app/settings/integrations#connection-${installed.id}`)}); return link?.closest('.board-tile')?.parentElement?.dataset.boardItem; })()`);
  check(!!tile, "failed provider tile links to its own connection");
  const sel = `[data-board-item="${tile}"]`;
  check(await tab.ev(`document.querySelector(${q(sel)})?.textContent.includes('Last attempt') && document.querySelector(${q(sel)})?.textContent.includes('Error') && !document.querySelector(${q(sel)})?.textContent.includes('Updated just now')`), "error status and last attempt replace a successful-update claim");
  const response = new Promise(resolve => tab.on("Network.responseReceived", ({ response }) => { if (response.url.endsWith('/api/v1/providers/refresh')) resolve(response.status); }));
  await inp.click(`${sel} [data-testid=widget-recovery] button`);
  const retryStatus = await Promise.race([response, sleep(20000).then(() => 0)]);
  check(retryStatus === 202 || retryStatus === 429, "Retry reaches the guarded refresh endpoint");
  if (retryStatus === 429) await wait(`!!document.querySelector(${q(sel + ' [data-testid=widget-recovery] [role=status]')})`, "Retry reports the server's refresh limit");
  await wait('!!document.querySelector(".board-tile[data-feed][data-error]")', "local feed fixture fails before its first good body");
  await inp.click('[data-testid=board-add-widget]');
  await wait(`[...document.querySelectorAll('.widget-preview')].some(card => card.querySelector('[data-widget="feed:items"]') && card.querySelector('.badge')?.textContent === 'On this board')`, "failed local widget is marked on the board in the picker");
  await inp.key('Escape');
  await wait('!document.querySelector("[data-testid=board-picker]")', "picker closes without entering the editor");
  for (const width of [1440, 390]) {
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width === 390 });
    await tab.ev(`document.querySelector(${q(sel)}).scrollIntoView({ block: 'center' })`);
    await tab.shot(path.join(out, `error-${width}.png`));
    await inp.click('[data-testid=board-edit]');
    await wait('!!document.querySelector("[data-testid=board-editor]")', `${width}: editor ready`);
    if (width === 390) check(await tab.ev(`[...document.querySelectorAll('.tile-tools button, .drag-handle')].filter(el => !el.disabled && getComputedStyle(el).display !== 'none').every(el => { const r = el.getBoundingClientRect(); return r.width >= 44 && r.height >= 44; })`), "phone tile controls are at least 44 px");
    await inp.click('[data-testid=tile-customize]');
    await wait('!!document.querySelector("[data-testid=board-item-editor]")', `${width}: Customize ready`);
    if (width === 390) check(await tab.ev(`[...document.querySelectorAll('[data-testid=board-item-editor] button')].filter(el => !el.disabled).every(el => { const r = el.getBoundingClientRect(); return !r.width || r.width >= 44 && r.height >= 44; })`), "phone Customize buttons are at least 44 px");
    await inp.key('Escape');
    await wait('!document.querySelector("[data-testid=board-item-editor]")', "Customize closes");
    await inp.click('[data-testid=board-cancel]');
    await wait('!!document.querySelector("[data-testid=board]")', "unchanged editor closes");
  }
  await inp.click(`${sel} [data-testid=widget-recovery] a`);
  await wait(`!!document.getElementById(${q(`connection-${installed.id}`)})`, "connection link reaches the saved connection");
  check(await tab.ev(`(() => { const r = document.getElementById(${q(`connection-${installed.id}`)}).getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; })()`), "the linked connection scrolls into view");
} finally {
  for (const requestId of paused) await tab.send("Fetch.continueRequest", { requestId }).catch(() => {});
  await tab.send("Fetch.disable").catch(() => {});
  await tab.close(); browser.quit();
  await api("DELETE", `/boards/${board}`).catch(() => {});
  if (installed) await api("DELETE", `/integrations/${installed.id}`).catch(() => {});
}
