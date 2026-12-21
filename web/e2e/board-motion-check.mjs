// Boards in motion (docs/design/redesign/GOAL.md, stage 2), in real time
// (no virtual time): a throwaway instance in headless Chromium, each motion
// sampled frame by frame.
//   - The Home board's headline and ribbon: one tab stop, arrows move along
//     the cells, a cell and a name open the container's peek.
//   - Expand, peek and Add widget slide in from the right. Escape returns
//     focus and the leaving copy slides out before it leaves the document.
//   - Edit mode: a pointer drag reorders and the others glide to make room
//     (transforms, frame by frame); Remove shrinks the tile away and Undo
//     brings it back; a section folds smoothly.
//   - Still: with the Off setting and with prefers-reduced-motion the same
//     changes land at once and no copy is left behind.
//   - Screenshots of the expanded tile, the peek, the picker and edit mode go to OUT.
//   HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/board-motion-check.mjs http://127.0.0.1:3395
// Needs the Home board of the guided setup (run board-check first on a
// fresh instance). Exits 1 on a failed step. Refuses anything but 3395-3399.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { input, launch, q, sleep } from "./cdp.mjs";

const base = new URL(process.argv[2] ?? "");
assert.ok(/^339[5-9]$/.test(base.port), "a throwaway instance on 3395-3399");
const password = process.env.HB_PASSWORD;
const out = process.env.OUT;
assert.ok(password && out, "set HB_PASSWORD and OUT");
fs.mkdirSync(out, { recursive: true });

async function call(route, method = "GET", body, s) {
  const r = await fetch(new URL(route, base), { method, headers: { Origin: base.origin, "Content-Type": "application/json", ...(s ? { Cookie: s.cookie, "X-RH-CSRF": s.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, cookie: r.headers.get("set-cookie")?.split(";")[0] };
}
let login = await call("/api/login", "POST", { username: "admin", password });
for (let i = 0; login.status === 429 && i < 3; i++) { await sleep(2000); login = await call("/api/login", "POST", { username: "admin", password }); }
assert.ok(login.status < 300, `sign in: ${login.status}`);
const owner = { cookie: login.cookie, csrf: login.data.csrf };
const homeBoard = (await call("/api/v1/bootstrap", "GET", undefined, owner)).data.home_board;
assert.ok(homeBoard, "a Home board (run board-check first)");
const HOME = `/app/boards/${homeBoard}`;

// A board to edit: six links in two sections.
const boards = (await call("/api/v1/boards", "GET", undefined, owner)).data;
let motion = boards.find((b) => b.name === "Motion");
if (!motion) motion = (await call("/api/v1/boards", "POST", { name: "Motion" }, owner)).data;
const link = (x, y, w, n) => ({ x, y, w, h: 2, payload: { kind: "link", url: `https://example.com/${n}`, title: `Link ${n}` } });
const current = (await call(`/api/v1/boards/${motion.id}`, "GET", undefined, owner)).data.document;
const put = await call(`/api/v1/boards/${motion.id}`, "PUT", { version: current.version, sections: [
  { title: "First", position: 0, items: [link(0, 0, 4, 1), link(4, 0, 4, 2), link(8, 0, 4, 3), link(0, 2, 6, 4)] },
  { title: "Second", position: 1, items: [link(0, 0, 6, 5), link(6, 0, 6, 6)] },
] }, owner);
assert.ok(put.status < 300, `motion board: ${put.status}`);
const MOTION = `/app/boards/${motion.id}`;

const browser = await launch();
const failures = [];
const step = async (name, fn) => {
  try { await fn(); console.log("ok  ", name); } catch (e) { failures.push(`${name}: ${e.message}`); console.log("FAIL", name, "-", e.message); }
};

async function open({ width = 1440, height = 900, scheme = "dark", reduce = false, motionSetting = "lively" } = {}) {
  const tab = await browser.tab();
  const inp = input(tab);
  for (const d of ["Page", "Network", "Runtime"]) await tab.send(d + ".enable");
  const eq = owner.cookie.indexOf("=");
  await tab.send("Network.setCookie", { name: owner.cookie.slice(0, eq), value: owner.cookie.slice(eq + 1), url: base.origin, httpOnly: true, sameSite: "Strict", path: "/" });
  await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 700 });
  await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: reduce ? "reduce" : "no-preference" }] });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: `try { localStorage.setItem("rh-motion", ${q(motionSetting)}); localStorage.setItem("rh-tour-done", "1"); } catch {}` });
  const go = async (route, ready = "#root[data-ready='1']") => {
    await tab.send("Page.navigate", { url: new URL(route, base).href });
    assert.ok(await tab.until(`location.pathname === ${q(route.split("?")[0])} && !!document.querySelector(${q(ready)})`, 15000), `load ${route}`);
    await tab.ev("document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 300)))");
  };
  return { tab, inp, go };
}

