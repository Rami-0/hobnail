import { setupCode } from "./setup-code.mjs";
// Information-architecture audit (docs/qa/ui-normalize-ia.md, "Outcome"
// for the counts after the widget-first change): walks the
// real paths to each function from the Home board, counts the clicks each
// path takes, and screenshots what the user sees on the way. It does not
// assert a design; it records what happens (OUT/ia.json, OUT/IA-*.png).
// Against a throwaway fixture started with FEED_FIXTURES=1 (Open-Meteo is
// allowed there), never the owner's instances:
//   FEED_FIXTURES=1 web/e2e/fake-instance.sh start <image> 3442
//   HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/ui-audit-ia.mjs http://127.0.0.1:3442
// A click is one pointer click (or one Enter that chooses a result); typing
// into a field is counted separately as a field.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { CSP_LISTENER, input, launch, q, recorder, sleep } from "./cdp.mjs";

const base = new URL(process.argv[2] ?? "http://127.0.0.1:3442");
assert.match(base.hostname, /^(127\.0\.0\.1|localhost)$/);
assert.ok(!["3200", "3300"].includes(base.port), "never the owner's instances");
const password = process.env.HB_PASSWORD;
const out = process.env.OUT;
assert.ok(password && out, "set HB_PASSWORD and OUT");

async function call(route, method = "GET", body, session) {
  const response = await fetch(new URL(route, base), {
    method,
    headers: { Origin: base.origin, "Content-Type": "application/json", ...(session ? { Cookie: session.cookie, "X-RH-CSRF": session.csrf } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, data, text, cookie: response.headers.get("set-cookie")?.split(";")[0] };
}
const boot = (await call("/api/v1/session")).data;
const login = await call(boot.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", "POST", { setup_code: setupCode, username: "admin", password });
assert.ok(login.status < 300, `sign in: ${login.status} ${login.text.slice(0, 200)}`);
const owner = { cookie: login.cookie, csrf: login.data.csrf };

const report = { journeys: [], facts: {} };
const browser = await launch();
const tab = await browser.tab();
const inp = input(tab);
const rec = recorder(tab, base.origin);
const dialog = '[role="dialog"][data-open]';
const frame = () => tab.ev("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
const wait = (expression, ms = 10000) => tab.until(expression, ms);
let shotN = 0;
const shot = async (name) => { await frame(); await sleep(350); await tab.shot(path.join(out, `IA-${String(++shotN).padStart(2, "0")}-${name}.png`)); };

for (const domain of ["Page", "Network", "Runtime", "Log"]) await tab.send(domain + ".enable");
await tab.send("Runtime.addBinding", { name: "__hbCsp" });
await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: CSP_LISTENER });
const eq = owner.cookie.indexOf("=");
await tab.send("Network.setCookie", { name: owner.cookie.slice(0, eq), value: owner.cookie.slice(eq + 1), url: base.origin, httpOnly: true, sameSite: "Strict", path: "/" });
await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }, { name: "prefers-reduced-motion", value: "reduce" }] });

