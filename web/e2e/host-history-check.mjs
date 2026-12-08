// The Host page's history charts, against an instance with weeks of host
// history (a copy of a real database works best). What must hold:
// - every plot draws inside its own box (nothing past the right edge);
// - a zoom into older history draws data (the 1-minute rollup is pruned
//   after 7 days; the server reads a coarser one) and nothing outside it;
// - per-core CPU reads against 100 %, not 200 %;
// - live samples do not redraw the plots (only the hover layer changes);
// - hovering one chart moves the crosshair on all of them;
// - a drag zooms, and the charts stay on screen while the next window loads;
// - the arrow keys read a focused plot.
// It prints the hover and zoom timings (headless numbers, not judged).
// A throwaway instance (3395-3399):
//   HB_PASSWORD=... E2E_ENV=HB_USER HB_USER=admin OUT=... \
//     scripts/e2e.sh web/e2e/host-history-check.mjs http://127.0.0.1:3397
import assert from "node:assert/strict";
import { input, launch, q, sleep } from "./cdp.mjs";

const base = (process.argv[2] ?? "").replace(/\/+$/, "");
assert.ok(/^339[5-9]$/.test(new URL(base).port), "a throwaway instance on 3395-3399");
const password = process.env.HB_PASSWORD, username = process.env.HB_USER || "admin", origin = new URL(base).origin;
assert.ok(password, "set HB_PASSWORD");
const OUT = process.env.OUT || "/tmp";

const signed = await fetch(base + "/api/login", {
  method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) });
assert.ok(signed.ok, `sign in ${signed.status}`);
const [name, value] = signed.headers.get("set-cookie").split(";")[0].split("=");

