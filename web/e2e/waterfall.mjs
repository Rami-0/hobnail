import { setupCode } from "./setup-code.mjs";
// Where a cold page load spends its time: every request (start, first
// byte, end) against FCP, LCP and the main-thread long tasks, for one route
// and profile. A diagnostic for perf work; perf-check.mjs holds the budgets.
//   HB_PASSWORD=... scripts/e2e.sh web/e2e/waterfall.mjs <base URL> [path] [phone|desktop] [runs]
// e.g. scripts/e2e.sh web/e2e/waterfall.mjs http://127.0.0.1:3396 /app/containers phone 3
// Prints the median run's waterfall, a one-line summary per run and one
// `RESULT {"fcp","lcp","long"}` line per run (scripts/perf-ab.sh reads those).
// The cache is disabled, as in perf-check, unless WARM=1 (load once, then
// measure the second, cached load). LATENCY=<ms> adds that round trip to
// every request (a VPN or Tailscale link). PROFILE=1 also prints the top
// self-time functions of the load (V8 sampling profiler).
// Throwaway instances only (3395-3399).
import { launch, sleep } from "./cdp.mjs";

const base = new URL(process.argv[2] ?? "");
const route = process.argv[3] ?? "/app/containers";
const profile = process.argv[4] ?? "desktop";
const runs = Number(process.argv[5] ?? 3);
if (!/^339[5-9]$/.test(base.port)) throw new Error("throwaway instances only (ports 3395-3399)");
const password = process.env.HB_PASSWORD;
if (!password) throw new Error("set HB_PASSWORD");

const session = await fetch(new URL("/api/v1/session", base)).then((r) => r.json());
const signed = await fetch(new URL(session.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", base), {
  method: "POST", headers: { Origin: base.origin, "Content-Type": "application/json" },
  body: JSON.stringify({ setup_code: setupCode, username: "admin", password }),
});
if (!signed.ok) throw new Error(`sign in: HTTP ${signed.status}`);
const [cookieName, cookieValue] = signed.headers.get("set-cookie").split(";")[0].split("=");

const phone = profile === "phone";
const OBSERVE = `(() => {
  window.__wf = { lcp: 0, lcpEl: "", fcp: 0, long: [] };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) { window.__wf.lcp = e.startTime; const el = e.element; window.__wf.lcpEl = el ? el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : "") : ""; } }).observe({ type: "largest-contentful-paint", buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === "first-contentful-paint") window.__wf.fcp = e.startTime; }).observe({ type: "paint", buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__wf.long.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: "longtask", buffered: true });
})();`;

const results = [];
for (let i = 0; i < runs; i++) {
  const browser = await launch(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  try {
    const tab = await browser.tab();
    await tab.send("Network.enable");
    await tab.send("Network.setCacheDisabled", { cacheDisabled: process.env.WARM !== "1" });
    // LATENCY=<ms>: every request pays that round trip (a VPN or Tailscale link).
    if (Number(process.env.LATENCY ?? 0) > 0) await tab.send("Network.emulateNetworkConditions", { offline: false, latency: Number(process.env.LATENCY), downloadThroughput: -1, uploadThroughput: -1 });
    await tab.send("Network.setCookie", { name: cookieName, value: cookieValue, url: base.origin });
    await tab.send("Page.enable");
    await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: OBSERVE });
    if (phone) {
      await tab.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
      await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true });
      await tab.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    }
    // WARM=1: load once (after the observers are set up) to fill the HTTP cache, then measure the second load.
    if (process.env.WARM === "1") { await tab.send("Page.navigate", { url: new URL(route, base).href }); await tab.once("Page.loadEventFired", 30000); await sleep(1500); }
    const req = new Map();
    let t0 = 0;
    tab.on("Network.requestWillBeSent", (p) => {
      if (!t0 && p.type === "Document") t0 = p.timestamp;
      req.set(p.requestId, { url: p.request.url.replace(base.origin, ""), type: p.type, start: p.timestamp, prio: p.request.initialPriority });
    });
    tab.on("Network.responseReceived", (p) => { const r = req.get(p.requestId); if (r) r.ttfb = p.timestamp; });
    tab.on("Network.loadingFinished", (p) => { const r = req.get(p.requestId); if (r) { r.end = p.timestamp; r.bytes = p.encodedDataLength; } });
    const profiling = process.env.PROFILE === "1";
    if (profiling) { await tab.send("Profiler.enable"); await tab.send("Profiler.setSamplingInterval", { interval: 200 }); await tab.send("Profiler.start"); }
    await tab.send("Page.navigate", { url: new URL(route, base).href });
    await tab.once("Page.loadEventFired", 30000);
    await sleep(2500);
    if (profiling) {
      // Self time per function (and per script) from navigation to now.
      const { profile: prof } = (await tab.send("Profiler.stop")).result;
      const byId = new Map(prof.nodes.map((n) => [n.id, n]));
      const self = new Map();
      const dt = prof.timeDeltas; let k = 0;
      for (const id of prof.samples) { const n = byId.get(id); const f = n.callFrame; const key = `${f.functionName || "(anon)"} ${f.url.replace(base.origin, "").replace(/^.*\/assets\//, "")}:${f.lineNumber}`; self.set(key, (self.get(key) ?? 0) + (dt[k++] ?? 0)); }
      const top = [...self.entries()].toSorted((a, b) => b[1] - a[1]).slice(0, 30);
      console.log(`profile run ${i + 1}: top self time (ms)`);
      for (const [key, us] of top) console.log(`  ${(us / 1000).toFixed(1).padStart(7)}  ${key.slice(0, 120)}`);
    }
    const wf = await tab.ev("window.__wf");
    const ms = (t) => (t ? Math.round((t - t0) * 1000) : null);
    const rows = [...req.values()].filter((r) => r.start >= t0).map((r) => Object.assign(r, { s: ms(r.start), f: ms(r.ttfb), e: ms(r.end) })).toSorted((a, b) => a.s - b.s);
    results.push({ fcp: Math.round(wf.fcp), lcp: Math.round(wf.lcp), lcpEl: wf.lcpEl, long: wf.long, rows });
    console.log("RESULT " + JSON.stringify({ fcp: Math.round(wf.fcp), lcp: Math.round(wf.lcp), long: Math.max(0, ...wf.long.map((l) => l[1])) }));
    console.log(`run ${i + 1}: FCP ${Math.round(wf.fcp)} ms, LCP ${Math.round(wf.lcp)} ms (${wf.lcpEl}), long tasks ${JSON.stringify(wf.long)}, ${rows.length} requests, last end ${Math.max(...rows.map((r) => r.e ?? 0))} ms`);
    await tab.close();
  } finally {
    browser.quit();
  }
}
const median = results.toSorted((a, b) => a.lcp - b.lcp)[Math.floor(results.length / 2)];
console.log(`\nmedian run (${profile} ${route}): FCP ${median.fcp}, LCP ${median.lcp} (${median.lcpEl})`);
console.log("start  ttfb   end   bytes  type        url");
for (const r of median.rows) {
  console.log(`${String(r.s).padStart(5)} ${String(r.f ?? "").padStart(5)} ${String(r.e ?? "").padStart(5)} ${String(r.bytes ?? "").padStart(7)}  ${r.type.padEnd(10)}  ${r.url.slice(0, 90)}`);
}
console.log("long tasks [start, duration]:", JSON.stringify(median.long));
