import { setupCode } from "./setup-code.mjs";
// Alert rules and channels end to end, through the Alerts page, against a
// throwaway fake instance started with --m2-fixtures (its fixture server
// takes webhook deliveries at /fixture/hook and serves a reading that fails
// or succeeds on demand):
//   web/e2e/fake-instance.sh start <image> 3398 --m2-fixtures   (prints the fixture control URL)
//   HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/alerts-check.mjs http://127.0.0.1:3398 http://127.0.0.1:<fixture port>
// At 1440 dark, as the owner:
//   - a webhook channel is added in the channel editor ("Save and send
//     test": the test arrives), and "Send test" on its row arrives again;
//   - an HTTP rule is added in the rule editor (the "Website check" card,
//     the reading, checked every 5 s under More options, the channel
//     already ticked); with the reading failing it fires: Alerts
//     shows it firing (the count, the incident with its rule) and the
//     channel receives the firing message;
//   - with the reading good again it resolves: Alerts shows nothing firing
//     and the channel receives the recovery message;
//   - a channel a rule uses cannot be deleted; the rule, then the channel,
//     are deleted in the page and leave the config.
// Fails on CSP violations, console errors, exceptions or failed requests.
import assert from "node:assert/strict";
import path from "node:path";
import { CSP_LISTENER, input, launch, q, recorder, sleep } from "./cdp.mjs";

const base = new URL(process.argv[2] ?? "");
const fixture = new URL(process.argv[3] ?? "");
assert.ok(/^(339[5-9]|34[0-9]{2})$/.test(base.port), "a throwaway instance on 3395-3399");
assert.equal(fixture.hostname, "127.0.0.1", "the fixture control URL fake-instance.sh printed");
const password = process.env.HB_PASSWORD;
const out = process.env.OUT;
assert.ok(password && out, "set HB_PASSWORD and OUT");