const browser = await launch({ width: 1440, height: 1000 });
const tab = await browser.tab();
const inp = input(tab);
let failed = 0;
const check = (ok, what, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `: ${JSON.stringify(got)}`}`); if (!ok) failed++; };
try {
  await tab.send("Network.enable");
  await tab.send("Network.setCookie", { name, value, url: base, httpOnly: true });
  const plots = `document.querySelectorAll('#history svg.ch-svg').length`;
  const open = async (search) => {
    await tab.send("Page.navigate", { url: `${base}/app/host${search}` });
    assert.ok(await tab.until(`!!document.querySelector('#history')`, 15000), "history section");
    await tab.ev(`document.querySelector('#history').scrollIntoView({block:"start"})`);
    return tab.until(`${plots} >= 4`, 15000);
  };
  // Every path's box inside its svg, the line paths not empty.
  const geometry = `[...document.querySelectorAll('#history figure')].map((f) => {
    const svg = f.querySelector('svg.ch-svg'); if (!svg) return { key: f.dataset.testid, svg: false };
    const w = +svg.getAttribute('width');
    const boxes = [...svg.querySelectorAll('path')].map((p) => p.getBBox());
    const line = svg.querySelector('path.ch-line')?.getAttribute('d') ?? '';
    const ticks = [...svg.querySelectorAll('.ch-ticks text[text-anchor="end"]')].map((t) => t.textContent);
    return { key: f.dataset.testid, w, right: Math.max(0, ...boxes.map((b) => b.x + b.width)), left: Math.min(w, ...boxes.map((b) => b.x)), line: line.length, top: ticks.at(-1) };
  })`;

  // 30 days.
  check(await open("?range=30d&group=cpu"), "30d: the CPU plots draw");
  let g = await tab.ev(geometry);
  check(g.every((c) => c.right <= c.w - 10 + 1 && c.left >= 56 - 1), "30d: everything inside the plot", g.filter((c) => c.right > c.w - 9 || c.left < 55));
  const cores = g.filter((c) => /chart-cpu\.c\d+$/.test(c.key));
  check(cores.length > 0 && cores.every((c) => c.top === "100%"), "per-core CPU tops out at 100 %", cores.map((c) => c.top));
  await tab.shot(`${OUT}/host-history-30d.png`);

  // Live samples arrive every few seconds: the plots must not redraw.
  await tab.ev(`window.__plotMut = 0; window.__mo = new MutationObserver((r) => { window.__plotMut += r.length; });
    document.querySelectorAll('#history svg.ch-svg').forEach((s) => window.__mo.observe(s, { subtree: true, childList: true, attributes: true, characterData: true }))`);
  const sampleBefore = await tab.ev(`document.querySelector('[data-testid="host-sample"]')?.dataset.sampledAt`);
  await sleep(12000);
  const sampleAfter = await tab.ev(`document.querySelector('[data-testid="host-sample"]')?.dataset.sampledAt`);
  const mutations = await tab.ev(`window.__plotMut`);
  check(sampleBefore !== sampleAfter, "a live sample arrived meanwhile", { sampleBefore, sampleAfter });
  check(mutations === 0, "live samples do not redraw the plots", mutations);

  // Hover: synced crosshairs, and what a pointer move costs.
  const first = await inp.box('#history figure .ch-canvas');
  await tab.ev(`window.__long = []; new PerformanceObserver((l) => window.__long.push(...l.getEntries().map((e) => e.duration))).observe({ type: "longtask" })`);
  const t0 = Date.now();
  for (let i = 0; i <= 60; i++) { await inp.move(first.left + 70 + (first.width - 90) * (i / 60), first.y); await sleep(16); }
  const hoverMs = Date.now() - t0;
  const crosshairs = await tab.ev(`document.querySelectorAll('#history [data-testid="crosshair"]').length`);
  check(crosshairs === await tab.ev(plots), "the crosshair shows on every chart", { crosshairs });
  check(await tab.ev(`window.__plotMut`) === 0, "hovering does not redraw the plots");
  const long = await tab.ev(`window.__long`);
  console.log(`     hover: 61 moves in ${hoverMs} ms, long tasks ${JSON.stringify(long.map(Math.round))}`);
  await tab.shot(`${OUT}/host-history-hover.png`);
  await inp.move(5, 5);

  // Drag to zoom: the URL takes the window, the old charts stay while loading.
  const b = await inp.box('#history figure .ch-canvas');
  const z0 = Date.now();
  await inp.drag(b.left + 56 + (b.width - 66) * 0.3, b.y, b.left + 56 + (b.width - 66) * 0.6, b.y);
  const zoomed = await tab.until(`(() => { const p = new URLSearchParams(location.search); return +p.get('to') > +p.get('from') && +p.get('from') > 0; })()`, 4000);
  check(zoomed, "a drag zooms (from/to in the URL)", await tab.ev("location.search"));
  const kept = await tab.ev(`${plots}`);
  check(kept >= 4, "the charts stay on screen right after the zoom", kept);
  await tab.until(`!document.querySelector('#history[aria-busy="true"]')`, 10000);
  console.log(`     zoom: drag to redrawn window in ${Date.now() - z0} ms`);
  g = await tab.ev(geometry);
  check(g.every((c) => c.right <= c.w - 9 && c.line > 0), "zoomed: inside the plot, lines drawn", g.filter((c) => c.right > c.w - 9 || !c.line));

  // The toolbar steps, timed: click -> response (resource timing) -> drawn.
  check(await open("?range=7d&group=cpu"), "7d: the CPU plots draw");
  await tab.ev(`window.__long = []`);
  for (const label of ["Zoom in", "Zoom in", "Earlier", "Later", "Zoom out", "Zoom out", "Zoom in"]) {
    const word = label.split(" ").pop().replace("Earlier", "Earlier").replace("Later", "Later");
    const t = await tab.ev(`new Promise((done) => {
      const b = [...document.querySelectorAll('#history .moves button')].find((x) => x.textContent.includes(${q(word)}) && !x.disabled);
      if (!b) return done({ disabled: true });
      performance.clearResourceTimings(); window.__long = [];
      const t0 = performance.now();
      b.click();
      const tick = () => {
        const busy = document.querySelector('#history[aria-busy="true"]');
        const r = performance.getEntriesByType('resource').find((e) => e.name.includes('/host/history'));
        if (r && r.responseEnd > 0 && !busy) requestAnimationFrame(() => setTimeout(() => done({ fetchStart: Math.round(r.startTime - t0), fetch: Math.round(r.responseEnd - r.startTime), drawn: Math.round(performance.now() - t0), long: window.__long.map(Math.round) }), 0));
        else if (performance.now() - t0 > 10000) done({ timeout: true, busy: !!busy, r: !!r });
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })`, 20000).catch((e) => ({ error: String(e) }));
    console.log(`     ${label}: ${JSON.stringify(t)}`);
  }

  // The windows of the bug report: 1.7 days and 9 days, two weeks back.
  const day = 86400, now = Math.floor(Date.now() / 1000);
  for (const [from, to, label] of [[now - 16.6 * day, now - 14.9 * day, "1.7 days two weeks back"], [now - 16 * day, now - 7 * day, "9 days, ending a week ago"]]) {
    check(await open(`?range=30d&group=cpu&from=${Math.round(from)}&to=${Math.round(to)}`), `${label}: plots draw`);
    g = await tab.ev(geometry);
    check(g.some((c) => c.line > 0), `${label}: data shows`, g);
    check(g.every((c) => c.right <= c.w - 9), `${label}: nothing past the plot`, g.filter((c) => c.right > c.w - 9));
    await tab.shot(`${OUT}/host-history-${label.split(" ")[0]}.png`);
  }

  // Keyboard: focus a plot, step with the arrows, a live region reads it.
  await tab.ev(`document.querySelector('#history .ch-canvas').focus()`);
  await inp.key("ArrowRight"); await inp.key("ArrowRight");
  const read = await tab.ev(`document.querySelector('#history .ch-canvas [aria-live]')?.textContent ?? ''`);
  check(/:/.test(read), "the arrow keys read the plot", read);
} finally {
  await tab.close();
  browser.quit();
}
console.log(failed ? `${failed} failed` : "all ok");
process.exit(failed ? 1 : 0);
