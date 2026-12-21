import { setupCode } from "./setup-code.mjs";
// M2b board/integration browser acceptance. Run only against a throwaway
// fake-instance on 3300 or 3395–3399, through scripts/e2e.sh. No npm dependencies.
import fs from "node:fs";
import path from "node:path";
import { launch, input, recorder, sleep, q, CSP_LISTENER } from "./cdp.mjs";
const base = (process.argv[2] ?? "").replace(/\/+$/, "");
const target = new URL(base);
const fixturePort = /^(339[5-9]|34[0-9]{2})$/.test(target.port)
  || (target.hostname === "127.0.0.1" && target.port === "3300");
if (!["http:", "https:"].includes(target.protocol) || !fixturePort || !process.env.HB_PASSWORD || !process.env.OUT) {
  throw new Error("usage: HB_PASSWORD=... OUT=... scripts/e2e.sh web/e2e/board-check.mjs http://127.0.0.1:3300");
}
const PW = process.env.HB_PASSWORD, OUT = process.env.OUT, origin = new URL(base).origin;
fs.mkdirSync(OUT, { recursive: true });
const browser = await launch(); const tab = await browser.tab(); const inp = input(tab); const rec = recorder(tab, origin);
rec.allow(({ url, status }) => new URL(url).pathname === "/api/v1/docker/disk" && status === 503 ? "Docker is measuring disk use" : false);
for (const domain of ["Page", "Runtime", "Network", "Log"]) await tab.send(`${domain}.enable`);
await tab.send("Runtime.addBinding", { name: "__hbCsp" });
await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: CSP_LISTENER });
tab.on("Page.javascriptDialogOpening", () => { void tab.send("Page.handleJavaScriptDialog", { accept: true }); });
rec.allow(({ method, status, url }) => method === "PUT" && status === 409 && /\/api\/v1\/boards\//.test(url) ? "intentional concurrent edit" : false);
let checks = 0, failed = 0, boardId, hiddenBoardId, integrationId, owner;
const check = (ok, message) => { checks++; if (!ok) failed++; console.log(`${ok ? "ok" : "FAIL"} ${message}`); if (!ok) throw new Error(message); };
const wait = async (expression, label = expression) => {
  const ready = await tab.until(expression, 30000);
  if (!ready) console.log("wait diagnostic", expression, await tab.ev(`({ url: location.href, picker: !!document.querySelector('[data-testid="board-picker"]'), native: !!document.querySelector('[data-testid="hobnail-widgets"]'), dialogs: [...document.querySelectorAll('[role=dialog]')].map(el => el.getAttribute('data-testid')) })`));
  check(ready, label);
};
const go = async (route, ready) => { await tab.send("Page.navigate", { url: base + route }); await wait(ready); };
const fill = async (selector, text) => { await inp.click(selector); await inp.key("a", { modifiers: 2 }); await inp.key("Backspace"); await inp.type(text); };
const visible = (test) => `!!document.querySelector('[data-testid="${test}"]')`;
const api = async (method, route, body, session = owner) => {
  const response = await fetch(base + "/api/v1" + route, { method, headers: { "Content-Type": "application/json", Origin: origin, Cookie: session.cookie, "X-RH-CSRF": session.csrf }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await response.text(); let data; try { data = JSON.parse(text); } catch {}
  return { status: response.status, text, data };
};
const login = async () => { const response = await fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ username: "admin", password: PW }) }); if (!response.ok) throw new Error("API login failed"); return { cookie: response.headers.get("set-cookie").split(";")[0], csrf: (await response.json()).csrf }; };
let boardPuts = 0; const responseTasks = []; const SECRET = "m2-browser-secret-never-return-836291";
const integrationResponses = new Set();
tab.on("Network.requestWillBeSent", ({ request }) => { if (boardId && request.method === "PUT" && new URL(request.url).pathname === `/api/v1/boards/${boardId}`) boardPuts++; });
let diskReads = 0;
// The fake Docker's own count of /system/df calls (fake-docker.mjs writes
// df-calls.json beside its socket; scripts/e2e-ci.sh mounts that dir at
// FAKE_DIR). No file yet means no call yet.
const FAKE_DIR = process.env.FAKE_DIR;
const dfCalls = () => { try { return JSON.parse(fs.readFileSync(path.join(FAKE_DIR, "df-calls.json"), "utf8")).count; } catch (e) { if (e.code === "ENOENT") return 0; throw e; } };
tab.on("Network.requestWillBeSent", ({ request }) => { if (new URL(request.url).pathname === "/api/v1/docker/disk") diskReads++; });
tab.on("Network.responseReceived", ({ requestId, response }) => { if (/\/api\/v1\/integrations/.test(response.url)) integrationResponses.add(requestId); });
tab.on("Network.loadingFinished", ({ requestId }) => { if (integrationResponses.delete(requestId)) responseTasks.push(tab.send("Network.getResponseBody", { requestId }).then((result) => { const body = result.result?.body ?? ""; if (body.includes(SECRET)) throw new Error("credential leaked in an integration response"); })); });
// Other integrations (Hobnail, the clock added above) list beside the one under test.
const markRow = (name) => tab.ev(`(() => { document.querySelectorAll("[data-check-row]").forEach((row) => row.removeAttribute("data-check-row")); [...document.querySelectorAll('[data-testid="integration-row"]')].find((row) => row.textContent.includes(${q(name)}))?.setAttribute("data-check-row", ""); })()`);
const openRow = async (name) => { await markRow(name); await inp.click('[data-check-row] button'); };
const cancel = async () => { await inp.click('[data-testid="board-cancel"]'); await tab.until('!!document.querySelector("[data-testid=board-discard], [data-testid=board]")'); if (await tab.ev('!!document.querySelector("[data-testid=board-discard]")')) await inp.click('[data-testid="board-discard-confirm"]'); };
const edit = async () => { await inp.click('[data-testid="board-edit"]'); await wait(visible("board-editor"), "edit mode opens"); };
const addLink = async (title) => {
  await inp.click('[data-testid="board-add-item"]'); await wait(visible("board-picker"));
  await inp.click('[data-testid="picker-tab-links"]'); await wait(visible("board-link-form"));
  await fill('[data-testid="board-link-form"] input[name="title"]', title); await fill('[data-testid="board-link-form"] input[name="url"]', "https://example.com/" + title);
  await inp.click('[data-testid="board-link-form"] button[type="submit"]'); await wait(`!${visible("board-picker")}`, "link picker closes");
};
try {
  await go("/app", '!!document.querySelector("form")');
  const onboarding = await tab.ev(visible("onboarding")); const form = onboarding ? "onboarding" : "login";
  await fill(`form[data-testid="${form}"] input[name="username"]`, "admin"); await fill(`form[data-testid="${form}"] input[name="password"]`, PW);
  if (onboarding) {
    await fill('form[data-testid="onboarding"] input[name="setup_code"]', setupCode);
    await fill('form[data-testid="onboarding"] input[name="confirm"]', PW);
  }
  await inp.click(`form[data-testid="${form}"] button[type="submit"]`);
  await wait(`${visible("user")} || ${visible("setup-step")}`, "onboard or sign in through the browser");
  if (await tab.ev(visible("setup-step"))) {
    const skip = '[data-testid="setup-skip"]';
    await wait(`document.querySelector('${skip}')?.matches("button:not(:disabled)")`, "setup can be skipped");
    await inp.click(skip);
    await wait(`document.querySelector('[data-testid="setup-step"]')?.textContent === "Create your board"`, "Skip setup reaches the last step");
    await inp.click('[data-testid="setup-create"]');
    await wait(visible("board"), "guided setup creates Home");
  }
  owner = await login();
  // The Home board: everything the old Overview showed, as Hobnail widgets.
  await go("/app/overview", visible("board"));
  for (const view of ["activity", "attention", "host", "memory", "containers", "stacks", "events"]) {
    await wait(`!!document.querySelector('.hobnail-widget[data-view="${view}"]')`, `Home shows the ${view} widget`);
  }
  await wait(`document.querySelectorAll('[data-testid="hobnail-host"] .hw-cell').length === 8`, "the host widget has eight equal cells");
  check(await tab.ev(`(() => { const cells = [...document.querySelectorAll('[data-testid="hobnail-host"] .hw-cell')].map((c) => c.getBoundingClientRect().height); return Math.max(...cells) - Math.min(...cells) < 1.5; })()`), "host cells are all the same height");
  check(await tab.ev(`![...document.querySelectorAll(".board-section .section-count")].some((count) => count.textContent === "0")`), "the read page hides empty sections");
  check(await tab.ev(`![...document.querySelectorAll("[data-testid=board-tile] h3")].some((h) => h.textContent.startsWith("Hobnail ·")) && ![...document.querySelectorAll(".tile-sub")].some((p) => p.textContent === "Widget")`), "Hobnail tiles are named by the widget, with a real caption");
  check(await tab.ev(`(() => { const a = document.querySelector('.board-tile:has([data-view="host"]) .tile-link'); return a?.getAttribute("href") === "/app/host"; })()`), "a Hobnail tile's title opens the page with the full data");
  await wait(`!!document.querySelector('.hobnail-widget[data-view="memory"] .mm-t')`, "the memory map draws tiles");
  check(await tab.ev(`(() => { const map = document.querySelector('.hobnail-widget[data-view="memory"] .mm').getBoundingClientRect(); const tile = document.querySelector('.board-tile:has([data-view="memory"])').getBoundingClientRect(); return map.bottom <= tile.bottom && tile.bottom - map.bottom < 40; })()`), "the memory map fills its tile's height");
  // Lists draw the rows that fit, whole, and link the rest; nothing scrolls but the host charts.
  await wait(`!!document.querySelector('.hobnail-widget[data-view="events"] [data-row], .hobnail-widget[data-view="events"] .tile-note')`, "recent events draw their rows (or say there are none)");
  check(await tab.ev(`[...document.querySelectorAll('.canvas-item .fit')].every((box) => { const b = box.getBoundingClientRect(); return [...box.querySelectorAll('[data-row]')].every((r) => r.getBoundingClientRect().bottom <= b.bottom + 0.5); })`), "Home lists show whole rows only");
  check(await tab.ev(`[...document.querySelectorAll('.canvas-item .hobnail-widget *')].every((el) => !/auto|scroll/.test(getComputedStyle(el).overflowY) || el.scrollHeight <= el.clientHeight + 1 || el.closest('.hw-charts, .hw-log'))`), "no Home list scrolls inside its tile");
  check(await tab.ev(`(() => { const box = document.querySelector('.hobnail-widget[data-view="stacks"] .fit'); const more = box?.querySelector('.hw-more'); return !more || (more.textContent.startsWith("+") && more.textContent.endsWith(" more")); })()`), "rows that do not fit are a '+N more' link");
  await wait(`document.querySelector('[data-testid="live-status"]')?.dataset.state === "live"`, "the stream is live");
  check(await tab.ev(`document.querySelectorAll('.board-tile:has(.hobnail-widget) .status-pill').length === 0`), "Hobnail tiles show no badge while the stream is live");
  check(await tab.ev(`!!document.querySelector('[data-testid="hobnail-host"] .hw-cell[data-key="load"] .trend, [data-testid="hobnail-host"] .hw-cell[data-key="cpu"] .trend')`), "host values over time draw the shared trend mark");
  for (const width of [1440, 390]) for (const theme of ["dark", "light"]) {
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height: width === 390 ? 844 : 900, deviceScaleFactor: 1, mobile: width === 390 });
    await tab.ev(`document.documentElement.dataset.theme = ${q(theme)}`); await sleep(600);
    check(await tab.ev("document.documentElement.scrollWidth <= innerWidth"), `${width} ${theme}: Home has no sideways scroll`);
    check(await tab.ev(`[...document.querySelectorAll(".hw-attn-list, .hw-events, .hw-rows, .hw-strip-list")].every((list) => list.scrollWidth <= list.clientWidth + 1)`), `${width} ${theme}: no widget list scrolls sideways`);
    const height = await tab.ev("document.documentElement.scrollHeight");
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height: Math.min(height, 6000), deviceScaleFactor: 1, mobile: width === 390 }); await sleep(400);
    await tab.shot(path.join(OUT, `home-${width}-${theme}.png`));
  }
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await tab.ev(`document.documentElement.dataset.theme = "dark"`);
  for (const [cols, label] of [[4, "4 columns"], [9, "9 columns"]]) {
    check(await tab.ev(`(() => { const cell = document.querySelector('.canvas-item:has([data-view="attention"])'); const was = cell.style.getPropertyValue("--w"); cell.style.setProperty("--w", "${cols}"); const list = cell.querySelector(".hw-attn-list"); const counts = [...cell.querySelectorAll(".hw-count")].map((c) => c.getBoundingClientRect().width); const ok = (!list || list.scrollWidth <= list.clientWidth + 1) && Math.max(...counts) - Math.min(...counts) < 1.5; cell.style.setProperty("--w", was); return ok; })()`), `Needs attention at ${label}: no sideways scroll, equal count cells`);
  }
  // Add widget: the picker opens over the board on its Widgets tab, no new section.
  const homeSections = await tab.ev(`document.querySelectorAll(".board-section").length`);
  await inp.click('[data-testid="board-add-widget"]'); await wait(visible("hobnail-widgets"), "Add widget opens the picker on the Widgets tab");
  // R-07: the read board stays under the tray (the editor's canvas is not drawn for one addition).
  check(await tab.ev(`!!document.querySelector('[data-testid="board"] .board-tile') && !document.querySelector(".editor-section")`), "the read board stays under the Add widget tray");
  await wait(`document.querySelectorAll('[data-testid="hobnail-widgets"] .widget-preview[data-live] .hobnail-widget').length >= 11`, "the gallery draws every Hobnail widget live");
  check(await tab.ev(`![...document.querySelectorAll('[data-testid="hobnail-widgets"] .widget-preview')].some((card) => card.textContent.includes("media-server"))`), "no fictional sample in the Hobnail gallery");
  await sleep(2500); await tab.shot(path.join(OUT, "picker-hobnail.png"));
  // A clock in one click: saved on the board, no editor Save.
  await inp.click('[data-testid="widget-add"][data-widget="clock:clock"]');
  await wait(`${visible("board-edit")} && !${visible("board-editor")}`, "a clock adds in one click and the board is saved");
  await wait(`!!document.querySelector('[data-testid="board"] .clock .clock-hm')`, "the new clock draws at once");
  check(await tab.ev(`document.querySelectorAll(".board-section").length === ${homeSections}`), "Add widget adds no section to a board that has some");
  // Docker disk: the gallery never measures; the added tile starts one measurement and polls for the result.
  check(diskReads === 0, "the Add widget gallery does not ask Docker for its disk use");
  await inp.click('[data-testid="board-add-widget"]'); await wait(visible("hobnail-widgets"), "Add widget opens again");
  await inp.click('[data-testid="hobnail-add"][data-widget="docker_disk"]');
  await wait(`${visible("board-edit")} && !${visible("board-editor")}`, "the Docker disk tile adds in one click");
  await wait(`document.querySelector('[data-testid="hobnail-docker-disk"] .hw-disk-head strong')?.textContent === "1.6 GiB"`, "the Docker disk tile shows the fixture's reclaimable total");
  check(await tab.ev(`document.querySelector('[data-testid="hobnail-docker-disk"]')?.closest(".board-tile")?.querySelector(".tile-link")?.getAttribute("href") === "/app/host?tab=storage#docker-disk"`), "the Docker disk tile opens the Host section");
  check(await tab.ev(`!document.querySelector('[data-testid="hobnail-docker-disk"] a')`), "the tile's own link is its one way there (no inner links)");
  // An initial read, a possible remount on save, and a poll for the finished measurement.
  check(diskReads >= 2 && diskReads <= 3, `the Docker disk tile fetches the finished measurement (${diskReads})`);
  await sleep(400); await tab.shot(path.join(OUT, "docker-disk-tile.png"));
  if (FAKE_DIR) {
    // Docker's side: the tile's reads, and two viewers at once, cost one /system/df.
    check(dfCalls() === 1, `drawing the tile made one Docker df call (${dfCalls()})`);
    const both = await Promise.all([api("GET", "/docker/disk"), api("GET", "/docker/disk")]);
    check(both.every((r) => r.status === 200 && r.data?.summary), "two parallel reads of the disk route succeed");
    check(dfCalls() === 1, `two parallel reads are answered from that one measurement (${dfCalls()})`);
    // Nobody has a board open: the server never measures on its own.
    const reads = diskReads;
    await tab.send("Page.navigate", { url: "about:blank" });
    await sleep(120_000);
    check(dfCalls() === 1, `no Docker df call in 2 min with the board closed (${dfCalls()})`);
    check(diskReads === reads, "and no disk read from the browser");
    await go("/app/overview", `${visible("board-edit")} && !!document.querySelector('[data-testid="hobnail-docker-disk"]')`);
  } else console.log("skip: Docker-side df count (no FAKE_DIR; scripts/e2e-ci.sh sets it)");
  // Options change where the widget is.
  await edit();
  const top = await tab.ev(`(() => { const c = [...document.querySelectorAll(".canvas-item")].find((c) => c.querySelector('[data-view="containers"]')); return c.dataset.section + "," + c.dataset.item; })()`);
  const [ts, ti] = top.split(",");
  await tab.ev(`document.querySelector('[data-section="${ts}"][data-item="${ti}"]').scrollIntoView({ block: "center" })`);
  await inp.click(`[data-section="${ts}"][data-item="${ti}"] [data-testid="tile-customize"]`); await wait(visible("widget-options"), "Customize shows the widget's own options");
  await fill('[data-testid="widget-options"] input[name="count"]', "3");
  await wait(`document.querySelector('[data-testid="widget-options-status"]')?.textContent === "Saved"`, "a changed option saves");
  await wait(`document.querySelectorAll('[data-section="${ts}"][data-item="${ti}"] .hw-rows > li').length === 3`, "the tile redraws with the saved option");
  await sleep(400); await tab.shot(path.join(OUT, "customize-options.png"));
  await cancel(); await wait(visible("board-edit"));
  await wait(`document.querySelectorAll('.hobnail-widget[data-view="containers"] .hw-rows > li').length === 3`, "the read page keeps the saved option");
  {
    // A widget added into a section that exists only in the draft saves that
    // section alone: an unrelated unsaved removal stays a draft, and Cancel
    // still discards it (review M4).
    const homeId = (await api("GET", "/bootstrap")).data.home_board;
    const before = (await api("GET", `/boards/${homeId}`)).data.document;
    const firstCount = before.sections[0].items.length;
    await edit();
    await inp.click('[data-section="0"][data-item="0"] .tile-tools button[aria-label^="Remove"]');
    const sectionButtons = await tab.ev(`document.querySelectorAll('[data-testid="board-add-item"]').length`);
    await inp.click('[data-testid="board-add-section"]');
    await wait(`document.querySelectorAll('[data-testid="board-add-item"]').length === ${sectionButtons + 1}`, "the new section renders before its picker is opened");
    await tab.ev(`[...document.querySelectorAll('[data-testid="board-add-item"]')].at(-1).setAttribute("data-check-add", "")`);
    await inp.click('[data-testid="board-add-item"][data-check-add]'); await wait(`!!document.querySelector('[data-testid="widget-add"][data-widget="clock:clock"]')`, "the new section's picker lists the clock");
    await inp.click('[data-testid="widget-add"][data-widget="clock:clock"]');
    const known = new Set(before.sections.map((s) => s.id));
    let mid; for (let n = 0; n < 40; n++) { mid = (await api("GET", `/boards/${homeId}`)).data.document; if (mid.sections.some((s) => !known.has(s.id) && s.items.length === 1)) break; await sleep(250); }
    check(mid.sections.some((s) => !known.has(s.id) && s.items.length === 1), "the clock is saved into the new section");
    check(mid.sections[0].items.length === firstCount, "adding into a new section does not save the draft's removal");
    await wait(`!!document.querySelector('[data-testid="board-save"]') && !/No changes/.test(document.querySelector('[data-testid="draft-status"]')?.textContent ?? "")`, "the removal is still an unsaved change");
    // The editor has folded the clock in once its Customize panel opens.
    await wait(visible("board-item-editor"), "the new clock's Customize panel opens");
    await cancel(); await wait(visible("board-edit"), "Cancel closes the editor");
    const after = (await api("GET", `/boards/${homeId}`)).data.document;
    check(after.sections[0].items.length === firstCount, "Cancel discards the removal");
    // Put Home back as it was for the rest of the check.
    const put = await api("PUT", `/boards/${homeId}`, { ...after, sections: after.sections.filter((s) => known.has(s.id)) });
    check(put.status === 200, "Home restored after the new-section check");
    await go("/app/overview", visible("board"));
  }
  await go("/app/settings/boards", visible("board-create")); await inp.click('[data-testid="board-create"]'); await wait(visible("board-form"));
  await fill('#board-form input[name="name"]', "M2 browser board"); await inp.click('button[form="board-form"][type="submit"]'); await wait(`!${visible("board-form")}`, "create board closes form");
  boardId = (await api("GET", "/boards")).data.find((board) => board.name === "M2 browser board").id;
  await go(`/app/boards/${boardId}`, visible("board-empty")); check((await api("GET", `/boards/${boardId}`)).data.document.sections.length === 0, "a new board is empty");
  await edit(); await inp.click('[data-testid="board-add-section"]'); await addLink("discarded");
  await inp.click('[data-section="0"][data-item="0"] .tile-tools button[aria-label^="Remove"]');
  await wait(`document.activeElement === document.querySelector('[data-testid="board-add-item"]')`, "removing the last item restores focus to Add item");
  await cancel(); await wait(visible("board-empty"), "Cancel discards layout changes");
  check((await api("GET", `/boards/${boardId}/draft`)).data === null, "Cancel deletes server draft");
  await edit(); await inp.click('[data-testid="board-add-section"]'); await addLink("first"); await addLink("second");
  const cell = (i) => `document.querySelector('[data-section="0"][data-item="${i}"]')`;
  const at = (i, key) => `${cell(i)}?.style.getPropertyValue("--${key}")`;
  check(await tab.ev(`${at(0, "x")} === "0" && ${at(1, "x")} === "3" && ${at(1, "y")} === "0"`), "new links fill the first free slots of the top row");
  await tab.ev(`document.querySelector('[data-section="0"][data-item="0"] .drag-handle').focus()`); await inp.key("ArrowRight");
  await wait(`${at(0, "x")} === "1" && document.activeElement === document.querySelector('[data-section="0"][data-item="0"] .drag-handle') && document.querySelector("output.sr")?.textContent.includes("column 2")`, "Right arrow moves the focused tile one column, keeps focus and announces it");
  await inp.key("ArrowRight", { modifiers: 8 });
  await wait(`${at(0, "w")} === "4" && document.querySelector("output.sr")?.textContent.includes("4 by 1")`, "Shift+Right widens the tile and announces its size");
  check(await tab.ev(`${at(1, "y")} === "1"`), "the moved tile pushes its neighbour down instead of overlapping it");
  await inp.key("z", { modifiers: 2 }); await wait(`${at(0, "w")} === "3"`, "Ctrl+Z undoes the resize");
  await inp.key("y", { modifiers: 2 }); await wait(`${at(0, "w")} === "4"`, "Ctrl+Y redoes it");
  await inp.click('[data-testid="board-add-item"]'); await wait(visible("board-picker")); await inp.click('[data-testid="picker-tab-containers"]'); await wait('!!document.querySelector(\'.suggestions button[data-kind="container"]\')', "suggestions include discovered containers"); await inp.click('.suggestions button[data-kind="container"]'); await wait(`!${visible("board-picker")}`);
  await wait(`!!${cell(2)} && document.activeElement === document.querySelector('[data-section="0"][data-item="2"] .drag-handle')`, "an added tile lands in a free slot and takes focus");
  const tile = await inp.box('[data-section="0"][data-item="2"]');
  const canvas = await inp.box('[data-canvas="0"]');
  await inp.drag(tile.x, tile.y, canvas.left + tile.width / 2 + 4, canvas.top + tile.height / 2 + 4, 12);
  await wait(`${at(2, "x")} === "0" && ${at(2, "y")} === "0"`, "pointer drag drops the tile at the top-left cell");
  check(await tab.ev(`(() => { const r = [...document.querySelectorAll('[data-section="0"] .canvas-item')].map((c) => ["x", "y", "w", "h"].map((k) => Number(c.style.getPropertyValue("--" + k))));
    return r.every((a, i) => r.every((b, j) => i === j || a[0] + a[2] <= b[0] || b[0] + b[2] <= a[0] || a[1] + a[3] <= b[1] || b[1] + b[3] <= a[1])); })()`), "tiles never overlap after a drop");
  await sleep(500); // the dropped tile animates to its cell
  const handle = await inp.box('[data-section="0"][data-item="2"] .resize-handle', false);
  const before3 = await tab.ev(at(2, "w"));
  await inp.drag(handle.x - 2, handle.y - 2, handle.x + canvas.width / 6, handle.y + 4, 10);
  await wait(`Number(${at(2, "w")}) === Number(${q(String(before3))}) + 2`, "dragging the corner resizes by whole columns");
  const before = boardPuts; await inp.click('[data-testid="board-save"]'); await wait(`!${visible("board-editor")}`, "Save exits edit mode"); check(boardPuts - before === 1, "Save sends exactly one board PUT");
  await tab.send("Page.reload"); await wait('document.querySelectorAll("[data-testid=board-tile]").length === 3', "reload preserves saved items");
  await edit(); await inp.click('[data-testid="board-add-section"]'); await wait(`document.querySelector('[data-testid="draft-status"]')?.textContent.includes("Draft saved")`, "draft saved to server");
  await inp.click('nav[data-testid="sidebar"] a[href="/app/containers"]'); await wait('!!document.querySelector("[role=dialog][data-open]")', "unsaved navigation asks before leaving"); await inp.click('[role="dialog"][data-open] .dlg-ft button'); await wait(visible("board-editor"), "Keep editing preserves local work");
  await tab.send("Page.reload"); await wait(visible("board-draft"), "reload offers server draft");
  await inp.key("Escape"); await wait(`!${visible("board-draft")}`, "dismiss draft prompt without discarding");
  await inp.click('[data-testid="board-edit"]'); await wait(visible("board-draft"), "Edit offers the preserved draft again");
  await inp.click('[data-testid="draft-resume"]'); await wait(visible("board-editor"), "draft resumes");
  await wait(`document.querySelector('[data-testid="draft-status"]')?.textContent.includes("Draft saved")`);
  // Drafts are per user: another session of this same owner would clear
  // the owner's shared draft when it saves. Use a distinct Admin principal.
  const adminInvite = await api("POST", "/invites", { role: "admin" });
  check(adminInvite.status === 201, "create a separate Admin editing session");
  const adminAccepted = await fetch(base + "/api/v1/invites/accept", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ token: adminInvite.data.token, username: `editor-${Date.now()}`, password: PW }) });
  const secondSession = { cookie: adminAccepted.headers.get("set-cookie").split(";")[0], csrf: (await adminAccepted.json()).csrf };
  const remote = (await api("GET", `/boards/${boardId}`, undefined, secondSession)).data.document;
  remote.sections.push({ title: "Other session", position: remote.sections.length, items: [] }); check((await api("PUT", `/boards/${boardId}`, remote, secondSession)).status === 200, "second session saves a board version");
  await inp.click('[data-testid="board-save"]'); await wait(`${visible("board-conflict")} && document.querySelector('[data-testid="board-save"]').disabled`, "a real 409 exposes conflict choices and disables Save");
  await tab.send("Page.reload"); await wait(visible("board-draft"), "stale draft survives a reload after conflict");
  await inp.click('[data-testid="draft-resume"]'); await wait(visible("board-conflict"), "recovered stale draft requires explicit rebase");
  await inp.click('[data-testid="board-rebase"]'); await wait(`!document.querySelector('[data-testid="board-save"]').disabled`, "explicit rebase enables Save");
  await inp.click('[data-testid="board-save"]'); await wait(`!${visible("board-editor")}`, "rebased board saves");
  check((await api("GET", `/boards/${boardId}`)).data.document.sections.some((section) => section.title === "Other session"), "rebase preserves the other session's addition");
  for (const width of [1440, 390]) for (const theme of ["dark", "light"]) {
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height: width === 390 ? 844 : 900, deviceScaleFactor: 1, mobile: width === 390 });
    await tab.ev(`document.documentElement.dataset.theme = ${q(theme)}`); await sleep(250);
    check(await tab.ev("document.documentElement.scrollWidth <= innerWidth"), `${width} ${theme}: board has no sideways scroll`);
    if (width === 390) check(await tab.ev(`(() => { const heading = document.querySelector(".board-section h2"); const title = heading.textContent; heading.textContent = "W".repeat(80); const ok = document.documentElement.scrollWidth <= innerWidth; heading.textContent = title; return ok; })()`), `${theme}: an 80-character section title wraps on mobile`); await tab.shot(path.join(OUT, `board-${width}-${theme}.png`));
    await edit(); await sleep(250);
    if (width === 390) {
      const first = await tab.ev(`document.querySelector('[data-section="0"] .canvas-item h3')?.textContent`);
      await inp.click('[data-section="0"] .canvas-item .tile-tools button[aria-label$="later"]');
      await wait(`document.querySelector('[data-section="0"] .canvas-item h3')?.textContent !== ${q(first)}`, `${theme}: phones reorder tiles with Move later`);
      check(await tab.ev(`(() => {
        const cell = document.querySelector('[data-section="0"] .canvas-item');
        const box = cell.getBoundingClientRect();
        const controls = cell.querySelectorAll(".tile-tools button, .drag-handle");
        return [...controls].every((control) => {
          const rect = control.getBoundingClientRect();
          return !rect.width || (rect.left >= box.left && rect.right <= box.right);
        }) && document.documentElement.scrollWidth <= innerWidth;
      })()`), `${theme}: one-column editor controls fit without sideways scroll`);
    }
    check(await tab.ev("document.documentElement.scrollWidth <= innerWidth"), `${width} ${theme}: editor has no sideways scroll`); await tab.shot(path.join(OUT, `editor-${width}-${theme}.png`)); await cancel(); await wait(visible("board-edit"));
  }
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  // A connection is made from a board's Add widget picker, nowhere else.
  await go("/app/settings/integrations", visible("settings-integrations")); check(!(await tab.ev(visible("integration-create"))), "Settings has no Add integration");
  await go(`/app/boards/${boardId}`, visible("board-add-widget")); await inp.click('[data-testid="board-add-widget"]'); await wait(visible("board-picker"));
  await fill('#suggestion-search', "Generic HTTP"); await wait(`!!document.querySelector('[data-testid="picker-connect"][data-provider="http"]')`, "the picker search narrows to Generic HTTP");
  await inp.click('[data-testid="picker-connect"][data-provider="http"]');
  await wait('!!document.querySelector("#integration-form input[name=name]")');
  await fill('#integration-form input[name="name"]', "M2 HTTP connection"); await fill('#integration-form input[name="base_url"]', "http://127.0.0.1:1"); await fill('#integration-form input[name="secret"]', SECRET);
  await wait('document.querySelector("#integration-form")?.textContent.includes("sends the credential unencrypted")', "HTTP credential warning is shown before save");
  await inp.click('[data-testid="provider-draft-test"]'); await wait(visible("provider-draft-verdict"), "the connect step tests first");
  await inp.click('[data-testid="provider-next"]'); await wait(visible("widget-gallery"), "then its widgets");
  // Its JSON widget needs paths for a connection with a credential: none here.
  await tab.ev(`document.querySelectorAll('[data-testid="widget-gallery"] [role="switch"][aria-checked="true"]').forEach((s) => s.click())`);
  await inp.click('[data-testid="provider-add"]'); await wait(`!${visible("integration-form")}`, "integration saves");
  await go("/app/settings/integrations", visible("integration-row"));
  const integrations = await api("GET", "/integrations"); integrationId = integrations.data.find((item) => item.name === "M2 HTTP connection").id;
  check(!integrations.text.includes(SECRET), "credential never appears in integration list response");
  check(await tab.ev(`!document.documentElement.textContent.includes(${q(SECRET)}) && ![...document.querySelectorAll("input")].some((element) => element.value.includes(${q(SECRET)}))`), "credential does not remain in DOM after Save");
  await openRow("M2 HTTP connection"); await wait(visible("integration-form")); check(await tab.ev('document.querySelector("input[name=secret]").value === ""'), "edit credential is never prefilled");
  await fill('#integration-form input[name="base_url"]', "http://127.0.0.1:2"); await inp.click('button[form="integration-form"][type="submit"]'); await wait('document.querySelector("#integration-secret-err")?.textContent.includes("again")', "origin change requires entering credential again");
  const denied = await api("PUT", `/integrations/${integrationId}`, { name: "M2 HTTP connection", kind: "http", base_url: "http://127.0.0.1:2", enabled: true }); check(denied.status === 400 && denied.data.error.field === "secret", "server enforces origin binding on secret field");
  await inp.click('[data-testid="integration-form"] .dlg-ft button');
  await wait(`document.querySelector('.dlg-guard button:last-child')?.textContent === "Discard"`, "cancel guards the unsaved destination");
  await inp.click('.dlg-guard button:last-child'); await wait(`!${visible("integration-form")}`, "discard closes the connection editor");
  await markRow("M2 HTTP connection"); await inp.click('[data-check-row] [data-testid="integration-test"]'); await wait(`!!document.querySelector('[data-check-row] [data-testid="integration-verdict"]')`, "connection test displays the verdict message");
  await openRow("M2 HTTP connection"); await wait(visible("integration-form"));
  await fill('#integration-form input[name="base_url"]', "http://127.0.0.1:1/updated");
  await inp.click('button[form="integration-form"][type="submit"]'); await wait(`!${visible("integration-form")}`, "same-origin integration update saves without reentering the credential");
  // The list reloads after the dialog closes: wait for it.
  check(await tab.until(`![...document.querySelectorAll('[data-testid="integration-row"]')].find((row) => row.textContent.includes("M2 HTTP connection"))?.querySelector('[data-testid="integration-verdict"]')`, 5000), "changing integration configuration invalidates the old test verdict");
  check((await api("GET", `/integrations/${integrationId}`)).data.has_secret, "same-origin update retains the saved credential");
  hiddenBoardId = (await api("POST", "/boards", { name: "Outside Viewer scope" })).data.id;
  const invite = await api("POST", "/invites", { role: "viewer", scopes: { boards: [boardId], integrations: [] } }); check(invite.status === 201, "create scoped Viewer invite");
  const accepted = await fetch(base + "/api/v1/invites/accept", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ token: invite.data.token, username: `viewer-${Date.now()}`, password: PW }) });
  const viewer = { cookie: accepted.headers.get("set-cookie").split(";")[0], csrf: (await accepted.json()).csrf };
  const split = viewer.cookie.indexOf("="); await tab.send("Network.setCookie", { name: viewer.cookie.slice(0, split), value: viewer.cookie.slice(split + 1), url: base, httpOnly: true, sameSite: "Strict", path: "/" });
  await go(`/app/boards/${boardId}`, visible("board")); check(await tab.ev(`!${visible("board-edit")}`), "Viewer sees no board edit controls");
  check((await api("PUT", `/boards/${boardId}`, (await api("GET", `/boards/${boardId}`)).data.document, viewer)).status === 403, "Viewer writes return 403");
  check((await api("GET", "/integrations", undefined, viewer)).data.length === 0, "Viewer integration scope filters results");
  check((await api("GET", "/boards", undefined, viewer)).data.every((board) => board.id === boardId), "Viewer board navigation is scope-filtered");
  const expectedNames = (await api("GET", `/boards/${boardId}`)).data.resolved
    .flatMap((item) => item.container ? [item.container.name] : []).sort();
  const allNames = (await api("GET", "/containers")).data.groups.flatMap((group) => group.containers.map((row) => row.name));
  check(expectedNames.length > 0 && allNames.length > expectedNames.length, "fixture includes both granted and excluded containers");
  check(await tab.ev(`(() => {
    const links = [...document.querySelectorAll('[data-testid="sidebar"] a')];
    return !links.some((link) => link.pathname.startsWith("/app/settings"))
      && JSON.stringify(links.filter((link) => link.pathname.startsWith("/app/boards/")).map((link) => link.pathname))
        === JSON.stringify([${JSON.stringify(`/app/boards/${boardId}`)}]);
  })()`), "scoped Viewer navigation shows only the granted board and no Settings");
  await go("/app/containers", visible("row"));
  const sameNames = (selector, attribute) => `JSON.stringify([...document.querySelectorAll(${JSON.stringify(selector)})].map((row) => row.getAttribute(${JSON.stringify(attribute)})).sort()) === ${JSON.stringify(JSON.stringify(expectedNames))}`;
  await wait(sameNames('[data-testid="row"]', "data-name"), "scoped Viewer container list shows exactly the board containers");
  // The stack tree is folded under Containers until opened.
  await tab.ev(`document.querySelector('.tree-t[aria-expanded="false"]')?.click()`);
  await wait(sameNames('#side .ctr a[href^="/app/containers/"]:not(.logs)', "title"), "scoped Viewer sidebar tree shows exactly the board containers");
  rec.allow(({ method, status, url }) => method === "GET" && status === 404 && new URL(url).pathname === `/api/v1/boards/${hiddenBoardId}` ? "intentional out-of-scope board" : false);
  await go(`/app/boards/${hiddenBoardId}`, 'document.querySelector("main h1")?.textContent === "No such page"');
  check(await tab.ev(`!${visible("board-edit")}`), "out-of-scope board renders not found without edit controls");
  await Promise.all(responseTasks); await sleep(250);
  check(rec.csp.length === 0, `zero CSP violations (${rec.csp.length})`); check(rec.console.length === 0, `zero console errors (${rec.console.length})`); check(rec.exceptions.length === 0, `zero uncaught exceptions (${rec.exceptions.length})`); check(rec.failed.length === 0, `zero unexpected HTTP/network failures (${rec.failed.length})`);
} catch (error) { failed++; console.error(error.stack); await tab.shot(path.join(OUT, "failure.png")); }
finally {
  if (integrationId) await api("DELETE", `/integrations/${integrationId}`).catch(() => {});
  if (hiddenBoardId) await api("DELETE", `/boards/${hiddenBoardId}`).catch(() => {});
  if (boardId) await api("DELETE", `/boards/${boardId}`).catch(() => {});
  fs.writeFileSync(path.join(OUT, "result.json"), JSON.stringify({ checks, failed, recorder: rec }, null, 2));
  await tab.close(); browser.quit();
}
console.log(`${checks} checks; ${failed} failures; screenshots and log data: ${OUT}`); process.exitCode = failed ? 1 : 0;
