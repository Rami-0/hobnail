import { setupCode } from "./setup-code.mjs";
// The redesigned shell (docs/design/redesign/GOAL.md, stage 1), in real
// time (no virtual time): it drives a throwaway instance in headless
// Chromium and samples what moves, frame by frame.
//   - Motion: the sidebar's surface glides between items; Settings slides in
//     and back; the stack tree unfolds; the rail collapses; a dialog grows
//     out of its button and goes back into it (a copy plays the way out,
//     then leaves the document); the account menu grows and shrinks; a theme
//     change spreads from its button (View Transitions); a toast springs up;
//     the page rises on a route change and never on a live update or a
//     query change; the phone drawer slides. Each must show several distinct
//     in-between frames and end where it should.
//   - Still: with prefers-reduced-motion, and with the Off setting, the same
//     changes land in one frame and no copy is left to play.
//   - Structure: one Settings menu visible at a time (wide, rail, tablet,
//     phone), miniatures, rings, strip, Hobnail's own memory in the foot and
//     the folded tree.
//   - Screenshots (dark and light, 1440x900 and 390x844) go to OUT.
//   HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/shell-check.mjs http://127.0.0.1:3395
// Exits 1 on a failed step. Refuses anything but ports 3395-3399.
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
const boot = (await call("/api/v1/session")).data;
let login = await call(boot.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", "POST", { setup_code: setupCode, username: "admin", password });
for (let i = 0; login.status === 429 && i < 3; i++) { await sleep(2000); login = await call("/api/login", "POST", { username: "admin", password }); }
assert.ok(login.status < 300, `sign in: ${login.status}`);
const owner = { cookie: login.cookie, csrf: login.data.csrf };

// A board with a few tiles, so the sidebar draws a miniature.
const boards = (await call("/api/v1/boards", "GET", undefined, owner)).data;
let media = boards.find((b) => b.name === "Media");
if (!media) {
  media = (await call("/api/v1/boards", "POST", { name: "Media" }, owner)).data;
  const tile = (x, y, w) => ({ x, y, w, h: 2, payload: { kind: "link", url: `https://example.com/${x}-${y}`, title: `Link ${x}` } });
  const put = await call(`/api/v1/boards/${media.id}`, "PUT", { version: 0, sections: [{ title: "Now", position: 0, items: [tile(0, 0, 8), tile(8, 0, 4), tile(0, 2, 4), tile(4, 2, 4), tile(8, 2, 4)] }] }, owner);
  assert.ok(put.status < 300, `board: ${put.status} ${JSON.stringify(put.data).slice(0, 200)}`);
}

// Home: the Home board (a fresh instance's /app is its guided setup).
const homeBoard = (await call("/api/v1/bootstrap", "GET", undefined, owner)).data.home_board;
const HOME = homeBoard ? `/app/boards/${homeBoard}` : "/app/containers";

const browser = await launch();
const failures = [];
const step = async (name, fn) => {
  try { await fn(); console.log("ok  ", name); } catch (e) { failures.push(`${name}: ${e.message}`); console.log("FAIL", name, "-", e.message); }
};

async function open({ width, height, scheme = "dark", reduce = false, touch = false }) {
  const tab = await browser.tab();
  const inp = input(tab);
  inp.touch = touch;
  for (const d of ["Page", "Network", "Runtime"]) await tab.send(d + ".enable");
  const eq = owner.cookie.indexOf("=");
  await tab.send("Network.setCookie", { name: owner.cookie.slice(0, eq), value: owner.cookie.slice(eq + 1), url: base.origin, httpOnly: true, sameSite: "Strict", path: "/" });
  await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 700 });
  await tab.send("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: touch ? 5 : 0 });
  await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: reduce ? "reduce" : "no-preference" }] });
  const go = async (route, ready = "#root[data-ready='1']") => {
    await tab.send("Page.navigate", { url: new URL(route, base).href });
    assert.ok(await tab.until(`(${q(route)} === "/app" || location.pathname === ${q(route.split("?")[0])}) && !!document.querySelector(${q(ready)})`, 15000), `load ${route}`);
    await tab.ev("document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 250)))");
  };
  return { tab, inp, go };
}

