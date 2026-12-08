// The "new version available" notice (src/updates.rs), against a throwaway
// instance whose database already knows a newer release (the key
// `updates.latest` in `kv`). What must hold:
// - the sidebar foot shows the newer version as a link to its notes;
// - Settings › General › Updates shows it as available, with the checks;
// - switching the check off hides the notice; switching it on shows it again.
//   HB_PASSWORD=... E2E_ENV="HB_USER EXPECT" HB_USER=admin EXPECT=0.1.3 OUT=... \
//     scripts/e2e.sh web/e2e/update-check.mjs http://127.0.0.1:3397
import assert from "node:assert/strict";
import { launch, sleep } from "./cdp.mjs";

const base = (process.argv[2] ?? "").replace(/\/+$/, "");
assert.ok(/^339[5-9]$/.test(new URL(base).port), "a throwaway instance on 3395-3399");
const password = process.env.HB_PASSWORD, username = process.env.HB_USER || "admin", origin = new URL(base).origin;
const expect = process.env.EXPECT;
assert.ok(password && expect, "set HB_PASSWORD and EXPECT (the newer version the database knows)");
const OUT = process.env.OUT || "/tmp";

const signed = await fetch(base + "/api/login", {
  method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) });
assert.ok(signed.ok, `sign in ${signed.status}`);
const [name, value] = signed.headers.get("set-cookie").split(";")[0].split("=");

const browser = await launch({ width: 1440, height: 1000 });
const tab = await browser.tab();
let failed = 0;
const check = (ok, what, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `: ${JSON.stringify(got)}`}`); if (!ok) failed++; };
const notice = `document.querySelector('[data-testid="update-available"]')`;
const open = async (path, ready) => {
  await tab.send("Page.navigate", { url: base + path });
  return tab.until(ready, 15000);
};
const switchState = `document.querySelector('[data-testid="settings-updates"] [role="switch"]')?.getAttribute('aria-checked')`;
const flip = async (want) => {
  await tab.ev(`document.querySelector('[data-testid="settings-updates"] [role="switch"]').click()`);
  return tab.until(`${switchState} === ${JSON.stringify(String(want))}`, 8000);
};
try {
  await tab.send("Network.enable");
  await tab.send("Network.setCookie", { name, value, url: base, httpOnly: true });

  check(await open("/app/host", `!!document.querySelector('.side-foot')`), "the app loads");
  check(await tab.until(`!!${notice}`, 8000), "the sidebar shows the newer version");
  const link = await tab.ev(`(() => { const a = ${notice}; return a && { text: a.textContent, href: a.href, target: a.target, title: a.title }; })()`);
  check(link?.text.startsWith(`v${expect}`), `it names v${expect}`, link);
  check(/^https:\/\/github\.com\/Rami-0\/hobnail\/releases\/tag\/v/.test(link?.href ?? "") && link.target === "_blank", "it links to the release notes in a new tab", link);
  check(/install\.sh upgrade/.test(link?.title ?? ""), "its tooltip says how to upgrade", link?.title);
  await tab.shot(`${OUT}/update-sidebar.png`);

  check(await open("/app/settings/general", `!!document.querySelector('[data-testid="settings-updates"]')`), "Settings › General has Updates");
  const text = await tab.ev(`document.querySelector('[data-testid="settings-updates"]').innerText`);
  check(text.includes(`v${expect}`) && text.includes("(available)") && /Next check/.test(text) && /install\.sh upgrade/.test(text), "it shows the newer release, the next check and how to upgrade", text);
  check(await tab.ev(switchState) === "true", "the check is on by default");
  await tab.ev(`document.querySelector('[data-testid="settings-updates"]').scrollIntoView({block:"center"})`);
  await sleep(300);
  await tab.shot(`${OUT}/update-settings.png`);

  check(await flip(false), "switching it off saves");
  check(await open("/app/host", `!!document.querySelector('.side-foot .ver')`), "back in the app");
  await sleep(500);
  check(!(await tab.ev(`!!${notice}`)), "off: no notice in the sidebar");
  await tab.shot(`${OUT}/update-off.png`);

  check(await open("/app/settings/general", `!!document.querySelector('[data-testid="settings-updates"]')`), "Settings again");
  check(await flip(true), "switching it back on saves");
  check(await open("/app/host", `!!document.querySelector('.side-foot')`), "back in the app");
  check(await tab.until(`!!${notice}`, 8000), "on again: the notice is back");
} finally {
  await tab.close();
  browser.quit();
}
console.log(failed ? `${failed} failed` : "all ok");
process.exit(failed ? 1 : 0);
