// An animated removal must remain a draft when a provider installs a tile.
import { launch, input, sleep } from "./cdp.mjs";
const base = (process.argv[2] ?? "").replace(/\/+$/, ""), url = new URL(base);
if (!/^339[5-9]$|^3444$|^5244$/.test(url.port) || !process.env.HB_PASSWORD) throw new Error("Use a throwaway instance with HB_PASSWORD");
const response = await fetch(base + "/api/login", { method: "POST", headers: { Origin: url.origin, "Content-Type": "application/json" }, body: JSON.stringify({ username: "admin", password: process.env.HB_PASSWORD }) });
const cookie = response.headers.get("set-cookie").split(";")[0], csrf = (await response.json()).csrf;
const headers = { Origin: url.origin, Cookie: cookie, "Content-Type": "application/json", "X-RH-CSRF": csrf };
const api = async (method, route, body) => { const r = await fetch(base + "/api/v1" + route, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }); if (!r.ok) throw new Error(`${route}: ${r.status}: ${await r.text()}`); return r.json(); };
const board = (await api("POST", "/boards", { name: "Draft add fixture" })).id, route = `/boards/${board}`;
const initial = await api("GET", route);
await api("PUT", route, { ...initial.document, sections: [{ title: "Saved", position: 0, collapsed: false, items: [{ x: 0, y: 0, w: 3, h: 1, payload: { kind: "link", title: "Saved link", url: "https://example.com" } }] }] });
const browser = await launch(), tab = await browser.tab(), inp = input(tab);
const check = (ok, label) => { console.log(`${ok ? "ok" : "FAIL"} ${label}`); if (!ok) throw new Error(label); };
const wait = async (expr, label) => check(await tab.until(expr, 15000), label);
try {
  await tab.send("Network.enable"); await tab.send("Page.enable");
  await tab.send("Network.setCookie", { name: cookie.split("=")[0], value: cookie.slice(cookie.indexOf("=") + 1), url: base });
  await tab.send("Page.navigate", { url: `${base}/app/boards/${board}` });
  await wait('!!document.querySelector("[data-testid=board-edit]")', "board ready");
  await inp.click('[data-testid=board-edit]');
  await wait('!!document.querySelector("[data-testid=board-editor]")', "editor ready");
  // Start removal, then install as soon as the picker is ready.
  await inp.click('[data-section="0"][data-item="0"] .tool-remove');
  await inp.click('[data-testid=board-add-section]');
  await tab.ev(`[...document.querySelectorAll('[data-testid=board-add-item]')].at(-1).click()`);
  await wait(`!!document.querySelector('[data-testid=widget-add][data-widget="clock:clock"]')`, "clock offered in the new section");
  await inp.click('[data-testid=widget-add][data-widget="clock:clock"]');
  await wait('!!document.querySelector("[data-testid=board-item-editor]")', "new tile is folded into the editor");
  check(await tab.ev('document.querySelector("[data-testid=draft-status]").textContent.includes("Unsaved changes")'), "the removal stays unsaved");
  const saved = (await api("GET", route)).document;
  check(saved.sections[0].items.length === 1 && saved.sections[1].items.length === 1, "the server saved only the new section and clock");
  check(await tab.ev('document.querySelectorAll(".canvas-item.editable").length === 1'), "the draft still excludes the removed link");
  await inp.click('[data-testid=board-cancel]');
  await wait('!!document.querySelector("[data-testid=board-discard-confirm]")', "Cancel asks before discarding the removal");
  await inp.click('[data-testid=board-discard-confirm]');
  await wait('!!document.querySelector("[data-testid=board]")', "confirmed discard returns to the board");
  check((await api("GET", route)).document.sections[0].items.length === 1, "Cancel restores the saved link");
  await sleep(200);
} finally { await tab.close(); browser.quit(); await api("DELETE", route).catch(() => {}); }