// Run `act`, then read `probe` every frame for `ms`; also the longest running animation seen.
const sample = (tab, act, probe, ms = 900) => tab.ev(`(async () => {
  const read = () => { try { return (${probe}); } catch (e) { return "error " + e.message; } };
  const longest = () => Math.max(0, ...document.getAnimations({ subtree: true }).filter((a) => a.playState === "running" && a.effect?.getTiming?.().iterations !== Infinity).map((a) => Number(a.effect?.getComputedTiming?.().duration) || 0));
  const seen = [read()];
  let dur = 0;
  const t0 = performance.now();
  ${act};
  dur = Math.max(dur, longest());
  while (performance.now() - t0 < ${ms}) { await new Promise((r) => requestAnimationFrame(r)); seen.push(read()); dur = Math.max(dur, longest()); }
  await new Promise((r) => setTimeout(r, 500));
  return { frames: seen.length, distinct: new Set(seen.map(String)).size, first: seen[0], last: read(), seen, dur: Math.round(dur) };
})()`, ms + 10000);
const moved = (r, what, min = 4) => {
  console.log(`      ${what}: ${r.frames} frames, ${r.distinct} distinct, longest animation ${r.dur} ms`);
  assert.ok(r.distinct >= min || (r.distinct >= 2 && r.dur >= 200), `${what}: ${r.distinct} distinct values in ${r.frames} frames, longest ${r.dur} ms (${JSON.stringify(r.seen.slice(0, 10))}…)`);
};
const jumped = (r, what) => assert.ok(r.distinct <= 2 && r.dur === 0, `${what}: moved through ${r.distinct} values, animation ${r.dur} ms, while still (${JSON.stringify(r.seen.slice(0, 8))})`);
const ghosts = `document.querySelectorAll('[data-leaving]').length`;
const noGhosts = async (tab) => assert.ok(await tab.until(`${ghosts} === 0`, 2500), "nothing left in the document after the way out");
// The transform of the open (or leaving) layer, rounded.
const layer = (sel) => `(() => { const e = document.querySelector('${sel}[data-leaving]') ?? document.querySelector('${sel}[data-open]'); if (!e) return "none"; const m = new DOMMatrix(getComputedStyle(e).transform); return [m.a, m.d, m.e, m.f].map((n) => Math.round(n * 100) / 100).join(",") + "|" + Math.round(Number(getComputedStyle(e).opacity) * 100); })()`;
async function checkDrawer(tab, id) {
  const fits = await tab.ev(`(() => {
    const d = document.querySelector('[data-testid="${id}"][data-open]');
    const r = d.getBoundingClientRect(), body = d.querySelector('.dlg-b');
    return Math.abs(innerWidth - r.right - 10) < 2 && Math.abs(r.top - 10) < 2
      && Math.abs(innerHeight - r.bottom - 10) < 2 && r.width < innerWidth * 0.6
      && body.scrollWidth <= body.clientWidth + 1;
  })()`);
  assert.ok(fits, id + " fits in the inset right drawer");
}
const ESC = `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`;
const shot = async (tab, name) => { await sleep(200); await tab.shot(path.join(out, `${name}.png`)); };