// ---- one journey: clicks and fields counted, steps written down ----
let J = null;
function begin(name, from = "Home board") { J = { name, from, clicks: 0, fields: 0, steps: [], outcome: "", ok: null }; report.journeys.push(J); }
const note = (s) => { J?.steps.push(s); console.log(`  · ${s}`); };
async function click(sel, what) {
  await inp.click(sel);
  J.clicks++; note(`click ${what ?? sel}`);
  await frame();
}
/** Click the first visible control whose text (trimmed) matches. */
async function clickText(text, scope = "body", what) {
  const find = `(() => {
    const want = ${q(text)};
    const els = [...document.querySelectorAll(${q(scope)} + ' :is(button,a,[role="option"],[role="menuitem"],label,[role="tab"])')]
      .filter((e) => e.offsetParent !== null || e.getClientRects().length);
    const t = (e) => e.textContent.trim().replace(/\\s+/g, " ");
    const e = els.find((e) => t(e) === want) ?? els.find((e) => t(e).startsWith(want)) ?? els.find((e) => (e.getAttribute("aria-label") ?? "") === want) ?? els.find((e) => t(e).includes(want));
    if (!e) return false;
    document.querySelectorAll("[data-ia]").forEach((x) => x.removeAttribute("data-ia"));
    e.setAttribute("data-ia", "1");
    return true;
  })()`;
  if (!(await tab.until(find, 10000))) throw new Error(`no control "${text}" in ${scope}`);
  await click('[data-ia="1"]', what ?? `"${text}"`);
}
async function palette(query) {
  await click('[data-testid="palette-open"]', "Search or jump to");
  await wait(`document.activeElement?.classList.contains("palette-input")`);
  await inp.type(query); J.fields++; note(`type palette = ${query}`);
  await sleep(300);
  const first = await tab.ev(`document.querySelector('[data-testid="palette"] [role="option"][aria-selected="true"]')?.textContent`);
  await inp.key("Enter"); J.clicks++; note(`Enter (chooses ${first})`);
  return first;
}
async function settingsTab(name) {
  await click('[data-testid="sidebar"] a[href^="/app/settings"]', "Settings (sidebar)");
  await wait(`!!document.querySelector('[data-testid="settings-tabs"]')`, 15000);
  const current = await tab.ev(`document.querySelector('[data-testid="settings-tabs"] [aria-current="page"]')?.textContent.trim()`);
  if (current === name) note(`Settings reopens on the remembered tab (${name})`);
  else await clickText(name, '[data-testid="settings-tabs"]', `${name} tab`);
  await sleep(700);
}
async function fill(sel, value, what) {
  await inp.clear(sel);
  await inp.type(value);
  J.fields++; note(`type ${what ?? sel} = ${value}`);
}
async function go(route) {
  await tab.send("Page.navigate", { url: new URL(route, base).href });
  await wait(`document.getElementById("root")?.dataset.ready === "1"`, 15000);
  await sleep(400);
}
async function home() {
  await go("/app");
  await wait(`!!document.querySelector('[data-testid="board"]')`, 15000);
}
const text = (sel) => tab.ev(`[...document.querySelectorAll(${q(sel)})].filter((e) => e.offsetParent !== null).map((e) => e.textContent.trim().replace(/\\s+/g, " "))`);
async function run(name, from, fn) {
  begin(name, from);
  console.log(`# ${name}`);
  try { await fn(); if (J.ok === null) J.ok = true; } catch (e) { J.ok = false; J.outcome ||= `failed: ${e.message}`; console.log(`  ! ${e.message}`); await shot(`fail-${name.replace(/\W+/g, "-").slice(0, 40)}`); }
  // Leave nothing open for the next journey.
  await tab.ev(`document.querySelectorAll('[role="dialog"][data-open]').length`).catch(() => 0);
  if (await tab.ev(`!!document.querySelector('[data-testid="board-cancel"]')`).catch(() => false)) {
    await tab.ev(`document.querySelector('[data-testid="board-cancel"]').click()`).catch(() => {});
    await sleep(400);
  }
}
const homeTiles = async () => text('[data-testid="board"] .canvas-item');

// ---- 0. guided setup, as a new owner first sees it ----
await run("Guided setup (skip everything)", "first sign-in", async () => {
  await go("/app");
  await wait(`!!document.querySelector('[data-testid="setup-step"]')`, 15000);
  note(`landed on ${await tab.ev("location.pathname")}`);
  const steps = [];
  for (let i = 0; i < 5; i++) {
    const step = await tab.ev(`document.querySelector('[data-testid="setup-step"]')?.textContent`);
    steps.push(step);
    await shot(`setup-${i + 1}`);
    if (step === "Choose what goes on your board") report.facts.setupSelectControls = await text('.setup-add :is(button,label,.sel)');
    if (step === "Create your board") break;
    await wait(`document.querySelector('[data-testid="setup-continue"]')?.matches("button:not(:disabled)")`);
    await click('[data-testid="setup-continue"]', "Continue");
    await wait(`document.querySelector('[data-testid="setup-step"]')?.textContent !== ${q(step)}`);
  }
  report.facts.setupSteps = steps;
  await click('[data-testid="setup-create"]', "Create");
  await wait(`!!document.querySelector('[data-testid="board"]')`, 15000);
  J.outcome = `opens ${await tab.ev("document.querySelector('.page-header h1, h1')?.textContent")}`;
});
await call("/api/v1/account/board-tour", "POST", undefined, owner);

