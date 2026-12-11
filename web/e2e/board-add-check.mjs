// Add widget must preserve the mounted board and distinguish our write
// from a competing save. Run against a throwaway instance or its dev proxy.
import fs from "node:fs";
import path from "node:path";
import { launch, input, sleep } from "./cdp.mjs";
const base = (process.argv[2] ?? "").replace(/\/+$/, "");
const url = new URL(base);
if (!/^339[5-9]$|^3444$|^5244$/.test(url.port) || !process.env.HB_PASSWORD || !process.env.OUT) throw new Error("Use a throwaway board instance with HB_PASSWORD and OUT");
fs.mkdirSync(process.env.OUT, { recursive: true });
const browser = await launch(), tab = await browser.tab(), inp = input(tab);
const check = (ok, label) => { console.log(`${ok ? "ok" : "FAIL"} ${label}`); if (!ok) throw new Error(label); };
const wait = async (expr, label) => { const ok = await tab.until(expr, 30000); if (!ok) { await tab.shot(path.join(process.env.OUT, "failed.png")); console.log(await tab.ev("document.body.innerText")); } check(ok, label); };
const fill = async (selector, value) => { await inp.click(selector); await inp.key("a", { modifiers: 2 }); await inp.type(value); };
try {
  tab.on("Runtime.exceptionThrown", ({ exceptionDetails }) => console.log("runtime error", exceptionDetails.exception?.description ?? exceptionDetails.text));
  await tab.send("Page.enable"); await tab.send("Runtime.enable");
  await tab.send("Page.navigate", { url: base + "/app" });
  await wait('!!document.querySelector("form")', "credential form loads");
  const onboarding = await tab.ev('!!document.querySelector("[data-testid=onboarding]")');
  const form = onboarding ? "onboarding" : "login";
  await fill(`[data-testid=${form}] input[name=username]`, "admin");
  await fill(`[data-testid=${form}] input[name=password]`, process.env.HB_PASSWORD);
  if (onboarding) await fill('[data-testid=onboarding] input[name=confirm]', process.env.HB_PASSWORD);
  await inp.click(`[data-testid=${form}] button[type=submit]`);
  await wait('!!document.querySelector("[data-testid=board], [data-testid=setup-step]")', "signed in");
  if (await tab.ev('!!document.querySelector("[data-testid=setup-step]")')) {
    await inp.click('[data-testid=setup-skip]');
    await wait('document.querySelector("[data-testid=setup-step]")?.textContent === "Create your board"', "setup skipped");
    await inp.click('[data-testid=setup-create]');
  }
  await wait('!!document.querySelector("[data-testid=board] .board-tile")', "read board ready");
  await tab.ev(`window.__oldTiles = [...document.querySelectorAll('[data-testid=board] .board-tile')]; window.__flashes = []; window.__watch = new MutationObserver(() => { if (document.querySelector('[data-testid=board-editor], [data-testid=board-conflict]')) window.__flashes.push('editor or conflict'); }); window.__watch.observe(document.body, { childList: true, subtree: true });`);
  let puts = 0;
  await tab.send("Network.enable");
  tab.on("Network.requestWillBeSent", ({ request }) => { if (request.method === "PUT" && /\/api\/v1\/boards\//.test(request.url)) puts++; });
  await inp.click('[data-testid=board-add-widget]');
  await wait('!!document.querySelector("[data-testid=widget-add][data-widget=\"clock:clock\"]")', "picker offers clock");
  await wait('[...document.querySelectorAll("[data-testid=hobnail-widgets] .badge")].some(el => el.textContent === "On this board")', "existing widgets are marked on the board");
  await inp.click('[data-testid=widget-add][data-widget="clock:clock"]');
  await wait('!document.querySelector("[data-testid=board-picker]") && !!document.querySelector("[data-testid=board] .clock-hm")', "clock added in place");
  check(await tab.ev('window.__flashes.length === 0'), "no editor or false conflict flash");
  check(await tab.ev('window.__oldTiles.every(tile => tile.isConnected)'), "all existing tile DOM nodes stay mounted");
  check(puts === 0, "quick add sends no board or draft PUT");
  await wait('!!document.querySelector("[data-board-item][data-added]")', "new tile has a static highlight");
  check(await tab.ev('(() => { const r = document.querySelector("[data-board-item][data-added]").getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()'), "new tile scrolls into view");
  await tab.shot(path.join(process.env.OUT, "added-in-place.png"));
  await tab.ev('window.__watch.disconnect()');
  await inp.click('[data-testid=board-edit]');
  await wait('!!document.querySelector("[data-testid=board-editor]")', "editor opens");
  await fill('#section-0', "Local draft");
  const login = await fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", Origin: url.origin }, body: JSON.stringify({ username: "admin", password: process.env.HB_PASSWORD }) });
  const cookie = login.headers.get("set-cookie").split(";")[0], csrf = (await login.json()).csrf;
  const board = await tab.ev('location.pathname.split("/").pop()');
  const headers = { "Content-Type": "application/json", Origin: url.origin, Cookie: cookie, "X-RH-CSRF": csrf };
  const current = await (await fetch(`${base}/api/v1/boards/${board}`, { headers })).json();
  const result = await fetch(`${base}/api/v1/boards/${board}`, { method: "PUT", headers, body: JSON.stringify({ ...current.document, name: "Other session" }) });
  check(result.ok, "competing save succeeds");
  await wait('!!document.querySelector("[data-testid=board-conflict]") && document.querySelector("[data-testid=board-save]").disabled', "real competing save warns and disables Save");
  await inp.click('[data-testid=board-rebase]');
  await wait('!document.querySelector("[data-testid=board-conflict]")', "explicit rebase resolves the warning");
  check(await tab.ev('document.querySelector("#section-0").value === "Local draft"'), "rebase retains local changes");
  await inp.click('[data-testid=board-save]');
  await wait('!!document.querySelector("[data-testid=board]")', "rebased board saves");
  await sleep(500);
  check(await tab.ev('!document.querySelector("[data-testid=board-conflict]")'), "save acknowledgement stays conflict free");
} finally { await tab.close(); browser.quit(); }
