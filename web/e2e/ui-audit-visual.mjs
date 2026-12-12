import { setupCode } from "./setup-code.mjs";
// Visual-system audit (docs/qa/ui-normalize-visual.md): screenshots of every
// page at 1440 and 390 px in dark and light, plus measured computed styles
// (spacing, control heights, type, radii, border colours, sidebar metrics,
// focus rings, contrast) written as JSON next to the screenshots. Read-only
// apart from onboarding the owner, one General save (for a toast) and
// opening/cancelling the board editor. Run against a throwaway fake instance:
//   FEED_FIXTURES=1 web/e2e/fake-instance.sh start <image> 3441
//   HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/ui-audit-visual.mjs http://127.0.0.1:3441
// WIDTHS="1440x900 390x844" and SCHEMES="dark light" narrow the matrix.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { input, launch, q, sleep } from "./cdp.mjs";

const base = new URL(process.argv[2] ?? "http://127.0.0.1:3441");
assert.match(base.hostname, /^(127\.0\.0\.1|localhost)$/);
assert.ok(!["3200", "3300"].includes(base.port), "never the owner's instances");
const password = process.env.HB_PASSWORD;
assert.ok(password, "set HB_PASSWORD");
const out = process.env.OUT;
assert.ok(out, "set OUT");
fs.mkdirSync(out, { recursive: true });
const sizes = (process.env.WIDTHS || "1440x900 390x844").split(/\s+/);
const schemes = (process.env.SCHEMES || "dark light").split(/\s+/);
const log = (...a) => console.log(...a);

