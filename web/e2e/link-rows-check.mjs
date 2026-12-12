// Link list row editing against a throwaway backend (works with the Vite proxy).
import assert from "node:assert/strict";
import path from "node:path";
import { launch, input, q } from "./cdp.mjs";
const base = new URL(process.argv[2]);
assert.equal(base.hostname, "127.0.0.1");
assert.ok(!["3200", "3300", ""].includes(base.port));
assert.ok(process.env.HB_PASSWORD && process.env.OUT);
const headers = { Origin: base.origin, "Content-Type": "application/json" };
const exists = await fetch(new URL("/api/v1/session", base)).then((r) => r.json());
const login = await fetch(new URL(exists.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", base), { method: "POST", headers, body: JSON.stringify({ username: "fixture-owner", password: process.env.HB_PASSWORD }) });
assert.ok(login.ok, `login ${login.status}`);
const cookie = login.headers.get("set-cookie").split(";")[0];
const session = await fetch(new URL("/api/v1/session", base), { headers: { Cookie: cookie } }).then((r) => r.json());
const api = async (route, body) => {
  const r = await fetch(new URL(`/api/v1${route}`, base), { method: "POST", headers: { ...headers, Cookie: cookie, "X-RH-CSRF": session.csrf }, body: JSON.stringify(body) });
  assert.ok(r.ok, `${route}: ${r.status} ${await r.clone().text()}`); return r.status === 204 ? undefined : r.json();
};
await api("/account/board-tour", {});
const { id: board_id } = await api("/boards", { name: "Link editor fixture" });
await api("/providers/install", { integration: { kind: "bookmarks", name: "Links", base_url: "", enabled: true }, board_id, widgets: [{ id: "links", options: { links: ["Router | http://router.example.test", "Docs|https://docs.example.test|"] } }] });
const browser = await launch(); const tab = await browser.tab(); const u = input(tab);
const wait = async (expression) => assert.ok(await tab.until(expression, 20000), expression);
const clickButton = async (label) => {
  await tab.ev(`(() => {const b = [...document.querySelectorAll('[data-testid="link-rows"] button')].find(b => b.textContent.trim() === ${q(label)}); if(!b) throw Error('missing button'); b.setAttribute('data-link-check','');})()`);
  await u.click('[data-link-check]');
  await tab.ev(`document.querySelectorAll('[data-link-check]').forEach(b=>b.removeAttribute('data-link-check'))`);
};
try {
  for (const domain of ["Page", "Runtime", "Network"]) await tab.send(`${domain}.enable`);
  const eq = cookie.indexOf("=");
  await tab.send("Network.setCookie", { name: cookie.slice(0, eq), value: cookie.slice(eq + 1), url: base.origin, path: "/" });
  await tab.send("Page.navigate", { url: new URL(`/app/boards/${board_id}`, base).href });
  await wait(`document.querySelectorAll('.widget-item-icon.icon-tint').length === 2`);
  assert.equal(await tab.ev(`document.querySelectorAll('.sw-list img').length`), 0, "no icon fetched");
  await tab.shot(path.join(process.env.OUT, "links-local-plates.png"));
  await u.click('[data-testid="board-edit"]');
  await wait(`!!document.querySelector('[data-testid="tile-customize"]')`);
  await u.click('[data-testid="tile-customize"]');
  await wait(`document.querySelectorAll('.link-editor-row').length === 2`);
  await clickButton("Add link");
  await clickButton("Apply links");
  await wait(`document.activeElement === document.querySelectorAll('.link-editor-row')[2]?.querySelector('input') && document.activeElement?.getAttribute('aria-invalid') === 'true'`);
  await tab.shot(path.join(process.env.OUT, "links-field-errors.png"));
  await tab.send("Input.insertText", { text: "Wiki" });
  await u.click('.link-editor-row:nth-of-type(3) input[id$="-url"]'); await tab.send("Input.insertText", { text: "wiki.example.test:8080" });
  await u.click('[aria-label="Move link 3 up"]');
  await clickButton("Apply links");
  await wait(`document.querySelector('[data-testid="widget-options-status"]')?.textContent === 'Saved'`);
  assert.equal(await tab.ev(`document.querySelectorAll('.link-editor-row input')[3].value`), "Wiki", "reorder kept row values");
  // Keyboard activation of the same controls is the accessible reorder path.
  await tab.ev(`document.querySelector('[aria-label="Move link 2 up"]').focus()`);
  await u.key("Enter");
  await clickButton("Apply links");
  await wait(`document.querySelector('[data-testid="widget-options-status"]')?.textContent === 'Saved'`);
  for (const width of [1440, 390]) {
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width === 390 });
    assert.ok(await tab.ev(`document.documentElement.scrollWidth <= innerWidth`));
    await tab.shot(path.join(process.env.OUT, `links-editor-${width}.png`));
  }
  console.log("PASS link rows: local plates, row errors and focus, add, pointer/keyboard reorder, bare address, desktop/phone");
} finally { await tab.close(); browser.quit(); }
