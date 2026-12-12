import { setupCode } from "./setup-code.mjs";
// Wall mode (?wall=1&cycle=<s> on a board) end to end. Run only against a
// throwaway fake-instance on 3300 or 3395–3399, through scripts/e2e.sh:
//   HB_PASSWORD=... scripts/e2e.sh web/e2e/wall-check.mjs http://127.0.0.1:3396
// Checks: no sidebar, top bar or bottom bar, no edit controls; the exit
// control fades in on pointer movement and on keyboard focus (opacity only,
// at most 200 ms); tiles do not answer the pointer; the live stream stays
// connected past 30 s; a 30 s cycle swaps to the next board without the
// page-entry animation; Esc closes the palette and the shortcuts sheet
// first and leaves wall mode only when nothing is open; `w` toggles it; a
// phone width has no sideways scroll; wall mode picked in the palette from
// the open tablet drawer closes the drawer (no scrim over the wall, Esc
// leaves wall mode); the exit control still fades after a cycle swap that
// came just after a pointer move; an ended session lands on the normal
// sign-in redirect with the wall address as the return target. Dark and
// light desktop and phone screenshots go to OUT. No npm dependencies.
import fs from "node:fs";
import path from "node:path";
import { launch, input, recorder, sleep, CSP_LISTENER } from "./cdp.mjs";

const base = (process.argv[2] ?? "").replace(/\/+$/, "");
const target = new URL(base);
const fixturePort = /^339[5-9]$/.test(target.port) || (target.hostname === "127.0.0.1" && target.port === "3300");
if (!["http:", "https:"].includes(target.protocol) || !fixturePort || !process.env.HB_PASSWORD || !process.env.OUT) {
  throw new Error("usage: HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/wall-check.mjs http://127.0.0.1:3396");
}
const PW = process.env.HB_PASSWORD, OUT = process.env.OUT, origin = target.origin;
fs.mkdirSync(OUT, { recursive: true });
const browser = await launch(); const tab = await browser.tab(); const inp = input(tab); const rec = recorder(tab, origin);
for (const domain of ["Page", "Runtime", "Network", "Log"]) await tab.send(`${domain}.enable`);
await tab.send("Runtime.addBinding", { name: "__hbCsp" });
await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: CSP_LISTENER });

let checks = 0, failed = 0, owner, secondId;
const check = (ok, message) => { checks++; if (!ok) failed++; console.log(`${ok ? "ok" : "FAIL"} ${message}`); if (!ok) throw new Error(message); };
const wait = async (expression, label = expression, ms = 10000) => check(await tab.until(expression, ms), label);
const go = async (route, ready, label) => { await tab.send("Page.navigate", { url: base + route }); await wait(ready, label ?? `${route} is drawn`); };
const fill = async (selector, text) => { await inp.click(selector); await inp.key("a", { modifiers: 2 }); await inp.key("Backspace"); await inp.type(text); };
const visible = (test) => `!!document.querySelector('[data-testid="${test}"]')`;
const login = async () => {
  const response = await fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ username: "admin", password: PW }) });
  if (!response.ok) throw new Error("API login failed");
  return { cookie: response.headers.get("set-cookie").split(";")[0], csrf: (await response.json()).csrf };
};
const api = async (method, route, body, session = owner) => {
  const response = await fetch(base + route, { method, headers: { "Content-Type": "application/json", Origin: origin, Cookie: session.cookie, ...(session.csrf ? { "X-RH-CSRF": session.csrf } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await response.text(); let data; try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, data };
};
const setWidth = async (width) => { await tab.send("Emulation.setDeviceMetricsOverride", { width, height: width === 390 ? 844 : 900, deviceScaleFactor: 1, mobile: width === 390 }); await sleep(300); };
const scheme = (value) => tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value }] });
const shell = `!!document.querySelector("#side") && !!document.querySelector("header.top") && !document.documentElement.hasAttribute("data-wall")`;
const walled = `document.documentElement.hasAttribute("data-wall") && ${visible("board")} && !document.querySelector("#side") && !document.querySelector("header.top") && !document.querySelector(".bbar")`;
const exitOpacity = `Number(getComputedStyle(document.querySelector('[data-testid="wall-exit"]')).opacity)`;

