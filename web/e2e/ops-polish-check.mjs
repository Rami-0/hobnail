// Client regression checks against a throwaway backend (optionally via Vite).
// HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/ops-polish-check.mjs <url>
// Response fixtures exercise long identities and an unavailable Docker without
// changing the backend or any real configuration.
import assert from "node:assert/strict";
import path from "node:path";
import { input, launch, q, rejectLiveUrl, sleep } from "./cdp.mjs";

const base = new URL(process.argv[2]);
rejectLiveUrl(base.href);
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname), "throwaway local instance only");
const password = process.env.HB_PASSWORD, out = process.env.OUT;
assert.ok(password && out, "set HB_PASSWORD and OUT");
const session = await fetch(new URL("/api/v1/session", base)).then((r) => r.json());
const signed = await fetch(new URL(session.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", base), {
  method: "POST", headers: { Origin: base.origin, "Content-Type": "application/json" }, body: JSON.stringify({ username: "admin", password }),
});
assert.ok(signed.ok, `sign in ${signed.status}`);
const cookie = signed.headers.get("set-cookie").split(";")[0], split = cookie.indexOf("=");
const get = async (url) => {
  const r = await fetch(new URL(url, base), { headers: { Cookie: cookie } });
  assert.ok(r.ok, `${url}: ${r.status}`);
  return r.json();
};
const containers = await get("/api/v1/containers");
const row = containers.groups.flatMap((g) => g.containers).find((c) => c.state === "running");
assert.ok(row, "fake inventory has a running container");
const detailPath = `/api/v1/containers/${encodeURIComponent(row.name)}`;
const detail = await get(detailPath);
const longName = "container-with-an-extremely-long-unbroken-identity-".repeat(4);
const browser = await launch();
const tab = await browser.tab(), u = input(tab);
const fixtures = new Map();
try {
  for (const domain of ["Page", "Runtime", "Network"]) await tab.send(`${domain}.enable`);
  await tab.send("Network.setCookie", { name: cookie.slice(0, split), value: cookie.slice(split + 1), url: base.origin, path: "/", httpOnly: true, sameSite: "Strict" });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: "localStorage.setItem('rh-motion','off'); localStorage.setItem('rh-tree-open','1');" });
  tab.on("Fetch.requestPaused", async ({ requestId, request }) => {
    const fixture = fixtures.get(new URL(request.url).pathname);
    if (fixture) await tab.send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(fixture)).toString("base64") });
    else await tab.send("Fetch.continueRequest", { requestId });
  });
  await tab.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/v1/*", requestStage: "Request" }] });
  const visit = async (route, ready, width = 390) => {
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 700 });
    await tab.send("Page.navigate", { url: new URL(route, base).href });
    assert.ok(await tab.until(ready, 30000), `${route} ready`);
  };
  fixtures.set("/api/v1/alerts", { firing: [{ rule: "restart-loop", subject: longName, container: false, href: "/app/host", state: "firing", since: 1, notified: false }], rules: [], channels: [], log: [{ id: 1, at: 1, kind: "alert.fired", level: "warn", subject: row.name, message: "restart-loop: restarting (15 restarts in 10m) (15)" }], older: null });
  await visit("/app/alerts", "!!document.querySelector('.incident') && !!document.querySelector('[data-testid=alerts-manage] .empty')");
  assert.ok(await tab.ev(`(() => {const t=document.querySelector('.incident .t');return getComputedStyle(t.parentElement).display==='grid' && t.clientWidth>200 && getComputedStyle(t.querySelector('b')).whiteSpace==='nowrap'})()`), "phone incident gives details room and keeps its subject on one line");
  assert.equal(await tab.ev("document.querySelector('.ev-s').textContent"), "restart-loop: restarting (15 restarts in 10m)");
  assert.ok(await tab.ev("document.querySelector('[data-testid=alerts-manage]').textContent.includes('Choose Add')"), "empty editable alert lists explain next action");
  assert.equal(await tab.ev("document.querySelector('[data-testid=alerts]').classList.contains('narrow')"), false);
  await tab.shot(path.join(out, "alerts-390.png"));
  await tab.ev("document.documentElement.dataset.theme='dark'");
  await tab.shot(path.join(out, "alerts-390-dark.png"));
  fixtures.delete("/api/v1/alerts");

  fixtures.set(detailPath, { ...detail, row: { ...detail.row, title: longName } });
  const longInventory = structuredClone(containers);
  longInventory.groups.forEach((g) => g.containers.forEach((c) => { if (c.name === row.name) c.title = longName; }));
  fixtures.set("/api/v1/containers", longInventory);
  await visit(`/app/containers/${row.name}`, "!!document.querySelector('[data-testid=ctr-head] .ctr-t')");
  assert.ok(await tab.ev("document.querySelector('.ctr-t').getBoundingClientRect().height<45"), "long phone heading stays one line");
  assert.ok(await tab.ev("document.querySelector('.container-tabs-hint')?.textContent.includes('Scroll')"), "overflowing phone tabs have a visible cue");
  assert.ok(await tab.ev("document.querySelector('[data-testid=edit]').classList.contains('btn-outline')"), "Edit is secondary");
  await u.click('[data-testid="edit"]');
  assert.ok(await tab.until("!!document.querySelector('[data-testid=edit-dialog][data-open]')", 30000), "edit dialog opens");
  assert.equal(await tab.ev("!!document.querySelector('[name=size]')"), false, "no ineffective size field");
  await visit(`/app/containers/${row.name}/logs`, "!!document.querySelector('[data-testid=log-container-head] [data-testid=commands]') && !!document.querySelector('[data-testid=log-container-head] .cd-sub span[title]')");
  assert.ok(await tab.ev("!!document.querySelector('a[href=\"/app/containers\"][aria-current=page]')"), "container logs retain Containers navigation");
  assert.ok(await tab.ev("!!document.querySelector('[data-testid=log-container-head] .ctr-t').title"), "logs identity exposes its full title");
  assert.ok(await tab.ev(`document.querySelector('[data-testid=log-container-head] .cd-sub').textContent.includes(${q(detail.id.slice(0, 12))})`), "logs header retains short ID");
  assert.ok(await tab.ev("!!document.querySelector('.bbar a[href=\"/app/containers\"][aria-current=page]')"), "phone navigation also retains Containers");
  await tab.shot(path.join(out, "container-logs-390.png"));
  assert.ok(await tab.until("!!document.querySelector('[data-log-id]')", 30000), "log rows arrive");
  await tab.ev("document.querySelector('[data-testid=log-body]').focus()");
  await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  assert.ok(await tab.until("!!document.querySelector('.log-actions')"), "line actions open with keyboard");
  assert.ok(await tab.ev("document.querySelector('.log-actions').getBoundingClientRect().top >= document.querySelector('[data-testid=log-body]').getBoundingClientRect().bottom"), "line actions do not overlap viewport");
  await tab.ev("document.querySelector('[data-testid=log-body]').scrollTop=0");
  await sleep(200);
  assert.ok(await tab.until("!!document.querySelector('[data-testid=log-latest]')"), "leaving newest shows Jump to latest");
  assert.ok(await tab.ev("!document.querySelector('[data-testid=log-latest]').textContent.includes('· 0 new')"), "zero new count is omitted");
  fixtures.clear();

  await visit("/app/logs", "!!document.querySelector('#logs-selection-hint')");
  assert.ok(await tab.ev("document.querySelector('button[aria-describedby=logs-selection-hint]').disabled"), "disabled split-view action has visible explanation");
  const picker = await get("/api/v1/logs/picker");
  fixtures.set("/api/v1/logs/picker", { ...picker, groups: [] });
  fixtures.set("/api/v1/containers", { ...containers, groups: [], docker_error: "Docker connection unavailable" });
  await visit("/app/logs", "document.querySelector('[data-testid=logs-picker]')?.textContent.includes('Docker is unreachable')");
  assert.ok(await tab.ev("!document.querySelector('[data-testid=logs-picker]').textContent.includes('No containers match.')"), "Docker failure is not presented as a filter mismatch");
  fixtures.clear();

  const names = containers.groups.flatMap((g) => g.containers).slice(0, 4).map((c) => c.name);
  await visit(`/app/logs?c=${names.join(',')}`, "document.querySelectorAll('.log-pane-foot').length===4", 1440);
  assert.ok(await tab.ev("[...document.querySelectorAll('.log-pane-foot')].every(e=>getComputedStyle(e).flexWrap==='nowrap')"), "four pane counts use a single scrollable line");
  await tab.shot(path.join(out, "logs-four-1440.png"));
  await visit("/app/containers?group=flat", "!!document.querySelector('.ctbl:not(.grouped) .c-ports')", 1440);
  assert.ok(await tab.ev("getComputedStyle(document.querySelector('.ctbl .c-ports')).display!=='none'"), "flat desktop view includes Ports");
  const host = await get("/api/v1/host");
  await tab.send("Network.setBlockedURLs", { urls: ["*://*:3200/*", "*/api/v1/stream*"] });
  fixtures.set("/api/v1/host", { ...host, cpu_cores: 1, cpu_pct: 1, processes: [{ pid: 1, command: "fixture", container: row.name, uid: 0, cpu_pct: 1, rss_bytes: 1024, threads: 1 }], process_groups: [{ container: row.name, count: 1, cpu_pct: 1, rss_bytes: 1024 }] });
  await visit("/app/host", "document.querySelectorAll('.hx a[href=\"/app/containers/" + row.name + "/logs\"]').length>=2", 1440);
  fixtures.clear();
  await tab.send("Network.setBlockedURLs", { urls: ["*://*:3200/*"] });
  await visit("/app/containers", "!!document.querySelector('[data-testid=drawer-open]')");
  await u.click('[data-testid="drawer-open"]');
  await tab.ev("document.querySelector('.tree-t')?.click()");
  assert.ok(await tab.until("!!document.querySelector('.sh .tg')"), "stack tree opened");
  assert.ok(await tab.ev("[...document.querySelectorAll('.sh .tg,.tree .ia.logs,.group .group-add')].filter(e=>e.getBoundingClientRect().width).every(e=>{const r=e.getBoundingClientRect();return r.width>=44&&r.height>=44})"), "compact sidebar actions have 44 px targets");
  await tab.shot(path.join(out, "sidebar-390.png"));
  console.log("Operations polish: all assertions passed (390 px and 1440 px)");
} finally { await tab.close(); browser.quit(); }
