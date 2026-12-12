import { setupCode } from "./setup-code.mjs";
// Dragging and resizing in the board editor, on a board of 28 tiles (links,
// containers, live widgets) with real mouse events. First how smooth it is:
// for each gesture, made about 60 times a second, the frame times and the time
// Chromium spent in script, style and layout (printed, not judged: headless
// timings depend on the machine). Then what must hold: a starting drag moves
// nothing under the pointer, and move, cancel, resize, transfer, undo and the
// tile controls work. A throwaway fake-instance (3395-3399):
//   HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/drag-check.mjs http://127.0.0.1:3395
//   SURFACE=glass   the board's tile style (solid, glass, outline)
//   THROTTLE=4      slow the CPU down, to see what a slower machine feels
import assert from "node:assert/strict";
import { launch, sleep } from "./cdp.mjs";

const base = (process.argv[2] ?? "").replace(/\/+$/, "");
assert.ok(/^339[5-9]$|^3444$|^5244$/.test(new URL(base).port), "a throwaway instance on 3395-3399");
const password = process.env.HB_PASSWORD, origin = new URL(base).origin;
assert.ok(password, "set HB_PASSWORD");
const surface = process.env.SURFACE || "solid", throttle = Number(process.env.THROTTLE || 1);

const session = await fetch(base + "/api/v1/session").then((r) => r.json());
const signed = await fetch(base + (session.owner_exists ? "/api/login" : "/api/v1/onboarding/owner"), {
  method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ setup_code: setupCode, username: "admin", password }) });