try {
  // ---- lively: everything that opens also closes the way it came ----
  {
    const { tab, inp, go } = await open();
    await go(HOME, "[data-testid=pulse]");
    await step("Home: the headline names what needs you and the ribbon is one tab stop", async () => {
      assert.ok(await tab.until(`document.querySelectorAll('.rb .rb-c').length > 0`), "ribbon cells");
      const text = await tab.ev(`document.querySelector('[data-testid=headline]').textContent`);
      assert.match(text, /need|fine|running|Docker|containers/, `headline: ${text}`);
      assert.ok(await tab.ev(`document.querySelectorAll('.rb[tabindex="0"]').length === 1 && !document.querySelector('.rb [tabindex], .rb a, .rb button')`), "one tab stop");
      await tab.ev(`document.querySelector('.rb').focus()`);
      const active = `document.getElementById(document.querySelector('.rb').getAttribute('aria-activedescendant'))`;
      await inp.key("ArrowRight");
      assert.ok(await tab.until(`${active} === document.querySelectorAll('.rb .rb-c')[1]`), "ArrowRight moves to the next cell");
      await inp.key("End");
      assert.ok(await tab.until(`${active} === [...document.querySelectorAll('.rb .rb-c')].at(-1)`), "End moves to the last cell");
      assert.ok(await tab.ev(`document.querySelectorAll('.rb .rb-c').length <= Math.floor((document.querySelector('.rb').clientWidth + 3) / 15)`), "never more cells than fit");
      assert.ok(await tab.ev(`document.documentElement.scrollWidth <= innerWidth`), "no sideways scroll");
    });
    await shot(tab, "home-1440-dark");

    await step("expand: the tile opens in a side drawer and slides back out", async () => {
      await tab.ev(`document.querySelector('.board-tile:has([data-view="host"])').scrollIntoView({ block: "center" })`); await sleep(300);
      await tab.ev(`document.querySelector('.board-tile:has([data-view="host"]) .tile-expand').focus()`);
      const opening = await sample(tab, `document.querySelector('.board-tile:has([data-view="host"]) .tile-expand').click()`, layer(".dlg.tile-focus"));
      moved(opening, "expand opens");
      await checkDrawer(tab, "tile-focus");
      assert.ok(await tab.ev(`!!document.querySelector('.dlg.tile-focus[data-open] .hobnail-widget[data-view="host"]')`), "the expanded view draws the real widget");
      await shot(tab, "expanded-1440-dark");
      const closing = await sample(tab, ESC, layer(".dlg.tile-focus"));
      moved(closing, "expand closes", 3);
      await noGhosts(tab);
      assert.ok(await tab.until(`document.activeElement?.classList.contains('tile-expand')`), "focus returns to the expand control");
      assert.ok(await tab.ev(`!document.querySelector('.dlg.tile-focus')`), "nothing of the expanded view is left");
    });

    await step("peek: a ribbon cell slides the side sheet in, Escape slides it out", async () => {
      await tab.ev(`scrollTo(0, 0)`); await sleep(200);
      await tab.ev(`document.querySelector('.rb').focus()`);
      const opening = await sample(tab, `document.querySelector('.rb .rb-c[data-name]').click()`, layer(".dlg.container-peek"));
      moved(opening, "peek opens");
      await checkDrawer(tab, "peek");
      assert.ok(await tab.ev(`!!document.querySelector('.dlg.container-peek[data-open] .peek-facts') && !!document.querySelector('[data-testid=peek-open]')`), "the peek shows facts and Open full page");
      await shot(tab, "peek-1440-dark");
      const closing = await sample(tab, ESC, layer(".dlg.container-peek"));
      moved(closing, "peek closes", 3);
      await noGhosts(tab);
      assert.ok(await tab.until(`document.activeElement?.classList.contains('rb')`), "focus returns to the ribbon");
    });

    await step("Add widget slides in from the right and back", async () => {
      const opening = await sample(tab, `document.querySelector('[data-testid=board-add-widget]').click()`, layer(".dlg.wide"), 1400);
      moved(opening, "picker opens");
      await checkDrawer(tab, "board-picker");
      assert.ok(await tab.until(`document.querySelectorAll('[data-testid="hobnail-widgets"] .widget-preview').length >= 5`), "preview cards");
      // R-07: one addition does not mount the editor's canvas under the opening picker.
      assert.ok(await tab.ev(`!document.querySelector('.editor-section') && !!document.querySelector('[data-testid=board] .board-tile')`), "the read board stays under the picker");
      await sleep(1200);
      await shot(tab, "picker-1440-dark");
      // R-05: a scrolled layer leaves as it was, not back at its top.
      const scrolled = await tab.ev(`(() => { const b = document.querySelector('.dlg.wide[data-open] .dlg-b'); b.scrollTop = 400; return Math.round(b.scrollTop); })()`);
      assert.ok(scrolled > 100, `the picker scrolls (${scrolled})`);
      const closing = await sample(tab, ESC, `(${layer(".dlg.wide")}) + "|" + Math.round(document.querySelector('.dlg.wide[data-leaving] .dlg-b')?.scrollTop ?? -1)`);
      moved(closing, "picker closes", 3);
      const kept = closing.seen.map((v) => String(v).split("|")[2]).filter((x) => x !== undefined && x !== "-1");
      assert.ok(kept.length > 0 && kept.every((x) => Math.abs(Number(x) - scrolled) <= 2), `the leaving picker keeps its scroll (${scrolled}): ${JSON.stringify(kept.slice(0, 8))}`);
      await noGhosts(tab);
      assert.ok(await tab.until(`!!document.querySelector('[data-testid=board-edit]') && !document.querySelector('[data-testid=board-editor]')`), "back on the read page");
    });

    await step("expand: only tiles with more to show; Needs attention expanded lists every problem (R-06)", async () => {
      assert.ok(await tab.ev(`!!document.querySelector('.board-tile:has([data-view="activity"])')`), "Since you last looked is on Home");
      assert.ok(await tab.ev(`!document.querySelector('.board-tile:has([data-view="activity"]) .tile-expand')`), "Since you last looked (three counts) has no larger view");
      const problems = await tab.ev(`Number(document.querySelector('[data-testid=hobnail-attention] .hw-counts li:nth-child(3) .tick').textContent)`);
      assert.ok(problems > 8, `the fixture has more problems than the overview's eight rows (${problems})`);
      await tab.ev(`document.querySelector('.board-tile:has([data-view="attention"]) .tile-expand').click()`);
      assert.ok(await tab.until(`!!document.querySelector('.dlg.tile-focus[data-open] [data-testid=hobnail-attention] .hw-attn-list')`), "expanded");
      await sleep(700);
      await checkDrawer(tab, "tile-focus");
      // A tall drawer can fit every problem. Exercise scrolling on a short viewport.
      const viewport = (height) => tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height, deviceScaleFactor: 1, mobile: false });
      await viewport(460);
      try {
        const r = await tab.ev(`(() => {
          const d = document.querySelector('.dlg.tile-focus[data-open]');
          const fit = d.querySelector('.hw-fit');
          fit.scrollTop = 100;
          return {
            rows: d.querySelectorAll('.hw-attn-list > li').length,
            more: [...d.querySelectorAll('.hw-attn-foot a')].some((a) => /more problem/.test(a.textContent)),
            scrolls: fit.scrollTop > 0 && getComputedStyle(fit).overflowY === "auto",
          };
        })()`);
        assert.ok(r.rows >= problems && !r.more, `every problem listed: ${JSON.stringify(r)} for ${problems}`);
        assert.ok(r.scrolls, "the long list scrolls in the expanded view");
      } finally {
        await viewport(900);
      }
      await tab.ev(ESC);
      await noGhosts(tab);
    });

    const focused = `document.activeElement?.getAttribute('data-testid')`;
    await step("focus returns to Add widget, Edit board and Jump to when they close (R-10)", async () => {
      await inp.click('[data-testid="board-add-widget"]');
      assert.ok(await tab.until(`!!document.querySelector('.dlg.wide[data-open]')`), "picker");
      await sleep(600);
      await inp.key("Escape");
      assert.ok(await tab.until(`${focused} === 'board-add-widget'`, 2500), `after Add widget: ${await tab.ev(focused)}`);
      await noGhosts(tab);
      await inp.click('[data-testid="board-edit"]');
      assert.ok(await tab.until(`!!document.querySelector('[data-testid=board-cancel]')`), "editor");
      await inp.click('[data-testid="board-cancel"]');
      assert.ok(await tab.until(`!!document.querySelector('[data-testid=board-edit]') && ${focused} === 'board-edit'`, 2500), `after Cancel: ${await tab.ev(focused)}`);
      await tab.ev(`document.activeElement?.blur()`);
      await inp.key("k", { modifiers: 2 });
      assert.ok(await tab.until(`!!document.querySelector('[data-testid=palette][data-open]')`), "palette");
      await sleep(400);
      await inp.key("Escape");
      assert.ok(await tab.until(`${focused} === 'palette-open'`, 2500), `after the palette (opened from the keyboard): ${await tab.ev(focused)}`);
      await noGhosts(tab);
    });
    await step("eight fast keyboard open/close cycles of an expanded tile end on its expand control (R-20)", async () => {
      await tab.ev(`document.querySelector('.board-tile:has([data-view="host"]) .tile-expand').focus()`);
      for (let i = 0; i < 8; i++) {
        await inp.key("Enter");
        await sleep(i % 2 ? 30 : 150);
        await inp.key("Escape");
        await sleep(i % 3 ? 20 : 120);
      }
      await noGhosts(tab);
      assert.ok(await tab.until(`document.activeElement === document.querySelector('.board-tile:has([data-view="host"]) .tile-expand')`, 2000), `focus: ${await tab.ev(`document.activeElement?.className`)}`);
      assert.equal(await tab.ev(`document.querySelectorAll('.dlg[data-open]').length`), 0, "no layer left open");
    });

    await step("idle: nothing loops on a settled Home board but a problem cell's pulse", async () => {
      await sleep(1500);
      const loops = await tab.ev(`document.getAnimations().filter((a) => a.effect?.getTiming?.().iterations === Infinity && a.animationName !== "rb-ping").map((a) => a.animationName + " on " + (a.effect.target?.className ?? ""))`);
      assert.deepEqual(loops, [], "looping animations");
    });
    await go(MOTION, "[data-testid=board-tile]");
    await step("a section folds smoothly and opens again", async () => {
      const height = `Math.round(document.querySelector('.board-section .fold').getBoundingClientRect().height)`;
      moved(await sample(tab, `document.querySelector('.board-section .section-toggle').click()`, height), "fold");
      assert.equal(await tab.ev(height), 0, "folded to nothing");
      moved(await sample(tab, `document.querySelector('.board-section .section-toggle').click()`, height), "unfold");
    });

    await inp.click('[data-testid="board-edit"]');
    assert.ok(await tab.until(`!!document.querySelector('[data-testid=board-editor] .canvas-item .tile-tools')`), "edit mode");
    await sleep(600);
    await shot(tab, "edit-1440-dark");
    await step("edit: a pointer drag reorders and the others glide out of the way", async () => {
      const cell = (i) => `document.querySelector('[data-section="0"][data-item="${i}"]')`;
      const other = `(() => { const m = new DOMMatrix(getComputedStyle(${cell(0)}).transform); return Math.round(m.e) + "," + Math.round(m.f); })()`;
      const from = await inp.box('[data-section="0"][data-item="2"]');
      const canvas = await inp.box('[data-canvas="0"]');
      // Hold the tile and carry it to the top-left cell, sampling the first tile meanwhile.
      await tab.send("Input.dispatchMouseEvent", { type: "mousePressed", x: from.x, y: from.y, button: "left", buttons: 1, clickCount: 1 });
      const probe = sample(tab, "0", other, 1300);
      for (let k = 1; k <= 14; k++) {
        const x = from.x + (canvas.left + from.width / 2 + 4 - from.x) * k / 14, y = from.y + (canvas.top + from.height / 2 + 4 - from.y) * k / 14;
        await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "left", buttons: 1 });
        await sleep(30);
      }
      await tab.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: canvas.left + from.width / 2 + 4, y: canvas.top + from.height / 2 + 4, button: "left", buttons: 0, clickCount: 1 });
      moved(await probe, "the first tile makes room", 3);
      assert.ok(await tab.until(`${cell(2)}.style.getPropertyValue("--x") === "0" && ${cell(2)}.style.getPropertyValue("--y") === "0"`), "the dragged tile lands top-left");
    });
    await step("edit: Remove shrinks the tile away and Undo pops it back", async () => {
      const count = `document.querySelectorAll('[data-section="0"] .canvas-item').length`;
      const before = await tab.ev(count);
      const scale = `(() => { const e = document.querySelector('[data-section="0"][data-item="1"]'); return e ? Math.round(new DOMMatrix(getComputedStyle(e).transform).a * 100) : "gone"; })()`;
      const r = await sample(tab, `document.querySelector('[data-section="0"][data-item="1"] .tile-tools button[aria-label^="Remove"]').click()`, scale, 700);
      moved(r, "remove", 3);
      assert.ok(await tab.until(`${count} === ${before - 1}`), "the tile is gone");
      assert.ok(await tab.until(`document.querySelector("output.sr")?.textContent.includes("removed")`), "the removal is announced");
      await inp.click('[data-testid="board-undo"]');
      assert.ok(await tab.until(`${count} === ${before}`), "Undo brings it back");
    });
    await inp.click('[data-testid="board-cancel"]');
    // Undo restored the removed tile, but the earlier drag is still unsaved.
    assert.ok(await tab.until(`!!document.querySelector('[data-testid=board-discard][data-open]')`), "confirm discarding the drag");
    await sleep(600);
    await checkDrawer(tab, "board-discard");
    await inp.click('[data-testid="board-discard-confirm"]');
    assert.ok(await tab.until(`!!document.querySelector('[data-testid=board-edit]')`), "cancel");
    await tab.close();
  }

  // ---- screenshots: light, the whole board, ember with a board look, the style panel ----
  {
    const { tab, go } = await open({ scheme: "light" });
    await go(HOME, "[data-testid=pulse]");
    await sleep(800);
    await shot(tab, "home-1440-light");
    const tall = await tab.ev("document.documentElement.scrollHeight");
    await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: Math.min(tall, 4000), deviceScaleFactor: 1, mobile: false });
    await sleep(700);
    await shot(tab, "home-1440-light-tall");
    await tab.close();
  }
  {
    const { tab, go } = await open();
    await go(HOME, "[data-testid=pulse]");
    const tall = await tab.ev("document.documentElement.scrollHeight");
    await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: Math.min(tall, 4000), deviceScaleFactor: 1, mobile: false });
    await sleep(900);
    await shot(tab, "home-1440-dark-tall");
    await tab.close();
  }
  {
    const doc = (await call(`/api/v1/boards/${homeBoard}`, "GET", undefined, owner)).data.document;
    const styled = await call(`/api/v1/boards/${homeBoard}`, "PUT", { ...doc, appearance: { background: "dusk", density: "comfortable", surface: "glass", accent: "teal" } }, owner);
    try {
      const { tab, inp, go } = await open();
      await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: `try { localStorage.setItem("rh-theme", "ember"); } catch {}` });
      await go(HOME, "[data-testid=pulse]");
      await sleep(900);
      await step("ember with a board look draws", async () => assert.equal(styled.status, 200, "look saved"));
      await shot(tab, "home-1440-ember-dusk-glass");
      await inp.click('[data-testid="board-edit"]');
      assert.ok(await tab.until(`!!document.querySelector('[data-testid=board-style]')`), "editor");
      await inp.click('[data-testid="board-style"]');
      await sleep(800);
      await shot(tab, "style-1440-ember");
      await inp.click('[data-testid="board-cancel"]');
      await sleep(500);
      await tab.close();
    } finally {
      const now = (await call(`/api/v1/boards/${homeBoard}`, "GET", undefined, owner)).data.document;
      await call(`/api/v1/boards/${homeBoard}`, "PUT", { ...now, appearance: doc.appearance }, owner);
    }
  }

  // ---- phone: the peek is a bottom sheet ----
  {
    const { tab, go } = await open({ width: 390, height: 844 });
    await go(HOME, "[data-testid=pulse]");
    await shot(tab, "home-390-dark");
    await step("390: the peek rises from the bottom and the ribbon fits", async () => {
      assert.ok(await tab.until(`document.querySelectorAll('.rb .rb-c').length > 0`), "ribbon");
      assert.ok(await tab.ev(`document.documentElement.scrollWidth <= innerWidth`), "no sideways scroll");
      await tab.ev(`document.querySelector('.rb').focus()`);
      const opening = await sample(tab, `document.querySelector('.rb .rb-c[data-name]').click()`, layer(".dlg.container-peek"));
      moved(opening, "phone peek opens");
      assert.ok(await tab.ev(`(() => { const r = document.querySelector('.dlg.container-peek[data-open]').getBoundingClientRect(); return Math.abs(r.bottom - innerHeight) < 2 && r.width >= 380; })()`), "a bottom sheet");
      await shot(tab, "peek-390-dark");
      await tab.ev(ESC);
      await noGhosts(tab);
    });
    await tab.close();
  }

  // ---- still: Off and reduced motion ----
  for (const [label, o] of [["Off", { motionSetting: "off" }], ["reduced motion", { reduce: true }]]) {
    const { tab, inp, go } = await open(o);
    await go(HOME, "[data-testid=pulse]");
    await step(`${label}: expand, peek and the picker open and close at once`, async () => {
      await tab.ev(`document.querySelector('.board-tile:has([data-view="host"]) .tile-expand').focus()`);
      jumped(await sample(tab, `document.querySelector('.board-tile:has([data-view="host"]) .tile-expand').click()`, layer(".dlg.tile-focus"), 500), "expand");
      jumped(await sample(tab, ESC, layer(".dlg.tile-focus"), 500), "expand close");
      assert.equal(await tab.ev(ghosts), 0, "no copy plays");
      jumped(await sample(tab, `document.querySelector('.rb .rb-c[data-name]').click()`, layer(".dlg.container-peek"), 500), "peek");
      await inp.key("Escape");
      assert.equal(await tab.ev(ghosts), 0, "no copy plays");
    });
    await go(MOTION, "[data-testid=board-tile]");
    await step(`${label}: a section folds at once`, async () => {
      const height = `Math.round(document.querySelector('.board-section .fold').getBoundingClientRect().height)`;
      jumped(await sample(tab, `document.querySelector('.board-section .section-toggle').click()`, height, 500), "fold");
      await tab.ev(`document.querySelector('.board-section .section-toggle').click()`);
    });
    await tab.close();
  }
} finally {
  browser.quit();
}
if (failures.length) {
  console.log(`\n${failures.length} failed:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log("\nboard motion: all steps passed");
process.exit(0);
