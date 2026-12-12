// Keyboard regression pass on a fresh throwaway instance (or its Vite proxy).
// HB_PASSWORD=... scripts/e2e.sh web/e2e/forms-check.mjs http://127.0.0.1:5248
import assert from "node:assert/strict";
import path from "node:path";
import { input, launch, q, rejectLiveUrl } from "./cdp.mjs";
const base = new URL(process.argv[2]);
rejectLiveUrl(base.href);
assert.equal(base.hostname, "127.0.0.1");
assert.notEqual(base.port, "3300");
const password = process.env.HB_PASSWORD;
assert.ok(password?.length >= 8);
const browser = await launch({ width: 1280, height: 900 });
const tab = await browser.tab();
const user = input(tab);
const dialog = '[role="dialog"][data-open]';
const wait = async (expression, label = expression) => {
  assert.ok(await tab.until(expression, 20000), label); console.log("ok:", label);
};
const go = async (path, ready) => {
  await tab.send("Page.navigate", { url: new URL(path, base).href }); await wait(ready);
};
async function focus(selector) {
  for (let n = 0; n < 100; n++) {
    if (await tab.ev(`document.activeElement?.matches(${q(selector)})`)) return;
    await user.key("Tab");
  }
  throw new Error(`Keyboard could not reach ${selector}`);
}
async function type(selector, text) {
  await focus(selector); await user.key("a", { modifiers: 2 });
  await tab.send("Input.insertText", { text });
}
async function press(selector) { await focus(selector); await user.key("Enter"); }
async function api(method, url, body) {
  return tab.ev(`(async () => {
    const s = await fetch('/api/v1/session').then(r => r.json());
    const r = await fetch(${q(url)}, { method: ${q(method)}, headers: {'Content-Type':'application/json','X-RH-CSRF':s.csrf}, body:${body ? q(JSON.stringify(body)) : "undefined"} });
    return {status:r.status, data:await r.text().then(t => t ? JSON.parse(t) : null)};
  })()`);
}
async function credentials(mode, username) {
  await wait(`document.activeElement?.name === 'username'`, `${mode}: Username takes focus`);
  await type('input[name="username"]', username);
  await type('input[name="password"]', password);
  if (mode !== "login") {
    await wait(`document.body.textContent.includes('Use at least 8 characters.')`, `${mode}: password minimum is visible`);
    await type('input[name="confirm"]', `${password}-mismatch`);
    await user.key("Enter");
    await wait(`document.activeElement?.name === 'confirm' && document.activeElement.getAttribute('aria-invalid') === 'true'`, `${mode}: mismatch focuses invalid confirmation`);
    await type('input[name="confirm"]', password);
  }
  await user.key("Enter");
}
try {
  await tab.send("Page.enable"); await tab.send("Runtime.enable");
  await go("/app/login", `!!document.querySelector('form[data-testid="onboarding"]')`);
  await credentials("owner", "admin");
  await wait(`!!document.querySelector('[data-testid="guided-setup"]')`);
  await go("/app/settings/boards", `!!document.querySelector('[data-testid="board-create"]')`);
  await press('[data-testid="board-create"]');
  await wait(`document.activeElement?.name === 'name'`, "Create board focuses Name");
  await type('#board-name', "Keyboard board");
  await user.key("Escape");
  await wait(`document.activeElement?.textContent === 'Keep editing'`, "Esc guards unsaved board input and focuses Keep editing");
  await user.key("Escape");
  await wait(`document.activeElement?.id === 'board-name'`, "Esc from the guard resumes editing");
  await user.clickAt(2, 2);
  await wait(`document.activeElement?.textContent === 'Keep editing'`, "Backdrop guards unsaved input");
  await user.key("Enter");
  await type('#board-name', "   "); await user.key("Enter");
  await wait(`document.activeElement?.id === 'board-name' && document.activeElement.getAttribute('aria-invalid') === 'true'`, "Invalid board name keeps focus and explains the field");
  await type('#board-name', "Keyboard board"); await user.key("Enter");
  await wait(`!!document.querySelector('[data-testid="board-add-widget"]')`, "Enter saves and opens the new board");
  const boardPath = await tab.ev("location.pathname");
  await press('[data-testid="board-add-widget"]');
  await type('#suggestion-search', "Sonarr");
  await press('[data-testid="picker-connect"][data-provider="sonarr"]');
  await wait(`document.activeElement?.name === 'base_url'`, "Connect focuses the empty URL before the key");
  await type('input[name="base_url"]', "http://127.0.0.1:1");
  await type('input[type="password"]', "fixture-key");
  await user.key("Enter");
  await wait(`!!document.querySelector('[data-testid="provider-draft-verdict"]')`, "Enter tests the connection");
  await wait(`document.body.textContent.includes('Saving keeps this unavailable connection.')`, "Failed test warns before saving");
  await user.key("Enter");
  await wait(`!!document.querySelector('[data-testid="widget-gallery"]')`, "Enter after Test moves to widget choices");
  await press('[data-testid="provider-add"]');
  await wait(`!document.querySelector(${q(dialog)})`, "Keyboard adds the service widgets");
  await go("/app/settings/integrations", `!!document.querySelector('[data-testid="integration-row"]')`);
  await press('[data-testid="integration-row"] button');
  await wait(`document.activeElement?.name === 'name'`, "Edit integration focuses Name rather than the setup link");
  await type('input[name="name"]', "Sonarr edited");
  await user.key("Escape");
  await wait(`document.activeElement?.textContent === 'Keep editing'`, "Edit integration guards typed input");
  await user.key("Escape");
  await press('button[form="integration-form"][type="submit"]');
  await wait(`!document.querySelector(${q(dialog)})`, "Integration saves from the keyboard");
  await tab.send("Emulation.setDeviceMetricsOverride", { width:390, height:844, deviceScaleFactor:1, mobile:false });
  await go("/app/settings/history", `!!document.querySelector('.settings-facts')`);
  await wait(`!document.querySelector('.settings-facts')?.textContent.includes(' bytes')`, "Database size uses readable units");
  await tab.shot(path.join(process.env.OUT, "forms-database-390.png"));
  const invite = await api("POST", "/api/v1/invites", { role: "viewer", scopes: null });
  assert.equal(invite.status, 201);
  await api("POST", "/api/logout");
  await go(`/app/invite/${invite.data.token}`, `!!document.querySelector('form[data-testid="invite"]')`);
  await credentials("invite", "guest");
  await wait(`location.pathname === '/app' || !!document.querySelector('[data-testid="board"]')`);
  await api("POST", "/api/logout");
  await go("/app/login", `!!document.querySelector('form[data-testid="login"]')`);
  await credentials("login", "admin");
  await go("/app/settings/security", `!!document.querySelector('.settings-list time')`);
  await wait(`![...document.querySelectorAll('.settings-row p')].some(p => /·\\s*$/.test(p.textContent))`, "Recent sign-ins have no empty separator");
  await go(boardPath, `!!document.querySelector('[data-testid="board"]')`);
  await wait(`document.documentElement.scrollWidth <= innerWidth`, "Form and board changes fit 390 pixels");
  console.log("forms: keyboard pass complete");
} finally { await tab.close(); browser.quit(); }
