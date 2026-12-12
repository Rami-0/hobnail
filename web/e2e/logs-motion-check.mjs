import { setupCode } from "./setup-code.mjs";
// Logs in motion (docs/design/redesign/GOAL.md, stage 3), in real time (no
// virtual time): a throwaway instance in headless Chromium, each motion
// sampled frame by frame with requestAnimationFrame.
//   - A pane ticked in the list comes in from the side while the others
//     glide to their new places; a closed pane fades and shrinks away, then
//     leaves the document, and the others glide back.
//   - JSON in a line drops open and lifts away when folded again.
//   - "Jump to latest" rises in when the reader scrolls up and sinks out
//     (an inert copy without the test id) when they jump back.
//   - A container page's tab body rises in when the tab changes.
//   - Still: with the Off setting and with prefers-reduced-motion the same
//     changes land at once (no frame in between, nothing left behind).
//   HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/logs-motion-check.mjs http://127.0.0.1:3395
// Exits 1 on a failed step. Refuses anything but 3395-3399.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { input, launch, q, sleep } from "./cdp.mjs";

const base = new URL(process.argv[2] ?? "");
assert.ok(/^339[5-9]$/.test(base.port), "a throwaway instance on 3395-3399");
const password = process.env.HB_PASSWORD, out = process.env.OUT;
assert.ok(password && out, "set HB_PASSWORD and OUT");
fs.mkdirSync(out, { recursive: true });

const session = await fetch(new URL("/api/v1/session", base)).then((r) => r.json());
const signed = await fetch(new URL(session.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", base), {
  method: "POST", headers: { Origin: base.origin, "Content-Type": "application/json" }, body: JSON.stringify({ setup_code: setupCode, username: "admin", password }) });
assert.ok(signed.ok, `sign in ${signed.status}`);
const cookie = signed.headers.get("set-cookie").split(";")[0], split = cookie.indexOf("=");

// In the page: record `props` of the first match of `sel` on every frame for `ms`.
const RECORDER = `window.__rec = (sel, props, ms) => {
  const out = []; window.__out = out; const t0 = performance.now();
  const tick = () => {
    const el = document.querySelector(sel);
    if (el) { const cs = getComputedStyle(el); out.push(props.map((p) => cs[p]).join(" | ")); } else out.push(null);
    if (performance.now() - t0 < ms) requestAnimationFrame(tick); else window.__done = true;
  };
  window.__done = false; requestAnimationFrame(tick);
};`;

