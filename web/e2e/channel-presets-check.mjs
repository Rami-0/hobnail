// Notification dialogs against a throwaway instance started with --m2-fixtures.
// Pass its Vite URL and the fixture control URL printed by fake-instance.sh.
import assert from "node:assert/strict";
import path from "node:path";
import { launch, input, q, sleep } from "./cdp.mjs";
const base = new URL(process.argv[2]); const fixture = new URL(process.argv[3]);
assert.equal(base.hostname, "127.0.0.1"); assert.equal(fixture.hostname, "127.0.0.1");
assert.ok(!["", "3200", "3300"].includes(base.port));
assert.ok(process.env.HB_PASSWORD && process.env.OUT);
const headers = { Origin: base.origin, "Content-Type": "application/json" };
const exists = await fetch(new URL("/api/v1/session", base)).then((r) => r.json());
const signed = await fetch(new URL(exists.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", base), { method: "POST", headers, body: JSON.stringify({ username: "fixture-owner", password: process.env.HB_PASSWORD }) });
assert.ok(signed.ok); const cookie = signed.headers.get("set-cookie").split(";")[0];
const session = await fetch(new URL("/api/v1/session", base), { headers: { Cookie: cookie } }).then(r => r.json());
const cleanup = async () => {
  for (const name of ["failed-fixture", "save-anyway-fixture", "discord-fixture", "pushover-fixture"]) {
    const config = await fetch(new URL("/api/settings/notifications", base), { headers: { Cookie: cookie } }).then(r => r.json());
    if (!config.channels.some(channel => channel.id === name)) continue;
    const removed = await fetch(new URL("/api/settings/channels", base), { method: "POST", headers: { ...headers, Cookie: cookie, "X-RH-CSRF": session.csrf }, body: JSON.stringify({ base_hash: config.hash, action: "delete", id: name }) });
    assert.ok(removed.ok, `clean fixture channel ${name}`);
  }
};
await cleanup();
const browser = await launch(); const tab = await browser.tab(); const u = input(tab);
const editor = '[data-testid="settings-edit"]';
const wait = async (expression) => assert.ok(await tab.until(expression, 25000), expression);
const fill = async (key, value) => { await u.clear(`${editor} input[name="${key}"]`); await tab.send("Input.insertText", { text: value }); };
const button = async (label, scope = editor) => {
  await tab.ev(`(() => { const b = [...document.querySelectorAll(${q(scope + " button")})].find(b => b.textContent.trim() === ${q(label)}); if (!b) throw Error('missing '+${q(label)}); b.setAttribute('data-channel-check',''); })()`);
  await u.click('[data-channel-check]');
  await tab.ev(`document.querySelectorAll('[data-channel-check]').forEach(b=>b.removeAttribute('data-channel-check'))`);
};
const go = async (query) => {
  await tab.send("Page.navigate", { url: new URL(`/app/alerts${query}`, base).href });
  await wait(`!!document.querySelector(${q(editor)})`);
};
const choose = async (type) => {
  await u.click(`${editor} button[aria-label="Type"]`);
  await wait(`!!document.querySelector('[role="option"][data-value="${type}"]')`);
  await u.click(`[role="option"][data-value="${type}"]`);
};
try {
  for (const domain of ["Page", "Runtime", "Network"]) await tab.send(`${domain}.enable`);
  const eq = cookie.indexOf("=");
  await tab.send("Network.setCookie", { name: cookie.slice(0, eq), value: cookie.slice(eq + 1), url: base.origin, path: "/" });
  await go("?add=channel");
  assert.ok(await tab.ev(`document.querySelector('button[aria-label="Secret source"]')?.textContent.includes('Enter URL in app')`), "in-app URL is the default");
  await fill("name", "failed-fixture"); await fill("url", "http://127.0.0.1:9/fixture");
  await button("Save and send test");
  await wait(`document.querySelector(${q(editor)})?.textContent.includes('Channel saved, but the test failed.')`);
  assert.ok(await tab.ev(`document.querySelector(${q(editor)})?.textContent.includes('Save anyway')`));
  assert.ok(await tab.ev(`!document.querySelector(${q(editor)})?.textContent.includes('os error')`));
  await tab.shot(path.join(process.env.OUT, "channel-failed-test.png"));
  // A retry must edit the just-created channel, rather than adding a duplicate.
  await fill("url", "http://127.0.0.1:8081/fixture/hook");
  await button("Save and send test");
  await wait(`!document.querySelector(${q(editor)})`);
  const hooks = await fetch(new URL("/fixture/hook", fixture)).then((r) => r.json());
  assert.ok(hooks.length > 0, "corrected channel delivered to fixture");

  await go("?add=channel"); await fill("name", "save-anyway-fixture"); await fill("url", "http://127.0.0.1:9/fixture");
  await button("Save and send test");
  await wait(`document.querySelector(${q(editor)})?.textContent.includes('Channel saved, but the test failed.')`);
  await button("Save anyway"); await wait(`!document.querySelector(${q(editor)})`);
  await tab.ev(`(() => { const row = [...document.querySelectorAll('.settings-row')].find(r => r.querySelector('h3')?.textContent === 'save-anyway-fixture'); row.setAttribute('data-failed-row',''); })()`);
  await button("Send test", '[data-failed-row]');
  await wait(`document.querySelector('[data-failed-row]')?.textContent.includes('Could not connect')`);

  await go("?add=channel"); await choose("discord"); await fill("name", "discord-fixture");
  await fill("url", "http://127.0.0.1:8081/fixture/hook");
  assert.equal(await tab.ev(`document.querySelector('input[name="url"]').type`), "password");
  await button("Save and send test"); await wait(`!document.querySelector(${q(editor)})`);
  const delivered = await fetch(new URL("/fixture/hook", fixture)).then((r) => r.json());
  const discord = JSON.parse(delivered.at(-1).body);
  assert.equal(typeof discord.content, "string"); assert.deepEqual(discord.allowed_mentions, { parse: [] });

  await go("?add=channel"); await choose("ntfy");
  assert.ok(await tab.ev(`!!document.querySelector('input[name="topic"]')`));
  await choose("gotify");
  assert.equal(await tab.ev(`document.querySelector('input[name="preset_token"]').type`), "password");
  await choose("pushover");
  assert.equal(await tab.ev(`document.querySelector('input[name="user_key"]').type`), "password");
  assert.ok(await tab.ev(`!document.querySelector('input[name="url"]')`), "Pushover has a fixed destination");
  await fill("name", "pushover-fixture"); await fill("preset_token", "fixture-token"); await fill("user_key", "fixture-user");
  for (const [width, theme] of [[1440, "dark"], [390, "light"]]) {
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width === 390 });
    await tab.ev(`document.documentElement.dataset.theme = ${q(theme)}`);
    assert.ok(await tab.ev(`document.documentElement.scrollWidth <= innerWidth`));
    await sleep(400);
    await tab.shot(path.join(process.env.OUT, `channel-preset-${width}-${theme}.png`));
  }
  // Saving is safe: no test is sent to Pushover or any real service.
  await button("Save"); await wait(`!document.querySelector(${q(editor)})`);
  await go("?edit=channel:pushover-fixture");
  assert.equal(await tab.ev(`document.querySelector('input[name="url"]').value`), "");
  assert.ok(await tab.ev(`document.querySelector('input[name="url"]').disabled`), "hidden payload cannot follow a new destination");
  assert.ok(await tab.ev(`!document.querySelector(${q(editor)}).textContent.includes('fixture-token')`));
  console.log("PASS channel dialogs: default URL, failed-test correction/retry, fixture delivery, Discord payload, four presets, masked secrets, desktop/phone, destination lock");
} catch (error) { await tab.shot(path.join(process.env.OUT, "channel-check-failure.png")); throw error; }
finally { await tab.close(); browser.quit(); await cleanup(); }
