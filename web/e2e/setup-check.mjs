import { setupCode } from "./setup-code.mjs";
// Guided onboarding on a fresh fake instance started with --m2-fixtures.
import assert from "node:assert/strict";
import path from "node:path";
import { CSP_LISTENER, input, launch, q, recorder, rejectLiveUrl, sleep } from "./cdp.mjs";

const base = new URL(process.argv[2]);
rejectLiveUrl(base.href);
assert.equal(base.hostname, "127.0.0.1", "Use a throwaway local instance");
assert.notEqual(base.port, "3300", "Guided setup needs a fresh data directory");
const password = process.env.HB_PASSWORD;
assert.ok(password?.length >= 8, "Supply a fixture password via HB_PASSWORD");
const empty = process.env.SETUP_EMPTY === "1";
const width = Number(process.env.WIDTHS ?? 390);
const height = width === 390 ? 844 : 900;
const theme = process.env.SETUP_THEME ?? "light";
const profile = `${width}-${theme}`;
const fixture = process.argv[3] ? new URL(process.argv[3]) : null;
if (!empty) {
  assert.ok(fixture, "Pass the fixture control URL from fake-instance.sh");
  rejectLiveUrl(fixture.href);
  assert.equal(fixture.hostname, "127.0.0.1");
  assert.equal((await fetch(new URL("/fixture/m2/good", fixture), { method: "PUT" })).status, 204);
}

