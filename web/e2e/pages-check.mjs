import { setupCode } from "./setup-code.mjs";
// Run with HB_PASSWORD and scripts/e2e.sh against the fake instance on 3395–3399.
// Start the fake with --services (includes Hobnail's own container) and
// --churn 12 to produce lifecycle events for svc008.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { CSP_LISTENER, input, launch, q, recorder, sleep } from "./cdp.mjs";

const base = new URL(process.argv[2] ?? "http://127.0.0.1:3396");
assert.match(base.hostname, /^(127\.0\.0\.1|localhost)$/);
assert.ok(/^(339[5-9]|34[0-9]{2})$/.test(base.port) || (base.hostname === "127.0.0.1" && base.port === "3300"));
const password = process.env.HB_PASSWORD;
assert.ok(password, "set HB_PASSWORD");
const out = process.env.OUT;
assert.ok(out, "set OUT to the screenshot directory");
fs.mkdirSync(out, { recursive: true });

const session = await fetch(new URL("/api/v1/session", base)).then((r) => r.json());
const signed = await fetch(new URL(session.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", base), {
  method: "POST",
  headers: { Origin: base.origin, "Content-Type": "application/json" },
  body: JSON.stringify({ setup_code: setupCode, username: "admin", password }),
});
assert.ok(signed.ok, `sign-in HTTP ${signed.status}`);
const rawCookie = signed.headers.get("set-cookie").split(";")[0];
const split = rawCookie.indexOf("=");
const csrf = (await signed.json()).csrf;
const headers = { Cookie: rawCookie, "X-RH-CSRF": csrf, Origin: base.origin, "Content-Type": "application/json" };
const api = async (route, body) => {
  const res = await fetch(new URL(route, base), { method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body) });
  const text = await res.text();
  assert.ok(res.ok, `${route} HTTP ${res.status}: ${text}`);
  return JSON.parse(text);
};

