import { setupCode } from "./setup-code.mjs";
// Screenshots of the containers, container and logs pages (redesign stage 3),
// to set beside the sketch's. A throwaway instance (3395-3399) or a dev
// server in front of one (127.0.0.1:5173). Signs in (or onboards) with
// HB_PASSWORD; writes PNGs to OUT. SHOTS limits the set (comma separated names).
//   HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/stage3-shots.mjs http://127.0.0.1:3395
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

const problem = process.env.PROBLEM || "svc043";
const ALL = [
  ["containers-1440-dark", "/app/containers", 1440, "dark", '[data-testid="row"]'],
  ["containers-1440-light", "/app/containers", 1440, "light", '[data-testid="row"]'],
  ["containers-390-dark", "/app/containers", 390, "dark", '[data-testid="row"]'],
  ["containers-390-light", "/app/containers", 390, "light", '[data-testid="row"]'],
  ["containers-flat-1440-dark", "/app/containers?group=flat", 1440, "dark", '[data-testid="row"]'],
  ["container-overview-1440-dark", `/app/containers/${problem}`, 1440, "dark", 'figure[data-testid="chart-cpu"] svg'],
  ["container-overview-1440-light", `/app/containers/${problem}`, 1440, "light", 'figure[data-testid="chart-cpu"] svg'],
  ["container-overview-390-dark", `/app/containers/${problem}`, 390, "dark", '[data-testid="ctr-tabs"]'],
  ["container-metrics-1440-dark", `/app/containers/${problem}?tab=metrics`, 1440, "dark", 'figure[data-testid="chart-cpu"] svg'],
  ["container-inspect-1440-dark", `/app/containers/${problem}?tab=inspect`, 1440, "dark", '[data-testid="container-inspect"]'],
  ["container-processes-1440-dark", `/app/containers/${problem}?tab=processes`, 1440, "dark", '[data-testid="container-processes"] tbody tr'],
  ["container-processes-390-dark", `/app/containers/${problem}?tab=processes`, 390, "dark", '[data-testid="container-processes"] tbody tr'],
  ["container-events-1440-dark", `/app/containers/${problem}?tab=events`, 1440, "dark", '[data-testid="container-events"]'],
  ["logs-single-1440-dark", "/app/containers/svc001/logs", 1440, "dark", "[data-log-id]"],
  ["logs-four-1440-ember", "/app/logs?c=svc001,svc002,svc003,svc005", 1440, "ember", "[data-log-id]"],
  ["logs-two-1440-light", "/app/logs?c=svc001,svc002", 1440, "light", "[data-log-id]"],
  ["logs-stack-1440-dark", "/app/stacks/stack01/logs", 1440, "dark", "[data-log-id]"],
  ["logs-picker-1440-dark", "/app/logs", 1440, "dark", '[data-testid="logs-picker-row"]'],
  ["logs-single-1440-contrast", "/app/containers/svc001/logs", 1440, "contrast", "[data-log-id]"],
  ["logs-four-1440-contrast", "/app/logs?c=svc001,svc002,svc003,svc005", 1440, "contrast", "[data-log-id]"],
  ["logs-single-1440-light", "/app/containers/svc001/logs", 1440, "light", "[data-log-id]"],
  ["logs-single-390-dark", "/app/containers/svc001/logs", 390, "dark", "[data-log-id]"],
  ["logs-four-390-dark", "/app/logs?c=svc001,svc002", 390, "dark", "[data-log-id]"],
];
const want = (process.env.SHOTS || "").split(",").filter(Boolean);
const shots = want.length ? ALL.filter(([n]) => want.some((w) => n.includes(w))) : ALL;

const browser = await launch();
try {
  for (const [name, route, width, theme, ready] of shots) {
    const tab = await browser.tab();
    try {
      for (const d of ["Page", "Runtime", "Network"]) await tab.send(d + ".enable");
      await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem('rh-theme',${q(theme)});` });
      await tab.send("Network.setCookie", { name: cookie.slice(0, split), value: cookie.slice(split + 1), url: base.origin, path: "/", httpOnly: true, sameSite: "Strict" });
      const phone = width < 700;
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height: phone ? 844 : 900, deviceScaleFactor: 1, mobile: phone });
      await tab.send("Emulation.setTouchEmulationEnabled", { enabled: phone, maxTouchPoints: phone ? 5 : 0 });
      await tab.send("Page.navigate", { url: new URL(route, base).href });
      const ok = await tab.until(`!!document.querySelector(${q(ready)})`, 20000);
      await sleep(Number(process.env.SETTLE || 1800));
      if (process.env.SCROLL) await tab.ev(`scrollTo(0, ${Number(process.env.SCROLL)})`);
      const overflow = await tab.ev("document.documentElement.scrollWidth - innerWidth");
      if (process.env.EVAL) console.log(JSON.stringify(await tab.ev(process.env.EVAL)));
      await tab.shot(path.join(out, `${name}.png`));
      console.log(`${ok ? "ok  " : "WAIT"} ${name}${overflow > 1 ? ` (sideways ${overflow} px)` : ""}`);
    } finally { await tab.close(); }
  }
} finally { browser.quit(); }