// Run `act` (page code) and read `probe` (page code returning a number or
// string) every frame for `ms`: the frames, the distinct values seen, the
// first and the last.
// Under load (or software compositing) a browser draws fewer frames: what
// counts is that the change is an animation of a real length, so each sample
// also records the longest running animation or transition it saw.
const sample = (tab, act, probe, ms = 800) => tab.ev(`(async () => {
  const read = () => { try { return (${probe}); } catch (e) { return "error " + e.message; } };
  const longest = () => Math.max(0, ...document.getAnimations({ subtree: true }).filter((a) => a.playState === "running").map((a) => Number(a.effect?.getComputedTiming?.().duration) || 0));
  const seen = [read()];
  let dur = 0;
  const t0 = performance.now();
  ${act};
  dur = Math.max(dur, longest());
  while (performance.now() - t0 < ${ms}) { await new Promise((r) => requestAnimationFrame(r)); seen.push(read()); dur = Math.max(dur, longest()); }
  await new Promise((r) => setTimeout(r, 400));
  const settled = read();
  return { frames: seen.length, distinct: new Set(seen.map(String)).size, first: seen[0], last: settled, seen, dur: Math.round(dur) };
})()`, ms + 10000);
const moved = (r, what, min = 4) => {
  console.log(`      ${what}: ${r.frames} frames, ${r.distinct} distinct, longest animation ${r.dur} ms`);
  assert.ok(r.distinct >= min || (r.distinct >= 2 && r.dur >= 200), `${what}: ${r.distinct} distinct values in ${r.frames} frames, longest animation ${r.dur} ms (${JSON.stringify(r.seen.slice(0, 12))}…)`);
};
const jumped = (r, what) => assert.ok(r.distinct <= 2 && r.dur === 0, `${what}: moved through ${r.distinct} values, animation ${r.dur} ms, while still (${JSON.stringify(r.seen.slice(0, 8))})`);

const shots = path.join(out);
const shot = async (tab, name) => { await sleep(150); await tab.shot(path.join(shots, `${name}.png`)); };
const glideY = `(() => { const g = document.querySelector('.main-pane .glide'); const m = new DOMMatrix(getComputedStyle(g).transform); return Math.round(m.m42 * 10) / 10; })()`;

