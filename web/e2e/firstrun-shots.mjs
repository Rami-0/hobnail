import { setupCode } from "./setup-code.mjs";
// The first run as a new owner sees it, screenshot by screenshot: every
// guided-setup step, the board it creates and the Host and Containers
// pages. Made for an instance without Docker or host stats, which is what a
// quick `docker run` on a laptop gives, and for a fake Docker full of
// containers (web/e2e/fake-instance.sh start <image> <port> --n 0 --demo).
//   docker run -d --name hb-firstrun --user 1000:1000 --tmpfs /data:uid=1000,gid=1000,mode=0700 \
//     -e RH_LISTEN=0.0.0.0:3200 -p 127.0.0.1:3397:3200 <image>
//   HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/firstrun-shots.mjs http://127.0.0.1:3397
// The owner must not have finished setup: use a fresh instance each run.
// Pass the dev server's URL (5173) instead to shoot the client being edited.
// Options (pass through scripts/e2e.sh with E2E_ENV="ADD TICK PHONE"):
//   ADD=1    on the services step, add a link and connect a service (Pi-hole),
//            with a shot of the "Connect a service" list
//   TICK=n   tick the first n suggestions (the services step's checkboxes)
//   PHONE=1  also shoot the services step 390 px wide
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { launch, q, sleep } from "./cdp.mjs";

const base = new URL(process.argv[2] ?? "");
assert.ok(base.hostname === "127.0.0.1" && !["3200", "3300"].includes(base.port) && Number(base.port) > 1024, "a throwaway local instance or dev server");
const password = process.env.HB_PASSWORD, out = process.env.OUT;
assert.ok(password && out, "set HB_PASSWORD and OUT");
fs.mkdirSync(out, { recursive: true });
const tick = Number(process.env.TICK ?? 0);

const session = await fetch(new URL("/api/v1/session", base)).then((r) => r.json());
const signed = await fetch(new URL(session.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", base), {
  method: "POST", headers: { Origin: base.origin, "Content-Type": "application/json" }, body: JSON.stringify({ setup_code: setupCode, username: "owner", password }) });
assert.ok(signed.ok, `sign in ${signed.status}`);
const cookie = signed.headers.get("set-cookie").split(";")[0], split = cookie.indexOf("=");

const browser = await launch({ width: 1280, height: 860 });
const tab = await browser.tab();
let n = 0;
const shot = async (name) => { await sleep(700); await tab.shot(path.join(out, `${String(++n).padStart(2, "0")}-${name}.png`)); console.log("shot", name); };
const click = (sel) => tab.ev(`(() => { const e = document.querySelector(${q(sel)}); e?.click(); return !!e; })()`);
const clickText = (text) => tab.ev(`(() => { const e = [...document.querySelectorAll('button,[role=option],[role=menuitem]')].find((b) => b.textContent.trim() === ${q(text)}); e?.click(); return !!e; })()`);
const size = (width, height) => tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1.5, mobile: width < 700 });
const type = async (sel, text) => {
  await tab.ev(`(() => { const e = document.querySelector(${q(sel)}); e.focus(); e.select(); })()`);
  await tab.send("Input.insertText", { text });
};
try {
  for (const d of ["Page", "Runtime", "Network"]) await tab.send(d + ".enable");
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem('rh-theme','dark');` });
  await tab.send("Network.setCookie", { name: cookie.slice(0, split), value: cookie.slice(split + 1), url: base.origin, path: "/", httpOnly: true, sameSite: "Strict" });
  await size(1280, 860);
  await tab.send("Page.navigate", { url: new URL("/app/setup", base).href });
  assert.ok(await tab.until(`!!document.querySelector('[data-testid="setup-step"]')`, 20000), "the wizard opens");
  for (let i = 0; i < 8; i++) {
    const step = await tab.ev(`document.querySelector('[data-testid="setup-step"]')?.textContent`);
    await sleep(1500);
    const name = `setup-${step.toLowerCase().replace(/[^a-z]+/g, "-").replace(/-$/, "")}`;
    if (/choose what/i.test(step)) {
      await tab.until(`!document.body.textContent.includes("Looking for services")`, 8000);
      if (tick) {
        await tab.ev(`[...document.querySelectorAll('.setup .suggestions .checkbox')].slice(0, ${tick}).forEach((b) => b.click())`);
        await sleep(600);
      }
      if (process.env.ADD) {
        await clickText("Add a link");
        await sleep(300);
        await type('[data-testid="setup-selection"]:last-child input[id$="-name"]', "Router");
        await click('[data-testid="setup-connect"]');
        await tab.until(`!!document.querySelector('[data-testid="setup-provider"]')`, 5000);
        await shot(`${name}-connect`);
        await click('[data-testid="setup-provider"][data-provider="pihole"]');
        await sleep(500);
      }
      await tab.ev("scrollTo(0, 0)");
      await shot(name);
      const tall = await tab.ev("document.documentElement.scrollHeight");
      if (tall > 900) {
        await tab.ev("scrollTo(0, document.documentElement.scrollHeight)");
        await shot(`${name}-end`);
        await tab.ev("scrollTo(0, 0)");
      }
      if (process.env.PHONE) {
        await size(390, 844);
        await sleep(500);
        await shot(`${name}-phone`);
        await tab.ev("scrollTo(0, document.documentElement.scrollHeight)");
        await shot(`${name}-phone-end`);
        await size(1280, 860);
        await tab.ev("scrollTo(0, 0)");
      }
    } else if (/connect your/i.test(step) && process.env.ADD) {
      await type('.setup-item:has(input[name="url"]) input[name="url"]', "http://192.168.1.1/");
      await shot(name);
    } else await shot(name);
    if (await tab.ev(`!!document.querySelector('[data-testid="setup-create"]')`)) break;
    await tab.until(`!document.querySelector('[data-testid="setup-continue"]')?.disabled`, 5000);
    await tab.until(`document.querySelector('.setup-status')?.textContent === "Draft saved"`, 5000);
    await click('[data-testid="setup-continue"]');
    await tab.until(`document.querySelector('[data-testid="setup-step"]')?.textContent !== ${q(step)}`, 8000);
  }
  await tab.until(`!document.querySelector('[data-testid="setup-create"]')?.disabled`, 5000);
  await click('[data-testid="setup-create"]');
  assert.ok(await tab.until(`!!document.querySelector('[data-testid="board"], [data-testid="board-empty"]')`, 20000), "the board opens");
  await sleep(3000);
  await shot("board");
  await tab.send("Page.navigate", { url: new URL("/app/host", base).href });
  await tab.until(`!!document.querySelector('h1')`, 10000);
  await sleep(2500);
  await shot("host");
  await tab.send("Page.navigate", { url: new URL("/app/containers", base).href });
  await sleep(2500);
  await shot("containers");
} finally { await tab.close(); browser.quit(); }