const browser = await launch({ width, height });
const tab = await browser.tab();
const user = input(tab);
user.touch = width === 390;
const events = recorder(tab, base.origin);
let checks = 0;
let lastHit;
const require = async (label, expression) => {
  assert.ok(await tab.until(expression, 12000), label);
  console.log(`ok: ${label}`);
  checks++;
};
const attr = (id) => `[data-testid="${id}"]`;
const el = (selector) => `document.querySelector(${q(selector)})`;
const step = (title) => require(title, `${el(attr("setup-step"))}?.textContent === ${q(title)}`);
const shot = (name) => tab.shot(path.join(process.env.OUT, `${profile}-setup-${name}.png`));
async function hit(x, y, target) {
  lastHit = { target, ...await tab.ev(`(() => {
    const node = document.elementFromPoint(${x}, ${y});
    return { x: ${x}, y: ${y}, hit: node?.tagName, id: node?.id, role: node?.getAttribute("role"),
      testId: node?.closest("[data-testid]")?.getAttribute("data-testid"),
      viewport: { width: innerWidth, height: innerHeight, visualWidth: visualViewport.width,
        visualHeight: visualViewport.height, scale: visualViewport.scale, scrollY } };
  })()`) };
  await user.clickAt(x, y);
}
async function click(selector) {
  const box = await user.box(selector);
  assert.ok(box, `Visible element for ${selector}`);
  await hit(box.x, box.y, selector);
}
async function checkbox(name) {
  const root = (await tab.send("DOM.getDocument")).result.root;
  const { result } = await tab.send("Accessibility.queryAXTree", { nodeId: root.nodeId, role: "checkbox", accessibleName: name });
  const matches = result.nodes.filter((node) => !node.ignored);
  assert.equal(matches.length, 1, `One checkbox named ${name}`);
  const backendNodeId = matches[0].backendDOMNodeId;
  const scrolled = await tab.send("DOM.scrollIntoViewIfNeeded", { backendNodeId });
  assert.ok(!scrolled.error, `Scroll to checkbox ${name}`);
  const [quad] = (await tab.send("DOM.getContentQuads", { backendNodeId })).result.quads;
  await hit((quad[0] + quad[4]) / 2, (quad[1] + quad[5]) / 2, `checkbox ${name}`);
}
async function nav(action) {
  const selector = attr(`setup-${action}`);
  assert.ok(await tab.until(`${el(selector)}?.matches('button:not(:disabled):not([aria-disabled=true])')`), `${action} is enabled`);
  await click(selector);
}
async function fill(selector, value) {
  await click(selector);
  // On a phone a tap's last events arrive after the touch calls return and
  // put the caret back where the finger was, undoing a select-all pressed
  // too soon (seen at 390 px on the Section field, review M8). Let the tap
  // finish, then select all and check it held before deleting.
  assert.ok(await tab.until(`document.activeElement === ${el(selector)}`, 3000), `Focus reached ${selector}`);
  const all = `(() => { const e = ${el(selector)}; return e.selectionStart === 0 && e.selectionEnd === e.value.length; })()`;
  for (let tries = 0; tries < 5; tries++) {
    if (user.touch) await sleep(400);
    await user.key("a", { modifiers: 2 });
    await tab.ev("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
    if (await tab.ev(all)) break;
  }
  await user.key("Backspace");
  const response = await tab.send("Input.insertText", { text: value });
  assert.ok(!response.error, `Could not enter value in ${selector}`);
  assert.ok(await tab.ev(`${el(selector)}?.value === ${q(value)}`), `Value reached ${selector}`);
}
// SETUP_FAILURES=1: answer the next matching request with an error once
// (Fetch interception), the way a failing server would.
const failures = process.env.SETUP_FAILURES === "1";
let inject;
async function failOnce(path, method, status, error) {
  events.allow(({ url, status: got }) => new URL(url).pathname === path && got === status && `injected ${status}`);
  inject = { path, method, status, error };
  await tab.send("Fetch.enable", { patterns: [{ urlPattern: `${base.origin}${path}*` }] });
}
tab.on("Fetch.requestPaused", ({ requestId, request }) => {
  const hit = inject && new URL(request.url).pathname === inject.path && request.method === inject.method;
  if (!hit) return void tab.send("Fetch.continueRequest", { requestId });
  const body = Buffer.from(JSON.stringify({ error: inject.error })).toString("base64");
  void tab.send("Fetch.fulfillRequest", { requestId, responseCode: inject.status, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body });
  inject = undefined;
  void tab.send("Fetch.disable");
});
async function clickNoteButton(label) {
  assert.ok(await tab.ev(`(() => { const b = [...document.querySelectorAll(".note button")].find((b) => b.textContent === ${q(label)}); if (b) b.id = "hb-note-action"; return !!b; })()`), `note button ${label}`);
  await click("#hb-note-action");
}
async function addProvider(id) {
  await click(attr("setup-connect"));
  await require("the service list opens", `!!${el(attr("setup-providers") + "[data-open]")}`);
  await click(`${attr("setup-provider")}[data-provider="${id}"]`);
  // The page behind stays inert until the dialog has finished closing.
  await require("the service list closes", `!${el(attr("setup-providers") + "[data-open]")} && !document.querySelector("[inert]")`);
}
const rows = () => tab.ev(`document.querySelectorAll(${q(attr("setup-selection"))}).length`);
// An app Hobnail detected among the containers (fake-docker --demo), picked
// on the services step; null when the fake offers none.
let detectedApp = null;
const found = attr("setup-provider-found");
async function closeProviders() {
  await user.key("Escape");
  // The page behind stays inert until the dialog has finished closing.
  await require("the service list closes", `!${el(attr("setup-providers") + "[data-open]")} && !document.querySelector("[inert]")`);
}
try {
  for (const domain of ["Page", "Runtime", "Log"]) await tab.send(`${domain}.enable`);
  await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: user.touch });
  await tab.send("Emulation.setTouchEmulationEnabled", { enabled: user.touch });
  await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
  await tab.send("Runtime.addBinding", { name: "__hbCsp" });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: CSP_LISTENER });
  await tab.send("Page.navigate", { url: new URL("/app", base).href });
  await require("fresh instance opens owner creation", `!!${el(attr("onboarding"))}`);
  for (const [name, value] of [["setup_code", setupCode], ["username", "admin"], ["password", password], ["confirm", password]]) {
    await fill(`form[data-testid="onboarding"] input[name="${name}"]`, value);
  }
  await click('form[data-testid="onboarding"] button[type="submit"]');
  await step("Pick a look");
  await require("the steps are named", `[...document.querySelectorAll(".setup-top .step-label")].map((l) => l.textContent).join() === "Look,Services,Connections,Alerts,Finish"`);
  if (failures) {
    // A failed draft load offers Retry, which loads it again.
    await failOnce("/api/v1/onboarding/draft", "GET", 503, { code: "unavailable", message: "Fixture load failure." });
    await tab.send("Page.reload");
    await require("a failed draft load offers Retry", `[...document.querySelectorAll(".note")].some((n) => n.textContent.includes("Fixture load failure.") && [...n.querySelectorAll("button")].some((b) => b.textContent === "Retry"))`);
    await clickNoteButton("Retry");
    await step("Pick a look");
  }
  await require("Auto is selected before choosing a look", 'document.querySelector("[data-theme-card=auto]")?.getAttribute("aria-pressed") === "true"');
  // The Appearance step's theme cards (app/ThemeCards.tsx) set the default theme.
  await click(`[data-theme-card="${theme}"]`);
  await require("theme applied", `document.documentElement.dataset.theme === ${q(theme)}`);
  await shot("appearance");
  if (failures) {
    // A step change whose save fails on an item this step does not show:
    // the general note names it and "Retry save" makes the step change.
    await require("theme autosaved", 'document.querySelector(".setup-actions [role=status]")?.textContent === "Draft saved"');
    await failOnce("/api/v1/onboarding/draft", "PUT", 400, { code: "invalid", message: "Fixture item failure.", field: "items.fixture-item.name" });
    await nav("continue");
    await require("an item failure off this step shows the general note with Retry save", `[...document.querySelectorAll(".note")].some((n) => n.textContent.includes("Fixture item failure.") && [...n.querySelectorAll("button")].some((b) => b.textContent === "Retry save"))`);
    await step("Pick a look");
    await clickNoteButton("Retry save");
    await step("Choose what goes on your board");
    await require("the retried step change cleared the note", `!document.body.textContent.includes("Fixture item failure.")`);
    await nav("back");
    await step("Pick a look");
  }
  await nav("continue");
  await step("Choose what goes on your board");
  if (!empty) await require("Docker suggestions loaded", 'document.body.textContent.includes("Found on this server")');
  await require("navigation stays visible above the long services list", `(() => {
    const footer = document.querySelector('.setup-actions').getBoundingClientRect();
    return footer.top >= 0 && footer.bottom <= innerHeight + 1;
  })()`);
  if (!empty) {
    await click('.setup-bulk button:first-child');
    await require("Select all confirms its count before adding rows", `document.querySelector('[role=dialog][data-open]')?.textContent.includes('items to your board') && document.querySelectorAll('[data-testid=setup-selection]').length === 0`);
    await user.key("Escape");
    await require("cancelling bulk selection leaves the board empty", `!document.querySelector('[role=dialog][data-open]') && !document.querySelector('[data-testid=setup-selection]')`);
  }
  await require("an empty choice says so in one line", `!document.querySelector(${q(attr("setup-selection"))}) && document.body.textContent.includes("Nothing chosen yet")`);

  if (!empty) {
    await require("fixture suggestion is available", '[...document.querySelectorAll(".suggestions .cb")].some(label => label.textContent.trim() === "Service 1")');
    // R-12: each box sits in its own cell, beside its own name, apart from the previous name.
    await require("suggestions are a grid of cells, each box beside its own name", `(() => {
      const labels = [...document.querySelectorAll(".suggestions > .cb")].slice(0, 24);
      if (getComputedStyle(document.querySelector(".suggestions")).display !== "grid" || labels.length < 2) return false;
      return labels.every((label, i) => {
        const box = label.querySelector(".checkbox").getBoundingClientRect(), name = label.querySelector("span").getBoundingClientRect();
        const prev = labels[i - 1]?.querySelector("span").getBoundingClientRect();
        const apart = !prev || prev.bottom <= box.top + 1 || prev.right + 8 <= box.left;
        return box.left + box.width / 2 < name.left && apart;
      });
    })()`);
    await checkbox("Service 1");
    const selected = attr("setup-selection");
    await require("a ticked suggestion stays in place, ticked", `[...document.querySelectorAll(".suggestions .cb")].some((label) => label.textContent.trim() === "Service 1" && label.querySelector("[role=checkbox]")?.getAttribute("aria-checked") === "true")`);
    // Unticking another suggestion takes its row away again: no ghost rows.
    const other = await tab.ev(`[...document.querySelectorAll(".suggestions .cb")].map((l) => l.textContent.trim()).find((name) => name !== "Service 1")`);
    if (other) {
      await checkbox(other);
      await require("a second ticked suggestion adds a row", `document.querySelectorAll(${q(selected)}).length === 2`);
      await checkbox(other);
      await require("unticking removes its row", `document.querySelectorAll(${q(selected)}).length === 1`);
    }
    await require("selected suggestion has name and section fields", `!!${el(selected + ' input[id$="-name"]')} && !!${el(selected + ' input[id$="-group"]')}`);
    await fill(`${selected} input[id$="-name"]`, "Selected service");
    await fill(`${selected} input[id$="-group"]`, "Home tools");
    await require("edits autosaved", 'document.querySelector(".setup-actions [role=status]")?.textContent === "Draft saved"');
    await tab.send("Page.reload");
    await step("Choose what goes on your board");
    await require("name and section survived reload", `${el(selected + ' input[id$="-name"]')}?.value === "Selected service" && ${el(selected + ' input[id$="-group"]')}?.value === "Home tools"`);
    await require("suggestions loaded again", 'document.body.textContent.includes("Found on this server")');
    await click(".setup-add button:first-child");
    await require("an added link is a row with its name field focused", `document.querySelectorAll(${q(selected)}).length === 2 && document.activeElement?.value === "New link"`);
    await click(attr("setup-connect"));
    await require("endpoint-free widgets are omitted from setup", `!!${el(attr("setup-provider") + '[data-provider="http"]')} && !document.querySelector(${q(["clock", "bookmarks", "markdown_note", "weather", "feed"].map((id) => `[data-provider="${id}"]`).join())})`);
    await click(`${attr("setup-provider")}[data-provider="http"]`);
    await addProvider("pihole");
    await addProvider("jellyfin");
    assert.equal(await rows(), 5);
    await click(`${selected}:last-child button[aria-label^="Remove"]`);
    await require("Remove takes the row away", `document.querySelectorAll(${q(selected)}).length === 4`);
    await require("both provider choices are selected", `[...document.querySelectorAll(${q(selected)})].slice(-2).every((item, i) => item.querySelector('input[id$="-name"]').value === ["Generic HTTP", "Pi-hole"][i]) && document.querySelectorAll(${q(selected)}).length === 4`);
    // Detected apps (fake-docker --demo has sonarr, radarr, jellyfin, …):
    // the first group of "Found on this server", ticked into a Service row,
    // offered in "Connect a service" until added.
    if (await tab.ev(`!!${el(attr("setup-detected"))}`)) {
      await require("detected apps are the first group of Found on this server", `(() => {
        const group = document.querySelector(".setup-sec .setup-group");
        return group?.matches(${q(attr("setup-detected"))}) && group.querySelector("h4")?.textContent === "Apps Hobnail can read" && group.querySelectorAll(".cb").length > 0;
      })()`);
      await click(attr("setup-connect"));
      await require("the dialog lists the detected apps first, then all services", `(() => {
        const headings = [...document.querySelectorAll(${q(attr("setup-providers") + " .setup-pick-h")})].map((h) => h.textContent);
        return headings.join() === "Found on this server,All services"
          && document.querySelectorAll(${q(found)}).length === document.querySelectorAll(${q(attr("setup-detected") + " .cb")}).length;
      })()`);
      detectedApp = await tab.ev(`(() => {
        const cards = [...document.querySelectorAll(${q(found)})];
        const card = ["sonarr", "radarr", "prowlarr", "jellyfin"].map((id) => cards.find((c) => c.dataset.provider === id)).find(Boolean);
        if (!card) return null;
        const name = card.querySelector("strong").textContent, container = card.dataset.container;
        const label = [...document.querySelectorAll(${q(attr("setup-detected") + " .cb > span")})].map((s) => s.textContent).find((t) => t === name || t === name + " (" + container + ")");
        return { provider: card.dataset.provider, container, label, address: card.querySelector("small").textContent.split(" · ")[1] };
      })()`);
      assert.ok(detectedApp?.label, "a detected *arr or Jellyfin app with its checkbox");
      assert.ok(detectedApp.address.startsWith("http"), `the detected app has an address (${detectedApp.address})`);
      await closeProviders();
      await checkbox(detectedApp.label);
      await require("ticking a detected app adds a Service row with its name", `(() => {
        const row = [...document.querySelectorAll(${q(selected)})].at(-1);
        return row?.querySelector(".setup-kind")?.textContent === "Service" && row.querySelector('input[id$="-name"]').value === ${q(detectedApp.label)};
      })()`);
      await click(attr("setup-connect"));
      await require("the dialog no longer offers a detected app once it is added", `!!${el(attr("setup-providers") + "[data-open]")}
        && !document.querySelector(${q(`${found}[data-provider="${detectedApp.provider}"][data-container="${detectedApp.container}"]`)})`);
      await closeProviders();
    } else console.log("note: no detected apps on this instance; detection checks skipped");
    await shot("selection");
    if (process.env.SETUP_CATALOG_RETRY === "1") {
      await require("provider selection autosaved", 'document.querySelector(".setup-actions [role=status]")?.textContent === "Draft saved"');
      events.allow(({ url, status }) => new URL(url).pathname === "/api/v1/providers" && status === 503 && "injected catalog failure");
      let failCatalog = true;
      tab.on("Fetch.requestPaused", ({ requestId }) => {
        if (!failCatalog) return void tab.send("Fetch.continueRequest", { requestId });
        failCatalog = false;
        void tab.send("Fetch.fulfillRequest", { requestId, responseCode: 503 });
      });
      await tab.send("Fetch.enable", { patterns: [{ urlPattern: `${base.origin}/api/v1/providers` }] });
      await tab.send("Page.reload");
      await step("Choose what goes on your board");
      await require("catalog failure is visible", `!!${el(attr("setup-catalog-error"))}`);
    }
  }
  await nav("continue");
  await step("Connect your services");

  if (!empty) {
    if (process.env.SETUP_CATALOG_RETRY === "1") {
      await require("Configure exposes catalog failure and Retry", `!!${el(attr("setup-catalog-error") + " button")} && !${el('input[name="base_url"]')}`);
      await click(attr("setup-catalog-error") + " button");
    }
    const linkUrl = '.setup-item:nth-of-type(2) input[name="url"]';
    const http = '.setup-item:has(input[name="secret"])';
    const piHole = '.setup-item:has(input[name="password"])';
    const httpUrl = `${http} input[name="base_url"]`;
    const credential = `${http} input[name="secret"]`;
    const blocked = "http://127.0.0.2:2/";
    const good = "http://127.0.0.1:8081/fixture/http";
    await require("both provider connection forms loaded", `!!${el(httpUrl)} && !!${el(piHole + ' input[name="base_url"]')}`);
    await require("Pi-hole v6 hides its v5 token and advanced controls start folded", `!${el(piHole + ' input[name="api_token"]')} && ${el(piHole + ' .advanced')}?.open === false`);
    await require("manual link URL field is available", `${el(linkUrl)}?.closest(".setup-item").querySelector("h3").textContent === "New link"`);
    if (detectedApp) {
      await require("the detected app's block says where it was found and holds its address", `[...document.querySelectorAll(".setup-item")].some((s) =>
        s.querySelector("h3")?.textContent === ${q(detectedApp.label)}
        && s.textContent.includes(${q(`Found in the container ${detectedApp.container}. Check the address, then test.`)})
        && s.querySelector('input[name="base_url"]')?.value === ${q(detectedApp.address)})`);
    }
    // Continue saves a typed sign-in with it; one that cannot be saved (no
    // address to keep it for) stays on the step, with the reason at the field.
    await fill(credential, "typed-before-its-address");
    events.allow(({ url, status }) => new URL(url).pathname === "/api/v1/onboarding/draft" && status === 400 && "a sign-in refused for its missing address");
    await nav("continue");
    await require("Continue with a sign-in it cannot save says why at the address", `${el(http)}?.textContent.includes("Enter an HTTP or HTTPS service URL")`);
    await step("Connect your services");
    await fill(linkUrl, "http://127.0.0.1:1/");
    await fill(httpUrl, blocked);
    await fill(credential, "invalid fixture");
    await nav("skip");
    await step("Create your board");
    await require("a pending credential does not prevent skipping", 'document.body.textContent.includes("Only saved credentials are included")');
    await nav("back");
    await step("Tell me when something breaks");
    await nav("back");
    await step("Connect your services");
    await require("URL and pending credential survived Skip and Back", `${el(linkUrl)}?.value === "http://127.0.0.1:1/" && ${el(credential)}?.value.length > 0`);
    const test = async (section, result) => {
      const action = `${section} ${attr("setup-test")}`;
      await require("test action available", `${el(action)}?.matches('button:not(:disabled):not([aria-disabled=true])')`);
      await click(action);
      await require(result, `${el(section + " " + attr("setup-verdict"))}?.textContent.includes(${q(result)})`);
    };
    await fill(credential, "valid-fixture-token");
    await test(http, "blocked");
    await require("saved credential is masked on the form", `${el(credential)}?.value === "" && document.body.textContent.includes("Saved for http://127.0.0.2:2. Enter a replacement")`);
    await fill(httpUrl, good);
    await fill(credential, "guided-fixture-bearer");
    await test(http, "Connection succeeded");
    await fill(`${piHole} input[name="base_url"]`, "http://127.0.0.1:8081/fixture/pihole");
    await fill(`${piHole} input[name="password"]`, "pihole-fixture-password");
    await test(piHole, "Connection succeeded");
    await shot("configure");
    await nav("back");
    await step("Choose what goes on your board");
    if (detectedApp) {
      await checkbox(detectedApp.label);
      await require("unticking a detected app removes its row", `document.querySelectorAll(${q(attr("setup-selection"))}).length === 4`);
      // Ticked again and left without its sign-in: the last step says it
      // will not be added, and the board is still created without it.
      await checkbox(detectedApp.label);
      await require("ticking it again brings the row back", `document.querySelectorAll(${q(attr("setup-selection"))}).length === 5`);
    }
    await nav("continue");
    await step("Connect your services");
    await require("URL survived Back and Continue", `${el(httpUrl)}?.value === ${q(good)}`);
    await fill(credential, "guided-fixture-bearer");
    await require("a typed sign-in is not saved until asked", 'document.querySelector(".setup-status").textContent.includes("Credential not saved")');
    await nav("continue");
    await step("Tell me when something breaks");
    await require("Continue saved the typed sign-in", '!document.body.textContent.includes("Only saved credentials are included") && !document.querySelector(".setup-status").textContent.includes("Credential not saved")');
  }
  if (empty) await nav("continue");
  await step("Tell me when something breaks");
  await require("starter rules are unchecked and explain delivery", `document.querySelectorAll('.setup-starter-rules [role=checkbox][aria-checked=true]').length === 0 && document.body.textContent.includes('notify nobody until you add a channel')`);
  if (!empty) await checkbox("Disk almost full");
  await shot("alerts");
  await nav("continue");
  await step("Create your board");
  await require("only accepted starter rules are saved", `(async () => {
    const data = await fetch('/api/settings/notifications').then(r => r.json());
    const starters = data.rules.filter(r => String(r.id).startsWith('starter-'));
    return ${empty ? "starters.length === 0" : "starters.length === 1 && starters[0].id === 'starter-disk-full' && starters[0].item.above === 90 && starters[0].item.channels.length === 0"};
  })()`);
  await require("the last step says the board starts with Hobnail's own widgets", 'document.querySelector(".setup-fields").textContent.includes("Hobnail’s own widgets")');
  await require("Skip setup is gone on the last step", `!${el(attr("setup-skip"))}`);
  if (!empty) await require("review names the selected service and its section", 'document.querySelector(".setup-fields").textContent.includes("Selected service") && document.querySelector(".setup-fields").textContent.includes("Home tools")');
  if (detectedApp) await require("a detected app without its sign-in is named as left out", `[...document.querySelectorAll(".setup-review li")].some((li) => li.textContent.includes(${q(detectedApp.label)}) && /Needs its .+: it will not be added/.test(li.textContent))`);
  await shot("review");
  if (failures) {
    // Storage failing during the commit: a plain message and Retry.
    await failOnce("/api/v1/onboarding/commit", "POST", 500, { code: "internal", message: "dashboard storage unavailable" });
    await nav("create");
    await require("a failed commit explains itself and offers Retry", `[...document.querySelectorAll(".note")].some((n) => n.textContent.includes("Hobnail could not create the board. Your setup is saved; try again.") && [...n.querySelectorAll("button")].some((b) => b.textContent === "Retry"))`);
    await clickNoteButton("Retry");
    await require("Retry creates the board", `location.pathname.startsWith("/app/boards/") && !!${el(attr("board"))}`);
  } else await nav("create");
  await require("created board opens", `location.pathname.startsWith("/app/boards/") && !!${el(attr("board"))}`);
  await require("board uses the chosen theme", `document.documentElement.dataset.theme === ${q(theme)}`);
  if (empty) {
    await require("the Home board starts with Hobnail's own widgets", `!!document.querySelector(".hobnail-widget")`);
  } else {
    await require("the Home board contains the four chosen items", `document.querySelectorAll(${q(attr("board-tile"))}).length >= 4 && ["Selected service", "Home tools", "New link", "Generic HTTP", "Pi-hole"].every(text => document.body.textContent.includes(text))`);
  }
  if (!empty) await require("setup services became data widgets and kept their tests", `(async () => {
    const integrations = await fetch('/api/v1/integrations').then(r => r.json());
    const dns = integrations.find(i => i.name === 'Pi-hole');
    const http = integrations.find(i => i.name === 'Generic HTTP');
    return dns?.admin?.widgets === 1 && dns.check?.verdict.ok === true && http?.admin?.widgets === 1;
  })()`);
  await shot("board");
  for (const kind of ["csp", "console", "exceptions", "failed"]) {
    assert.equal(events[kind].length, 0, `Unexpected ${kind} during setup (${events[kind].length})`);
  }
  console.log(`PASS ${profile} — ${checks} setup checks, no unexpected browser errors`);
} catch (error) {
  console.error("Last input hit", JSON.stringify(lastHit));
  await shot("failure");
  throw error;
} finally {
  await tab.close();
  browser.quit();
}
