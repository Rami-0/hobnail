import { setupCode } from "./setup-code.mjs";
// Docker disk when Docker refuses it: a fake Docker that answers /system/df
// with 403, as tecnativa/docker-socket-proxy does without SYSTEM=1. Run
// only against a throwaway fake-instance started with --df-forbidden on
// 3300 or 3395–3399 (scripts/e2e-ci.sh does that):
//   scripts/e2e-ci.sh <image> disk-check
// Checks: the Host section names the setting (SYSTEM=1) and offers no
// retry; a jump to /app/host#docker-disk keeps the section heading below
// the sticky top bar; the board tile reads once when it is drawn and fails,
// not twice (a faster retry timer is not an extra read). No npm dependencies.
import fs from "node:fs";
import path from "node:path";
import { launch, input, recorder, sleep, CSP_LISTENER } from "./cdp.mjs";

const base = (process.argv[2] ?? "").replace(/\/+$/, "");
const target = new URL(base);
const fixturePort = /^(339[5-9]|34[0-9]{2})$/.test(target.port) || (target.hostname === "127.0.0.1" && target.port === "3300");
if (!["http:", "https:"].includes(target.protocol) || !fixturePort || !process.env.HB_PASSWORD || !process.env.OUT) {
  throw new Error("usage: HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/disk-check.mjs http://127.0.0.1:3396");
}
const PW = process.env.HB_PASSWORD, OUT = process.env.OUT, origin = target.origin;
fs.mkdirSync(OUT, { recursive: true });
const browser = await launch(); const tab = await browser.tab(); const inp = input(tab); const rec = recorder(tab, origin);
rec.allow(({ url, status }) => new URL(url).pathname === "/api/v1/docker/disk" && status === 503 ? "Docker is measuring disk use" : false);
for (const domain of ["Page", "Runtime", "Network", "Log"]) await tab.send(`${domain}.enable`);
await tab.send("Runtime.addBinding", { name: "__hbCsp" });
await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: CSP_LISTENER });
await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

let checks = 0, failed = 0;
const check = (ok, message) => { checks++; if (!ok) failed++; console.log(`${ok ? "ok" : "FAIL"} ${message}`); if (!ok) throw new Error(message); };
const wait = async (expression, label = expression, ms = 10000) => check(await tab.until(expression, ms), label);
const go = async (route, ready, label) => { await tab.send("Page.navigate", { url: base + route }); await wait(ready, label ?? `${route} is drawn`); };
const fill = async (selector, text) => { await inp.click(selector); await inp.key("a", { modifiers: 2 }); await inp.key("Backspace"); await inp.type(text); };
const visible = (test) => `!!document.querySelector('[data-testid="${test}"]')`;
// The refusal is what this check is about.
rec.allow(({ url, status }) => new URL(url).pathname === "/api/v1/docker/disk" && status === 502 ? "the fake proxy refuses /system/df" : false);
const diskReads = [];
tab.on("Network.requestWillBeSent", ({ request }) => { if (new URL(request.url).pathname === "/api/v1/docker/disk") diskReads.push(Date.now()); });

try {
  await go("/app", '!!document.querySelector("form")', "the sign-in or onboarding form");
  const onboarding = await tab.ev(visible("onboarding")); const form = onboarding ? "onboarding" : "login";
  await fill(`form[data-testid="${form}"] input[name="username"]`, "admin"); await fill(`form[data-testid="${form}"] input[name="password"]`, PW);
  if (onboarding) {
    await fill('form[data-testid="onboarding"] input[name="setup_code"]', setupCode);
    await fill('form[data-testid="onboarding"] input[name="confirm"]', PW);
  }
  await inp.click(`form[data-testid="${form}"] button[type="submit"]`);
  await wait(`${visible("user")} || ${visible("setup-step")}`, "signed in through the browser");
  if (await tab.ev(visible("setup-step"))) {
    await wait(`document.querySelector('[data-testid="setup-skip"]')?.matches("button:not(:disabled)")`, "setup can be skipped");
    await inp.click('[data-testid="setup-skip"]');
    await wait(`document.querySelector('[data-testid="setup-step"]')?.textContent === "Create your board"`, "Skip reaches the last step");
    await inp.click('[data-testid="setup-create"]');
    await wait(visible("board"), "guided setup creates Home");
  }

  // ---- the Host section: the setting named, no retry, heading in view ----
  // A short viewport forces the legacy bookmark to scroll even on the compact Storage tab.
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 450, deviceScaleFactor: 1, mobile: false });
  await go("/app/host#docker-disk", visible("docker-disk-error"), "a jump to the Docker disk section shows its error");
  const note = await tab.ev(`document.querySelector('[data-testid="docker-disk-error"]').textContent`);
  check(note.includes("SYSTEM=1") && !/try again later/i.test(note), `the refusal names the setting (${note})`);
  check(await tab.ev(`![...document.querySelectorAll("#docker-disk button")].some((b) => /try again/i.test(b.textContent))`), "and offers no Try again (asking again does not help)");
  const jump = await tab.ev(`(() => { const h = document.getElementById("dd-h").getBoundingClientRect(); const top = document.querySelector("header.top").getBoundingClientRect(); return { heading: h.top, bar: top.bottom, y: scrollY, visible: h.bottom <= innerHeight }; })()`);
  check(jump.y > 0 && jump.heading >= jump.bar && jump.visible, `the jump keeps the heading below the top bar (heading ${jump.heading}, bar ${jump.bar})`);
  await tab.shot(path.join(OUT, "host-disk-forbidden.png"));

  await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  // ---- the tile: one read when drawn, even though it fails ----
  const boardId = await tab.ev(`(async () => (await (await fetch("/api/v1/bootstrap")).json()).home_board)()`);
  await go(`/app/boards/${boardId}`, visible("board-add-widget"), "Home board");
  await inp.click('[data-testid="board-add-widget"]'); await wait(visible("hobnail-widgets"), "Add widget opens the picker");
  await inp.click('[data-testid="hobnail-add"][data-widget="docker_disk"]');
  await wait(`${visible("board-edit")} && !${visible("board-editor")}`, "the Docker disk tile adds in one click");
  const from = Date.now();
  await go(`/app/boards/${boardId}`, `!!document.querySelector('.hobnail-widget[data-view="docker_disk"]')`, "the board draws the tile");
  await wait(`/SYSTEM=1/.test(document.querySelector('.hobnail-widget[data-view="docker_disk"]')?.textContent ?? "")`, "the tile says what refused it");
  await sleep(8000);
  const reads = diskReads.filter((at) => at >= from).length;
  check(reads === 1, `the tile read once in 8 s after it was drawn and failed (${reads})`);
  await tab.shot(path.join(OUT, "tile-forbidden.png"));

  await sleep(250);
  check(rec.csp.length === 0, `zero CSP violations (${rec.csp.length})`);
  check(rec.exceptions.length === 0, `zero uncaught exceptions (${rec.exceptions.length})`);
  check(rec.failed.length === 0, `zero unexpected HTTP/network failures (${rec.failed.join("; ")})`);
} catch (error) { failed++; console.error(error.stack); await tab.shot(path.join(OUT, "failure.png")); }
finally {
  fs.writeFileSync(path.join(OUT, "disk-result.json"), JSON.stringify({ checks, failed, diskReads, recorder: rec }, null, 2));
  await tab.close(); browser.quit();
}
console.log(`${checks} checks; ${failed} failures; screenshots: ${OUT}`); process.exitCode = failed ? 1 : 0;