// ---- the shell as it is ----
await home();
report.facts.homePath = await tab.ev("location.pathname");
report.facts.sidebar = await text('[data-testid="sidebar"] .nav-item, [data-testid="sidebar"] .nav-sep');
report.facts.topbar = await tab.ev(`[...document.querySelectorAll("header.top button, header.top a")].map((e) => e.getAttribute("aria-label") || e.textContent.trim())`);
report.facts.homeHeaderActions = await text('[data-testid="board"] .board-actions button');
report.facts.homeTiles = await homeTiles();
await shot("home");
await go("/app/settings");
report.facts.settingsTabs = await text('[data-testid="settings-tabs"] a');
await shot("settings-general");
for (const t of ["integrations", "boards", "history", "appearance", "security"]) {
  await go(`/app/settings/${t}`);
  await sleep(500);
  await shot(`settings-${t}`);
}
report.facts.integrationsAtStart = await text('[data-testid="integration-row"] h3');
await go("/app/alerts");
report.facts.alertsActions = await text('main button');
await shot("alerts");
await go("/app/account");
await shot("account");
// The palette's whole list.
await home();
await inp.click('[data-testid="palette-open"]');
await wait(`!!document.querySelector('[data-testid="palette"] [role="option"]')`);
report.facts.paletteEmpty = await text('[data-testid="palette"] [role="option"]');
await shot("palette");
await inp.key("Escape");

// ---- 1. widgets, one path: the board's Add widget picker ----
const picker = '[data-testid="board-picker"][data-open]';
async function openPicker() {
  await home();
  await click('[data-testid="board-add-widget"]', "Add widget (board header)");
  await wait(`!!document.querySelector('${picker}')`);
  await wait(`!!document.querySelector('[data-testid="hobnail-widgets"]') && !!document.querySelector('[data-testid="utility-widgets"]')`, 15000);
}
/** A widget card's Add; then its inline values and "Add to board". */
async function addWidget(widget, values = {}, what = widget) {
  const card = `[data-testid="widget-add"][data-widget="${widget}"]`;
  await wait(`!!document.querySelector('${card}')`);
  await tab.ev(`document.querySelector('${card}').scrollIntoView({ block: "center" })`);
  await click(card, `Add (${what})`);
  if (!Object.keys(values).length) return;
  await wait(`!!document.querySelector('[data-testid="widget-inputs"]')`);
  for (const [name, value] of Object.entries(values)) {
    const sel = `[data-testid="widget-inputs"] :is(input, textarea)[name="${name}"]`;
    if (Array.isArray(value)) {
      await inp.click(sel);
      for (const [i, line] of value.entries()) { if (i) await inp.key("Enter"); await inp.type(line); }
      J.fields++; note(`type ${name} = ${value.length} lines`);
    } else await fill(sel, value, name);
  }
  await shot(`picker-inputs-${widget.replace(/\W+/g, "-")}`);
  await click(card, `Add to board (${what})`);
}
/** Back on the read page with a tile matching `pattern`. */
async function landed(pattern) {
  await wait(`!!document.querySelector('[data-testid="board"]')`, 20000);
  await sleep(1200);
  const tiles = await homeTiles();
  return tiles.some((t) => pattern.test(t));
}

await run("Weather: Add widget (internet access off)", "Home board", async () => {
  await openPicker();
  report.facts.pickerTabs = await text('[data-testid="board-picker"] .picker-tabs button');
  report.facts.pickerHeadings = await text('[data-testid="board-picker"] .picker-heading');
  report.facts.pickerUtilities = await text('[data-testid="utility-widgets"] .widget-preview :is(h3, strong, .widget-preview-name)');
  await shot("picker-widgets");
  const warn = await text('[data-testid="picker-internet"] .catalog-warn');
  note(`internet note: ${warn.join(" / ")}`);
  report.facts.internetNote = warn;
  await tab.ev(`(() => { const c = document.querySelector('[data-widget="weather:forecast"]').closest(".widget-preview"); c.scrollIntoView({ block: "center" }); c.querySelector('[data-testid="picker-internet"] label').setAttribute("data-ia2", "w"); })()`);
  await shot("picker-weather-offline");
  await click('[data-ia2="w"]', "Allow provider internet access (in the card)");
  await wait(`!document.querySelector('[data-widget="weather:forecast"]').closest(".widget-preview").querySelector('[data-testid="picker-internet"]')`);
  await addWidget("weather:forecast", { latitude: "38.72", longitude: "-9.14" }, "Weather");
  J.ok = await landed(/Weather|°|Lisbon/);
  await shot("home-weather");
  J.outcome = J.ok ? "weather tile on Home, saved; no editor Save" : "no weather tile";
});

