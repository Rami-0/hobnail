// WebKit at phone size (Safari's engine): which pages scroll sideways and
// which elements stick out, plus a screenshot of each. Runs in the matrix's
// Playwright image with /pw/node_modules (scripts/e2e-matrix.sh's volume):
//   docker run --rm --network host -v hobnail-m6-pw:/pw -v $PWD/web/e2e:/e2e:ro -v OUT:/out \
//     -e HB_PASSWORD=... mcr.microsoft.com/playwright:v1.64.1-noble node /e2e/matrix/webkit-phone.mjs http://127.0.0.1:3398 [WxH]
import { createRequire } from "node:module";
const require = createRequire("/pw/package.json");
const { webkit } = require("playwright-core");

const base = process.argv[2], [W, H] = (process.argv[3] || "390x844").split("x").map(Number);
const password = process.env.HB_PASSWORD;
const browser = await webkit.launch();
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
await page.addInitScript(() => { localStorage.setItem("rh-theme", "dark"); localStorage.setItem("rh-tour-done", "1"); });
const r = await page.request.post(base + "/api/login", { headers: { Origin: base, "Content-Type": "application/json" }, data: { username: "admin", password } });
if (!r.ok()) throw new Error("login " + r.status());
const boards = await (await page.request.get(base + "/api/v1/boards")).json();
const phone = boards.find((b) => b.name === "Phone board");
const routes = (process.env.ROUTES || [
  phone && `/app/boards/${phone.id}`, "/app/containers", "/app/containers/svc043", "/app/containers/svc001/logs", "/app/logs",
  "/app/host", "/app/history", "/app/alerts", "/app/settings/general", "/app/settings/containers", "/app/settings/integrations",
  "/app/settings/users", "/app/settings/config", "/app/account",
].filter(Boolean).join(",")).split(",");
const WIDE = () => { const W = innerWidth, hits = [];
  for (const e of document.querySelectorAll("body *")) {
    const b = e.getBoundingClientRect(); if (!b.width || b.right <= W + 1) continue;
    let p = e.parentElement, clipped = false;
    while (p && p !== document.body) { const s = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(s.overflowX) && p.getBoundingClientRect().right <= W + 1) { clipped = true; break; } p = p.parentElement; }
    if (clipped || getComputedStyle(e).position === "fixed") continue;
    const cls = typeof e.className === "string" && e.className ? "." + e.className.trim().split(/\s+/).slice(0, 2).join(".") : "";
    hits.push(e.tagName.toLowerCase() + cls + "@" + Math.round(b.right));
  } return [...new Set(hits)].slice(0, 8); };
for (const route of routes) {
  await page.goto(base + route); await page.waitForTimeout(2500);
  const sw = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  const hits = await page.evaluate(WIDE);
  const name = route.replace(/^\/app\/?/, "").replace(/[/?=&]+/g, "-") || "home";
  await page.screenshot({ path: `/out/wk-${name}-${W}x${H}.png` });
  console.log(`${sw > 1 ? "SIDEWAYS " + sw : "ok"} ${route}${hits.length ? " wide: " + hits.join(" ") : ""}`);
}
await browser.close();