assert.ok(signed.ok, `sign in ${signed.status}`);
const cookie = signed.headers.get("set-cookie").split(";")[0], { csrf } = await signed.json();
const api = async (method, route, body) => {
  const r = await fetch(base + "/api/v1" + route, { method, headers: { "Content-Type": "application/json", Origin: origin, Cookie: cookie, "X-RH-CSRF": csrf }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await r.text();
  assert.ok(r.ok, `${method} ${route}: ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
};

for (const b of await api("GET", "/boards")) if (b.name === "Drag") await api("DELETE", `/boards/${b.id}`);
const id = (await api("POST", "/boards", { name: "Drag" })).id;
const running = (await api("GET", "/containers")).groups.flatMap((g) => g.containers).filter((c) => c.state === "running");
const doc = (await api("GET", `/boards/${id}`)).document;
const link = (n) => ({ x: (n % 4) * 3, y: Math.floor(n / 4), w: 3, h: 1, payload: { kind: "link", title: `App ${n}`, url: `http://192.0.2.10:${8000 + n}/`, icon: null } });
const container = (n) => ({ x: (n % 4) * 3, y: Math.floor(n / 4) * 2, w: 3, h: 2, payload: { kind: "container", target: { by: "compose", project: running[n].stack, service: running[n].name } } });
doc.sections = [
  { title: "Widgets", position: 0, collapsed: false, items: [] },
  { title: "Apps", position: 1, collapsed: false, items: Array.from({ length: 8 }, (_, n) => link(n)) },
  { title: "Containers", position: 2, collapsed: false, items: Array.from({ length: 8 }, (_, n) => container(n)) },
];
await api("PUT", `/boards/${id}`, { ...doc, appearance: { background: "none", density: "comfortable", surface } });
const WIDGETS = [["host", {}], ["attention", {}], ["strips", {}], ["memory", {}], ["containers", { sort: "cpu", count: 8 }], ["charts", {}], ["history", { metric: "cpu", range: "24h" }], ["stacks", {}], ["events", { count: 12 }], ["logs", { lines: 30 }], ["activity", {}], ["containers", { sort: "memory", count: 8 }]];
for (const [widget, options] of WIDGETS) await api("POST", "/providers/install", { integration: { kind: "hobnail", name: "hobnail", base_url: "", enabled: true, options: {}, credentials: {} }, board_id: id, section: 0, add: true, widgets: [{ id: widget, options }] });
const filled = (await api("GET", `/boards/${id}`)).document;
filled.sections[0].items.forEach((item, i) => Object.assign(item, { x: (i % 3) * 4, y: Math.floor(i / 3) * 3, w: 4, h: 3 }));
await api("PUT", `/boards/${id}`, filled);
const tiles = filled.sections.reduce((n, s) => n + s.items.length, 0);

const browser = await launch({ width: 1440, height: 900 });
try {
  const tab = await browser.tab();
  for (const d of ["Page", "Runtime", "Network", "Performance"]) await tab.send(d + ".enable");
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: "localStorage.setItem('rh-theme','dark');localStorage.setItem('rh-tour-done','1');" });
  const eq = cookie.indexOf("=");
  await tab.send("Network.setCookie", { name: cookie.slice(0, eq), value: cookie.slice(eq + 1), url: base, httpOnly: true, sameSite: "Strict", path: "/" });
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await tab.send("Page.navigate", { url: `${base}/app/boards/${id}` });
  assert.ok(await tab.until(`document.querySelectorAll('[data-testid="board-tile"]').length === ${tiles}`, 20000), "the board draws every tile");
  await sleep(5000);
  await tab.ev(`document.querySelector('[data-testid="board-edit"]').click()`);
  assert.ok(await tab.until(`document.querySelectorAll('.canvas-item.editable').length === ${tiles}`, 10000), "the editor draws every tile");
  await sleep(3000);
  if (throttle > 1) await tab.send("Emulation.setCPUThrottlingRate", { rate: throttle });

  const metrics = async () => Object.fromEntries((await tab.send("Performance.getMetrics")).result.metrics.map((m) => [m.name, m.value]));
  const mouse = (type, x, y, buttons) => tab.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1, pointerType: "mouse" });
  const startFrames = () => tab.ev(`(() => { const f = window.__f = { times: [], on: true }; let last = performance.now(); const tick = (now) => { if (!f.on) return; f.times.push(now - last); last = now; requestAnimationFrame(tick); }; requestAnimationFrame(tick); })()`);
  const stopFrames = () => tab.ev(`(() => { window.__f.on = false; return window.__f.times.slice(1); })()`);

  const centre = (selector) => tab.ev(`(() => { const e = document.querySelector('${selector}'); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  async function gesture(name, selector, path, steps = 120) {
    const [x0, y0] = await centre(selector);
    await sleep(800);
    const before = await metrics();
    await startFrames();
    await mouse("mouseMoved", x0, y0, 0);
    await mouse("mousePressed", x0, y0, 1);
    const t0 = Date.now();
    for (let i = 1; i <= steps; i++) {
      const [dx, dy] = path(i / steps);
      await mouse("mouseMoved", x0 + dx, y0 + dy, 1);
      const wait = t0 + i * 16 - Date.now();
      if (wait > 0) await sleep(wait);
    }
    const seconds = (Date.now() - t0) / 1000;
    const times = await stopFrames();
    const after = await metrics();
    // Escape puts the tile back, so every gesture starts from the same board.
    await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await mouse("mouseReleased", x0, y0, 0);
    await sleep(900);
    const sorted = times.toSorted((a, b) => a - b);
    const at = (q) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0);
    const ms = (key) => Math.round((after[key] - before[key]) * 1000);
    console.log(`${name.padEnd(22)} ${(times.length / seconds).toFixed(0).padStart(3)} fps  frame p50 ${at(0.5)} p95 ${at(0.95)} max ${at(1)} ms  slow(>25ms) ${times.filter((t) => t > 25).length}/${times.length}  busy ${ms("TaskDuration")} ms: script ${ms("ScriptDuration")} style ${ms("RecalcStyleDuration")} layout ${ms("LayoutDuration")}  (${steps} moves in ${seconds.toFixed(1)} s)`);
  }

  console.log(`${tiles} tiles, surface ${surface}, CPU throttle ${throttle}x`);
  // The baseline: the editor left alone while live samples arrive.
  {
    const before = await metrics();
    await startFrames(); await sleep(6000);
    const times = await stopFrames(), after = await metrics();
    const ms = (key) => Math.round((after[key] - before[key]) * 1000);
    console.log(`${"left alone".padEnd(22)} ${(times.length / 6).toFixed(0).padStart(3)} fps  slow(>25ms) ${times.filter((t) => t > 25).length}/${times.length}  busy ${ms("TaskDuration")} ms in 6 s: script ${ms("ScriptDuration")} style ${ms("RecalcStyleDuration")} layout ${ms("LayoutDuration")}`);
    console.log(`  running animations: ${await tab.ev(`JSON.stringify(Object.entries(document.getAnimations().filter((a) => a.playState === "running").reduce((n, a) => { const k = (a.animationName || a.transitionProperty || "script") + " " + String(a.effect?.target?.className?.baseVal ?? a.effect?.target?.className ?? "").split(" ")[0]; n[k] = (n[k] || 0) + 1; return n; }, {})))`)}`);
  }
  const swing = (ax, ay) => (t) => [Math.sin(t * Math.PI * 2) * ax, Math.sin(t * Math.PI) * ay];
  await gesture("move a widget", '.canvas-item[data-section="0"][data-item="0"] .drag-handle', swing(700, 300));
  await gesture("move a link", '.canvas-item[data-section="1"][data-item="0"] .drag-handle', swing(600, 120));
  // Within one cell: the layout does not change, only the tile in hand.
  await gesture("hold and wiggle", '.canvas-item[data-section="0"][data-item="1"] .drag-handle', (t) => [8 + Math.sin(t * Math.PI * 12) * 8, 6]);
  await gesture("resize a widget", '.canvas-item[data-section="0"][data-item="0"] .resize-handle', swing(400, 200));

  // ---- what must hold, whatever the speed ----
  if (throttle > 1) await tab.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  const middle = (sel) => tab.ev(`(() => { const e = document.querySelector('${sel}'); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  const cell = (title) => `(() => { const it = [...document.querySelectorAll('.canvas-item.editable')].find((i) => i.querySelector('.drag-handle').getAttribute('aria-label') === 'Move ${title}'); const st = it.style; return { s: +it.dataset.section, x: +st.getPropertyValue('--x'), y: +st.getPropertyValue('--y'), w: +st.getPropertyValue('--w'), h: +st.getPropertyValue('--h'), transform: st.transform, moving: it.hasAttribute('data-moving'), left: Math.round(it.getBoundingClientRect().left), top: Math.round(it.getBoundingClientRect().top - it.offsetParent.getBoundingClientRect().top) }; })()`;
  const scrollTo = (sel) => tab.ev(`document.querySelector('${sel}').scrollIntoView({ block: "center" })`);
  const leftovers = () => tab.ev(`({ transforms: [...document.querySelectorAll('.canvas-item')].filter((e) => e.style.transform).length, moving: document.querySelectorAll('[data-moving],[data-resizing],.canvas-placeholder').length, dragging: !!document.querySelector('[data-dragging]') })`);
  const clean = { transforms: 0, moving: 0, dragging: false };
  const drag = async (sel, dx, dy, end = "drop", during) => {
    const [x0, y0] = await middle(sel);
    await mouse("mouseMoved", x0, y0, 0); await mouse("mousePressed", x0, y0, 1);
    for (let i = 1; i <= 20; i++) { await mouse("mouseMoved", x0 + dx * i / 20, y0 + dy * i / 20, 1); await sleep(20); }
    await sleep(250);
    if (during) await during();
    if (end === "escape") await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await mouse("mouseReleased", x0 + dx, y0 + dy, 0);
    await sleep(1000);
  };
  let failed = 0;
  const check = (ok, message, detail = "") => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${message} ${detail}`); };
  const handle = (s, i) => `.canvas-item[data-section="${s}"][data-item="${i}"] .drag-handle`;
  // How far a section further down moves when a drag merely starts above it.
  { await scrollTo(handle(2, 0)); const top = () => tab.ev(`Math.round(document.querySelector('[data-canvas="2"]').getBoundingClientRect().top + scrollY)`); const t0 = await top(); let during; await drag(handle(2, 0), 6, 4, "escape", async () => { during = await top(); }); check(during === t0, "starting a drag does not move the page under the pointer", `section moved ${during - t0}px`); }
  const col = await tab.ev(`(() => { const c = document.querySelector('[data-canvas="1"]'); return (c.getBoundingClientRect().width + 14) / 12; })()`);

  await scrollTo(handle(1, 0));
  const a0 = await tab.ev(cell("App 0"));
  await drag(handle(1, 0), col * 6, 0, "drop", async () => {
    const mid = await tab.ev(cell("App 0"));
    check(mid.moving && Math.abs(mid.left - a0.left - col * 6) < 40, "the held tile follows the pointer", JSON.stringify([a0.left, mid.left, mid.transform]));
    check(await tab.ev(`!!document.querySelector('.canvas-placeholder')`), "a placeholder shows where it will land");
  });
  const a1 = await tab.ev(cell("App 0"));
  check(a1.x === 6, "dropped six columns right", JSON.stringify(a1));
  check(JSON.stringify(await leftovers()) === JSON.stringify(clean), "nothing of the drag is left", JSON.stringify(await leftovers()));

  await tab.ev(`document.querySelector('[aria-label^="Undo"]')?.click()`); await sleep(800);
  check((await tab.ev(cell("App 0"))).x === a0.x, "undo puts it back", JSON.stringify(await tab.ev(cell("App 0"))));

  await scrollTo(handle(1, 0)); await sleep(900);
  const b0 = await tab.ev(cell("App 1"));
  await drag(handle(1, 1), col * 5, 90, "escape");
  const b1 = await tab.ev(cell("App 1"));
  check(b1.x === b0.x && b1.y === b0.y && Math.abs(b1.left - b0.left) < 2 && Math.abs(b1.top - b0.top) < 2, "Escape returns the tile to where it was", JSON.stringify([b0, b1]));
  check(JSON.stringify(await leftovers()) === JSON.stringify(clean), "nothing left after Escape", JSON.stringify(await leftovers()));

  // within one cell, then back: no layout change, and the tile settles home
  await drag(handle(1, 1), 10, 6);
  const b2 = await tab.ev(cell("App 1"));
  check(b2.x === b0.x && b2.y === b0.y && Math.abs(b2.left - b0.left) < 2 && !b2.transform, "a small drag that stays in its cell settles back", JSON.stringify(b2));

  await scrollTo('.canvas-item[data-section="1"][data-item="2"] .resize-handle');
  const r0 = await tab.ev(cell("App 2"));
  await drag('.canvas-item[data-section="1"][data-item="2"] .resize-handle', col * 2, 94, "drop", async () => {
    check(await tab.ev(`!!document.querySelector('.size-badge')`), "the size badge shows while resizing");
  });
  const r1 = await tab.ev(cell("App 2"));
  check(r1.w === r0.w + 2 && r1.h === r0.h + 1, "resized by two columns and one row", JSON.stringify([r0, r1]));
  check(JSON.stringify(await leftovers()) === JSON.stringify(clean), "nothing left after resize", JSON.stringify(await leftovers()));

  // into another section
  await scrollTo(handle(1, 0)); await sleep(900);
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1500, deviceScaleFactor: 1, mobile: false }); await sleep(600); await scrollTo(handle(1, 0)); await sleep(900);
  const [hx, hy] = await middle(handle(1, 0));
  const target = await tab.ev(`(() => { const r = document.querySelector('[data-canvas="2"]').getBoundingClientRect(); return [r.left + 80, r.top + 40]; })()`);
  if (hy > 0) {
    const count = () => tab.ev(`[1,2].map((s) => document.querySelectorAll('.canvas-item[data-section="' + s + '"]').length)`);
    const before = await count();
    await drag(handle(1, 0), target[0] - hx, target[1] - hy);
    const after = await count();
    check(after[0] === before[0] - 1 && after[1] === before[1] + 1, "dragged into another section", JSON.stringify([before, after]));
    check(JSON.stringify(await leftovers()) === JSON.stringify(clean), "nothing left after the transfer", JSON.stringify(await leftovers()));
  } else check(false, "the source tile is on screen for the transfer", String(hy));

  // the memoised tiles still act on the latest board
  await tab.ev(`document.querySelector('[aria-label="Customize App 4"]').click()`); await sleep(500);
  check(await tab.ev(`document.querySelector('[aria-label="Customize App 4"]').getAttribute('aria-pressed') === 'true'`), "Customize opens its panel");
  await tab.ev(`document.querySelector('[aria-label="Remove App 4"]').click()`); await sleep(1000);
  check(await tab.ev(`!document.querySelector('[aria-label="Move App 4"]')`), "Remove removes the tile");
  const k0 = await tab.ev(cell("App 5"));
  await tab.ev(`document.querySelector('[aria-label="Move App 5"]').focus()`);
  await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 }); await sleep(600);
  const k1 = await tab.ev(cell("App 5"));
  check(k1.x !== k0.x || k1.y !== k0.y, "arrow keys still move a tile after other edits", JSON.stringify([k0, k1]));
  console.log(failed ? `${failed} FAILED` : "all drag checks passed");
  process.exitCode = failed ? 1 : 0;
} finally {
  browser.quit();
}
