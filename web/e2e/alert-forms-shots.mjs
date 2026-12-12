import { setupCode } from "./setup-code.mjs";
// Screenshots of the Alerts page's rule and channel dialogs, one per kind,
// dark and light, desktop and phone:
//   HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/alert-forms-shots.mjs http://127.0.0.1:3397 [list]
// Signs in (or onboards the owner) on a throwaway instance and writes
// rule-<kind>-<theme>-<width>.png and channel-<type>-<theme>-<width>.png to OUT.
import assert from "node:assert/strict";
import path from "node:path";
import { input, launch, q, rejectLiveUrl, sleep } from "./cdp.mjs";

const base = new URL(process.argv[2] ?? "");
rejectLiveUrl(base.href);
// A second argument "list" takes only the page's lists (alerts-*.png).
const only = process.argv[3];
const password = process.env.HB_PASSWORD;
const out = process.env.OUT;
assert.ok(password && out, "set HB_PASSWORD and OUT");

async function call(route, method = "GET", body, session) {
  const r = await fetch(new URL(route, base), { method, headers: { Origin: base.origin, "Content-Type": "application/json", ...(session ? { Cookie: session.cookie, "X-RH-CSRF": session.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, cookie: r.headers.get("set-cookie")?.split(";")[0] };
}
const boot = (await call("/api/v1/session")).data;
const login = await call(boot.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", "POST", { setup_code: setupCode, username: "admin", password });
assert.ok(login.status < 300, `sign in: ${login.status}`);
const owner = { cookie: login.cookie, csrf: login.data.csrf };
// One channel, so "Send to" has something to tick.
const cfg = (await call("/api/settings/notifications", "GET", undefined, owner)).data;
if (!cfg.channels.some((c) => c.id === "ops-webhook")) {
  await call("/api/settings/channels", "POST", { base_hash: cfg.hash, action: "add", item: { name: "ops-webhook", type: "webhook", url: "http://127.0.0.1:1/hook" } }, owner);
}

const editor = '[data-testid="settings-edit"]';
const browser = await launch();
const tab = await browser.tab();
const inp = input(tab);
try {
  for (const d of ["Page", "Network", "Runtime"]) await tab.send(d + ".enable");
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: `try{localStorage.setItem("rh-tour-done","1")}catch{};addEventListener("beforeunload",(e)=>e.stopImmediatePropagation(),true)` });
  const eq = owner.cookie.indexOf("=");
  await tab.send("Network.setCookie", { name: owner.cookie.slice(0, eq), value: owner.cookie.slice(eq + 1), url: base.origin, httpOnly: true, sameSite: "Strict", path: "/" });
  const open = async (route) => {
    await tab.send("Page.navigate", { url: new URL(route, base).href });
    assert.ok(await tab.until(`!!document.querySelector(${q(editor)})`, 15000), route);
    await sleep(500);
  };
  for (const [width, height, mobile] of [[1440, 1000, false], [390, 844, true]]) {
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile });
    for (const theme of ["dark", "light"]) {
      await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
      if (only !== "list") {
      await open("/app/alerts?add=rule");
      for (const kind of ["container", "host", "http", "log_match", "widget"]) {
        await inp.click(`${editor} .pick[data-value=${q(kind)}]`);
        await sleep(250);
        await tab.shot(path.join(out, `rule-${kind}-${theme}-${width}.png`));
      }
      await inp.click(`${editor} .form-more > summary`);
      await sleep(300);
      await tab.ev(`document.querySelector(${q(editor + " .form-more")}).scrollIntoView({ block: "start" })`);
      await sleep(200);
      await tab.shot(path.join(out, `rule-more-${theme}-${width}.png`));
      await open("/app/alerts?add=channel");
      for (const type of ["webhook", "telegram", "resend", "smtp"]) {
        await inp.click(`${editor} button[aria-label="Type"]`);
        assert.ok(await tab.until(`!!document.querySelector('[role="option"][data-value=${q(type)}]')`, 5000), `option ${type}`);
        if (type === "webhook") await tab.shot(path.join(out, `channel-types-${theme}-${width}.png`));
        await inp.click(`[role="option"][data-value=${q(type)}]`);
        await sleep(450);
        await tab.shot(path.join(out, `channel-${type}-${theme}-${width}.png`));
      }
      }
      await tab.send("Page.navigate", { url: new URL("/app/alerts", base).href });
      assert.ok(await tab.until(`!!document.querySelector('[data-testid="settings-rule-list"]')`, 15000), "the lists");
      await tab.ev(`document.querySelector('[data-testid="alerts-manage"]').scrollIntoView({ block: "start" })`);
      await sleep(600);
      await tab.shot(path.join(out, `alerts-${theme}-${width}.png`));
    }
  }
  console.log("shots written to OUT");
} finally {
  await tab.close();
  browser.quit();
}
