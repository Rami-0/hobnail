// The screenshots in README.md (docs/screenshots/): a demo homelab, never a
// real one. Seeds a "Home" board on a throwaway instance and captures the
// main pages, dark and light, plus the board on a phone.
//   web/e2e/fake-instance.sh start <image> 3396 --n 0 --demo
//   (leave it a few minutes so the charts have history)
//   HB_PASSWORD=... OUT=docs/screenshots scripts/e2e.sh web/e2e/readme-shots.mjs http://127.0.0.1:3396
//   web/e2e/fake-instance.sh stop 3396
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { launch, q, sleep } from "./cdp.mjs";

const base = new URL(process.argv[2] ?? "");
assert.ok(/^339[5-9]$/.test(base.port), "a throwaway instance on 3395-3399");
const password = process.env.HB_PASSWORD, out = process.env.OUT;
assert.ok(password && out, "set HB_PASSWORD and OUT");
fs.mkdirSync(out, { recursive: true });

const session = await fetch(new URL("/api/v1/session", base)).then((r) => r.json());
const signed = await fetch(new URL(session.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", base), {
  method: "POST", headers: { Origin: base.origin, "Content-Type": "application/json" }, body: JSON.stringify({ username: "admin", password }) });
assert.ok(signed.ok, `sign in ${signed.status}`);
const cookie = signed.headers.get("set-cookie").split(";")[0], split = cookie.indexOf("=");
const csrf = (await fetch(new URL("/api/v1/session", base), { headers: { cookie } }).then((r) => r.json())).csrf;
const api = async (method, p, body) => {
  const r = await fetch(new URL("/api/v1" + p, base), { method, headers: { cookie, Origin: base.origin, "Content-Type": "application/json", ...(csrf ? { "X-RH-CSRF": csrf } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => null);
  assert.ok(r.ok, `${method} ${p}: ${r.status} ${JSON.stringify(data)}`);
  return data;
};

// ---- the board ----
// The owner's first board, "Home", emptied and filled again on every run.
await api("POST", "/account/board-tour").catch(() => {}); // the tour is done
const boards = await api("GET", "/boards");
for (const b of boards.slice(1)) await api("DELETE", `/boards/${b.id}`).catch(() => {});
const boardId = boards[0]?.id ?? (await api("POST", "/boards", { name: "Home" })).id;
let doc = (await api("GET", `/boards/${boardId}`)).document;
doc.sections = ["This server", "Services", "Activity"].map((title, position) => ({ title, position, collapsed: false, items: [] }));
await api("PUT", `/boards/${boardId}`, doc);
// [section, widget, options, [x, y, w, h]]
const WIDGETS = [
  [0, "host", {}, [0, 0, 4, 3]],
  [0, "history", { metric: "cpu", range: "1h" }, [4, 0, 5, 3]],
  [0, "attention", {}, [9, 0, 3, 3]],
  [2, "containers", { sort: "cpu", count: 6 }, [0, 0, 4, 4]],
  [2, "strips", {}, [4, 0, 4, 4]],
  [2, "events", { count: 8 }, [8, 0, 4, 4]],
];
const hobnail = { kind: "hobnail", name: "hobnail", base_url: "", enabled: true, options: {}, credentials: {} };
for (const [section, id, options] of WIDGETS) await api("POST", "/providers/install", { integration: hobnail, board_id: boardId, section, add: true, widgets: [{ id, options }] });
doc = (await api("GET", `/boards/${boardId}`)).document;
[0, 2].forEach((s) => { const rects = WIDGETS.filter((w) => w[0] === s).map((w) => w[3]); doc.sections[s].items.forEach((item, i) => { const [x, y, w, h] = rects[i]; Object.assign(item, { x, y, w, h }); }); });
// [compose project, service]: the containers of fake-docker.mjs --demo.
const SERVICES = [["media", "jellyfin"], ["home", "homeassistant"], ["cloud", "nextcloud"], ["cloud", "immich-server"], ["network", "pihole"], ["cloud", "vaultwarden"],
  ["media", "sonarr"], ["media", "radarr"], ["monitoring", "uptime-kuma"], ["monitoring", "grafana"], ["network", "traefik"], ["media", "qbittorrent"]];
doc.sections[1].items = SERVICES.map(([project, service], i) => ({ x: (i % 6) * 2, y: Math.floor(i / 6) * 2, w: 2, h: 2, payload: { kind: "container", target: { by: "compose", project, service } } }));
await api("PUT", `/boards/${boardId}`, doc);

const B = `/app/boards/${boardId}`;
// [name, route, ready selector]
const PAGES = [
  ["board", B, '[data-testid="board-tile"]'],
  ["containers", "/app/containers", '[data-testid="row"]'],
  ["container", "/app/containers/jellyfin", 'figure[data-testid="chart-cpu"] svg'],
  ["logs", "/app/containers/jellyfin/logs", '[data-testid="log-body"]'],
  ["host", "/app/host", '[data-testid="host-sample"]'],
  ["history", "/app/history", '[data-testid="history"] svg'],
  ["alerts", "/app/alerts", '[data-testid="alerts"]'],
];
// [suffix, width, height, mobile, themes]
const SIZES = [["", 1440, 900, false, ["dark", "light"]], ["-phone", 390, 844, true, ["dark"]]];
const want = (process.env.SHOTS || "").split(",").filter(Boolean);

const browser = await launch();
try {
  for (const [name, route, ready] of PAGES) for (const [suffix, width, height, mobile, themes] of SIZES) for (const theme of themes) {
    if (want.length && !want.includes(name)) continue;
    if (mobile && !["board", "containers", "container"].includes(name)) continue;
    const tab = await browser.tab(), shot = `${name}${suffix}-${theme}`;
    try {
      for (const d of ["Page", "Runtime", "Network"]) await tab.send(d + ".enable");
      await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem('rh-theme',${q(theme)});localStorage.setItem('rh-tour-done','1');` });
      await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
      await tab.send("Network.setCookie", { name: cookie.slice(0, split), value: cookie.slice(split + 1), url: base.origin, path: "/", httpOnly: true, sameSite: "Strict" });
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile });
      if (mobile) await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
      await tab.send("Page.navigate", { url: new URL(route, base).href });
      const ok = await tab.until(`!!document.querySelector(${q(ready)})`, 20000);
      if (await tab.ev("!!document.querySelector('.board-tour')")) await tab.ev("[...document.querySelectorAll('.board-tour button')].find((b) => b.textContent.includes('Skip'))?.click()");
      await sleep(name === "board" ? 7000 : 2500); // live samples and history reads arrive
      await tab.shot(path.join(out, `${shot}.png`));
      console.log(`${ok ? "ok  " : "WAIT"} ${shot}`);
    } finally { await tab.close(); }
  }
} finally { browser.quit(); }