async function call(route, method = "GET", body, session) {
  const r = await fetch(new URL(route, base), { method, headers: { Origin: base.origin, "Content-Type": "application/json", ...(session ? { Cookie: session.cookie, "X-RH-CSRF": session.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, cookie: r.headers.get("set-cookie")?.split(";")[0] };
}
const hooks = async () => (await (await fetch(new URL("/fixture/hook", fixture))).json());
const reading = async (state) => assert.equal((await fetch(new URL(`/fixture/m2/${state}`, fixture), { method: "PUT" })).status, 204, `fixture ${state}`);
await fetch(new URL("/fixture/hook", fixture), { method: "DELETE" });

const boot = (await call("/api/v1/session")).data;
let login = await call(boot.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", "POST", { setup_code: setupCode, username: "admin", password });
for (let i = 0; login.status === 429 && i < 3; i++) { await sleep(2000); login = await call("/api/login", "POST", { username: "admin", password }); }
assert.ok(login.status < 300, `sign in: ${login.status}`);
const owner = { cookie: login.cookie, csrf: login.data.csrf };

const present = (selector) => `!!document.querySelector(${q(selector)})`;
const text = (selector, value) => `Array.from(document.querySelectorAll(${q(selector)})).some((el) => el.textContent.includes(${q(value)}))`;
const dialog = '[role="dialog"][data-open]';
const editor = '[data-testid="settings-edit"]';
const CHANNEL = "e2e-hook";
const RULE = "e2e-reading";
const HOOK = "http://127.0.0.1:8081/fixture/hook";
const READING = "http://127.0.0.1:8081/fixture/m2/reading";

const browser = await launch();
const failures = [];
let steps = 0;
const tab = await browser.tab();
const inp = input(tab);
const rec = recorder(tab, base.origin);
const step = async (name, fn) => {
  try { await fn(); steps++; console.log("ok  ", name); } catch (e) { failures.push(`${name}: ${e.message}`); console.log("FAIL", name, "-", e.message); await tab.shot(path.join(out, `failure-${steps}.png`)).catch(() => {}); }
};
const wait = async (expression, message, ms = 10000) => assert.ok(await tab.until(expression, ms), message);
const go = async (route, expression) => {
  await tab.send("Page.navigate", { url: new URL(route, base).href });
  await wait(`location.pathname === ${q(route.split("?")[0])} && (${expression})`, route);
};
const fill = async (selector, value) => {
  await inp.clear(selector);
  await tab.send("Input.insertText", { text: value });
  await tab.ev("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
};
const button = async (scope, caption) => {
  const marked = await tab.ev(`(() => { const el = [...document.querySelectorAll(${q(scope + " button")})].find((b) => b.textContent.trim() === ${q(caption)}); if (!el) return false; el.setAttribute("data-alerts-check", ""); return true; })()`);
  assert.ok(marked, `button ${caption}`);
  await inp.click("[data-alerts-check]");
  await tab.ev(`document.querySelectorAll("[data-alerts-check]").forEach((el) => el.removeAttribute("data-alerts-check"))`);
};
// A select shows its options' labels ("Plain URL (not secret)"), not their values.
const choose = async (label, value) => {
  await inp.click(`${editor} button[aria-label=${q(label)}]`);
  await wait(present(`[role="option"][data-value=${q(value)}]`), `${label}: option ${value}`);
  const caption = await tab.ev(`document.querySelector(${q(`[role="option"][data-value=${q(value)}]`)}).textContent.trim()`);
  await inp.click(`[role="option"][data-value=${q(value)}]`);
  await wait(`document.querySelector(${q(`${editor} button[aria-label=${q(label)}]`)})?.textContent.includes(${q(caption)})`, `${label}: ${caption} chosen`);
  await sleep(400);
};
// "More options" holds what has a default (timing, the check's interval).
const more = async () => {
  if (await tab.ev(`document.querySelector(${q(editor + " .form-more")})?.open === false`)) await inp.click(`${editor} .form-more > summary`);
  await wait(`document.querySelector(${q(editor + " .form-more")})?.open === true`, "More options is open");
};
const rowOf = (list, name) => `[...document.querySelectorAll('[data-testid=${q(list).slice(1, -1)}] .settings-row')].find((row) => row.querySelector('h3')?.textContent === ${q(name)})`;
const config = async () => (await call("/api/settings/notifications", "GET", undefined, owner)).data;

try {
  for (const d of ["Page", "Network", "Runtime", "Log"]) await tab.send(d + ".enable");
  await tab.send("Runtime.addBinding", { name: "__hbCsp" });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: CSP_LISTENER + `;try{localStorage.setItem("rh-tour-done","1")}catch{}` });
  const eq = owner.cookie.indexOf("=");
  await tab.send("Network.setCookie", { name: owner.cookie.slice(0, eq), value: owner.cookie.slice(eq + 1), url: base.origin, httpOnly: true, sameSite: "Strict", path: "/" });
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  // The reading is down; the "Delete" of a referenced channel answers 422.
  await reading("fail");
  rec.allow(({ status, url }) => status === 422 && url.includes("/api/settings/channels") && "a referenced channel cannot be deleted");

  await step("a webhook channel is added on Alerts, and Save and send test delivers", async () => {
    await go("/app/alerts?add=channel", present(editor));
    await fill(`${editor} input[name="name"]`, CHANNEL);
    await choose("Secret source", "plain");
    await wait(present(`${editor} input[name="url"]`), "the plain URL field");
    await fill(`${editor} input[name="url"]`, HOOK);
    await button(editor, "Save and send test");
    await wait(`!${present(editor)} && !!(${rowOf('"settings-channel-list"', CHANNEL)})`, "the channel is listed");
    await wait(text('[data-testid="toast"]', "Test sent"), "the test is reported sent");
    const got = await hooks();
    assert.equal(got.length, 1, `one delivery: ${JSON.stringify(got)}`);
    assert.ok((await config()).channels.some((c) => c.id === CHANNEL), "the channel is in the config");
  });

  await step("Send test on the channel's row delivers again", async () => {
    await tab.ev(`(${rowOf('"settings-channel-list"', CHANNEL)}).setAttribute("data-channel", "")`);
    await button("[data-channel]", "Send test");
    await wait(text("[data-channel] .note, [data-channel] [role=status], [data-channel]", "Test sent"), "the row says it was sent");
    for (let i = 0; i < 20 && (await hooks()).length < 2; i++) await sleep(250);
    assert.equal((await hooks()).length, 2, "two deliveries");
  });

  await step("an HTTP rule is added on Alerts, sent to the channel", async () => {
    await fetch(new URL("/fixture/hook", fixture), { method: "DELETE" });
    await go("/app/alerts?add=rule", present(editor));
    await fill(`${editor} input[name="name"]`, RULE);
    // The kind is a card; a new rule already sends to every channel.
    await inp.click(`${editor} .pick[data-value="http"]`);
    await wait(`document.querySelector(${q(editor + ' input[name="type"][value="http"]')})?.checked === true`, "Website check is chosen");
    await wait(present(`${editor} input[name="url"]`), "the URL field of an HTTP rule");
    await fill(`${editor} input[name="url"]`, READING);
    await wait(`[...document.querySelectorAll(${q(editor + " .choices label")})].find((l) => l.textContent.trim() === ${q(CHANNEL)})?.querySelector('[role="checkbox"]')?.getAttribute("aria-checked") === "true"`, "the channel is ticked from the start");
    await more();
    await fill(`${editor} input[name="interval"]`, "5s");
    await fill(`${editor} input[name="failures"]`, "1");
    await fill(`${editor} input[name="for"]`, "0s");
    await inp.click(`${editor} button[type="submit"]`);
    await wait(`!${present(editor)} && !!(${rowOf('"settings-rule-list"', RULE)})`, "the rule is listed");
    const rule = (await config()).rules.find((r) => r.id === RULE || r.item?.name === RULE);
    assert.ok(rule, "the rule is in the config");
    assert.deepEqual([rule.item.type, rule.item.url, rule.item.channels], ["http", READING, [CHANNEL]], JSON.stringify(rule.item));
  });

  await step("the failing reading fires: Alerts shows it and the channel is told", async () => {
    await go("/app/alerts", present('[data-testid="alerts"]'));
    await wait(`${text(".incidents .incident", RULE)} && document.querySelector('.sec.alerts .count')?.textContent.trim() !== "0"`, "the incident is shown firing", 45000);
    await tab.shot(path.join(out, "alerts-firing.png"));
    let got = [];
    for (let i = 0; i < 60 && !got.some((h) => h.body.includes(RULE)); i++) { await sleep(500); got = await hooks(); }
    assert.ok(got.some((h) => h.body.includes(RULE)), `the firing message names the rule: ${JSON.stringify(got).slice(0, 400)}`);
    console.log(`      firing delivery: ${got.at(-1).body.slice(0, 160)}`);
  });

  await step("the good reading resolves it: nothing firing and the recovery is sent", async () => {
    const before = (await hooks()).length;
    await reading("good");
    await wait(`!${text(".incidents .incident", RULE)} && document.querySelector('.sec.alerts .count')?.textContent.trim() === "0"`, "nothing firing", 45000);
    let got = [];
    for (let i = 0; i < 60 && got.length <= before; i++) { await sleep(500); got = await hooks(); }
    assert.ok(got.length > before && got.at(-1).body.includes(RULE), `a recovery message: ${JSON.stringify(got.slice(before)).slice(0, 400)}`);
    console.log(`      recovery delivery: ${got.at(-1).body.slice(0, 160)}`);
    await tab.shot(path.join(out, "alerts-resolved.png"));
  });

  await step("a channel a rule uses cannot be deleted; rule, then channel, are deleted", async () => {
    await inp.click(`button[aria-label=${q("Delete " + CHANNEL)}]`);
    await button(dialog, "Delete");
    await wait(text(dialog, "rule"), "the referenced channel is refused, naming the rule");
    await inp.key("Escape");
    await wait(`!${present(dialog)}`, "closed");
    await inp.click(`button[aria-label=${q("Delete " + RULE)}]`);
    await button(dialog, "Delete");
    await wait(`!(${rowOf('"settings-rule-list"', RULE)})`, "the rule is gone");
    await inp.click(`button[aria-label=${q("Delete " + CHANNEL)}]`);
    await button(dialog, "Delete");
    await wait(`!(${rowOf('"settings-channel-list"', CHANNEL)})`, "the channel is gone");
    const c = await config();
    assert.ok(!c.rules.some((r) => r.id === RULE) && !c.channels.some((x) => x.id === CHANNEL), "both left the config");
  });

  await step("no CSP violation, console error, exception or failed request", async () => {
    assert.deepEqual([...rec.csp, ...rec.exceptions, ...rec.console, ...rec.failed], []);
  });
} finally {
  browser.quit();
  await fetch(new URL("/fixture/m2/fail", fixture), { method: "PUT" }).catch(() => {});
}
if (failures.length) {
  console.log(`\n${failures.length} failed:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log(`\nalerts-check: ${steps} steps passed`);
