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
  await sleep(1200);
  if (await tab.ev('!!document.querySelector("[data-testid=board-draft]")')) { await inp.click('[data-testid=draft-discard]'); await wait('!document.querySelector("[data-testid=board-draft]")', "discard prior unfinished check draft"); }
  await tab.ev(`window.__oldTiles = [...document.querySelectorAll('[data-testid=board] .board-tile')]; window.__flashes = []; window.__watch = new MutationObserver(() => { if (document.querySelector('[data-testid=board-editor], [data-testid=board-conflict]')) window.__flashes.push('editor or conflict'); }); window.__watch.observe(document.body, { childList: true, subtree: true });`);
  let puts = 0;
  await tab.send("Network.enable");
  tab.on("Network.requestWillBeSent", ({ request }) => { if (request.method === "PUT" && /\/api\/v1\/boards\//.test(request.url)) puts++; });
  await inp.click('[data-testid=board-add-widget]');
  await wait(`!!document.querySelector('[data-testid=widget-add][data-widget="clock:clock"]')`, "picker offers clock");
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
  for (const width of [1440, 390]) {
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width === 390 });
    await inp.click('[data-testid=board-edit]');
    await wait('!!document.querySelector("[data-testid=board-editor]")', `${width}: editor opens`);
    await inp.click('[data-testid=tile-customize]');
    await wait('!!document.querySelector("#item-title")', `${width}: Customize opens`);
    await tab.ev(`(() => { const field = document.querySelector('#item-title'); field.focus(); field.select(); const data = new DataTransfer(); data.setData('text/plain', 'A long custom title '.repeat(8)); field.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })); })()`);
    await wait('document.querySelector("#item-title").value.length === 80 && document.querySelector("#item-title-hint").textContent.includes("shortened")', `${width}: an oversized paste reports the title limit`);
    check(await tab.ev(`(() => { const panel = document.querySelector('[data-testid=board-item-editor]'); const close = panel.querySelector('button[aria-label=Close]'); const r = close.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; })()`), `${width}: long title and Close fit the viewport`);
    await tab.shot(path.join(process.env.OUT, `customize-${width}.png`));
    // A choice list consumes the first Escape; the second closes the panel.
    if (width === 1440) {
      await inp.click('[data-testid=board-item-editor] .select-trigger');
      await wait('!!document.querySelector("[data-testid=board-item-editor] [role=listbox][data-open]")', "section choice opens inside the panel");
      await inp.key('Escape');
      check(await tab.ev('!!document.querySelector("#item-title")'), "Escape closes the choice before Customize");
    }
    await inp.click('#item-title'); await inp.key('Escape');
    await wait('!document.querySelector("[data-testid=board-item-editor]")', `${width}: Escape closes Customize beside the ribbon`);
    check(await tab.ev(`[...document.querySelectorAll('.canvas-item.editable')].every(el => { const body = el.querySelector('.board-tile').getBoundingClientRect(), tools = el.querySelector('.tile-tools').getBoundingClientRect(); return tools.top >= body.bottom - 1; })`), `${width}: tile tools do not cover content`);
    check(await tab.ev('document.documentElement.scrollWidth <= innerWidth'), `${width}: editor fits the viewport`);
    await tab.shot(path.join(process.env.OUT, `editor-${width}.png`));
    await inp.click('[data-testid=board-cancel]');
    await wait('!!document.querySelector("[data-testid=board-discard]")', `${width}: Cancel asks before discarding`);
    await inp.click('[data-testid=board-discard] .dlg-ft button');
    check(await tab.ev('!!document.querySelector("[data-testid=board-editor]")'), `${width}: Keep editing retains the editor`);
    await inp.click('[data-testid=board-cancel]');
    await inp.click('[data-testid=board-discard-confirm]');
    await wait('!!document.querySelector("[data-testid=board]")', `${width}: confirmed discard returns to board`);
    check(await tab.ev(`![...document.querySelectorAll('[data-testid=board] h3')].some(el => el.textContent.startsWith('A long custom title'))`), `${width}: confirmed discard restores saved title`);
  }
} finally { await tab.close(); browser.quit(); }