const failures = [];
const results = [];
const browser = await launch();
try {
  for (const mode of ["lively", "off", "reduced"]) {
    const tab = await browser.tab(), inp = input(tab);
    const step = async (name, fn) => {
      try { await fn(); results.push(`ok   ${mode}: ${name}`); console.log(`ok   ${mode}: ${name}`); }
      catch (e) { failures.push(`${mode}: ${name}: ${e.message}`); console.log(`FAIL ${mode}: ${name}: ${e.message}`); await tab.shot(path.join(out, `${mode}-${name.replace(/\W+/g, "-")}-failure.png`)); }
    };
    const wait = async (expr, msg, ms = 12000) => assert.ok(await tab.until(expr, ms), msg);
    const record = async (sel, props, ms, action) => {
      await tab.ev(`window.__rec(${q(sel)}, ${q(props)}, ${ms})`);
      await action();
      await wait("window.__done === true", "recorder finished", ms + 4000);
      return tab.ev("window.__out");
    };
    // Distinct states seen while something was on screen.
    const states = (samples) => [...new Set(samples.filter((s) => s !== null))];
    const moving = (samples, label) => assert.ok(states(samples).length >= 3, `${label}: ${states(samples).length} distinct frames (${states(samples).slice(0, 4).join(" / ")})`);
    const landed = (samples, label) => assert.ok(states(samples).length <= 1, `${label}: ${states(samples).length} distinct frames, expected none in between (${states(samples).slice(0, 4).join(" / ")})`);
    const expect = mode === "lively" ? moving : landed;
    try {
      for (const d of ["Page", "Runtime", "Network"]) await tab.send(d + ".enable");
      await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem('rh-theme','dark');localStorage.setItem('rh-motion',${q(mode === "off" ? "off" : "lively")});` + RECORDER });
      if (mode === "reduced") await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      await tab.send("Network.setCookie", { name: cookie.slice(0, split), value: cookie.slice(split + 1), url: base.origin, path: "/", httpOnly: true, sameSite: "Strict" });
      await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await tab.send("Page.navigate", { url: new URL("/app/logs?c=svc001,svc002", base).href });
      await wait('document.querySelectorAll("[data-testid=log-pane]").length === 2 && !!document.querySelector("[data-log-id]")', "two panes");
      await sleep(600);

      await step("a ticked pane comes in, the others glide", async () => {
        const samples = await record('[data-pane="svc003"]', ["opacity", "transform"], 900,
          () => inp.click('.lpick-side .lpick-i:has(a[href$="/svc003/logs"]) [role="checkbox"]'));
        await wait('document.querySelectorAll("[data-testid=log-pane]").length === 3', "three panes");
        expect(samples, "new pane");
        assert.equal(await tab.ev('new URL(location.href).searchParams.get("c")'), "svc001,svc002,svc003");
        if (mode === "lively") await tab.shot(path.join(out, "lively-three-panes.png"));
      });
      await step("the first pane glides when a pane closes", async () => {
        await sleep(700);
        const samples = await record('[data-pane="svc001"]', ["transform"], 900,
          () => tab.ev('document.querySelector("[data-pane=svc003] header>a[aria-label^=Close]").click()'));
        await wait('document.querySelectorAll("[data-testid=log-pane]").length === 2', "back to two panes");
        expect(samples, "staying pane");
      });
      await step("a closed pane fades away, then leaves", async () => {
        await sleep(700);
        const samples = await record('[data-pane="svc002"]', ["opacity", "transform"], 900,
          () => tab.ev('document.querySelector("[data-pane=svc002] header>a[aria-label^=Close]").click()'));
        await wait('document.querySelectorAll("[data-testid=log-pane]").length === 1', "one pane");
        expect(samples, "closing pane");
        assert.equal(samples.at(-1), null, "the closed pane left the document");
        assert.equal(await tab.ev('new URL(location.href).searchParams.get("c")'), "svc001");
      });

      await tab.send("Page.navigate", { url: new URL("/app/containers/svc001/logs", base).href });
      await wait('!!document.querySelector("[data-testid=log-body] [data-log-id]")', "single pane");
      await sleep(800);
      await step("Jump to latest rises in and sinks out", async () => {
        await tab.ev('[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Pause").click()');
        await wait('document.querySelector("[data-testid=log-pane]").dataset.state === "paused"', "paused");
        const box = await inp.box('[data-testid="log-body"]', false);
        const inSamples = await record('[data-testid="log-latest"]', ["opacity", "transform"], 700,
          () => tab.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: box.x, y: box.y, deltaX: 0, deltaY: -600 }));
        await wait('!!document.querySelector("[data-testid=log-latest]")', "pill shown");
        expect(inSamples, "pill in");
        const outSamples = await record(".log-jump", ["opacity", "transform"], 700,
          () => tab.ev('document.querySelector("[data-testid=log-latest]").click()'));
        await wait('!document.querySelector(".log-jump")', "pill gone", 3000);
        if (mode === "lively") {
          expect(outSamples, "pill out");
        } else {
          // It stays until the pane's next frame answers the jump, unmoved, and leaves no copy.
          landed(outSamples, "pill out");
          assert.ok(await tab.ev('!document.querySelector(".log-jump.leaving")'), "no copy sinking out");
        }
        assert.ok(await tab.ev('!document.querySelector("[data-testid=log-latest]")'), "no pill with a test id after the jump");
      });
      await step("JSON drops open and lifts away", async () => {
        await inp.click('[data-testid="filter"]'); await inp.type("JSON request");
        await wait('!!document.querySelector(".log-current details summary")', "a JSON line");
        await sleep(400);
        await tab.ev('document.querySelector(".log-current details").dataset.probe = ""');
        const open = await record("[data-probe] pre", ["opacity", "transform"], 600, () => tab.ev('document.querySelector("[data-probe] summary").click()'));
        assert.ok(await tab.ev('document.querySelector("[data-probe]")?.open === true'), "opened at once");
        expect(open, "JSON open");
        await sleep(300);
        const shut = await record("[data-probe] pre", ["opacity", "transform"], 600, () => tab.ev('document.querySelector("[data-probe] summary").click()'));
        await wait('document.querySelector("[data-probe]")?.open === false', "folded", 3000);
        expect(shut, "JSON close");
      });
      await step("a tab's body rises in", async () => {
        await tab.send("Page.navigate", { url: new URL("/app/containers/svc001", base).href });
        await wait('!!document.querySelector(".cd-body")', "container page");
        await sleep(800);
        const samples = await record(".cd-body", ["opacity", "transform"], 700, () => inp.click('[data-testid="ctr-tabs"] a[href*="tab=inspect"]'));
        await wait('!!document.querySelector("[data-testid=container-inspect]")', "Inspect");
        expect(samples, "tab body");
      });

      if (mode === "lively") await step("the viewer's list shows the ticked container, and its filter looks like the search box (R-17)", async () => {
        await tab.send("Page.navigate", { url: new URL("/app/logs?c=svc001", base).href });
        await wait('document.querySelectorAll(".lpick-side .lpick-i").length > 40', "the list");
        const last = await tab.ev('[...document.querySelectorAll(".lpick-side .lpick-i .lpick-nm")].at(-1).getAttribute("href").split("/").at(-2)');
        await tab.send("Page.navigate", { url: new URL(`/app/logs?c=${encodeURIComponent(decodeURIComponent(last))}`, base).href });
        await wait('!!document.querySelector(".lpick-side .lpick-i.on")', "the ticked row");
        await sleep(500);
        const r = await tab.ev(`(() => { const box = document.querySelector(".lpick-scroll").getBoundingClientRect(), on = document.querySelector(".lpick-side .lpick-i.on").getBoundingClientRect(); return { seen: on.top >= box.top - 1 && on.bottom <= box.bottom + 1, scrolled: document.querySelector(".lpick-scroll").scrollTop }; })()`);
        assert.ok(r.seen && r.scrolled > 0, `the ticked container is in the list's view: ${JSON.stringify(r)}`);
        const borders = await tab.ev(`[getComputedStyle(document.querySelector(".lpick-side > .in")).borderTopColor, getComputedStyle(document.querySelector(".searchbox")).borderTopColor]`);
        assert.equal(borders[0], borders[1], "the list's filter and the search box share their border");
      });
    } catch (e) { failures.push(`${mode}: ${e.stack}`); await tab.shot(path.join(out, `${mode}-failure.png`)); }
    finally { await tab.close(); }
  }
} finally { browser.quit(); fs.writeFileSync(path.join(out, "results.json"), JSON.stringify({ results, failures }, null, 2)); }
console.log(`${results.length} steps ok; ${failures.length} failed`);
for (const f of failures) console.error("FAIL " + f);
process.exitCode = failures.length ? 1 : 0;
