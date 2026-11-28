// Information-architecture audit (docs/qa/ui-normalize-ia.md): walks the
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
const login = await call(boot.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", "POST", { username: "admin", password });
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
    if (step === "Select what to include") report.facts.setupSelectControls = await text('.acts :is(button,label,.sel)');
    if (step === "Review dashboard") break;
    await wait(`document.querySelector('[data-testid="setup-skip"]')?.matches("button:not(:disabled)")`);
    await click('[data-testid="setup-skip"]', "Skip");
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
for (const t of ["widgets", "bookmarks", "integrations", "boards", "appearance", "security", "notifications"]) {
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

// ---- 1. "I want a weather tile" by every route ----
await run("Weather: board 'Add widget' button, search 'weather'", "Home board", async () => {
  await home();
  await click('[data-testid="board-add-widget"]', "Add widget (board header)");
  await wait(`!!document.querySelector('[data-testid="board-picker"][data-open]')`);
  await wait(`!!document.querySelector('[data-testid="hobnail-widgets"]')`);
  report.facts.pickerTabs = await text('[data-testid="board-picker"] .picker-tabs button');
  report.facts.pickerWidgetsTab = await text('[data-testid="board-picker"] :is([data-testid="hobnail-widgets"] .widget-preview-name, [data-testid="hobnail-widgets"] strong, [data-testid="picker-widget-provider"] strong)');
  await shot("picker-widgets");
  await fill("#suggestion-search", "weather", "search");
  await sleep(400);
  const counts = await text('[data-testid="board-picker"] .picker-tabs button');
  const widgetHits = await text('[data-testid="board-picker"] :is([data-testid="hobnail-widgets"] > *, [data-testid="picker-widget-provider"])');
  const empty = await text('[data-testid="board-picker"] .picker-empty');
  note(`tabs after search: ${counts.join(" | ")}; widget hits: ${widgetHits.length}; empty: ${empty.join(" ")}`);
  await shot("picker-widgets-weather");
  await click('[data-testid="picker-tab-integrations"]', "Integrations tab");
  report.facts.pickerIntegrationsWeather = await text('[data-testid="board-picker"] [data-testid="picker-list"] .suggestion strong');
  await shot("picker-integrations-weather");
  J.outcome = widgetHits.length ? "weather offered on Hobnail widgets" : "Hobnail widgets tab has no weather; only Integrations > Connect a service leads on";
  J.ok = widgetHits.length > 0;
  await inp.key("Escape");
});

async function weatherConnect(where) {
  // The catalog step of the integration dialog.
  await wait(`!!document.querySelector('${dialog} .catalog-grid')`);
  const internetWarn = await text(`${dialog} .catalog-card .catalog-warn`);
  note(`catalog cards warn about internet: ${internetWarn.length}`);
  await fill("#provider-search", "weather", "catalog search");
  await sleep(300);
  await clickText("Weather (Open-Meteo)", `${dialog} .catalog-grid`, "Weather card");
  await wait(`!!document.querySelector('${dialog} input[name="latitude"]')`);
  await fill(`${dialog} input[name="latitude"]`, "38.72", "latitude");
  await fill(`${dialog} input[name="longitude"]`, "-9.14", "longitude");
  await shot(`weather-connect-${where}`);
  await clickText("Test connection", `${dialog} .dlg-ft`);
  await wait(`!!document.querySelector('[data-testid="provider-draft-verdict"]') || !!document.querySelector('${dialog} .note.bad, ${dialog} [class*="bad"]')`, 20000);
  const verdict = await text('[data-testid="provider-draft-verdict"]');
  note(`verdict: ${verdict.join(" ")}`);
  await shot(`weather-tested-${where}`);
  const buttons = await text(`${dialog} .dlg-ft button`);
  note(`footer: ${buttons.join(" | ")}`);
  return { verdict: verdict.join(" "), buttons };
}
async function chooseAndSave(where, boardName) {
  await clickText("Choose widgets", `${dialog} .dlg-ft`);
  await wait(`!!document.querySelector('[data-testid="widget-gallery"]') || !!document.querySelector('${dialog} .sel')`);
  const board = await tab.ev(`document.querySelector('${dialog} .sel')?.textContent.trim()`);
  note(`board select shows: ${board}`);
  if (boardName && !String(board).includes(boardName)) {
    await click(`${dialog} .sel button, ${dialog} .sel [role="combobox"]`, "Board select");
    await clickText(boardName, '[role="listbox"]', `board ${boardName}`);
  }
  await wait(`!!document.querySelector('[data-testid="widget-gallery"]')`);
  await shot(`weather-choose-${where}`);
  await clickText("Save widgets to board", `${dialog} .dlg-ft`);
  await wait(`!document.querySelector('[data-testid="integration-form"][data-open]')`, 15000);
}

await run("Weather: board header 'Add integration' (internet access off)", "Home board", async () => {
  await home();
  await click('[data-testid="board-add-integration"]', "Add integration (board header)");
  const r = await weatherConnect("header-offline");
  J.outcome = `test: ${r.verdict}; footer: ${r.buttons.join(" | ")}`;
  J.ok = r.buttons.includes("Choose widgets");
  await inp.key("Escape");
});

await run("Turn on provider internet access", "Home board", async () => {
  await home();
  await settingsTab("Integrations");
  await clickText("Allow provider internet access", '[data-testid="settings-integrations"]', "internet switch");
  await sleep(800);
  J.outcome = (await text('[data-testid="settings-integrations"] .settings-section p')).join(" ");
});

await run("Weather: board header 'Add integration'", "Home board", async () => {
  await home();
  await click('[data-testid="board-add-integration"]', "Add integration (board header)");
  const r = await weatherConnect("header");
  if (!r.buttons.includes("Choose widgets")) throw new Error(`no Choose widgets: ${r.verdict}`);
  await chooseAndSave("header");
  await sleep(800);
  const tiles = await homeTiles();
  J.outcome = tiles.some((t) => /Weather|°/.test(t)) ? "weather tile on Home, board saved directly (no editor Save)" : `no weather tile on Home: ${tiles.length} tiles`;
  J.ok = tiles.some((t) => /Weather|°/.test(t));
  await shot("home-weather-header");
});

await run("Weather: Edit board > Add > Integrations > Connect a service", "Home board", async () => {
  await home();
  await click('[data-testid="board-edit"]', "Edit board");
  await wait(`!!document.querySelector('[data-testid="board-add-tile"]')`);
  await click('[data-testid="board-add-tile"]', "Add (editor bar)");
  await wait(`!!document.querySelector('[data-testid="board-picker"][data-open]')`);
  await click('[data-testid="picker-tab-integrations"]', "Integrations tab");
  await wait(`document.querySelector('[data-testid="picker-connect"]')?.matches(":not(:disabled)")`);
  report.facts.pickerIntegrationsConnected = await text('[data-testid="board-picker"] [data-testid="board-suggestion"] strong');
  await shot("picker-integrations-after-one");
  await click('[data-testid="picker-connect"]', "Connect a service");
  const r = await weatherConnect("editor");
  if (!r.buttons.includes("Choose widgets")) throw new Error(`no Choose widgets: ${r.verdict}`);
  await chooseAndSave("editor");
  await wait(`!!document.querySelector('[data-testid="board-save"]')`);
  const announce = await tab.ev(`document.querySelector(".board-editing output.sr")?.textContent ?? ""`);
  note(`editor says: ${announce}`);
  await shot("editor-after-connect");
  await click('[data-testid="board-save"]', "Save (editor)");
  await wait(`!!document.querySelector('[data-testid="board"]')`);
  const tiles = await homeTiles();
  J.outcome = `editor announced "${announce}"; weather tiles on Home: ${tiles.filter((t) => /Weather|°/.test(t)).length}`;
});

await run("Weather: the integration's existing tile, or 'Add widget' on its Settings card", "Home board", async () => {
  await home();
  await settingsTab("Integrations");
  await wait(`!!document.querySelector('[data-testid="integration-row"]')`);
  report.facts.integrationCards = await text('[data-testid="integration-row"] header');
  await shot("settings-integrations-cards");
  const id = await tab.ev(`(() => { const c = [...document.querySelectorAll('[data-testid="integration-row"]')].find((c) => c.textContent.includes("Open-Meteo")); if (!c) return false; c.querySelector('[data-testid="integration-add-widget"]').setAttribute("data-ia2", "1"); return true; })()`);
  if (!id) throw new Error("no weather card");
  await click('[data-ia2="1"]', "Add widget (on the weather card)");
  await wait(`!!document.querySelector('[data-testid="widget-gallery"]') || !!document.querySelector('${dialog} .sel')`);
  await sleep(800);
  report.facts.addWidgetDialogTitle = await tab.ev(`document.querySelector('${dialog} h2')?.textContent`);
  report.facts.addWidgetDialogBoard = await tab.ev(`document.querySelector('${dialog} .sel')?.textContent.trim()`);
  report.facts.addWidgetDialogSwitches = await text(`${dialog} .widget-choice label`);
  await shot("settings-card-add-widget");
  J.outcome = `dialog "${report.facts.addWidgetDialogTitle}", board preselected: ${report.facts.addWidgetDialogBoard}; switches: ${report.facts.addWidgetDialogSwitches.join(", ")}`;
  await inp.key("Escape");
});

await run("Weather: Settings > Integrations > Add integration", "Home board", async () => {
  await home();
  await settingsTab("Integrations");
  await click('[data-testid="integration-create"]', "Add integration");
  const r = await weatherConnect("settings");
  if (!r.buttons.includes("Choose widgets")) throw new Error(`no Choose widgets: ${r.verdict}`);
  await chooseAndSave("settings");
  await home();
  const tiles = await homeTiles();
  J.outcome = `weather tiles on Home now: ${tiles.filter((t) => /Weather|°|Lisbon/.test(t)).length}`;
});

await run("Palette 'Add widget'", "Home board", async () => {
  await home();
  report.facts.paletteAddWidget = await palette("Add widget");
  await wait(`location.pathname.startsWith("/app/settings/widgets")`);
  await sleep(800);
  J.outcome = `lands on ${await tab.ev("location.pathname + location.search")}; dialog: ${await tab.ev(`document.querySelector('${dialog} h2')?.textContent ?? "none"`)}`;
  await shot("palette-add-widget");
  await inp.key("Escape");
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

// ---- 4. bookmarks ----
await run("Add a bookmark (palette 'Add bookmark' > Settings)", "Home board", async () => {
  await home();
  await palette("Add bookmark");
  await wait(`!!document.querySelector('${dialog} input[name="name"]')`);
  await fill(`${dialog} input[name="name"]`, "Router", "name");
  await fill(`${dialog} input[name="url"]`, "http://192.168.1.1", "url");
  await shot("bookmark-dialog");
  await clickText("Save", `${dialog} .dlg-ft`);
  await sleep(1200);
  await home();
  const tiles = await homeTiles();
  J.outcome = `saved to config [[bookmarks]]; on Home: ${tiles.some((t) => t.includes("Router")) ? "yes" : "no"}`;
});
await run("Add a bookmark (board link tile)", "Home board", async () => {
  await home();
  await click('[data-testid="board-edit"]', "Edit board");
  await wait(`!!document.querySelector('[data-testid="board-add-tile"]')`);
  await click('[data-testid="board-add-tile"]', "Add (editor bar)");
  await wait(`!!document.querySelector('[data-testid="picker-tab-links"]')`);
  await click('[data-testid="picker-tab-links"]', "Links tab");
  report.facts.linksTab = await text('[data-testid="board-picker"] .suggestion strong');
  await shot("picker-links");
  await fill("#link-title", "Wiki", "title");
  await fill("#link-url", "http://wiki.lan", "url");
  await clickText("Add link", '[data-testid="board-link-form"]');
  await click('[data-testid="board-save"]', "Save (editor)");
  await wait(`!!document.querySelector('[data-testid="board"]')`);
  J.outcome = (await homeTiles()).some((t) => t.includes("Wiki")) ? "link tile on Home" : "no tile";
});
await run("Add a bookmark (Hobnail widgets > Bookmarks group)", "Home board", async () => {
  await home();
  await click('[data-testid="board-add-widget"]', "Add widget (board header)");
  await wait(`!!document.querySelector('[data-testid="picker-widget-provider"]')`);
  report.facts.localProviders = await text('[data-testid="picker-widget-provider"] strong');
  await clickText("Bookmarks", '[data-testid="board-picker"] [data-testid="picker-list"]', "Bookmarks card");
  await wait(`!!document.querySelector('[data-testid="integration-form"][data-open]')`);
  await sleep(500);
  report.facts.bookmarksDialog = { title: await tab.ev(`document.querySelector('${dialog} h2')?.textContent`), steps: await text(`${dialog} .steps li, ${dialog} [class*="steps"] li`), footer: await text(`${dialog} .dlg-ft button`) };
  await shot("bookmarks-provider-dialog");
  J.outcome = `opens "${report.facts.bookmarksDialog.title}" with steps ${report.facts.bookmarksDialog.steps.join(" > ")}; footer ${report.facts.bookmarksDialog.footer.join(" | ")}`;
  await inp.key("Escape");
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
await run("Add an alert rule (Settings > Notifications)", "Home board", async () => {
  await home();
  await settingsTab("Notifications");
  await sleep(600);
  report.facts.notificationsTab = await text('main :is(h2, button)');
  await shot("settings-notifications");
  J.outcome = report.facts.notificationsTab.join(" | ");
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
  await sleep(800);
  await shot("settings-boards");
  const side = await text('[data-testid="sidebar"] .nav-item');
  J.outcome = `stays on Settings > Boards; sidebar now: ${side.join(", ")}`;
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