await run("Weather: Add widget (internet access on)", "Home board", async () => {
  await openPicker();
  const before = (await homeTiles()).length;
  await addWidget("weather:forecast", { latitude: "52.52", longitude: "13.41" }, "Weather");
  // The new tile may still be waiting for its first forecast: count tiles.
  J.ok = await tab.until(`!!document.querySelector('[data-testid="board"]') && document.querySelectorAll('[data-testid="board"] .canvas-item').length === ${before + 1}`, 20000);
  const b = (await call("/api/v1/bootstrap", "GET", undefined, owner)).data;
  const view = (await call(`/api/v1/boards/${b.home_board}`, "GET", undefined, owner)).data;
  report.facts.homeSectionsAfterWeather = view.document.sections.map((x) => `${x.title} (${x.items.length})`);
  J.outcome = `tile added to "${view.document.sections[0]?.title}"; sections: ${report.facts.homeSectionsAfterWeather.join(", ")}`;
});

await run("Feed: Add widget > RSS / Atom", "Home board", async () => {
  await openPicker();
  await addWidget("feed:items", { url: "http://127.0.0.1:8082/feeds/news.xml" }, "Feed items");
  J.ok = await landed(/Example News|headline|Feed/);
  await shot("home-feed");
  J.outcome = J.ok ? "feed tile on Home" : "no feed tile";
});

await run("Connect a new service (Sonarr) and show it", "Home board", async () => {
  await openPicker();
  await shot("picker-connect");
  await tab.ev(`document.querySelector('[data-testid="picker-connect"][data-provider="sonarr"]').scrollIntoView({ block: "center" })`);
  await click('[data-testid="picker-connect"][data-provider="sonarr"]', "Sonarr (Connect a service)");
  await wait(`!!document.querySelector('[data-testid="integration-form"][data-open] input[name="base_url"]')`);
  await fill(`${dialog} input[name="base_url"]`, "http://127.0.0.1:8082/sonarr", "URL");
  await fill(`${dialog} input[type="password"]`, "example-key", "API key");
  await click('[data-testid="provider-draft-test"]', "Test connection");
  await wait(`!!document.querySelector('[data-testid="provider-draft-verdict"]')`, 20000);
  const verdict = await text('[data-testid="provider-draft-verdict"]');
  note(`verdict: ${verdict.join(" ")}`);
  await shot("connect-sonarr-tested");
  await wait(`document.querySelector('[data-testid="provider-next"]')?.matches(":not(:disabled)")`, 5000);
  await click('[data-testid="provider-next"]', "Next");
  await wait(`!!document.querySelector('[data-testid="widget-gallery"]')`);
  await shot("connect-sonarr-widgets");
  await click('[data-testid="provider-add"]', "Add to board");
  J.ok = await landed(/Sonarr|queue|Queue/);
  J.outcome = `${verdict.join(" ").slice(0, 60)}; ${J.ok ? "tile on Home" : "no tile"}`;
});

await run("Another tile from an existing connection (Your services)", "Home board", async () => {
  await openPicker();
  await wait(`!!document.querySelector('[data-testid="service-widgets"]')`);
  report.facts.yourServices = await text('[data-testid="service-widgets"] [data-testid="widget-add"]');
  const widget = await tab.ev(`[...document.querySelectorAll('[data-testid="service-widgets"] [data-testid="widget-add"]')].map((b) => b.dataset.widget).find((w) => w !== "sonarr:queue") ?? null`);
  if (!widget) throw new Error("no second Sonarr widget");
  await addWidget(widget, {}, widget);
  J.ok = await landed(/Sonarr/);
  J.outcome = `added ${widget}`;
});

