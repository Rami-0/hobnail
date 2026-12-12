import { setupCode } from "./setup-code.mjs";
// Start fake-instance.sh with --m2-fixtures. Pass its app and fixture URLs.
import assert from "node:assert/strict";
import path from "node:path";
import { CSP_LISTENER, input, launch, q, recorder, rejectLiveUrl, sleep } from "./cdp.mjs";

const [base, fixture] = process.argv.slice(2, 4).map((url) => new URL(url));
const password = process.env.HB_PASSWORD;
const out = process.env.OUT;
for (const url of [base, fixture]) {
  rejectLiveUrl(url.href);
  assert.equal(url.hostname, "127.0.0.1");
  assert.notEqual(url.port, "3300");
}
const jsonHeaders = { Origin: base.origin, "Content-Type": "application/json" };
let cookie = process.env.HB_COOKIE;
assert.ok((cookie || password?.length >= 8) && out, "Supply HB_PASSWORD or a fixture HB_COOKIE, and OUT");
if (!cookie) {
  const session = await fetch(new URL("/api/v1/session", base)).then((r) => r.json());
  const signIn = await fetch(new URL(session.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", base), {
    method: "POST", headers: jsonHeaders, body: JSON.stringify({ setup_code: setupCode, username: "m3-owner", password }),
  });
  assert.ok(signIn.ok, "Fixture owner can sign in");
  cookie = signIn.headers.get("set-cookie").split(";")[0];
}
const { csrf } = await fetch(new URL("/api/v1/session", base), { headers: { Cookie: cookie } }).then((r) => r.json());
assert.ok(csrf, "Fixture session is authenticated");
const api = (method, route, body) => fetch(new URL(`/api/v1${route}`, base), {
  method, headers: { ...jsonHeaders, Cookie: cookie, "X-RH-CSRF": csrf },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const fixtureState = async (state) => {
  assert.equal((await fetch(new URL(`/fixture/m2/${state}`, fixture), { method: "PUT" })).status, 204);
};
const el = (selector) => `document.querySelector(${q(selector)})`;
const attr = (id) => `[data-testid="${id}"]`;
const dialog = attr("integration-form");
let checks = 0;
let shots = 0;

for (const width of [390, 1440]) {
  for (const theme of ["light", "dark"]) {
    const profile = `${width}-${theme}`;
    const created = await api("POST", "/boards", { name: `M3 ${profile}` });
    assert.equal(created.status, 201);
    const board = (await created.json()).id;
    const browser = await launch({ width, height: 900 });
    try {
      const tab = await browser.tab();
      const user = input(tab);
      const events = recorder(tab, base.origin);
      user.touch = width === 390;
      for (const domain of ["Page", "Runtime", "Network", "Log"]) await tab.send(`${domain}.enable`);
      await tab.send("Runtime.addBinding", { name: "__hbCsp" });
      await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: CSP_LISTENER });
      await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem("rh-theme", ${q(theme)});` });
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: user.touch });
      await tab.send("Emulation.setTouchEmulationEnabled", { enabled: user.touch });
      await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
      await tab.send("Network.setCookie", {
        name: cookie.slice(0, cookie.indexOf("=")), value: cookie.slice(cookie.indexOf("=") + 1), url: base.origin, httpOnly: true,
      });
      const check = async (expression, label) => {
        assert.ok(await tab.until(expression, 12000), `${profile} ${label}`);
        checks++;
      };
      const click = async (selector) => {
        await check(`!!${el(selector)}?.matches(":not(:disabled):not([aria-disabled=true])")`, selector);
        await user.click(selector);
      };
      const fill = async (selector, value) => {
        await click(selector);
        await user.key("a", { modifiers: 2 });
        await user.key("Backspace");
        await user.type(value);
        await check(`${el(selector)}?.value === ${q(value)}`, `fill ${selector}`);
      };
      const shot = async (name) => {
        await check("document.documentElement.scrollWidth <= innerWidth + 1", "page fits viewport");
        await tab.shot(path.join(out, `${profile}-${name}.png`));
        shots++;
      };

      // Connections are made from the board picker's "Connect a service".
      const picker = '[data-testid="board-picker"][data-open]';
      const openPicker = async () => {
        await tab.send("Page.navigate", { url: new URL(`/app/boards/${board}`, base).href });
        await check(`!!${el('[data-testid="board"], [data-testid="board-empty"]')}`, "board page");
        await click(`${attr("board-add-widget")}, ${attr("board-empty-add")}`);
        await check(`!!${el(picker + ' [data-testid="picker-connect-list"]')}`, "Connect a service list");
      };
      const connect = async (search, provider) => {
        await fill(`${picker} input[type=search]`, search);
        await click(`${picker} [data-testid="picker-connect"][data-provider="${provider}"]`);
        await check(`!!${el(dialog + " .provider-head")}`, `${provider} connect step`);
      };
      const catalogCode = 'performance.getEntriesByType("resource").some(entry => entry.name.includes("/assets/ProviderDialog-"))';
      await openPicker();
      await check(`!${catalogCode}`, "connect code is deferred before opening");
      await check(`!!${el(picker + ' [data-provider="http"]')} && !!${el(picker + ' [data-provider="pihole"]')}`, "both providers are in the picker");
      await shot("catalog");
      await fill(`${picker} input[type=search]`, "zz-no-match");
      await check(`!${el(picker + ' [data-testid="picker-connect"]')}`, "search filters registry");
      await check(`!${el(picker + ' [data-provider="http"] img')}`, "opt-out monogram");
      await connect("Generic", "http");
      await check(`${catalogCode}`, "connect step opened from a lazy chunk");
      await check(`${el('input[name="base_url"]')}?.required || ${el('input[name="base_url"]')}?.getAttribute("aria-required") === "true"`, "service URL is required");
      await fill('input[name="base_url"]', "http://127.0.0.1:8081/fixture/m2/reading");
      await fill('input[name="name"]', `Fixture ${profile}`);
      await fill('input[name="secret"]', "m3-fake-bearer");
      await check(`${el('input[name="secret"]')}.type === "password"`, "credential is masked");
      await fixtureState("fail");
      await click(attr("provider-draft-test"));
      await check(`${el(attr("provider-draft-verdict"))}?.textContent.includes("non-success")`, "actionable failure");
      await check(`${el('input[name="name"]')}.value === ${q(`Fixture ${profile}`)}`, "draft retained");
      await fixtureState("good");
      await click(attr("provider-draft-test"));
      await check(`${el(attr("provider-draft-verdict"))}?.textContent.includes("Connected in")`, "backend test succeeds");
      await shot("connection");
      await click(attr("provider-next"));
      await check(`${el(dialog + " [role=switch]")}?.getAttribute("aria-checked") === "true"`, "recommended widget selected");
      events.allow(({ url, status }) => new URL(url).pathname === "/api/v1/providers/install" && status === 400 && "invalid JSON path");
      await fill('textarea[name="paths"]', "reading[nope]");
      await click(attr("provider-add"));
      await check(`(() => { const field = ${el('textarea[name="paths"]')};
        return document.activeElement === field && field.getAttribute("aria-describedby").split(" ")
          .some(id => document.getElementById(id)?.textContent.includes("valid widget option")); })()`, "invalid widget field is described and focused");
      await fill('textarea[name="paths"]', "reading");
      await shot("widgets");
      await click(attr("provider-add"));
      await check(`!${el(dialog)}`, "atomic install saved");
      await check(`!${el(attr("board-editor"))}`, "quick add saves and closes the editor");
      await tab.send("Page.navigate", { url: new URL(`/app/boards/${board}`, base).href });
      await check(`${el(attr("board-tile"))}?.textContent.includes("42 units")`, "live provider data on board");
      await shot("http-board");
      await openPicker();
      await connect("Pi-hole", "pihole");
      await fill('input[name="base_url"]', "http://127.0.0.1:8081/fixture/pihole");
      await fill('input[name="password"]', "pihole-fixture-password");
      await check(`${el('input[name="password"]')}.type === "password" && (${el('input[name="api_token"]')}?.type ?? "password") === "password"`, "Pi-hole credentials are masked");
      await click(attr("provider-draft-test"));
      await check(`${el(attr("provider-draft-verdict"))}?.textContent.includes("Connected in")`, "Pi-hole session and stats test succeeds");
      await shot("pihole-connection");
      await click(attr("provider-next"));
      await check(`${el(dialog)}.textContent.includes("DNS activity")`, "Pi-hole widget recommended");
      await shot("pihole-widgets");
      await click(attr("provider-add"));
      await check(`!${el(dialog)}`, "Pi-hole install saved");
      await check(`!${el(attr("board-editor"))}`, "quick add saves and closes the editor");
      await tab.send("Page.navigate", { url: new URL(`/app/boards/${board}`, base).href });
      await check(`[...document.querySelectorAll(${q(attr("board-tile"))})].some(tile => /1[,.\u202f ]?234/.test(tile.textContent) && tile.textContent.includes("26.0%") && tile.textContent.includes("Enabled"))`, "live Pi-hole stats on board");
      await shot("pihole-board");
      for (const kind of ["csp", "console", "exceptions", "failed"]) assert.deepEqual(events[kind], [], `${profile} ${kind}`);
      console.log(`PASS ${profile}`);
    } finally {
      browser.quit();
    }
    await api("DELETE", `/boards/${board}`);
    // Connection tests are limited per account to three attempts per ten seconds.
    if (profile !== "1440-dark") await sleep(10000);
  }
}
console.log(`PASS ${checks} checks, ${shots} screenshots`);