// ---- in-page measurement ----
const MEASURE = String.raw`(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); if (!r.width || !r.height) return false; const s = getComputedStyle(e); return s.visibility !== "hidden" && s.display !== "none" && +s.opacity > 0.05 && !e.closest("[inert],[aria-hidden=true]"); };
  const px = (v) => Math.round(parseFloat(v) * 10) / 10;
  const desc = (e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (e.classList.length ? "." + [...e.classList].slice(0, 3).join(".") : "") + (e.dataset?.testid ? "[" + e.dataset.testid + "]" : "");
  const where = (e) => { const p = []; let x = e; for (let i = 0; i < 3 && x && x !== document.body; i++) { p.unshift(desc(x)); x = x.parentElement; } return p.join(" > "); };
  const T = {};
  const add = (prop, val, e) => { const t = (T[prop] ??= {}); const k = String(val); const v = (t[k] ??= { n: 0, ex: [] }); v.n++; if (v.ex.length < 3) { const d = where(e); if (!v.ex.includes(d)) v.ex.push(d); } };
  const zone = (e) => e.closest(".side") ? "sidebar" : e.closest(".top") ? "topbar" : e.closest(".bbar") ? "bottombar" : e.closest("[role=dialog],.dlg") ? "dialog" : e.closest(".menu-body,[role=menu],.sdk-select-list") ? "popover" : "main";
  // controls
  const ctl = [...document.querySelectorAll("button,a.btn,input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=range]),select,textarea,[role=combobox],.tab,.seg>a,.select-trigger")].filter(vis);
  for (const e of ctl) {
    const s = getComputedStyle(e), r = e.getBoundingClientRect();
    const kind = e.matches(".tab") ? "tab" : e.parentElement?.matches(".seg") ? "seg-item" : e.matches("input,textarea") ? "input" : e.matches("select,[role=combobox],.select-trigger") ? "select" : e.matches(".btn") ? "btn" : e.matches(".icon-btn,.ia") ? "icon-action" : "button-other";
    const z = zone(e);
    add(kind + ":height", px(r.height), e); add(kind + ":font", px(s.fontSize) + "px/" + s.fontWeight, e); add(kind + ":radius", s.borderTopLeftRadius, e);
    add(kind + ":padX", s.paddingLeft === s.paddingRight ? s.paddingLeft : s.paddingLeft + "|" + s.paddingRight, e);
    if (kind === "btn") {
      const v = [...e.classList].filter((c) => /^btn-|^(sm|icon|ghost|primary|lg)$/.test(c)).join(" ") || "(base)";
      add("btn:variant+height", v + " → " + px(r.height), e);
      add("btn:border", s.borderTopWidth + " " + s.borderTopColor, e);
    }
    add("control-height-by-zone", z + " " + kind + " " + px(r.height), e);
  }
  // primary buttons per zone
  const prim = [...document.querySelectorAll(".btn-default,.btn.primary")].filter(vis);
  const primary = {}; for (const e of prim) { const z = zone(e); (primary[z] ??= []).push((e.textContent || e.getAttribute("aria-label") || "").trim().slice(0, 40)); }
  // text
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set(); const textEls = [];
  for (let n; (n = walker.nextNode());) { if (!n.textContent.trim()) continue; const e = n.parentElement; if (!e || seen.has(e) || !vis(e)) continue; seen.add(e); textEls.push(e); }
  // colour helpers: paint onto a canvas so every syntax (color(), oklab, light-dark result) becomes RGBA.
  const cv = document.createElement("canvas"); cv.width = cv.height = 1; const cx = cv.getContext("2d", { willReadFrequently: true });
  const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const bgOf = (e) => { const stack = []; for (let x = e; x; x = x.parentElement) { const c = rgba(getComputedStyle(x).backgroundColor); if (c[3] > 0) { stack.push(c); if (c[3] >= 0.99) break; } } let out = rgba(getComputedStyle(document.body).backgroundColor); for (let i = stack.length - 1; i >= 0; i--) { const c = stack[i]; out = [0, 1, 2].map((k) => c[k] * c[3] + out[k] * (1 - c[3])); } return out; };
  const low = [];
  for (const e of textEls) {
    const s = getComputedStyle(e); const z = zone(e);
    add("text:size/weight", px(s.fontSize) + "px/" + s.fontWeight, e);
    add("text:size", px(s.fontSize) + "px", e);
    add("text:line-height", s.lineHeight, e);
    if (/^h[1-4]$/i.test(e.tagName)) add("heading:" + e.tagName.toLowerCase() + "@" + z, px(s.fontSize) + "px/" + s.fontWeight + " ls " + s.letterSpacing, e);
    const fg = rgba(s.color); const bg = bgOf(e); const fgc = [0, 1, 2].map((k) => fg[k] * fg[3] * +s.opacity + bg[k] * (1 - fg[3] * +s.opacity));
    const L1 = lum(fgc), L2 = lum(bg); const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const large = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.66 && +s.fontWeight >= 700);
    const disabled = !!e.closest(":disabled,[aria-disabled=true]");
    if (!disabled && ratio < (large ? 3 : 4.5)) low.push({ el: where(e), text: e.textContent.trim().slice(0, 40), ratio: Math.round(ratio * 100) / 100, size: s.fontSize, color: s.color });
  }
  // borders and radii
  for (const e of document.querySelectorAll("body *")) {
    if (!vis(e)) continue; const s = getComputedStyle(e);
    const bw = parseFloat(s.borderTopWidth) || parseFloat(s.borderBottomWidth) || parseFloat(s.borderLeftWidth);
    if (bw > 0 && s.borderTopStyle !== "none") add("border:color@" + zone(e), s.borderTopColor === "rgba(0, 0, 0, 0)" ? s.borderBottomColor : s.borderTopColor, e);
    if (bw > 0) add("border:width", (s.borderTopWidth + " " + s.borderRightWidth + " " + s.borderBottomWidth + " " + s.borderLeftWidth).replace(/(\S+) \1 \1 \1/, "$1"), e);
    if (parseFloat(s.borderTopLeftRadius) > 0 && !/^(svg|path|rect|circle|img)$/i.test(e.tagName)) add("radius", s.borderTopLeftRadius, e);
    if (s.boxShadow !== "none") add("box-shadow", s.boxShadow.slice(0, 80), e);
    if (s.transitionDuration !== "0s" && s.transitionProperty !== "all") add("transition", s.transitionProperty.slice(0, 60) + " " + s.transitionDuration, e);
    else if (s.transitionDuration !== "0s") add("transition", "all " + s.transitionDuration, e);
    if (s.animationName !== "none") add("animation", s.animationName + " " + s.animationDuration, e);
    if (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) add("outline-at-rest", s.outlineWidth + " " + s.outlineColor, e);
  }
  // cards and surfaces
  const CARD = ".panel,.card,.settings-row,.tablewrap,.log-pane,.alerts,[data-testid=board-tile],.integration-card,.widget-preview,.lpick-g,.strip,.history-block,.inspector,.dlg,.empty,.banner,.note,.detected-card,.widget-choice,.advanced,.board-section,.editor-section,.sw-tile,.sw-cell,.menu-body,.sdk-select-list,.toast";
  const cards = [];
  for (const e of [...document.querySelectorAll(CARD)].filter(vis)) {
    const s = getComputedStyle(e), r = e.getBoundingClientRect();
    const k = [...e.classList][0] || e.dataset.testid || e.tagName.toLowerCase();
    add("card:padding", k + " " + [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].join(" ").replace(/^(\S+) \1 \1 \1$/, "$1").replace(/^(\S+) (\S+) \1 \2$/, "$1 $2"), e);
    add("card:radius", k + " " + s.borderTopLeftRadius, e);
    add("card:border", k + " " + s.borderTopWidth + " " + s.borderTopColor, e);
    add("card:bg", k + " " + s.backgroundColor, e);
    if (cards.length < 40) cards.push({ k, w: Math.round(r.width), h: Math.round(r.height) });
  }
  // layout: main padding, page gap, sibling gaps, headers
  const main = document.querySelector("main"); const ms = main && getComputedStyle(main);
  const page = document.querySelector("main .page") || main?.firstElementChild;
  const ps = page && getComputedStyle(page);
  const top = document.querySelector(".top");
  const gaps = [];
  const sib = (parent, label) => { if (!parent) return; const kids = [...parent.children].filter(vis); for (let i = 1; i < kids.length; i++) { const a = kids[i - 1].getBoundingClientRect(), b = kids[i].getBoundingClientRect(); if (b.top >= a.bottom - 1) gaps.push({ in: label, between: desc(kids[i - 1]) + " | " + desc(kids[i]), v: Math.round(b.top - a.bottom) }); else if (Math.abs(b.top - a.top) < 4 && b.left >= a.right - 1) gaps.push({ in: label, between: desc(kids[i - 1]) + " | " + desc(kids[i]), h: Math.round(b.left - a.right) }); } };
  sib(page, "page"); for (const g of document.querySelectorAll("main .set-main,main .cols,main .hx-grid,main .sec,main .settings-list,main .board-section,main .log-panes,main .integration-grid,main .page-header")) sib(g, desc(g));
  const ph = document.querySelector("main .page-header"); const h1 = document.querySelector("main h1");
  const layout = {
    main: ms && { padding: [ms.paddingTop, ms.paddingRight, ms.paddingBottom, ms.paddingLeft].join(" ") },
    page: ps && { cls: page.className, gap: ps.rowGap + " / " + ps.columnGap, maxWidth: ps.maxWidth, width: Math.round(page.getBoundingClientRect().width), left: Math.round(page.getBoundingClientRect().left) },
    topbar: top && { height: Math.round(top.getBoundingClientRect().height), padX: getComputedStyle(top).paddingLeft + " " + getComputedStyle(top).paddingRight, gap: getComputedStyle(top).columnGap },
    pageHeader: ph && { height: Math.round(ph.getBoundingClientRect().height), gap: getComputedStyle(ph).rowGap, top: Math.round(ph.getBoundingClientRect().top) },
    h1: h1 && { text: h1.textContent.trim().slice(0, 40), size: getComputedStyle(h1).fontSize, weight: getComputedStyle(h1).fontWeight, lh: getComputedStyle(h1).lineHeight, ls: getComputedStyle(h1).letterSpacing },
    firstContentTop: page && Math.round(page.getBoundingClientRect().top),
    scrollW: document.documentElement.scrollWidth, innerW: innerWidth,
  };
  // sidebar
  const side = document.querySelector(".side");
  const sm = (sel) => { const e = [...document.querySelectorAll(sel)].find(vis); if (!e) return null; const s = getComputedStyle(e), r = e.getBoundingClientRect(); const svg = e.querySelector("svg"); return { h: Math.round(r.height * 10) / 10, w: Math.round(r.width), padX: s.paddingLeft + " " + s.paddingRight, gap: s.columnGap, font: s.fontSize + "/" + s.fontWeight + " " + s.fontFamily.split(",")[0], radius: s.borderTopLeftRadius, icon: svg ? Math.round(svg.getBoundingClientRect().width) : null, color: s.color, bg: s.backgroundColor }; };
  const sidebar = side && vis(side) ? {
    width: Math.round(side.getBoundingClientRect().width),
    head: sm(".side-head"), brand: sm(".brand"), navItem: sm(".nav .nav-item:not([aria-current])"), navActive: sm(".nav .nav-item[aria-current=page]"),
    navGap: getComputedStyle(document.querySelector(".nav")).rowGap, navPad: getComputedStyle(document.querySelector(".nav")).padding,
    navSep: sm(".nav-sep"), treeHead: sm(".tree-head"), treeFilter: sm(".tree-filter input"), stackHead: sm(".sh"), treeItem: sm(".ctr>a:first-child"), treeLogs: sm(".tree .ia.logs"), foot: sm(".side-foot"), railToggle: sm(".rail-toggle"),
  } : null;
  return { url: location.pathname + location.search, theme: document.documentElement.dataset.theme, scheme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light", T, primary, low: low.slice(0, 60), lowCount: low.length, cards, layout, gaps: gaps.slice(0, 60), sidebar };
})()`;