await run("Settings > Integrations after connecting", "Home board", async () => {
  await home();
  await settingsTab("Integrations");
  await wait(`!!document.querySelector('[data-testid="integration-row"]')`);
  report.facts.integrationCards = await text('[data-testid="integration-row"] header');
  report.facts.integrationActions = await text('[data-testid="integration-row"] footer button');
  await shot("settings-integrations-cards");
  J.outcome = `cards: ${report.facts.integrationCards.join(" / ")}; actions: ${[...new Set(report.facts.integrationActions)].join(", ")}`;
  J.ok = !report.facts.integrationCards.some((c) => /Weather|RSS|Hobnail|Not tested/.test(c));
});

await run("Palette 'Add widget'", "Home board", async () => {
  await home();
  report.facts.paletteAddWidget = await palette("Add widget");
  await wait(`!!document.querySelector('${picker}')`, 15000);
  J.outcome = `opens the picker on ${await tab.ev("location.pathname")}`;
  await shot("palette-add-widget");
  await inp.key("Escape");
  await wait(`!!document.querySelector('[data-testid="board"]')`);
});

// ---- 2. edit a widget's options ----
await run("Edit a widget's options (board Customize)", "Home board", async () => {
  await home();
  await click('[data-testid="board-edit"]', "Edit board");
  await wait(`!!document.querySelector('[data-testid="tile-customize"]')`);
  const ok = await tab.ev(`(() => { const t = [...document.querySelectorAll('.canvas-item.editable')].find((t) => /Weather|°|Lisbon/.test(t.textContent)); if (!t) return false; t.querySelector('[data-testid="tile-customize"]').setAttribute("data-ia2", "2"); return true; })()`);
  if (!ok) throw new Error("no weather tile in the editor");
  await click('[data-ia2="2"]', "Customize (weather tile)");
  await wait(`!!document.querySelector('[data-testid="widget-options"]')`);
  report.facts.customizePanel = await text('[data-testid="board-item-editor"] :is(.inspector-label, label)');
  await shot("customize-weather");
  await click('[data-testid="board-item-editor"] [data-testid="widget-options"] input[type="checkbox"], [data-testid="board-item-editor"] [data-testid="widget-options"] [role="switch"]', "Week ahead switch");
  await wait(`document.querySelector('[data-testid="widget-options-status"]')?.textContent === "Saved"`, 5000);
  note(`status: ${await tab.ev(`document.querySelector('[data-testid="widget-options-status"]')?.textContent`)}`);
  await click('[data-testid="board-cancel"]', "Cancel (editor)");
  J.outcome = "options autosave; Cancel keeps them (panel says so)";
});

// ---- 3. containers ----
await run("Open a container's logs (sidebar tree)", "Home board", async () => {
  await home();
  await wait(`!!document.querySelector('#tree li.ctr a.logs')`);
  await click('#tree li.ctr a.logs', "logs icon in the sidebar tree");
  await wait(`location.pathname.endsWith("/logs")`);
  J.outcome = await tab.ev("location.pathname");
});
await run("Open a container's logs (Containers page)", "Home board", async () => {
  await home();
  await click('[data-testid="sidebar"] a[href="/app/containers"]', "Containers (sidebar)");
  await wait(`!!document.querySelector('[data-testid="logs"]')`);
  await click('[data-testid="logs"]', "Logs button on a row");
  await wait(`location.pathname.endsWith("/logs")`);
  J.outcome = await tab.ev("location.pathname");
});
await run("Open a container's logs (Logs page picker)", "Home board", async () => {
  await home();
  await click('[data-testid="sidebar"] a[href="/app/logs"]', "Logs (sidebar)");
  await wait(`!!document.querySelector('.log-picker-link')`);
  await shot("logs-picker");
  await click('.log-picker-link', "a container in the picker");
  await wait(`location.pathname.endsWith("/logs") && location.pathname !== "/app/logs"`);
  J.outcome = await tab.ev("location.pathname");
});
await run("See why a container is unhealthy (Needs attention)", "Home board", async () => {
  await home();
  await wait(`!!document.querySelector('a.hw-attn-name')`, 15000);
  report.facts.needsAttention = await text('.hw-attn-list li');
  const ok = await tab.ev(`(() => { const a = [...document.querySelectorAll('a.hw-attn-name')].find((a) => /unhealthy/.test(a.parentElement?.textContent ?? "")); if (!a) return false; a.setAttribute("data-ia2", "3"); return true; })()`);
  if (!ok) throw new Error("no container link in Needs attention");
  await click('[data-ia2="3"]', "a container in Needs attention");
  await wait(`!!document.querySelector('[data-testid="why"]') || location.pathname.startsWith("/app/containers/")`);
  await sleep(1000);
  const why = await text('[data-testid="why"]');
  await shot("container-why");
  J.outcome = `${await tab.ev("location.pathname")}: ${why.join(" ").slice(0, 160) || "no why box"}`;
});