const initial = await api("/api/settings/config");
const fixture = `${initial.text}
[[bookmarks]]
name = "Browser check bookmark"
url = "https://example.com"

[[alerts]]
name = "Browser check rule"
type = "container"
containers = ["svc004"]
on = ["stopped"]
for = "0s"

[channels.pages-hook]
type = "webhook"
url = "https://example.com/hook"

[[widgets]]
id = "pages-health"
type = "custom-api"
url = "http://127.0.0.1:8081/fixture/health"
output = "text"
template = "Health check: {{_text}}"
refresh = "3s"

# The fixture listens on loopback, which only an exact entry reaches.
[http]
allow_hosts = ["*", "127.0.0.1"]
`;
let browser;
const failures = [];
try {
  await api("/api/settings/config", { base_hash: initial.hash, text: fixture });
  // The Home board (the old Overview) was seeded before this config: put
  // the bookmark and the config widget on it, as a person would.
  const homeBoard = (await api("/api/v1/bootstrap")).home_board;
  assert.ok(homeBoard, "the instance has a Home board");
  const homePath = `/app/boards/${homeBoard}`;
  const { document: homeDoc } = await api(`/api/v1/boards/${homeBoard}`);
  homeDoc.sections.push({ title: "Browser check", position: homeDoc.sections.length, collapsed: false, items: [
    { x: 0, y: 0, w: 3, h: 1, payload: { kind: "link", title: "Browser check bookmark", url: "https://example.com" } },
    { x: 3, y: 0, w: 4, h: 2, payload: { kind: "widget", widget_id: "pages-health" } },
  ] });
  const put = await fetch(new URL(`/api/v1/boards/${homeBoard}`, base), { method: "PUT", headers, body: JSON.stringify(homeDoc) });
  assert.ok(put.ok, `PUT Home board HTTP ${put.status}: ${await put.text()}`);
  browser = await launch();
  const sizes = (process.env.WIDTHS || "1440x900 390x844").split(/\s+/);
  const schemes = (process.env.SCHEMES || "dark light").split(/\s+/);
  for (const size of sizes) for (const scheme of schemes) {
    const [width, height = 900] = size.split("x").map(Number);
    const label = `${width}-${scheme}`;
    const tab = await browser.tab();
    const rec = recorder(tab, base.origin);
    rec.allow(({ url, status }) => new URL(url).pathname === "/api/v1/docker/disk" && status === 503 ? "Docker is measuring disk use" : false);
    const inp = input(tab);
    inp.touch = width < 700;
    const wait = async (expr, message, ms = 10000) => assert.ok(await tab.until(expr, ms), message);
    const exists = (selector) => `!!document.querySelector(${q(selector)})`;
    const ready = '#root[data-ready="1"]';
    const load = async (route, selector, shot) => {
      await tab.send("Page.navigate", { url: new URL(route, base).href });
      await wait(`location.pathname === ${q(route.split("?")[0])} && ${exists(ready)} && ${exists(selector)}`, `render ${route}`);
      await wait(`document.documentElement.scrollWidth <= innerWidth + 1`, `no horizontal overflow at ${width} on ${route}`);
      if (shot) await tab.shot(path.join(out, `${label}-${shot}.png`));
    };
    try {
      for (const d of ["Page", "Runtime", "Network", "Log"]) await tab.send(d + ".enable");
      await tab.send("Runtime.addBinding", { name: "__hbCsp" });
      await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: CSP_LISTENER });
      await tab.send("Network.setCookie", { name: rawCookie.slice(0, split), value: rawCookie.slice(split + 1), url: base.origin, httpOnly: true, sameSite: "Strict", path: "/" });
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: inp.touch });
      await tab.send("Emulation.setTouchEmulationEnabled", { enabled: inp.touch, maxTouchPoints: 5 });
      await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });

      await load(homePath, '[data-testid=board] [data-testid="hobnail-attention"] .hw-count');
      await wait(exists('[data-testid="hobnail-host"] .hw-cell'), "Home draws the host after the first sample", 30000);
      await wait(exists('.hobnail-widget[data-view="containers"] .hw-rows > li'), "Home lists the busiest containers", 30000);
      await wait('document.querySelector("[data-testid=board]")?.textContent.includes("Browser check bookmark")', "bookmark renders");
      await wait('[...document.querySelectorAll("[data-testid=board-tile]")].some((t) => t.textContent.includes("Health check: ok"))', "widget renders a structured body");
      await tab.shot(path.join(out, `${label}-home.png`));

      if (size === sizes[0] && scheme === schemes[0]) {
        const alarmConfig = await api("/api/settings/config");
        await wait('document.title.startsWith("(")', "visible title has a problem count");
        // Keep the real ten-second stream pause, accelerate only the minute poll.
        await tab.ev(`(() => {
          window.alarmInterval = window.setInterval;
          window.setInterval = (fn, ms, ...args) => window.alarmInterval(fn, ms === 60000 ? 250 : ms, ...args);
          Object.defineProperty(document, "hidden", { configurable: true, value: true });
          document.dispatchEvent(new Event("visibilitychange"));
        })()`);
        try {
          await sleep(11000);
          // Churn continues while the tab is hidden. Hide the problems
          // (every row with attention: web/src/live/problems.ts) in the
          // snapshot we actually apply the override to, and the two churn
          // containers (fake-docker.mjs --churn: svc006 health, svc008
          // stop/start), which turn into problems between snapshots.
          const containers = await api("/api/v1/containers");
          const names = containers.groups.flatMap(g => g.containers)
            .filter(c => c.attention !== null || c.name === "svc006" || c.name === "svc008").map(c => c.name);
          assert.ok(names.length > 0, "fixture has problem containers to hide");
          await api("/api/settings/containers/override", { base_hash: alarmConfig.hash, names, set: { hide: true } });
          await wait('performance.getEntriesByType("resource").some(e => new URL(e.name).pathname === "/api/v1/alarm")', "hidden tab polls v1 alarm");
          await wait('!document.title.startsWith("(")', "hidden tab title updates to the filtered alarm count");
          assert.equal((await api("/api/v1/alarm")).problems, 0);
        } finally {
          await tab.ev(`(() => {
            window.setInterval = window.alarmInterval;
            delete document.hidden;
            document.dispatchEvent(new Event("visibilitychange"));
          })()`);
          const hiddenConfig = await api("/api/settings/config");
          if (hiddenConfig.hash !== alarmConfig.hash) {
            await api("/api/settings/config", { base_hash: hiddenConfig.hash, text: alarmConfig.text });
          }
        }
      }

      const palette = '[data-testid="palette"] [role="combobox"]';
      await inp.click('[data-testid="palette-open"]');
      await wait(`document.activeElement?.matches(${q(palette)})`, "palette opens and focuses the query");
      await inp.type("no-local-result-xyz");
      await wait(`!document.querySelector(${q(palette)})?.hasAttribute("aria-activedescendant")`, "external search stays unselected");
      await inp.key("Enter");
      await wait(exists(palette), "Enter on no selection keeps the dialog open");
      await inp.key("Escape");
      await wait(`!${exists(palette)} && document.activeElement?.dataset.testid === "palette-open"`, "Escape restores focus");
      await inp.key("k", { modifiers: 2 });
      await wait(`document.activeElement?.matches(${q(palette)})`, "Ctrl+K opens and focuses the query");
      await inp.type("browser check bookmark");
      assert.equal(await tab.ev(`document.querySelector(${q(palette)})?.value`), "browser check bookmark");
      await wait('Array.from(document.querySelectorAll("[role=option]")).some((e) => e.textContent.includes("Browser check bookmark"))', "palette finds a bookmark");
      await inp.clear(palette);
      await inp.type("logs: svc002");
      await wait('Array.from(document.querySelectorAll("[role=option]")).some((e) => e.textContent.includes("Logs: svc002"))', "palette finds container logs action");
      await inp.key("k", { modifiers: 2 });
      await wait(`!${exists(palette)}`, "Ctrl+K toggles it closed");
      await inp.key("k", { modifiers: 4 });
      await wait(exists(palette), "Meta+K opens the palette");
      await inp.clear(palette);
      await inp.key("Tab"); await wait(`document.activeElement?.matches(${q(palette)})`, "Tab stays in the palette query");
      for (const key of ["ArrowDown", "ArrowUp", "End", "Home", "PageDown", "PageUp"]) {
        await inp.key(key);
        await wait(`!!document.querySelector(${q(palette)})?.getAttribute('aria-activedescendant')`, `palette ${key} selects a result`);
      }
      await inp.key("Escape");
      for (const [key,route] of [["o",homePath.slice(5)],["c","containers"],["l","logs"],["h","host"],["y","history"],["a","alerts"],["s","settings/general"]]) {
        await tab.ev('document.activeElement?.blur()');
        await inp.key('g'); await inp.key(key);
        await wait(key === 's' ? `location.pathname === '/app/settings' || location.pathname === '/app/settings/general'` : `location.pathname === ${q('/app/'+route)}`, `g ${key} opens ${route}`);
      }
      await inp.key("?");
      await wait(exists('[data-testid="shortcuts"]'), "opens the shortcut sheet");
      await inp.key("Escape");
      await inp.key("g");
      await inp.key("a");
      await wait('location.pathname === "/app/alerts"', "g a opens Alerts");

      await load("/app/containers", '[data-testid="row"]');
      await inp.key('/'); await wait(`document.activeElement?.matches('[data-testid="filter"]')`, "slash focuses the table filter");
      const filter = '[data-testid="filter"]';
      await tab.ev(`void (window.originalContainerFilter = document.activeElement)`);
      let typed = await tab.ev(`document.querySelector(${q(filter)}).value`);
      for (const key of ["g", "a", "j", "k", "l", "?"]) {
        typed += key;
        await inp.key(key);
        await wait(`document.activeElement === window.originalContainerFilter && document.activeElement.value === ${q(typed)}`, `filter keeps focus and text after ${key}`);
      }
      assert.equal(await tab.ev('location.pathname'), '/app/containers', "global keys stay off while typing");
      assert.ok(!await tab.ev(`!!document.querySelector('[data-testid="shortcuts"],[data-testid="palette"]')`));
      await inp.clear('[data-testid="filter"]');
      if (inp.touch) await inp.click('[data-testid="drawer-open"]');
      // The stack tree is folded under Containers until opened (remembered).
      if (await tab.ev(`document.querySelector('.tree-t')?.getAttribute('aria-expanded') === 'false'`)) await inp.click('.tree-t');
      await wait(`!!document.querySelector('#tree-filter')`, "tree filter is mounted");
      await inp.click('#tree-filter'); await inp.type('svc00');
      await inp.key('ArrowDown'); await wait(`document.activeElement?.matches('#tree li.ctr>a:first-child')`, "tree Down focuses its first result");
      const treeFirst = await tab.ev('document.activeElement.href');
      await inp.key('ArrowDown'); await wait(`document.activeElement?.href!==${q(treeFirst)}`, "tree Down advances");
      await inp.key('ArrowUp'); await wait(`document.activeElement?.href===${q(treeFirst)}`, "tree Up returns");
      await inp.key('ArrowUp'); await wait(`document.activeElement?.id==='tree-filter'`, "tree Up returns to the filter");
      await inp.key('Enter'); await wait(`location.pathname===${q(new URL(treeFirst).pathname)}`, "tree Enter opens its first result");
      if (inp.touch) {
        await wait(`document.querySelector('[data-testid="drawer-open"]')?.getAttribute('aria-expanded')==='false' && !document.querySelector('#tree-filter')`, "tree navigation closes the phone drawer");
        await inp.click('[data-testid="drawer-open"]');
      }
      await wait(`!!document.querySelector('#tree-filter')`, "tree filter returns with stored input");
      await inp.clear('#tree-filter');
      if (inp.touch) await inp.key('Escape');
      await load("/app/containers", '[data-testid="row"]');
      await tab.ev('document.activeElement?.blur()');
      await inp.key('j'); await wait(`!!document.querySelector('tr.kfocus a:focus')`, "j focuses the first actionable row");
      const firstRow = await tab.ev(`document.querySelector('tr.kfocus').dataset.name`);
      await inp.key('j'); await wait(`document.querySelector('tr.kfocus')?.dataset.name !== ${q(firstRow)}`, "j advances a row");
      await inp.key('k'); await wait(`document.querySelector('tr.kfocus')?.dataset.name === ${q(firstRow)}`, "k returns to the previous row");
      await inp.key('Enter'); await wait(`location.pathname===${q('/app/containers/')}+${q(firstRow)}`, "Enter opens the focused row");
      await inp.key('l'); await wait(`location.pathname===${q('/app/containers/')}+${q(firstRow)}+'/logs'`, "l opens the current container logs");
      await load("/app/containers/svc001", '[data-testid="ctr-tabs"] a');
      await tab.ev(`document.querySelector('[data-testid="ctr-tabs"] a').focus()`);
      for (const key of ['ArrowRight','ArrowLeft','End','Home']) {
        await inp.key(key); await wait(`document.activeElement?.matches('[data-testid="ctr-tabs"] a')`, `detail tabs support ${key}`);
      }
      if (inp.touch) await inp.click('[data-testid="drawer-open"]');
      await inp.click('[data-testid="user"]');
      await wait(`!!document.querySelector('[role="menu"]')`, "account menu opens");
      await wait(`!!document.activeElement?.closest('[role="menu"]')`, "opening the menu focuses an item");
      for (const key of ['Home','End','ArrowUp','ArrowDown']) {
        await inp.key(key); await wait(`!!document.activeElement?.closest('[role="menu"]')`, `menu supports ${key}`);
      }
      await inp.key('Escape');
      if (inp.touch) {
        await wait(`document.activeElement?.dataset.testid === 'user'`, "Escape returns to the drawer account button");
        await inp.click('.side-close');
      }
      await load("/app/alerts", ".history-events li");
      await wait(`document.querySelector(${q('[aria-label="Firing now"]')})?.textContent.includes("svc004")`, "firing alert arrives through the live model", 15000);
      await tab.shot(path.join(out, `${label}-alerts.png`));
      await wait('document.querySelector("[data-testid=alerts]")?.textContent.includes("Browser check rule")', "alert rule renders");
      await load("/app/history?range=1h&level=all", '[data-testid="chart-cpu"] .ch-canvas');
      await wait(exists('[data-testid="chart-net_tx"]'), "History chart group mounts");
      await tab.shot(path.join(out, `${label}-history.png`));
      await wait(exists('[data-testid="chart-cpu"] .ch-canvas svg'), "CPU plot is drawn before dragging");
      const plot = await inp.box('[data-testid="chart-cpu"] .ch-canvas');
      assert.ok(plot, "CPU chart has a plot");
      const from = plot.left + plot.width * .28;
      const to = plot.left + plot.width * .77;
      const y = plot.top + 75;
      if (inp.touch) await inp.touchDrag(from, y, to, y);
      else await inp.drag(from, y, to, y);
      await wait('new URLSearchParams(location.search).has("from") && new URLSearchParams(location.search).has("to")', "History drag writes both bounds");

      await load("/app/host", '[data-testid="host-sample"]');
      const samples = '[data-testid="host-sample"]';
      const closeSheet = async (id) => {
        await inp.key("Escape");
        await wait(`!${exists(`[data-testid="${id}"]`)}`, `${id} closes`);
      };
      await inp.click('[data-testid="tile-cpu"]');
      await wait(exists('[data-testid="sheet-cpu"]'), "CPU details open");
      const sample = await tab.ev(`document.querySelector(${q(samples)}).dataset.sampledAt`);
      await wait(`document.querySelector(${q(samples)}).dataset.sampledAt !== ${q(sample)}`, "Host updates after the initial sample");
      assert.ok(await tab.ev(exists('[data-testid="sheet-cpu"]')), "CPU details stay open across live samples");
      const model = await tab.ev(`document.querySelector('[data-testid="cpu-model"]')?.textContent`);
      await tab.shot(path.join(out, `${label}-host.png`));
      await closeSheet("sheet-cpu");
      await inp.click('[data-testid="host-tabs"] a[href*="tab=hardware"]');
      await wait(exists('[data-testid="machine-specs"] [data-testid="spec-cpu"]'), "Hardware shows the CPU");
      if (model) assert.equal(await tab.ev(`document.querySelector('[data-testid="spec-cpu"] strong').textContent`), model);
      await wait("document.documentElement.scrollWidth <= innerWidth + 1", "Hardware fits the viewport");
      await tab.shot(path.join(out, `${label}-hardware.png`));
      // The Storage tab loads the disk summary, with details in separate drawers.
      await inp.click('[data-testid="host-tabs"] a[href*="tab=storage"]');
      await wait(`!!document.getElementById("docker-disk")`, "the Docker disk section loads after the page");
      await tab.ev(`document.getElementById("docker-disk").scrollIntoView({ block: "start" })`);
      await wait(`document.querySelector('[data-testid="docker-disk-headline"]')?.textContent === "You can reclaim 1.6 GiB"`, "Docker disk shows the fixture's reclaimable total");
      assert.equal(await tab.ev(`document.querySelectorAll("#docker-disk .dd-rows li").length`), 4, "a row per kind");
      await inp.click("#docker-disk .dd-acts button:first-child");
      await wait(exists('[data-testid="sheet-images"] .dd-images tbody code'), "unused images open");
      assert.equal(await tab.ev(`document.querySelector(".dd-images tbody code").textContent`), "example/app:1.0", "largest unused image first");
      await closeSheet("sheet-images");
      await inp.click("#docker-disk .dd-acts button:last-child");
      await wait(exists('[data-testid="sheet-commands"] .copy-cmd-text'), "reclaim commands open");
      assert.equal(await tab.ev(`[...document.querySelectorAll('[data-testid="sheet-commands"] .copy-cmd-text')].map((c) => c.textContent).join("|")`),
        "docker image prune -a|docker builder prune|docker container prune|docker volume prune", "the prune commands to copy");
      assert.ok(await tab.ev(`document.querySelector('[data-testid="sheet-commands"]').textContent.includes("Hobnail never runs these")`), "says Hobnail never runs them");
      await closeSheet("sheet-commands");
      await wait(`document.documentElement.scrollWidth <= innerWidth + 1`, `no horizontal overflow at ${width} with Docker disk`);
      await tab.shot(path.join(out, `${label}-docker-disk.png`));

      const root = "/app/containers/svc043";
      await load(root + "?range=24h&tab=metrics", "main .charts.two");
      await tab.ev('document.querySelector("main .charts.two").scrollIntoView({ block: "start" })');
      await wait(exists('[data-testid="chart-pids"]'), "Metrics chart grid mounts when revealed");
      await tab.shot(path.join(out, `${label}-metrics.png`));
      assert.ok(await tab.ev(exists('[data-testid="why"]')), "Metrics keeps the Why banner");
      await inp.click('[data-testid="ctr-tabs"] a[href*="tab=inspect"]');
      await wait(exists('[data-testid="container-inspect"]'), "opens Inspect");
      assert.ok(await tab.ev(exists('[data-testid="why"]')), "Inspect keeps the Why banner");
      assert.equal(await tab.ev('new URLSearchParams(location.search).get("range")'), "24h");
      assert.equal(await tab.ev('document.body.textContent.includes("fake-not-a-secret")'), false);
      await tab.shot(path.join(out, `${label}-inspect.png`));
      await inp.click('[data-testid="reveal-env"]');
      await wait('document.body.textContent.includes("fake-not-a-secret")', "reveals environment on demand");
      await inp.click('[data-testid="reveal-env"]');
      await wait('!document.body.textContent.includes("fake-not-a-secret")', "hides environment");
      await inp.click('[data-testid="ctr-tabs"] a[href*="tab=processes"]');
      await wait(exists('[data-testid="container-processes"] tbody tr'), "process rows render");
      assert.ok(await tab.ev(exists('[data-testid="why"]')), "Processes keeps the Why banner");
      assert.equal(await tab.ev('new URLSearchParams(location.search).get("range")'), "24h");
      await tab.shot(path.join(out, `${label}-processes.png`));
      await inp.click('[data-testid="ctr-tabs"] a[href*="tab=events"]');
      await wait(exists('[data-testid="container-events"]'), "opens the container event page");
      assert.ok(await tab.ev(exists('[data-testid="why"]')), "Events keeps the Why banner");
      assert.equal(await tab.ev('new URLSearchParams(location.search).get("range")'), "24h");
      await tab.shot(path.join(out, `${label}-events.png`));
      const churn = await api("/api/v1/containers/svc008/events");
      if (churn.events.length) {
        await load("/app/containers/svc008?tab=events", '[data-testid="container-events"] .history-events li');
        await tab.shot(path.join(out, `${label}-events.png`));
      }
      const ownRoot = "/api/v1/containers/hobnail";
      const inspect = await api(ownRoot + "/inspect");
      assert.equal(inspect.env_withheld, true, "the fake identifies Hobnail's own container");
      assert.equal(inspect.command, null);
      assert.equal(inspect.entrypoint, null);
      const env = await fetch(new URL(ownRoot + "/env", base), { headers });
      assert.equal(env.status, 403);
      assert.equal((await env.json()).error.code, "own_environment");
      await load("/app/containers/hobnail?tab=inspect", '[data-testid="env-withheld"]');
      assert.equal(await tab.ev(exists('[data-testid="reveal-env"]')), false);
      assert.ok(await tab.ev('document.querySelector("[data-testid=env-withheld]").textContent.includes("secrets")'));
      await tab.shot(path.join(out, `${label}-own-environment.png`));
      await inp.click('[data-testid="ctr-tabs"] a[href*="tab=processes"]');
      await wait(exists('[data-testid="container-processes"] tbody tr'), "own process rows render");
      const top = await api(ownRoot + "/top");
      assert.equal(top.args_withheld, true);
      for (const row of top.processes) {
        assert.ok(!row.at(-1).includes(" "), "own commands omit arguments");
      }
      assert.equal(await tab.ev('document.querySelector("[data-testid=container-processes]").textContent.includes("--threads")'), false);
      await wait("document.documentElement.scrollWidth <= innerWidth + 1", "container tabs fit the viewport");
      await sleep(150);
    } catch (error) {
      failures.push(`${label} ${error.message}`);
      console.log(await tab.ev(`JSON.stringify({
        url: location.pathname + location.search,
        active: document.activeElement?.outerHTML.slice(0, 200),
        paletteQuery: document.querySelector("[data-testid=palette] input")?.value,
        paletteRows: Array.from(document.querySelectorAll("[data-testid=palette] [role=option]"), el => el.textContent).slice(0, 8)
      })`).catch(() => "Browser state unavailable"));
      await tab.shot(path.join(out, `${label}-failed.png`));
    } finally {
      const problems = [...rec.csp, ...rec.console, ...rec.exceptions, ...rec.failed];
      failures.push(...problems.map((p) => `${label} ${p}`));
      console.log(`${label} CSP=${rec.csp.length} console=${rec.console.length} exceptions=${rec.exceptions.length} failed requests=${rec.failed.length}`);
      await tab.close();
    }
  }
} finally {
  browser?.quit();
  const current = await api("/api/settings/config");
  if (current.hash !== initial.hash) await api("/api/settings/config", { base_hash: current.hash, text: initial.text });
}
for (const failure of failures) console.error(`FAIL ${failure}`);
if (failures.length) process.exitCode = 1;
else console.log("All read-page browser checks passed.");
