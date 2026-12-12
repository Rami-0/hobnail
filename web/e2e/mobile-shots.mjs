import { setupCode } from "./setup-code.mjs";
// Phone screenshots: portrait (390 x 844) and landscape (844 x 390), touch,
// for the pages and states a phone user reaches (drawer, board edit, logs
// with a container picked, a container's logs tab, settings). Also reports
// sideways overflow and visible elements wider than the viewport.
// A throwaway instance (3395-3399). Signs in (or onboards) as admin.
//   SHOTS  comma separated name prefixes to limit the set
//   SIZES  comma separated WxH (default 390x844,844x390)
//   EVAL   an expression printed per shot (measurements)
//   (pass these through scripts/e2e.sh with E2E_ENV="SHOTS SIZES")
//   HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/mobile-shots.mjs http://127.0.0.1:3398
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { launch, q, sleep } from "./cdp.mjs";

const base = new URL(process.argv[2] ?? "");
assert.ok(/^339[5-9]$/.test(base.port) || base.port === "5173", "a throwaway instance on 3395-3399 or the dev server");
const password = process.env.HB_PASSWORD, out = process.env.OUT;
assert.ok(password && out, "set HB_PASSWORD and OUT");
fs.mkdirSync(out, { recursive: true });

const session = await fetch(new URL("/api/v1/session", base)).then((r) => r.json());
const signed = await fetch(new URL(session.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", base), {
  method: "POST", headers: { Origin: base.origin, "Content-Type": "application/json" }, body: JSON.stringify({ setup_code: setupCode, username: "admin", password }) });
assert.ok(signed.ok, `sign in ${signed.status}`);
const cookie = signed.headers.get("set-cookie").split(";")[0], split = cookie.indexOf("=");
const csrf = (await fetch(new URL("/api/v1/session", base), { headers: { cookie } }).then((r) => r.json())).csrf;
const api = async (method, p, body) => {
  const r = await fetch(new URL("/api/v1" + p, base), { method, headers: { cookie, Origin: base.origin, "Content-Type": "application/json", ...(csrf ? { "X-RH-CSRF": csrf } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
};

// A board with a few kinds of tile, so edit mode has something to show.
let board = (await api("GET", "/boards")).data?.find((b) => b.name === "Phone board");
if (!board) {
  board = (await api("POST", "/boards", { name: "Phone board" })).data;
  const doc = (await api("GET", `/boards/${board.id}`)).data.document;
  const c = (name, x, y) => ({ x, y, w: 4, h: 2, payload: { kind: "container", target: { by: "name", name } } });
  doc.sections = [
    { title: "This host", position: 0, collapsed: false, items: [c("svc001", 0, 0), c("svc002", 4, 0), c("svc003", 8, 0)] },
    { title: "Links", position: 1, collapsed: false, items: [
      { x: 0, y: 0, w: 3, h: 1, payload: { kind: "link", title: "Router", url: "http://192.168.1.1" } },
      { x: 3, y: 0, w: 3, h: 1, payload: { kind: "link", title: "NAS", url: "http://nas.local" } }] },
  ];
  const put = await api("PUT", `/boards/${board.id}`, doc);
  assert.ok(put.status === 200, `seed board ${put.status} ${JSON.stringify(put.data)}`);
}
const B = `/app/boards/${board.id}`;

const click = (sel) => `(() => { const e = document.querySelector(${q(sel)}); e?.click(); return !!e; })()`;
// [name, route, ready selector, action expression?]
const PAGES = [
  ["board", B, '[data-testid="board"]'],
  ["board-edit", B, '[data-testid="board-edit"]', `(async () => { ${click('[data-testid="board-edit"]')}; await new Promise((r) => setTimeout(r, 600)); ${click('[data-testid="draft-resume"]')}; })()`],
  ["drawer", "/app/alerts", '[data-testid="alerts"]', click('[data-testid="drawer-open"]')],
  ["containers", "/app/containers", '[data-testid="row"]'],
  ["container", "/app/containers/svc043", 'figure[data-testid="chart-cpu"] svg'],
  ["container-logs", "/app/containers/svc001/logs", '[data-testid="log-body"]'],
  ["logs", "/app/logs", '[data-testid="logs-picker"]'],
  ["logs-picked", "/app/logs?sel=svc001", '[data-testid="log-body"]'],
  ["host", "/app/host", '[data-testid="host-sample"]'],
  ["history", "/app/history", '[data-testid="history"] svg'],
  ["alerts", "/app/alerts", '[data-testid="alerts"]'],
  ...["general", "containers", "appearance", "history", "config", "security", "boards", "integrations", "users"]
    .map((t) => [`settings-${t}`, "/app/settings/" + t, "h1"]),
  ["account", "/app/account", '[data-testid="account-page"]'],
];
const want = (process.env.SHOTS || "").split(",").filter(Boolean);
const sizes = (process.env.SIZES || "390x844,844x390").split(",").map((s) => s.split("x").map(Number));
const pages = want.length ? PAGES.filter(([n]) => want.some((w) => n === w || n.startsWith(w))) : PAGES;

// Visible elements whose right edge passes the viewport (not inside a sideways scroller).
const WIDE = `(() => { const W = innerWidth, hits = [];
  for (const e of document.querySelectorAll("body *")) {
    const b = e.getBoundingClientRect(); if (!b.width || b.right <= W + 1) continue;
    let p = e.parentElement, clipped = false;
    while (p && p !== document.body) { const s = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) { if (p.getBoundingClientRect().right <= W + 1) { clipped = true; break; } } p = p.parentElement; }
    if (clipped || getComputedStyle(e).position === "fixed") continue;
    hits.push((e.className && typeof e.className === "string" ? "." + e.className.split(" ")[0] : e.tagName.toLowerCase()) + "@" + Math.round(b.right));
  } return [...new Set(hits)].slice(0, 6); })()`;

const browser = await launch();
let wide = 0;
try {
  for (const [name, route, ready, action] of pages) for (const [width, height] of sizes) {
    const tab = await browser.tab();
    const shotName = `${name}-${width}x${height}`;
    try {
      for (const d of ["Page", "Runtime", "Network"]) await tab.send(d + ".enable");
      await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem('rh-theme','dark');localStorage.setItem('rh-tour-done','1');` });
      await tab.send("Network.setCookie", { name: cookie.slice(0, split), value: cookie.slice(split + 1), url: base.origin, path: "/", httpOnly: true, sameSite: "Strict" });
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
      await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
      await tab.send("Page.navigate", { url: new URL(route, base).href });
      const ok = await tab.until(`!!document.querySelector(${q(ready)})`, 20000);
      await sleep(1200);
      if (action) { await tab.ev(action); await sleep(900); }
      const overflow = await tab.ev("document.documentElement.scrollWidth - innerWidth");
      const hits = await tab.ev(WIDE);
      if (process.env.EVAL) console.log(shotName, JSON.stringify(await tab.ev(process.env.EVAL)));
      if (overflow > 1 || hits.length) wide++;
      await tab.shot(path.join(out, `${shotName}.png`));
      console.log(`${ok ? "ok  " : "WAIT"} ${shotName}${overflow > 1 ? ` (sideways ${overflow} px)` : ""}${hits.length ? " wide: " + hits.join(" ") : ""}`);
    } finally { await tab.close(); }
  }
} finally { browser.quit(); }
console.log(`${wide} shot(s) with something wider than the screen`);