// focus ring sample: Tab through the first N stops
const FOCUS = String.raw`(() => { const e = document.activeElement; if (!e || e === document.body) return null; const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return { el: e.tagName.toLowerCase() + "." + [...e.classList].slice(0, 3).join(".") + (e.dataset.testid ? "[" + e.dataset.testid + "]" : ""), text: (e.textContent || e.getAttribute("aria-label") || "").trim().slice(0, 30), outline: s.outlineStyle + " " + s.outlineWidth + " " + s.outlineColor + " off " + s.outlineOffset, shadow: s.boxShadow.slice(0, 60), border: s.borderTopColor, visible: r.width > 0 && r.bottom > 0 && r.top < innerHeight }; })()`;

async function signIn() {
  const session = await fetch(new URL("/api/v1/session", base)).then((r) => r.json());
  const res = await fetch(new URL(session.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", base), {
    method: "POST", headers: { Origin: base.origin, "Content-Type": "application/json" }, body: JSON.stringify({ setup_code: setupCode, username: "admin", password }),
  });
  assert.ok(res.ok, `sign-in HTTP ${res.status}`);
  return { cookie: res.headers.get("set-cookie").split(";")[0], csrf: (await res.json()).csrf };
}

const browser = await launch();
const results = [];
const notes = [];
try {
  async function setup(tab, width, height, scheme) {
    for (const d of ["Page", "Runtime", "Network"]) await tab.send(d + ".enable");
    const touch = width < 700;
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: touch });
    await tab.send("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: 5 });
    await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "no-preference" }] });
    const inp = input(tab); inp.touch = touch; return inp;
  }
  const settle = async (tab) => { await tab.ev("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))"); await sleep(450); };
  const fullShot = async (tab, file) => {
    const h = await tab.ev("Math.min(document.documentElement.scrollHeight, 5000)");
    const w = await tab.ev("innerWidth");
    const r = await tab.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
    if (r.result?.data) fs.writeFileSync(file, Buffer.from(r.result.data, "base64"));
  };

  // ---- signed out: owner creation and sign-in pages ----
  const pre = await fetch(new URL("/api/v1/session", base)).then((r) => r.json());
  for (const size of sizes) for (const scheme of schemes) {
    const [width, height] = size.split("x").map(Number); const label = `${width}-${scheme}`;
    const tab = await browser.tab(); await setup(tab, width, height, scheme);
    if (!pre.owner_exists) {
      await tab.send("Page.navigate", { url: new URL("/app", base).href });
      if (await tab.until('!!document.querySelector("form[data-testid=onboarding]")', 10000)) { await settle(tab); await tab.shot(path.join(out, `${label}-onboarding.png`)); results.push({ page: "onboarding", label, m: await tab.ev(MEASURE) }); }
    }
    await tab.close();
  }
  const auth = await signIn();
  const headers = { Cookie: auth.cookie, "X-RH-CSRF": auth.csrf, Origin: base.origin, "Content-Type": "application/json" };
  const api = async (route) => { const r = await fetch(new URL(route, base), { headers }); return r.json(); };
  for (const size of sizes) for (const scheme of schemes) {
    const [width, height] = size.split("x").map(Number); const label = `${width}-${scheme}`;
    const tab = await browser.tab(); await setup(tab, width, height, scheme);
    await tab.send("Page.navigate", { url: new URL("/app/login", base).href });
    if (await tab.until('!!document.querySelector("form[data-testid=login]")', 10000)) { await settle(tab); await tab.shot(path.join(out, `${label}-login.png`)); results.push({ page: "login", label, m: await tab.ev(MEASURE) }); }
    // a failed sign-in shows the error state
    const inp = input(tab); inp.touch = width < 700;
    try { await inp.click('input[name="username"]'); await inp.type("admin"); await inp.click('input[name="password"]'); await inp.type("wrong-password"); await inp.key("Enter");
      if (await tab.until('!!document.querySelector("[data-testid=login-error]")', 5000)) { await settle(tab); await tab.shot(path.join(out, `${label}-login-error.png`)); } } catch (e) { notes.push(`${label} login error: ${e.message}`); }
    await tab.close();
  }

  const boot = await api("/api/v1/bootstrap");
  const home = boot.home_board;
  notes.push(`home_board=${home} setup_pending=${(await api("/api/v1/session")).setup_pending}`);
  const split = auth.cookie.indexOf("=");

  for (const size of sizes) for (const scheme of schemes) {
    const [width, height] = size.split("x").map(Number); const label = `${width}-${scheme}`; const phone = width < 700;
    const tab = await browser.tab(); const inp = await setup(tab, width, height, scheme);
    await tab.send("Network.setCookie", { name: auth.cookie.slice(0, split), value: auth.cookie.slice(split + 1), url: base.origin, httpOnly: true, sameSite: "Strict", path: "/" });
    const shot = async (name, { full = false, measure = true } = {}) => {
      await settle(tab);
      await tab.shot(path.join(out, `${label}-${name}.png`));
      if (full) await fullShot(tab, path.join(out, `${label}-${name}-full.png`));
      if (measure) { try { results.push({ page: name, label, m: await tab.ev(MEASURE, 30000) }); } catch (e) { notes.push(`${label} ${name} measure: ${e.message}`); } }
    };
    const go = async (route, sel, ms = 15000) => {
      await tab.send("Page.navigate", { url: new URL(route, base).href });
      const ok = await tab.until(`!!document.querySelector('#root[data-ready="1"]') && !!document.querySelector(${q(sel)})`, ms);
      if (!ok) notes.push(`${label}: ${route} did not show ${sel}`);
      return ok;
    };
    const page = async (name, route, sel, opts) => { try { if (await go(route, sel)) await shot(name, opts); } catch (e) { notes.push(`${label} ${name}: ${e.message}`); } };

    const homePath = home ? `/app/boards/${home}` : "/app";
    await page("home", homePath, "[data-testid=board]", { full: true });
    // focus ring sample on the home page (desktop only: Tab order)
    if (!phone) {
      const stops = [];
      await tab.ev("document.activeElement?.blur(); window.scrollTo(0,0)");
      for (let i = 0; i < 14; i++) { await inp.key("Tab"); await sleep(60); stops.push(await tab.ev(FOCUS)); if (i === 4) await tab.shot(path.join(out, `${label}-focus-ring-sidebar.png`)); }
      results.push({ page: "focus-home", label, focus: stops });
    }
    // board editor + inspector
    try {
      if (await go(homePath, "[data-testid=board-edit]")) {
        await inp.click("[data-testid=board-edit]");
        if (await tab.until('!!document.querySelector("[data-testid=board-editor]")', 8000)) {
          await shot("board-editor", { full: true });
          try { await inp.click("[data-testid=tile-customize]"); if (await tab.until('!!document.querySelector(".inspector")', 5000)) await shot("board-inspector"); } catch (e) { notes.push(`${label} inspector: ${e.message}`); }
          try { await inp.click("[data-testid=board-style]"); if (await tab.until('!!document.querySelector(".inspector")', 5000)) await shot("board-style"); } catch (e) { notes.push(`${label} style: ${e.message}`); }
          try { await inp.click("[data-testid=board-add-tile]"); await sleep(600); await shot("board-picker"); await inp.key("Escape"); await sleep(300); } catch (e) { notes.push(`${label} picker: ${e.message}`); }
          try { await inp.click("[data-testid=board-cancel]"); await sleep(400); const d = '[role="dialog"][data-open] .dlg-ft button:last-child'; if (await tab.ev(`!!document.querySelector(${q(d)})`)) await inp.click(d); } catch {}
        } else notes.push(`${label}: board editor did not open`);
      }
    } catch (e) { notes.push(`${label} editor: ${e.message}`); }

    await page("containers", "/app/containers", '[data-testid="row"]', { full: true });
    // empty state: filter that matches nothing
    try {
      if (await go("/app/containers", '[data-testid="filter"]')) {
        await inp.click('[data-testid="filter"]'); await inp.type("zzzz-nothing-matches");
        if (await tab.until('!!document.querySelector("main .empty")', 5000)) await shot("empty-containers"); else notes.push(`${label}: no .empty for a filter with no match`);
      }
    } catch (e) { notes.push(`${label} empty: ${e.message}`); }
    const ctr = "/app/containers/svc002";
    await page("container-overview", ctr, "[data-testid=ctr-tabs]", { full: true });
    for (const t of ["metrics", "inspect", "processes", "events"]) await page(`container-${t}`, `${ctr}?tab=${t}`, "[data-testid=ctr-tabs]", { full: true });
    await page("container-logs", `${ctr}/logs`, ".log-pane", {});
    await page("logs", "/app/logs", "main .page", { full: true });
    await page("host", "/app/host", "main .page", { full: true });
    await page("history", "/app/history", "main .page", { full: true });
    await page("alerts", "/app/alerts", "main .page", { full: true });
    for (const t of ["general", "containers", "bookmarks", "widgets", "notifications", "appearance", "history", "config", "security", "boards", "integrations", "users"]) await page(`settings-${t}`, `/app/settings/${t}`, ".set-main", { full: true });
    await page("account", "/app/account", "main .page", { full: true });
    await page("setup", "/app/setup", "main", {});
    // dialog: the container's Edit dialog
    await page("dialog-edit", `${ctr}?edit=override`, '[role="dialog"][data-open]', {});
    // palette
    try { if (await go("/app/containers", '[data-testid="palette-open"]')) { await inp.click('[data-testid="palette-open"]'); if (await tab.until('!!document.querySelector("[data-testid=palette]")', 5000)) { await inp.type("svc00"); await sleep(400); await shot("palette"); } await inp.key("Escape"); } } catch (e) { notes.push(`${label} palette: ${e.message}`); }
    // shortcuts sheet (desktop)
    if (!phone) try { await tab.ev("document.activeElement?.blur()"); await inp.key("?"); if (await tab.until('!!document.querySelector("[data-testid=shortcuts]")', 4000)) await shot("shortcuts"); await inp.key("Escape"); } catch (e) { notes.push(`${label} shortcuts: ${e.message}`); }
    // menu: the account menu
    try { if (await go("/app/host", 'button[data-testid="user"]')) { await inp.click('button[data-testid="user"]'); if (await tab.until('!!document.querySelector(".menu-body,[role=menu]")', 4000)) await shot("menu-account"); await inp.key("Escape"); } } catch (e) { notes.push(`${label} menu: ${e.message}`); }
    // select popover (Settings → Appearance or any Select)
    try {
      const trig = "main .select-trigger";
      for (const route of ["/app/settings/appearance", "/app/settings/history", "/app/settings/users", "/app/history", "/app/alerts"]) {
        await tab.send("Page.navigate", { url: new URL(route, base).href });
        if (!(await tab.until(`!!document.querySelector(${q(trig)})`, 5000))) continue;
        await inp.click(trig); if (await tab.until('!!document.querySelector(".sdk-select-list")', 4000)) { await shot("select-open"); notes.push(`${label}: select from ${route}`); } await inp.key("Escape"); break;
      }
    } catch (e) { notes.push(`${label} select: ${e.message}`); }
    // toast: change a General text field and save
    try {
      if (await go("/app/settings/general", ".set-main form input.in")) {
        const sel = '.set-main form input.in[type="text"], .set-main form input.in:not([type])';
        await inp.click(sel); await tab.ev(`(() => { const e = document.querySelector(${q(sel)}); e.setSelectionRange(e.value.length, e.value.length); })()`);
        await inp.type("x"); await sleep(200);
        const save = '.set-main form button[type="submit"]';
        if (await tab.ev(`!document.querySelector(${q(save)})?.disabled`)) { await inp.click(save); if (await tab.until('!!document.querySelector(".toast")', 6000)) await shot("toast"); else notes.push(`${label}: no toast after save`); }
        // put it back
        await inp.click(sel); await tab.ev(`(() => { const e = document.querySelector(${q(sel)}); e.setSelectionRange(e.value.length, e.value.length); })()`); await inp.key("Backspace"); await sleep(200);
        if (await tab.ev(`!document.querySelector(${q(save)})?.disabled`)) { await inp.click(save); await sleep(800); }
      }
    } catch (e) { notes.push(`${label} toast: ${e.message}`); }
    // sidebar collapsed (desktop) / drawer (phone)
    if (!phone) {
      try { if (await go("/app/containers", ".rail-toggle")) { await inp.click(".rail-toggle"); await sleep(400); await shot("sidebar-collapsed"); await inp.move(28, 200); await sleep(300); await tab.shot(path.join(out, `${label}-sidebar-collapsed-tooltip.png`)); await inp.click(".rail-toggle"); await sleep(300); } } catch (e) { notes.push(`${label} rail: ${e.message}`); }
      // tablet rail width (900 px) once
      if (scheme === schemes[0]) { await tab.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 900, deviceScaleFactor: 1, mobile: false }); await page("tablet-900-containers", "/app/containers", '[data-testid="row"]', {}); await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }); }
    } else {
      try { if (await go("/app/containers", '[data-testid="drawer-open"]')) { await inp.click('[data-testid="drawer-open"]'); await sleep(500); await shot("drawer"); await inp.key("Escape"); } } catch (e) { notes.push(`${label} drawer: ${e.message}`); }
    }
    await tab.close();
    log(`done ${label}`);
  }
} finally {
  fs.writeFileSync(path.join(out, "measure.json"), JSON.stringify({ results, notes }, null, 1));
  browser.quit();
}
log("notes:\n" + notes.join("\n"));
log(`wrote ${results.length} measurements to ${out}/measure.json`);