// The live stream: the latest /api/v1/stream request and whether it ended.
const streams = new Map(); let lastStream = null;
tab.on("Network.requestWillBeSent", ({ requestId, request }) => { if (new URL(request.url).pathname === "/api/v1/stream") { streams.set(requestId, { ended: false, url: request.url.slice(-60), at: Date.now() }); lastStream = requestId; } });
for (const event of ["Network.loadingFinished", "Network.loadingFailed"]) tab.on(event, (p) => { const s = streams.get(p.requestId); if (s) { s.ended = true; s.how = event + " " + (p.errorText ?? "") + (p.canceled ? " canceled" : ""); s.endAt = Date.now(); } });

try {
  await go("/app", '!!document.querySelector("form")', "the sign-in or onboarding form");
  const onboarding = await tab.ev(visible("onboarding")); const form = onboarding ? "onboarding" : "login";
  await fill(`form[data-testid="${form}"] input[name="username"]`, "admin"); await fill(`form[data-testid="${form}"] input[name="password"]`, PW);
  if (onboarding) {
    await fill('form[data-testid="onboarding"] input[name="setup_code"]', setupCode);
    await fill('form[data-testid="onboarding"] input[name="confirm"]', PW);
  }
  await inp.click(`form[data-testid="${form}"] button[type="submit"]`);
  await wait(`${visible("user")} || ${visible("setup-step")}`, "signed in through the browser");
  if (await tab.ev(visible("setup-step"))) {
    await wait(`document.querySelector('[data-testid="setup-skip"]')?.matches("button:not(:disabled)")`, "setup can be skipped");
    await inp.click('[data-testid="setup-skip"]');
    await wait(`document.querySelector('[data-testid="setup-step"]')?.textContent === "Create your board"`, "Skip reaches the last step");
    await inp.click('[data-testid="setup-create"]');
    await wait(visible("board"), "guided setup creates Home");
  }
  owner = await login();
  const boot = (await api("GET", "/api/v1/bootstrap")).data;
  const home = boot.home_board ?? boot.boards[0]?.id;
  check(!!home, "there is a board to put on the wall");
  secondId = (await api("POST", "/api/v1/boards", { name: "Wall check second" })).data?.id;
  check(!!secondId, "a second board for the cycle");

  // ---- on: visible entry on the board ----
  await go(`/app/boards/${home}`, `${visible("board")} && ${shell}`, "Home board with the shell");
  await inp.click('[data-testid="board-wall"]');
  await wait(walled, "board button: wall mode, no sidebar, top bar or bottom bar");
  check(await tab.ev(`location.search === "?wall=1"`), "board button writes ?wall=1");
  check(await tab.ev(`!${visible("board-edit")} && !${visible("board-add-widget")} && !${visible("board-draft")}`), "no Edit board, Add widget or draft prompt on the wall");
  await inp.key("w");
  await wait(shell, "w again: the shell is back");
  check(await tab.ev(`location.search === ""`), "and the address has no wall");

  // ---- the exit control: hidden, then a 150 ms opacity fade on pointer and on focus ----
  await go(`/app/boards/${home}?wall=1`, walled, "?wall=1 opens wall mode");
  await sleep(3400);
  check(await tab.ev(`${exitOpacity} === 0`), "the exit control is out of sight while nothing moves");
  const exitStyle = await tab.ev(`(() => { const s = getComputedStyle(document.querySelector('[data-testid="wall-exit"]')); return { property: s.transitionProperty, duration: s.transitionDuration }; })()`);
  check(exitStyle.property === "opacity" && exitStyle.duration.split(",").every((d) => parseFloat(d) * (d.trim().endsWith("ms") ? 1 : 1000) <= 200), `exit control: an opacity transition of at most 200 ms (${exitStyle.property} ${exitStyle.duration})`);
  await inp.move(700, 450);
  await wait(`document.querySelector('[data-testid="wall-exit"]').hasAttribute("data-shown") && ${exitOpacity} === 1`, "pointer movement shows the exit control", 2000);
  await wait(`${exitOpacity} === 0`, "and it fades out again after 3 s", 5000);
  // Keyboard: Tab from the top of the page reaches it (after the skip link).
  await tab.ev(`document.activeElement?.blur(); document.body.focus()`);
  let reached = false;
  for (let i = 0; i < 3 && !reached; i++) { await inp.key("Tab"); reached = await tab.ev(`document.activeElement?.dataset.testid === "wall-exit"`); }
  check(reached, "Tab reaches Exit wall mode");
  await wait(`${exitOpacity} === 1`, "focus shows the exit control", 2000);
  await tab.ev(`document.activeElement.blur()`);

  // ---- tiles do not answer the pointer ----
  const tile = await tab.ev(`(() => { const t = document.querySelector(".board-tile"); if (!t) return null; const b = t.getBoundingClientRect(); const s = getComputedStyle(t); return { x: b.left + b.width / 2, y: b.top + Math.min(b.height / 2, 60), transform: s.transform, shadow: s.boxShadow }; })()`);
  check(!!tile, "the wall draws tiles");
  await inp.move(tile.x, tile.y); await sleep(450);
  const hovered = await tab.ev(`(() => { const t = document.querySelector(".board-tile"); const s = getComputedStyle(t); return { transform: s.transform, shadow: s.boxShadow, hit: !!document.elementFromPoint(${tile.x}, ${tile.y})?.closest(".board-sections"), expand: [...document.querySelectorAll(".tile-expand")].some((e) => e.offsetParent !== null) }; })()`);
  check(hovered.transform === tile.transform && hovered.shadow === tile.shadow && !hovered.hit && !hovered.expand, "a hovered tile does not change and shows no tools");
  check(await tab.ev(`document.querySelector(".board-sections")?.inert === true && !document.querySelector(".board-sections button.section-toggle")`), "the sections are inert, and a section heading is not a toggle");

  // ---- Esc: the palette and the shortcuts sheet close first ----
  await inp.key("k", { modifiers: 2 });
  await wait(`!!document.querySelector('[data-testid="palette"][data-open]')`, "Ctrl+K opens the palette over the wall");
  check(await tab.ev(`[...document.querySelectorAll('[data-testid="palette"] [role="option"]')].some((o) => o.textContent.includes("Exit wall mode"))`), "the palette offers Exit wall mode");
  await inp.key("Escape");
  await wait(`!document.querySelector('[data-testid="palette"][data-open]')`, "Esc closes the palette");
  await sleep(300);
  check(await tab.ev(walled), "and the wall stays");
  await inp.key("?");
  await wait(`!!document.querySelector('[data-testid="shortcuts"][data-open]')`, "? opens the shortcuts sheet");
  check(await tab.ev(`document.querySelector('[data-testid="shortcuts"]').textContent.includes("Wall mode on or off")`), "the sheet lists w");
  await inp.key("Escape");
  await wait(`!document.querySelector('[data-testid="shortcuts"][data-open]')`, "Esc closes the sheet");
  await sleep(300);
  check(await tab.ev(walled), "and the wall stays");
  await inp.key("Escape");
  await wait(shell, "Esc with nothing open leaves wall mode");

  // ---- from the tablet drawer's Jump to…: the drawer closes ----
  await setWidth(900);
  await go(`/app/boards/${home}`, `${visible("board")} && ${shell}`, "Home board at 900 px");
  await inp.click("#side .rail-toggle");
  await wait(`document.documentElement.classList.contains("side-open")`, "the rail opens over the page");
  await inp.click('#side [data-testid="palette-open"]');
  await wait(`!!document.querySelector('[data-testid="palette"][data-open]')`, "Jump to… opens the palette");
  await inp.type("wall mode"); await sleep(200); await inp.key("Enter");
  await wait(walled, "the palette's Wall mode opens the wall");
  const over = await tab.ev(`(() => { const t = document.querySelector(".board-tile")?.getBoundingClientRect(); const hit = t ? document.elementFromPoint(t.left + t.width / 2, t.top + 20) : null; return { open: document.documentElement.classList.contains("side-open"), inert: !!document.querySelector(".col")?.inert, scrim: !!document.querySelector(".scrim"), hit: hit?.className ?? null, inBoard: !!hit?.closest(".col") }; })()`);
  check(!over.open && !over.inert && !over.scrim && over.inBoard, `the drawer closed: no scrim, nothing inert over the wall (${JSON.stringify(over)})`);
  await inp.key("Escape");
  await wait(`!document.documentElement.hasAttribute("data-wall") && location.search === ""`, "Esc leaves wall mode, back on the board");
  await setWidth(1440);

  // ---- the stream stays connected; screenshots ----
  await go(`/app/boards/${home}?wall=1`, walled, "back on the wall");
  await wait(`!!document.querySelector(".hobnail-widget")`, "the wall's widgets draw");
  // The topics settle as the page's hooks mount; then one stream must last.
  await sleep(2000);
  const streamAtStart = lastStream;
  check(!!streamAtStart, "the wall opened the live stream");
  await scheme("dark"); await sleep(400); await tab.shot(path.join(OUT, "wall-1440-dark.png"));
  await scheme("light"); await sleep(400); await tab.shot(path.join(OUT, "wall-1440-light.png"));
  await sleep(30000 - 2800);
  check(lastStream === streamAtStart && !streams.get(streamAtStart).ended && !(await tab.ev(visible("live-stopped"))), "after 30 s the same stream is still connected");
  await setWidth(390);
  check(await tab.ev(`document.documentElement.scrollWidth <= innerWidth + 1`), "phone width: no sideways scroll");
  await scheme("dark"); await sleep(300); await tab.shot(path.join(OUT, "wall-390-dark.png"));
  await scheme("light"); await sleep(300); await tab.shot(path.join(OUT, "wall-390-light.png"));
  await setWidth(1440);

  // ---- the cycle: the next board, at once ----
  await go(`/app/boards/${home}?wall=1&cycle=30`, walled, "?wall=1&cycle=30");
  const cycleAt = Date.now();
  const historyBefore = await tab.ev("history.length");
  await tab.ev(`window.__wallAnims = 0; new MutationObserver(() => { for (const el of document.querySelectorAll("main > *")) window.__wallAnims += el.getAnimations().length; }).observe(document.querySelector("main"), { childList: true })`);
  // The pointer moves a moment before the swap: the exit control shows.
  await sleep(Math.max(0, 28000 - (Date.now() - cycleAt)));
  await inp.move(640, 420);
  await wait(`location.pathname !== ${JSON.stringify(`/app/boards/${home}`)} && location.search === "?wall=1&cycle=30"`, "after 30 s the wall moves on to the next board", 40000);
  await wait(walled, "still in wall mode, cycle kept");
  await wait(`!document.querySelector('[data-testid="wall-exit"]')?.hasAttribute("data-shown")`, "the exit control shown just before the swap fades within 3 s after it", 4500);
  check(await tab.ev(`window.__wallAnims === 0 && history.length === ${historyBefore}`), "the swap plays no page animation and replaces the history entry");

  // ---- an ended session goes to sign-in, back to this wall ----
  const cookies = (await tab.send("Network.getCookies", { urls: [base] })).result.cookies;
  const cookie = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const browserSession = { cookie, csrf: (await api("GET", "/api/v1/session", undefined, { cookie })).data?.csrf };
  rec.allow(({ status }) => status === 401 ? "the wall's session was ended on purpose" : false);
  check((await api("POST", "/api/logout", undefined, browserSession)).status < 400, "end the browser's session from outside");
  await wait(`location.pathname === "/app/login" && /^\\/app\\/boards\\/[a-f0-9]{32}\\?wall=1&cycle=30$/.test(new URLSearchParams(location.search).get("next") ?? "")`, "the wall lands on sign-in with its own address to return to", 45000);
  const signin = await tab.until(`!document.documentElement.hasAttribute("data-wall") && !!document.querySelector('form[data-testid="login"]')`, 5000);
  if (!signin) console.log("sign-in page:", await tab.ev(`JSON.stringify({ url: location.href, wall: document.documentElement.hasAttribute("data-wall"), root: document.getElementById("root")?.innerHTML.slice(0, 600) })`));
  check(signin, "the sign-in form, not a blank screen");
  await tab.shot(path.join(OUT, "wall-signed-out.png"));

  await sleep(250);
  check(rec.csp.length === 0, `zero CSP violations (${rec.csp.length})`);
  check(rec.exceptions.length === 0, `zero uncaught exceptions (${rec.exceptions.length})`);
  check(rec.failed.length === 0, `zero unexpected HTTP/network failures (${rec.failed.join("; ")})`);
} catch (error) { failed++; console.error(error.stack); await tab.shot(path.join(OUT, "failure.png")); }
finally {
  if (secondId && owner) await api("DELETE", `/api/v1/boards/${secondId}`).catch(() => {});
  fs.writeFileSync(path.join(OUT, "wall-result.json"), JSON.stringify({ checks, failed, recorder: rec }, null, 2));
  await tab.close(); browser.quit();
}
console.log(`${checks} checks; ${failed} failures; screenshots: ${OUT}`); process.exitCode = failed ? 1 : 0;
