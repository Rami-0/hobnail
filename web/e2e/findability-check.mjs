// Shell controls and palette findability against a throwaway instance.
// HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/findability-check.mjs <url>
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { input, launch, q, sleep } from "./cdp.mjs";
import { setupCode } from "./setup-code.mjs";

const base = new URL(process.argv[2]);
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname) && !["3200", "3300", ""].includes(base.port), "throwaway loopback instance required");
assert.ok(process.env.HB_PASSWORD && process.env.OUT, "set HB_PASSWORD and OUT");
fs.mkdirSync(process.env.OUT, { recursive: true });
let owner;
async function api(route, method = "GET", body) {
  const response = await fetch(new URL(`/api/v1/${route}`, base), { method, headers: { Origin: base.origin, "Content-Type": "application/json", ...(owner ? { Cookie: owner.cookie, "X-RH-CSRF": owner.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  assert.ok(response.ok, `${method} ${route}: ${response.status}`);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}
const session = await api("session");
const login = await fetch(new URL(session.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", base), { method: "POST", headers: { Origin: base.origin, "Content-Type": "application/json" }, body: JSON.stringify({ username: "admin", password: process.env.HB_PASSWORD, setup_code: session.owner_exists ? undefined : setupCode }) });
assert.ok(login.ok, `login: ${login.status}`);
owner = { cookie: login.headers.get("set-cookie").split(";")[0], csrf: (await login.json()).csrf };
const original = (await api("bootstrap")).home_board;
const board = await api("boards", "POST", { name: `Findability ${Date.now()}` });
const browser = await launch();
const tab = await browser.tab();
const inp = input(tab);
const ready = async (expr, message) => assert.ok(await tab.until(expr, 20000), message ?? expr);
const go = async (route) => { await tab.send("Page.navigate", { url: new URL(route, base).href }); await ready(`location.pathname === ${q(route.split("?")[0])} && !!document.querySelector('#root[data-ready="1"]')`); };
try {
  for (const domain of ["Page", "Network", "Runtime"]) await tab.send(`${domain}.enable`);
  const eq = owner.cookie.indexOf("=");
  await tab.send("Network.setCookie", { name: owner.cookie.slice(0, eq), value: owner.cookie.slice(eq + 1), url: base.origin, httpOnly: true, sameSite: "Strict", path: "/" });
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  // The boot mark works without executing the app or an inline script.
  await tab.send("Emulation.setScriptExecutionDisabled", { value: true });
  await tab.send("Page.navigate", { url: new URL("/app", base).href });
  await sleep(1000);
  await tab.send("Emulation.setScriptExecutionDisabled", { value: false });
  assert.ok(await tab.ev(`!!document.querySelector('#root .boot[role=status]')`), "static loading mark before app execution");
  await go(`/app/boards/${board.id}`);
  await ready(`!!document.querySelector('[data-testid=board-set-home]')`);
  for (const width of [320, 360, 390, 430, 700, 1440]) {
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 700 });
    await ready(`!!document.querySelector('#side [data-testid=user]') === ${width < 700}`, "account follows the breakpoint");
    assert.ok(await tab.ev(`(() => {
      const header = document.querySelector('header.top');
      const title = header.querySelector('.crumb .title');
      const tools = [...header.querySelectorAll('.top-tools button')];
      return title.clientWidth >= 60 && header.scrollWidth <= header.clientWidth &&
        tools.length === 4 && tools.every(b => b.scrollWidth <= b.clientWidth + 1 &&
          (innerWidth >= 700 || (b.offsetWidth >= 44 && b.offsetHeight >= 44)));
    })()`), `${width}: room for the board name and all actions`);
  }
  await inp.click('[data-testid="board-set-home"]');
  await ready(`!document.querySelector('[data-testid=board-set-home]')`);
  await ready(`document.querySelector('.toast')?.textContent.includes(${q(`${board.name} is now your home board`)})`);
  assert.equal((await api("bootstrap")).home_board, board.id);
  assert.ok(await tab.ev(`document.querySelectorAll('.board-nav[href="/app/boards/${board.id}"]').length === 1 && document.querySelector('.board-nav[href="/app/boards/${board.id}"]').textContent.includes(${q(board.name)})`), "home named once in sidebar");
  console.log("ok: Set as home persists, confirms and updates navigation");
  await go("/app/settings/boards");
  await ready(`document.querySelector('.settings-row[data-home]')?.textContent.includes(${q(board.name)})`);
  for (const [query, href] of [["backup", "/app/settings/history"], ["password", "/app/account"], ["invite", "/app/settings/users"], [board.name, `/app/boards/${board.id}`], ["logs svc001", "/app/containers/svc001/logs"]]) {
    await inp.key("k", { modifiers: 2 });
    await ready(`!!document.querySelector('[data-testid=palette] input')`);
    await inp.type(query);
    await ready(`document.querySelector('[data-testid=palette] [role=option]')?.textContent && !document.querySelector('[data-testid=palette] [role=option]').textContent.includes('Search the web')`);
    await inp.key("Enter");
    await ready(`location.pathname + location.search === ${q(href)}`, query);
    console.log(`ok: palette ${query}`);
  }
  await inp.click('[data-testid="theme"]');
  await ready(`document.querySelectorAll('.menu-body [role=menuitem]').length === 5`);
  assert.ok(await tab.ev(`document.querySelector('.menu-body').textContent.includes('(current)')`));
  await ready(`document.activeElement?.getAttribute('role') === 'menuitem'`, "theme menu focuses an item");
  await inp.key("End");
  await ready(`document.activeElement?.dataset.testid === 'theme-contrast'`, "End focuses High contrast");
  await inp.key("Enter");
  await ready(`document.documentElement.dataset.theme === 'contrast'`);
  await inp.click('[data-testid="theme"]'); await inp.key("Escape");
  await ready(`document.activeElement?.dataset.testid === 'theme'`);
  console.log("ok: theme menu keyboard selection and focus return");
  for (const width of [1440, 390]) {
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width === 390 });
    await inp.key("?"); await ready(`!!document.querySelector('[data-testid=shortcuts]')`);
    assert.ok(await tab.ev(`[...document.querySelectorAll('.keys-l')].every((el) => el.clientHeight >= el.scrollHeight - 1)`), `${width}: full shortcut groups`);
    await tab.shot(path.join(process.env.OUT, `shortcuts-${width}.png`));
    await inp.key("Escape");
  }
  console.log("ok: shortcuts at 1440 and 390");
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await go(`/app/boards/${board.id}`);
  await inp.click('[data-testid="board-wall"]');
  await ready(`document.documentElement.hasAttribute('data-wall')`);
  await inp.key("Escape");
  await ready(`!document.documentElement.hasAttribute('data-wall')`);
  console.log("ok: visible wall entry and Escape exit");
} finally {
  await tab.close(); browser.quit();
  await api("settings", "PATCH", { home_board: original });
  await api(`boards/${board.id}`, "DELETE");
}