try {
  // ---- screenshots and structure: 1440 and 390, dark and light ----
  for (const scheme of ["dark", "light"]) {
    {
      const { tab, inp, go } = await open({ width: 1440, height: 900, scheme });
      const p = `1440-${scheme}`;
      await go(HOME);
      await shot(tab, `${p}-home`);
      await go("/app/containers", "tbody tr");
      await shot(tab, `${p}-containers`);
      await step(`${p}: miniatures, strip, rings and a folded tree`, async () => {
        assert.ok(await tab.ev(`document.querySelectorAll('.nav-item.board-nav .mini').length >= 1`), "a board miniature");
        assert.ok(await tab.ev(`[...document.querySelectorAll('.mini')].some((m) => m.children.length >= 3)`), "a miniature with tiles");
        assert.ok(await tab.ev(`document.querySelectorAll('.cstrip > i').length <= 4 && document.querySelectorAll('.cstrip > i').length >= 1`), "the containers strip is an aggregate");
        assert.ok(await tab.ev(`!!document.querySelector('[data-testid=vitals] .rings') && !document.querySelector('header.top [data-testid=vitals]')`), "the rings replace the top bar's vitals");
        // Hobnail's own memory in the foot (VmRSS of its process).
        assert.ok(await tab.until(`!!document.querySelector('.side-foot [data-testid=self-rss]')`), "the footprint shows");
        const rss = await tab.ev(`document.querySelector('[data-testid=self-rss]').textContent`);
        assert.match(rss, /^Hobnail · \d+(\.\d)? MiB$/, `footprint text: ${rss}`);
        // The footer wraps instead of hiding the footprint.
        const foot = await tab.ev(`(() => { const box = (el) => el.getBoundingClientRect(); const f = box(document.querySelector('.side-foot')); const v = document.querySelector('.side-foot .ver'); const el = document.querySelector('[data-testid=self-rss]'); const fill = box(el.parentElement); const r = box(el); return { ver: v.scrollWidth <= v.clientWidth + 1 && box(v).right <= f.right + 1, rss: el.scrollWidth <= el.clientWidth + 1 && r.left >= fill.left - 1 && r.right <= fill.right + 1, shown: r.top < fill.bottom - 1 }; })()`);
        assert.ok(foot.ver, "the version is shown whole");
        assert.ok(foot.rss, "the footprint is whole, never hidden or cut");
        assert.ok(foot.shown, "at 1440 the footprint has room");
        assert.equal(await tab.ev(`document.querySelector('.tree-t').getAttribute('aria-expanded')`), "false", "the tree is folded by default");
        assert.equal(await tab.ev(`document.querySelectorAll('[data-testid=tree-stack]').length`), 0, "a folded tree draws no stacks");
      });
      await inp.click(".tree-t");
      await sleep(700);
      await shot(tab, `${p}-tree`);
      await step(`${p}: the tree opens with its filter and stacks`, async () => {
        assert.ok(await tab.until(`document.querySelectorAll('[data-testid=tree-stack]').length > 5`), "stacks");
        assert.ok(await tab.ev(`!!document.querySelector('#tree-filter') && document.querySelector('.tree-t').getAttribute('aria-expanded') === 'true'`), "filter");
      });
      await inp.click(".tree-t");
      await go("/app/settings/appearance", "[data-testid=motion-setting]");
      await sleep(600);
      await shot(tab, `${p}-settings-appearance`);
      await step(`${p}: Settings is one menu, in the sidebar`, async () => {
        assert.ok(await tab.ev(`document.querySelector('.track').classList.contains('deep')`), "the sidebar slid to Settings");
        assert.ok(await tab.ev(`!!document.querySelector('.set-pane [data-testid=settings-tabs] a[aria-current=page][href="/app/settings/appearance"]')`), "current page in the sidebar");
        assert.ok(await tab.ev(`getComputedStyle(document.querySelector('[data-testid=settings-pick]')).display === 'none'`), "no page picker beside it");
      });
      // the rail: the page picker instead
      await inp.click(".rail-toggle");
      await sleep(700);
      await shot(tab, `${p}-rail-settings`);
      await step(`${p}: in the rail the page picker is the one Settings menu`, async () => {
        assert.ok(await tab.ev(`!document.querySelector('.track').classList.contains('deep')`), "the rail shows the pages");
        assert.ok(await tab.ev(`getComputedStyle(document.querySelector('[data-testid=settings-pick]')).display !== 'none'`), "picker shown");
        assert.ok(await tab.ev(`!document.querySelector('[data-testid=settings-tabs]')`), "no sidebar Settings menu");
      });
      await go("/app/containers", "tbody tr");
      await shot(tab, `${p}-rail`);
      await inp.click(".rail-toggle");
      await sleep(600);
      await tab.close();
    }
    {
      const { tab, inp, go } = await open({ width: 390, height: 844, scheme, touch: true });
      const p = `390-${scheme}`;
      await go(HOME);
      await shot(tab, `${p}-home`);
      await go("/app/containers", "tbody tr, [data-testid=row]");
      await shot(tab, `${p}-containers`);
      await go("/app/settings/appearance", "[data-testid=motion-setting]");
      await shot(tab, `${p}-settings-appearance`);
      await step(`${p}: on a phone the page picker is the Settings menu until the drawer opens`, async () => {
        assert.ok(await tab.ev(`getComputedStyle(document.querySelector('[data-testid=settings-pick]')).display !== 'none'`), "picker");
        await inp.click('[data-testid="drawer-open"]');
        await sleep(700);
        await shot(tab, `${p}-drawer-settings`);
        assert.ok(await tab.ev(`document.querySelector('.track').classList.contains('deep') && getComputedStyle(document.querySelector('[data-testid=settings-pick]')).display === 'none'`), "the drawer is the menu");
        await inp.key("Escape");
        await sleep(600);
      });
      await go("/app/containers", "tbody tr, [data-testid=row]");
      await inp.click('[data-testid="drawer-open"]');
      await sleep(700);
      await shot(tab, `${p}-drawer`);
      await inp.key("Escape");
      await tab.close();
    }
  }

  // ---- tablet: the rail opens over the page ----
  {
    const { tab, inp, go } = await open({ width: 900, height: 900 });
    await go("/app/settings/general");
    await step("900: one Settings menu in the rail and over the page", async () => {
      assert.ok(await tab.ev(`!document.querySelector('.track').classList.contains('deep') && getComputedStyle(document.querySelector('[data-testid=settings-pick]')).display !== 'none'`), "rail: picker");
      await inp.click(".rail-toggle");
      await sleep(700);
      await shot(tab, "900-dark-open-settings");
      assert.ok(await tab.ev(`document.querySelector('.track').classList.contains('deep') && getComputedStyle(document.querySelector('[data-testid=settings-pick]')).display === 'none'`), "open: the sidebar");
      await inp.key("Escape");
    });
    await tab.close();
  }

  // ---- R-01: an opened stack tree scrolls in its own area; every link stays in the sidebar ----
  // (a short laptop window, and the phone drawer)
  const linksInView = `(() => {
    const pane = document.querySelector('.main-pane').getBoundingClientRect();
    const out = [];
    for (const a of document.querySelectorAll('.main-pane a.nav-item')) {
      const r = a.getBoundingClientRect();
      if (r.top < pane.top - 1 || r.bottom > pane.bottom + 1) out.push(a.textContent.trim() + ' at ' + Math.round(r.top) + '..' + Math.round(r.bottom) + ' (pane ' + Math.round(pane.top) + '..' + Math.round(pane.bottom) + ')');
    }
    return out;
  })()`;
  const glideOff = `(() => { const g = document.querySelector('.main-pane .glide').getBoundingClientRect(); const c = document.querySelector('.main-pane .nav-item[aria-current=page]').getBoundingClientRect(); return Math.round(Math.abs(g.top - c.top) + Math.abs(g.height - c.height)); })()`;
  for (const [w, h, touch] of [[1440, 650, false], [390, 844, true]]) {
    const { tab, inp, go } = await open({ width: w, height: h, touch });
    const p = `${w}x${h}`;
    await go("/app/containers/svc030", "#root[data-ready='1']");
    if (w < 700) { await inp.click('[data-testid="drawer-open"]'); await sleep(700); }
    await inp.click(".tree-t");
    await tab.until(`document.querySelectorAll('[data-testid=tree-stack]').length > 5`);
    await sleep(900);
    await shot(tab, `${p}-tree-open`);
    await step(`${p}: an opened tree keeps Home, Containers, Host, Logs, History, Alerts and Settings in view`, async () => {
      assert.deepEqual(await tab.ev(linksInView), [], "links outside the sidebar");
      assert.ok(await tab.ev(`document.querySelectorAll('.main-pane a.nav-item').length >= 7`), "all seven links");
      assert.ok(await tab.ev(`(() => { const t = document.getElementById('tree'); return t.scrollHeight > t.clientHeight + 100 && t.clientHeight >= 40; })()`), "the tree scrolls in its own area");
      const open = await tab.ev(`(() => { const a = document.querySelector('#tree li.ctr > a[aria-current=page]'); const r = a.getBoundingClientRect(), t = document.getElementById('tree').getBoundingClientRect(); return r.top >= t.top - 1 && r.bottom <= t.bottom + 1; })()`);
      assert.ok(open, "the open container's item is scrolled into the tree's view");
    });
    await step(`${p}: arrows move through the tree and keep the focused row in view`, async () => {
      await tab.ev(`document.getElementById('tree-filter').focus()`);
      for (let i = 0; i < 25; i++) await inp.key("ArrowDown");
      await sleep(300);
      const r = await tab.ev(`(() => { const a = document.activeElement, r = a.getBoundingClientRect(), t = document.getElementById('tree').getBoundingClientRect(); return { inTree: !!a.closest('#tree'), seen: r.top >= t.top - 1 && r.bottom <= t.bottom + 1, scrolled: document.getElementById('tree').scrollTop }; })()`);
      assert.ok(r.inTree && r.seen && r.scrolled > 0, `focused row: ${JSON.stringify(r)}`);
      assert.deepEqual(await tab.ev(linksInView), [], "links still in view");
    });
    await step(`${p}: the selection surface stays on the current link`, async () => {
      await go("/app/host", "#root[data-ready='1']");
      if (w < 700) { await inp.click('[data-testid="drawer-open"]'); await sleep(700); }
      await sleep(400);
      assert.ok(await tab.ev(`document.querySelector('.tree-t').getAttribute('aria-expanded') === 'true'`), "the tree stays open");
      assert.ok((await tab.ev(glideOff)) <= 1, "glide on Host");
      await tab.ev(`document.getElementById('tree').scrollTop = 300`);
      await sleep(200);
      assert.ok((await tab.ev(glideOff)) <= 1, "glide on Host after the tree scrolled");
      await inp.click(".tree-t");
      await sleep(900);
      assert.ok((await tab.ev(glideOff)) <= 1, "glide on Host after the tree folded");
    });
    if (w < 700) await inp.key("Escape");
    await tab.ev(`localStorage.removeItem('rh-tree-open')`);
    await tab.close();
  }

  // ---- R-03: style work that does not belong to a tap or a load (phone) ----
  {
    // A board of 48 tiles: a tap hovers every box from the tile up.
    let many = (await call("/api/v1/boards", "GET", undefined, owner)).data.find((b) => b.name === "Many tiles");
    if (!many) {
      many = (await call("/api/v1/boards", "POST", { name: "Many tiles" }, owner)).data;
      const items = Array.from({ length: 48 }, (_, i) => ({ x: (i % 4) * 3, y: Math.floor(i / 4) * 2, w: 3, h: 2, payload: { kind: "link", url: `https://example.com/t${i}`, title: `Tile ${i}` } }));
      const put = await call(`/api/v1/boards/${many.id}`, "PUT", { version: 0, sections: [{ title: "All", position: 0, items }] }, owner);
      assert.ok(put.status < 300, `board: ${put.status}`);
    }
    const traced = async (tab, cats, act, ms) => {
      const events = [];
      tab.on("Tracing.dataCollected", (p) => events.push(...p.value));
      await tab.send("Tracing.start", { traceConfig: { includedCategories: cats }, transferMode: "ReportEvents" });
      await act();
      await sleep(ms);
      const done = tab.once("Tracing.tracingComplete", 30000);
      await tab.send("Tracing.end");
      await done;
      return events.splice(0);
    };
    {
      const { tab, inp, go } = await open({ width: 390, height: 844, touch: true });
      await go(`/app/boards/${many.id}`, "[data-testid=board-tile]");
      await tab.ev(`(() => { const t = document.querySelectorAll('[data-testid=board-tile]')[21]; t.setAttribute('data-r3', ''); t.scrollIntoView({ block: 'center' }); document.addEventListener('click', (e) => e.preventDefault(), { capture: true }); return 1; })()`);
      await sleep(500);
      await step("390: a tap on a board tile restyles the tile's boxes, not the board under it (R-03)", async () => {
        const ev = await traced(tab, ["devtools.timeline"], () => inp.click("[data-r3]"), 800);
        const counts = ev.filter((e) => e.name === "UpdateLayoutTree" && e.ph === "X").map((e) => e.args?.elementCount ?? 0);
        console.log(`      recalcs after the tap: ${JSON.stringify(counts)}`);
        assert.ok(counts.length > 0, "the tap restyled something");
        assert.ok(Math.max(...counts) < 150, `one recalc of ${Math.max(...counts)} elements for a tap (a hover rule restyles whole subtrees)`);
      });
      await tab.close();
    }
    {
      const { tab, go } = await open({ width: 390, height: 844, touch: true });
      await step("390: the container list loads without a whole-page restyle from a late CSS property registration (R-03)", async () => {
        const ev = await traced(tab, ["devtools.timeline", "disabled-by-default-devtools.timeline.invalidationTracking"], () => go("/app/containers", "[data-testid=row]"), 3500);
        // (registering before anything is painted is free; after it, every element is restyled)
        const painted = ev.find((e) => e.name === "firstContentfulPaint")?.ts;
        assert.ok(painted, "the page painted");
        const late = ev.filter((e) => /InvalidationTracking/.test(e.name) && e.args?.data?.reason === "PropertyRegistration" && e.ts > painted);
        assert.equal(late.length, 0, `CSS.registerProperty after the first paint restyles every element (${late.length} at +${late.map((e) => Math.round((e.ts - painted) / 1000)).join(", ")} ms)`);
        assert.ok(await tab.ev(`document.querySelectorAll('[data-testid=row]').length >= 100`), "the list drew");
      });
      await tab.close();
    }
  }

  // ---- motion, lively, in real time ----
  {
    const { tab, inp, go } = await open({ width: 1440, height: 900 });
    await go("/app/containers", "tbody tr");
    await step("lively: the surface glides from Containers to Logs", async () => {
      const r = await sample(tab, `document.querySelector('.main-pane a.nav-item[href="/app/logs"]').click()`, glideY, 900);
      moved(r, "glide");
      const target = await tab.ev(`(() => { const p = document.querySelector('.main-pane'), a = document.querySelector('.main-pane a.nav-item[href="/app/logs"]'); return Math.round((a.getBoundingClientRect().top - p.getBoundingClientRect().top + p.scrollTop) * 10) / 10; })()`);
      assert.ok(Math.abs(r.last - target) < 1.5, `ends on Logs (${r.last} vs ${target})`);
    });
    await step("lively: the page rises on a route change", async () => {
      const r = await sample(tab, `document.querySelector('.main-pane a.nav-item[href="/app/containers"]').click()`, `(() => { const p = document.querySelector('main > :not(.banner)'); return p ? Math.round(Number(getComputedStyle(p).opacity) * 100) : -1; })()`, 700);
      moved(r, "page opacity", 3);
    });
    await step("a live update or a query change does not replay the page's entrance", async () => {
      await tab.until("!!document.querySelector('tbody tr')");
      const before = await tab.ev(`document.getAnimations().filter((a) => a.effect?.target?.parentElement?.id === 'main').length`);
      await sleep(6000); // live stats arrive every 5 s
      await tab.ev(`document.querySelector('[data-testid=sort-dir]').click()`);
      await sleep(200);
      const after = await tab.ev(`document.getAnimations().filter((a) => a.effect?.target?.parentElement?.id === 'main' && a.playState === 'running').length`);
      assert.equal(after, 0, `page animations after updates: ${before} -> ${after}`);
    });
    await step("lively: the stack tree unfolds and folds", async () => {
      const r = await sample(tab, `document.querySelector('.tree-t').click()`, `Math.round(document.querySelector('.tree-wrap .fold').getBoundingClientRect().height)`, 700);
      moved(r, "tree height");
      const back = await sample(tab, `document.querySelector('.tree-t').click()`, `Math.round(document.querySelector('.tree-wrap .fold').getBoundingClientRect().height)`, 700);
      moved(back, "tree folding");
      assert.equal(back.last, 0, "folded");
    });
    await step("lively: Settings slides into the sidebar and back out", async () => {
      const x = `Math.round(new DOMMatrix(getComputedStyle(document.querySelector('.track')).transform).m41)`;
      const r = await sample(tab, `document.querySelector('.main-pane a.nav-item[href^="/app/settings"]').click()`, x, 800);
      moved(r, "slide in");
      assert.ok(r.last < -100, `ends on Settings (${r.last})`);
      await sleep(200);
      const focus = await tab.ev(`!!document.activeElement?.closest('.set-pane')`);
      assert.ok(focus, "focus followed into the Settings pane");
      const back = await sample(tab, `document.querySelector('.set-pane .back').click()`, x, 800);
      moved(back, "slide out");
      assert.equal(back.last, 0, "back on the pages");
    });
    await go("/app/containers", "tbody tr");
    await step("lively: the rail collapses and expands", async () => {
      const w = `Math.round(document.querySelector('.side').getBoundingClientRect().width)`;
      const r = await sample(tab, `document.querySelector('.rail-toggle').click()`, w, 800);
      moved(r, "rail width");
      assert.ok(r.last <= 80, `rail ${r.last}`);
      const back = await sample(tab, `document.querySelector('.rail-toggle').click()`, w, 800);
      moved(back, "expand");
      assert.ok(back.last >= 260, `expanded ${back.last}`);
    });
    await step("lively: a dialog grows from its button and goes back into it", async () => { try {
      const probe = `(() => { const d = document.querySelector('.dlg[data-open], .dlg[data-leaving]'); if (!d) return 'none'; const s = getComputedStyle(d); return Math.round(Number(s.opacity) * 100) + '|' + s.transform.slice(0, 24) + (d.hasAttribute('data-leaving') ? '|leaving' : ''); })()`;
      // once first, so the sheet's code is loaded and the sample sees only the motion
      await tab.ev(`document.querySelector('.keys-btn').click()`);
      assert.ok(await tab.until(`!!document.querySelector('[data-testid=shortcuts]')`), "shortcuts");
      await inp.key("Escape");
      assert.ok(await tab.until(`!document.querySelector('.dlg[data-open], .dlg[data-leaving]')`), "closed");
      const r = await sample(tab, `document.querySelector('.keys-btn').focus(); document.querySelector('.keys-btn').click()`, probe, 700);
      moved(r, "dialog opening");
      assert.ok(String(r.last).startsWith("100|none"), `open at rest: ${r.last}`);
      for (const width of [1440, 390]) {
        await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
        assert.ok(await tab.ev(`[...document.querySelectorAll('.keys-l')].every((el) => el.clientHeight >= el.scrollHeight - 1)`), `${width}: all shortcut rows fit their groups`);
      }
      await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await shot(tab, "1440-dark-dialog");
      const c = await sample(tab, `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`, probe, 700);
      moved(c, "dialog closing", 3);
      assert.ok(c.seen.some((v) => String(v).endsWith("leaving")), "a copy plays the way out");
      assert.equal(c.last, "none", "and leaves the document");
      assert.ok(await tab.ev(`!document.querySelector('[data-testid=shortcuts]') && document.activeElement?.classList.contains('keys-btn')`), "focus back on the button");
    } finally { if (await tab.ev(`!!document.querySelector('[data-testid=shortcuts]')`)) { await inp.key("Escape"); await sleep(500); } } });
    await step("lively: the account menu grows and shrinks back", async () => {
      await inp.click('[data-testid="user"]');
      const opened = await tab.until(`!!document.querySelector('.menu-body')`, 3000);
      assert.ok(opened, "menu");
      const r = await sample(tab, "", `(() => { const m = document.querySelector('.menu-body'); return m ? Math.round(Number(getComputedStyle(m).opacity) * 100) : 'none'; })()`, 500);
      assert.ok(r.last === 100, `open at rest ${r.last}`);
      const c = await sample(tab, `document.querySelector('.menu-body [role=menuitem]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`, `(() => { const m = document.querySelector('.menu-body'); return m ? Math.round(Number(getComputedStyle(m).opacity) * 100) : 'none'; })()`, 600);
      moved(c, "menu closing", 3);
    });
    await step("lively: the theme spreads from its button, with a toast that springs up", async () => {
      await inp.click('[data-testid="theme"]');
      assert.ok(await tab.until(`document.querySelectorAll('.menu-body [role=menuitem]').length === 5`), "five theme choices");
      assert.ok(await tab.until(`document.activeElement?.getAttribute('role') === 'menuitem'`), "theme menu has focus");
      const r = await sample(tab, `document.querySelector('[data-testid=theme-light]').click()`, `(() => { const a = document.documentElement.getAnimations({ subtree: true }).find((x) => x.effect?.pseudoElement === '::view-transition-new(root)'); return a ? 'spread ' + Math.round(a.currentTime ?? 0) : (document.querySelector('.toast') ? 'toast ' + Math.round(Number(getComputedStyle(document.querySelector('.toast')).opacity) * 100) : 'none'); })()`, 900);
      assert.ok(r.seen.some((v) => String(v).startsWith("spread")), `a view transition from the button (${JSON.stringify(r.seen.slice(0, 10))})`);
      moved(r, "theme and toast");
      // Esc returns focus; arrow navigation selects the theme directly.
      await inp.click('[data-testid="theme"]'); await inp.key("Escape");
      assert.ok(await tab.until(`document.activeElement?.dataset.testid === "theme"`), "theme focus returns after Esc");
      // back to dark
      await inp.click('[data-testid="theme"]');
      assert.ok(await tab.until(`document.activeElement?.getAttribute('role') === 'menuitem'`), "theme menu has focus again");
      await inp.key("Home"); await inp.key("ArrowDown"); await inp.key("Enter"); await sleep(800);
      assert.ok(await tab.ev(`document.documentElement.dataset.theme === "dark"`), "arrows and Enter select Dark");
    });
    await tab.close();
  }
  {
    const { tab, inp, go } = await open({ width: 390, height: 844, touch: true });
    await go("/app/containers", "tbody tr, [data-testid=row]");
    await step("lively: the phone drawer slides in and back out", async () => {
      const x = `Math.round(document.querySelector('.side').getBoundingClientRect().left)`;
      const r = await sample(tab, `document.querySelector('[data-testid=drawer-open]').click()`, x, 800);
      moved(r, "drawer in");
      assert.equal(r.last, 0, "open");
      await sleep(100);
      const c = await sample(tab, `document.querySelector('.scrim').click()`, x, 800);
      moved(c, "drawer out");
      assert.ok(c.last < -200, `closed ${c.last}`);
      await sleep(100);
      assert.ok(await tab.ev(`document.activeElement?.dataset.testid === 'drawer-open'`), "focus back on More");
    });
    await step("lively: a phone dialog is a sheet that slides up and back down", async () => {
      await inp.click(".tree-t").catch(() => {});
      const y = `(() => { const d = document.querySelector('.dlg[data-open], .dlg[data-leaving]'); return d ? Math.round(d.getBoundingClientRect().top) : 'none'; })()`;
      const r = await sample(tab, `document.querySelector('[data-testid=palette-open]').click()`, y, 800);
      moved(r, "sheet up");
      const c = await sample(tab, `document.querySelector('.dlg[data-open] .dlg-h button').click()`, y, 800);
      moved(c, "sheet down", 3);
      assert.equal(c.last, "none", "gone");
    });
    await tab.close();
  }

  // ---- still: reduced motion, and the Off setting ----
  for (const mode of ["reduce", "off"]) {
    const { tab, go } = await open({ width: 1440, height: 900, reduce: mode === "reduce" });
    if (mode === "off") { await go("/app/containers", "tbody tr"); await tab.ev(`localStorage.setItem('rh-motion', 'off')`); }
    await go("/app/containers", "tbody tr");
    await step(`${mode}: the glide lands in one frame`, async () => {
      if (mode === "off") assert.equal(await tab.ev(`document.documentElement.dataset.motion`), "off");
      jumped(await sample(tab, `document.querySelector('.main-pane a.nav-item[href="/app/logs"]').click()`, glideY, 500), "glide");
    });
    await step(`${mode}: a dialog opens and closes at once, with no copy left`, async () => {
      const probe = `(() => { const d = document.querySelector('.dlg[data-open], .dlg[data-leaving]'); return d ? Math.round(Number(getComputedStyle(d).opacity) * 100) + (d.hasAttribute('data-leaving') ? 'L' : '') : 'none'; })()`;
      jumped(await sample(tab, `document.querySelector('.keys-btn').click()`, probe, 400), "dialog open");
      const c = await sample(tab, `document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`, probe, 400);
      jumped(c, "dialog close");
      assert.ok(!c.seen.some((v) => String(v).endsWith("L")), "no leaving copy");
    });
    await step(`${mode}: Settings and the rail change in one frame`, async () => {
      jumped(await sample(tab, `document.querySelector('.main-pane a.nav-item[href^="/app/settings"]').click()`, `Math.round(new DOMMatrix(getComputedStyle(document.querySelector('.track')).transform).m41)`, 400), "settings slide");
      jumped(await sample(tab, `document.querySelector('.rail-toggle').click()`, `Math.round(document.querySelector('.side').getBoundingClientRect().width)`, 400), "rail");
      await tab.ev(`document.querySelector('.rail-toggle').click()`);
    });
    await step(`${mode}: no running animation on a settled page`, async () => {
      await sleep(600);
      const n = await tab.ev(`document.getAnimations().filter((a) => a.playState === 'running').map((a) => a.animationName || a.transitionProperty || a.effect?.target?.className).slice(0, 5)`);
      assert.deepEqual(n, [], "running animations");
    });
    if (mode === "off") await tab.ev(`localStorage.removeItem('rh-motion')`);
    await tab.close();
  }

  // ---- idle: nothing loops on a settled page with motion on ----
  {
    const { tab, go } = await open({ width: 1440, height: 900 });
    await go("/app/containers", "tbody tr");
    await step("lively: a settled page runs no infinite animation", async () => {
      await sleep(1500);
      const loops = await tab.ev(`document.getAnimations().filter((a) => a.effect?.getTiming?.().iterations === Infinity).map((a) => a.animationName + ' on ' + (a.effect.target?.className ?? ''))`);
      assert.deepEqual(loops, [], "looping animations");
    });
    // R-02: live samples keep arriving (rings, strip, CPU line, rows), and
    // nothing animates for them: each animated frame repaints the whole
    // 150-row page on the main thread.
    const started = (ms) => tab.ev(`new Promise((done) => {
      const seen = {};
      const h = (e) => { const t = e.target; const k = e.type + ' ' + (e.propertyName || e.animationName) + ' on ' + ((t.className?.baseVal ?? t.className ?? '') || t.tagName); seen[k] = (seen[k] || 0) + 1; };
      for (const t of ['transitionrun', 'animationstart']) document.addEventListener(t, h, true);
      setTimeout(() => { for (const t of ['transitionrun', 'animationstart']) document.removeEventListener(t, h, true); done(seen); }, ${ms});
    })`, ms + 5000);
    await step("lively: live samples start no transition or animation on the container list (R-02)", async () => {
      const ring = await tab.ev(`document.querySelector('[data-testid=vitals] .r-cpu .fill').getAttribute('stroke-dashoffset')`);
      const seen = await started(8000);
      assert.notEqual(await tab.ev(`document.querySelector('[data-testid=vitals] .r-cpu .fill').getAttribute('stroke-dashoffset')`), ring, "the CPU ring followed the samples");
      assert.deepEqual(seen, {}, "started while idle");
    });
    await go("/app/host", ".cores");
    await step("lively: Host's live samples only glide core bars on the compositor (R-02)", async () => {
      const seen = await started(8000);
      const bad = Object.keys(seen).filter((k) => !/^transitionrun transform on moving$/.test(k));
      assert.deepEqual(bad, [], `started while idle: ${JSON.stringify(seen)}`);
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
console.log("\nshell-check: all steps passed");