// ---- 4. links ----
await run("Add a link tile (Add widget > Links)", "Home board", async () => {
  await openPicker();
  await click('[data-testid="picker-tab-links"]', "Links tab");
  await wait(`!!document.querySelector('#link-title')`);
  await shot("picker-links");
  await fill("#link-title", "Wiki", "title");
  await fill("#link-url", "http://wiki.example.test", "url");
  await clickText("Add link", '[data-testid="board-link-form"]');
  J.ok = await landed(/Wiki/);
  J.outcome = J.ok ? "link tile on Home, saved" : "no tile";
});
await run("Add a Link list (Add widget > Link list)", "Home board", async () => {
  await openPicker();
  await addWidget("bookmarks:links", { links: ["Router | http://router.example.test", "Docs | https://docs.example.test"] }, "Link list");
  J.ok = await landed(/Router/);
  J.outcome = J.ok ? "Link list tile on Home" : "no tile";
});

// ---- 5. alerts and channels ----
await run("Add a channel and send a test (Alerts page)", "Home board", async () => {
  await home();
  await click('[data-testid="sidebar"] a[href="/app/alerts"]', "Alerts (sidebar)");
  await wait(`location.pathname === "/app/alerts"`);
  await clickText("Add channel", "main");
  await wait(`!!document.querySelector('${dialog}')`);
  report.facts.channelDialog = { url: await tab.ev("location.pathname + location.search"), fields: await text(`${dialog} label`), footer: await text(`${dialog} .dlg-ft button`) };
  await shot("alerts-add-channel");
  J.outcome = `dialog at ${report.facts.channelDialog.url}; footer ${report.facts.channelDialog.footer.join(" | ")}`;
  await inp.key("Escape");
});
await run("Add an alert rule (Alerts page)", "Home board", async () => {
  await home();
  await click('[data-testid="sidebar"] a[href="/app/alerts"]', "Alerts (sidebar)");
  await wait(`location.pathname === "/app/alerts"`);
  await clickText("Add rule", "main");
  await wait(`!!document.querySelector('${dialog}')`);
  report.facts.ruleDialog = { url: await tab.ev("location.pathname + location.search"), fields: await text(`${dialog} label`) };
  await shot("alerts-add-rule");
  J.outcome = `dialog at ${report.facts.ruleDialog.url}`;
  await inp.key("Escape");
});
await run("Palette 'Add alert rule'", "Home board", async () => {
  await home();
  await palette("Add alert rule");
  await wait(`location.pathname === "/app/alerts" && !!document.querySelector('${dialog}')`, 15000);
  J.outcome = `opens ${await tab.ev("location.pathname + location.search")}`;
  await inp.key("Escape");
});
await run("Old Settings links redirect", "a bookmark", async () => {
  const seen = [];
  for (const route of ["/app/settings/notifications?add=rule", "/app/settings/widgets?add=widget", "/app/settings/bookmarks"]) {
    await go(route);
    await sleep(600);
    seen.push(`${route} -> ${await tab.ev("location.pathname + location.search")}`);
  }
  report.facts.redirects = seen;
  J.outcome = seen.join("; ");
  J.ok = seen.every((x) => !/-> \/app\/settings\/(notifications|widgets|bookmarks)/.test(x));
  await inp.key("Escape");
});

