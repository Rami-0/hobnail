import { setupCode } from "./setup-code.mjs";
// Screenshots of every other page (redesign stage 4: Host, History, Alerts,
// Settings, Account, sign-in, setup, 404, palette, shortcuts), to set beside
// the sketch's. A throwaway instance (3395-3399). Signs in (or onboards) as
// admin with HB_PASSWORD; writes PNGs to OUT.
//   SHOTS   comma separated name fragments to limit the set
//   THEMES  comma separated themes (default: each shot's own)
//   WIDTHS  comma separated widths (default: each shot's own)
//   EVAL    an expression printed per shot (measurements)
//   TALL=1  full-page height (up to 3000 px)
//   HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/stage4-shots.mjs http://127.0.0.1:3395
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { launch, q, sleep } from "./cdp.mjs";

const base = new URL(process.argv[2] ?? "");
assert.ok(/^339[5-9]$/.test(base.port) || base.port === "5173", "a throwaway instance on 3395-3399, or a dev server on 5173");
const password = process.env.HB_PASSWORD, out = process.env.OUT;
assert.ok(password && out, "set HB_PASSWORD and OUT");
fs.mkdirSync(out, { recursive: true });

const session = await fetch(new URL("/api/v1/session", base)).then((r) => r.json());
const signed = await fetch(new URL(session.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", base), {
  method: "POST", headers: { Origin: base.origin, "Content-Type": "application/json" }, body: JSON.stringify({ setup_code: setupCode, username: "admin", password }) });
assert.ok(signed.ok, `sign in ${signed.status}`);
const cookie = signed.headers.get("set-cookie").split(";")[0], split = cookie.indexOf("=");

const S = "/app/settings/";
// [name, route, ready selector, action?, signed out?]
const PAGES = [
  // BOARD: a board id, for an instance whose owner has not finished setup (/app opens the setup there).
  ["home", process.env.BOARD ? `/app/boards/${process.env.BOARD}` : "/app", '[data-testid="headline"]'],
  ["containers", "/app/containers", '[data-testid="row"]'],
  ["container", "/app/containers/svc043", 'figure[data-testid="chart-cpu"] svg'],
  ["host", "/app/host", '[data-testid="host-sample"]'],
  ["history", "/app/history", '[data-testid="history"] svg'],
  ["alerts", "/app/alerts", '[data-testid="alerts"]'],
  ...["general", "containers", "appearance", "history", "config", "security", "boards", "integrations", "users"]
    .map((t) => [`settings-${t}`, S + t, "h1"]),
  ["account", "/app/account", '[data-testid="account-page"]'],
  ["missing", "/app/nothing-here", "h1"],
  ["palette", "/app/host", '[data-testid="host-sample"]', "palette"],
  ["shortcuts", "/app/host", '[data-testid="host-sample"]', "shortcuts"],
  ["signin", "/app/login", 'form[data-testid="login"]', null, true],
  ["setup", "/app/setup", "h1"],
];
const DEF = [1440];
const want = (process.env.SHOTS || "").split(",").filter(Boolean);
const themes = (process.env.THEMES || "dark").split(",");
const widths = process.env.WIDTHS ? process.env.WIDTHS.split(",").map(Number) : DEF;
const pages = want.length ? PAGES.filter(([n]) => want.some((w) => n === w || n.startsWith(w + "-") || (w.endsWith("*") && n.startsWith(w.slice(0, -1))))) : PAGES;

const browser = await launch();
try {
  for (const [name, route, ready, action, out_] of pages) for (const width of widths) for (const theme of themes) {
    const tab = await browser.tab();
    const shotName = `${name}-${width}-${theme}`;
    try {
      for (const d of ["Page", "Runtime", "Network"]) await tab.send(d + ".enable");
      await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem('rh-theme',${q(theme)});localStorage.setItem('rh-tour-done','1');` });
      if (!out_) await tab.send("Network.setCookie", { name: cookie.slice(0, split), value: cookie.slice(split + 1), url: base.origin, path: "/", httpOnly: true, sameSite: "Strict" });
      const phone = width < 700;
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height: phone ? 844 : 900, deviceScaleFactor: 1, mobile: phone });
      await tab.send("Emulation.setTouchEmulationEnabled", { enabled: phone, maxTouchPoints: phone ? 5 : 0 });
      await tab.send("Page.navigate", { url: new URL(route, base).href });
      const ok = await tab.until(`!!document.querySelector(${q(ready)})`, 20000);
      await sleep(Number(process.env.SETTLE || 1500));
      if (action === "palette") { await tab.ev(`document.querySelector('[data-testid="palette-open"]')?.click()`); await sleep(700); }
      if (action === "shortcuts") { await tab.ev(`document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'?',bubbles:true}))`); await sleep(700); }
      if (process.env.TALL) {
        const h = await tab.ev("Math.min(3000, document.documentElement.scrollHeight)");
        await tab.send("Emulation.setDeviceMetricsOverride", { width, height: h, deviceScaleFactor: 1, mobile: phone });
        await sleep(500);
      }
      const overflow = await tab.ev("document.documentElement.scrollWidth - innerWidth");
      if (process.env.EVAL) console.log(shotName, JSON.stringify(await tab.ev(process.env.EVAL)));
      await tab.shot(path.join(out, `${shotName}.png`));
      console.log(`${ok ? "ok  " : "WAIT"} ${shotName}${overflow > 1 ? ` (sideways ${overflow} px)` : ""}`);
    } finally { await tab.close(); }
  }
} finally { browser.quit(); }