// ---- 6. theme, account, boards ----
await run("Change the theme (top bar)", "Home board", async () => {
  await home();
  const before = await tab.ev(`document.querySelector('[data-testid="theme"]').getAttribute("aria-label")`);
  await click('[data-testid="theme"]', "theme button");
  J.outcome = `${before} -> ${await tab.ev(`document.querySelector('[data-testid="theme"]').getAttribute("aria-label")`)} (cycles; per browser)`;
});
await run("Change the default theme (Settings > Appearance)", "Home board", async () => {
  await home();
  await settingsTab("Appearance");
  await sleep(600);
  report.facts.appearance = await text('main :is(h2, label)');
  J.outcome = report.facts.appearance.join(" | ");
});
await run("Change the password", "Home board", async () => {
  await home();
  await click('[data-testid="user"]', "account menu");
  await sleep(300);
  await clickText("Account", 'body', "Account (menu item)");
  await wait(`location.pathname === "/app/account"`);
  await wait(`!!document.querySelector('main input[type="password"]')`);
  await shot("account-page");
  report.facts.accountPage = await text('main :is(h1, h2, h3, label, button)');
  J.outcome = "account page: " + report.facts.accountPage.join(" | ");
});
await run("Password from Settings > Security", "Home board", async () => {
  await home();
  await settingsTab("Security");
  await sleep(600);
  report.facts.securityTab = await text('main :is(h2, h3, a.btn, button)');
  J.outcome = report.facts.securityTab.join(" | ");
});
await run("Create a board", "Home board", async () => {
  await home();
  await settingsTab("Boards");
  await click('[data-testid="board-create"]', "Create board");
  await fill('[data-testid="board-form"] input[name="name"]', "Media", "name");
  await clickText("Save", '[data-testid="board-form"] .dlg-ft');
  await wait(`!!document.querySelector('[data-testid="board-empty"]')`, 15000);
  await shot("new-board");
  J.outcome = `opens the new board: ${await tab.ev("document.querySelector('.page-header h1, h1')?.textContent")}`;
});
await run("Switch board (sidebar)", "Home board", async () => {
  await home();
  await clickText("Media", '[data-testid="sidebar"]', "Media in sidebar");
  await wait(`!!document.querySelector('[data-testid="board"]')`);
  await shot("empty-board");
  report.facts.emptyBoardActions = await text('[data-testid="board-empty"] button, [data-testid="board"] .board-actions button');
  J.outcome = "empty board actions: " + report.facts.emptyBoardActions.join(" | ");
});

// ---- the result: integrations as a user now sees them ----
{
  const b = (await call("/api/v1/bootstrap", "GET", undefined, owner)).data;
  const view = (await call(`/api/v1/boards/${b.home_board}`, "GET", undefined, owner)).data;
  report.facts.homeSections = view.document.sections.map((s) => `${s.title} (${s.items.length})`);
  report.facts.bootstrapBoards = { home_board: b.home_board, default_board: b.default_board, boards: b.boards.map((x) => x.name) };
}
await go("/app/settings/integrations");
await sleep(600);
report.facts.integrationsAtEnd = await text('[data-testid="integration-row"] header');
await shot("settings-integrations-end");
await home();
report.facts.homeTilesAtEnd = await homeTiles();
await shot("home-end");
// Phone: bottom bar and drawer.
await tab.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await home();
report.facts.bottomBar = await text('nav.bbar :is(a, button)');
await shot("phone-home");
await inp.click('[data-testid="drawer-open"]');
await sleep(500);
await shot("phone-drawer");

report.facts.errors = { csp: rec.csp, console: rec.console, exceptions: rec.exceptions, failed: rec.failed };
fs.writeFileSync(path.join(out, "ia.json"), JSON.stringify(report, null, 2));
console.log("\n| journey | clicks | fields | ok | outcome |");
for (const j of report.journeys) console.log(`| ${j.name} | ${j.clicks} | ${j.fields} | ${j.ok} | ${j.outcome.slice(0, 160)} |`);
await tab.close();
browser.quit();
