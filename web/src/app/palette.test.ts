import assert from "node:assert/strict";
import { test } from "node:test";
import { addActions, boardItems, containerLogsItem, settingsItems, copyRestartItem, dockerDiskItem, itemId, paletteIndex, paletteRows, rankPalette, recentItems, RECENT_SHOWN, score, subsequence, wallActions, type PaletteItem } from "./palette.ts";
import { CAP, KEY, readRecents, remember, resetRecents, type Store } from "./recents.ts";

const items: PaletteItem[] = [
  { kind: "Container", name: "prod-web", children: [{ kind: "Logs", name: "Logs: prod-web" }] },
  { kind: "Bookmark", name: "web", href: "https://example.com" },
  { kind: "Page", name: "Web details" },
];

test("exact names outrank prefixes and word matches, with child actions grouped beneath", () => {
  assert.deepEqual(rankPalette(items, " web ").map((item) => item.name), ["web", "Web details", "prod-web", "Logs: prod-web"]);
  assert.deepEqual(rankPalette(items, "logs: prod").map((item) => item.name), ["Logs: prod-web"]);
  assert.deepEqual(rankPalette(items, ""), [items[2], items[1], items[0]]);
  assert.deepEqual(rankPalette(items, "unknown"), []);
});

test("palette arrows wrap and page moves clamp", () => {
  assert.equal(paletteIndex("ArrowDown", -1, 1), 0);
  assert.equal(paletteIndex("ArrowUp", 0, 4), 3);
  assert.equal(paletteIndex("PageDown", 2, 6), 5);
});

test("add actions open the one path: the board picker, Settings › Boards, Alerts", () => {
  assert.deepEqual(addActions("/app/boards/b1").map((a) => a.href), [
    "/app/boards/b1?add=widget", "/app/boards/b1?add=link", "/app/settings/boards?add=board", "/app/alerts?add=channel", "/app/alerts?add=rule",
  ]);
  assert.deepEqual(addActions(null).map((a) => a.name), ["New board", "Add channel", "Add alert rule"]);
  assert.ok(!addActions("/app/boards/b1").some((a) => /bookmark|settings\/widgets|notifications/.test(a.href)));
});

test("a container's Copy restart command child copies the quoted command and is found by name", () => {
  const copied: string[] = [];
  const item = copyRestartItem("my web", "Web", (t) => copied.push(t));
  assert.ok(item);
  assert.equal(item.detail, "docker restart 'my web'");
  item.run?.();
  assert.deepEqual(copied, ["docker restart 'my web'"]);
  assert.equal(copyRestartItem("-bad", "Bad", () => {}), null);
  const list: PaletteItem[] = [{ kind: "Container", name: "Web", children: [item] }];
  assert.deepEqual(rankPalette(list, "restart").map((i) => i.name), ["Copy restart command: Web"]);
  assert.deepEqual(rankPalette(list, "restart web").map((i) => i.name), ["Copy restart command: Web"]);
  assert.deepEqual(rankPalette(list, "copy").map((i) => i.name), ["Copy restart command: Web"]);
  // Quiet: a container's name alone lists the container and its pages, not
  // every container's second path to its Commands menu.
  assert.deepEqual(rankPalette(list, "web").map((i) => i.name), ["Web"]);
  assert.deepEqual(rankPalette(list, "restart other").map((i) => i.name), []);
});

test("a recent Copy restart command copies for the container picked, not another with its title", () => {
  // Two stacks' "db" services: the same title, different containers.
  const copied: string[] = [];
  const db = (name: string): PaletteItem => ({ kind: "Container", name: "db", href: `/app/containers/${name}`,
    children: [copyRestartItem(name, "db", (t) => copied.push(t)) as PaletteItem] });
  const base = [db("app1-db-1"), db("app2-db-1")];
  const picked = rankPalette(base, "restart").find((i) => i.detail === "docker restart app2-db-1");
  assert.ok(picked);
  const [first, second] = base.map((c) => itemId(c.children?.[0] as PaletteItem));
  assert.notEqual(first, second);
  const { rows, recent } = paletteRows(base, "", [itemId(picked) ?? ""]);
  assert.equal(recent, 1);
  assert.equal(rows[0]?.detail, "docker restart app2-db-1");
  rows[0]?.run?.();
  assert.deepEqual(copied, ["docker restart app2-db-1"]);
});

test("Docker disk opens the Host section, is found by what it does, and is not offered when unavailable", () => {
  const [item] = dockerDiskItem(true);
  assert.equal(item?.href, "/app/host?tab=storage#docker-disk");
  assert.deepEqual(rankPalette(dockerDiskItem(true), "prune").map((i) => i.name), ["Docker disk"]);
  assert.deepEqual(rankPalette(dockerDiskItem(true), "reclaim").map((i) => i.name), ["Docker disk"]);
  assert.deepEqual(dockerDiskItem(false), []);
});

test("wall mode: two actions on a board (cycling only with more than one), the way out while in it", () => {
  const id = "c".repeat(32);
  const calls: string[] = [];
  const go = { enter: (b: string, cycle: number | null) => calls.push(`enter ${b} ${cycle}`), exit: (b: string) => calls.push(`exit ${b}`) };
  assert.deepEqual(wallActions(null, 3, false, go), []);
  const two = wallActions(id, 2, false, go);
  assert.deepEqual(two.map((item) => [item.name, item.href]), [
    ["Wall mode", `/app/boards/${id}?wall=1`],
    ["Wall mode, cycling boards", `/app/boards/${id}?wall=1&cycle=60`],
  ]);
  assert.deepEqual(wallActions(id, 1, false, go).map((item) => item.name), ["Wall mode"]);
  const out = wallActions(id, 2, true, go);
  assert.deepEqual(out.map((item) => [item.name, item.href]), [["Exit wall mode", `/app/boards/${id}`]]);
  // Each runs the shared path (the keys and the Exit button take it too), not a plain link.
  for (const item of [...two, ...out]) item.run?.();
  assert.deepEqual(calls, [`enter ${id} null`, `enter ${id} 60`, `exit ${id}`]);
  // Found by what it is for.
  assert.equal(rankPalette(two, "kiosk")[0]?.name, "Wall mode");
  assert.equal(rankPalette(two, "rotate")[0]?.name, "Wall mode, cycling boards");
});

test("subsequence: the letters in order find a name (nxc finds Nextcloud), below every other tier", () => {
  const list: PaletteItem[] = [
    { kind: "Container", name: "Nextcloud" },
    { kind: "Container", name: "nginx" },
    { kind: "Page", name: "Containers" },
  ];
  assert.deepEqual(rankPalette(list, "nxc").map((i) => i.name), ["Nextcloud"]);
  assert.ok(subsequence("nextcloud", "nxc") > 0);
  assert.equal(subsequence("nextcloud", "xn"), 0, "order matters");
  // One letter never matches scattered.
  assert.equal(score({ kind: "Page", name: "Containers" }, "x"), 0);
  // Word starts score a little higher among subsequence matches.
  assert.ok(subsequence("home assistant", "has") > subsequence("hashing", "hss"));
});

test("ordering guard: a subsequence match never outranks a word start, a substring or a keyword", () => {
  const names = ["nextcloud", "app-nc", "sync", "home assistant", "a-b-c-d-e-f", "abcdef", "Logs: prod-web", "x.y/z:w_v"];
  const queries = ["nc", "abc", "ab", "ace", "has", "lpw", "xyzwv", "a-b", "x y"];
  for (const name of names) for (const query of queries) {
    const s = subsequence(name.toLowerCase(), query);
    assert.ok(s < 8, `${query} in ${name}: ${s}`);
    const full = score({ kind: "Page", name }, query);
    if (full >= 8) assert.ok(full > s);
  }
  const list: PaletteItem[] = [
    { kind: "Container", name: "nextcloud" },
    { kind: "Container", name: "sync" },
    { kind: "Container", name: "app-nc" },
    { kind: "Container", name: "other", keywords: "nc" },
  ];
  assert.deepEqual(rankPalette(list, "nc").map((i) => i.name), ["app-nc", "sync", "other", "nextcloud"]);
});

function memoryStore(): Store & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } };
}

test("recents: newest first, once each, at most 20, kept in storage", () => {
  resetRecents();
  const store = memoryStore();
  assert.deepEqual(readRecents(store), []);
  remember("a", store);
  remember("b", store);
  assert.deepEqual(remember("a", store), ["a", "b"]);
  for (let i = 0; i < 30; i++) remember(`x${i}`, store);
  const list = readRecents(store);
  assert.equal(list.length, CAP);
  assert.equal(list[0], "x29");
  resetRecents();
  assert.deepEqual(readRecents(store), list, "read back from storage");
  resetRecents();
  store.data.set(KEY, "{not json");
  assert.deepEqual(readRecents(store), []);
  resetRecents();
  store.data.set(KEY, JSON.stringify(["ok", 3, null, "ok", ""]));
  assert.deepEqual(readRecents(store), ["ok"]);
  resetRecents();
});

test("recents: a storage that throws keeps the list in memory and never throws", () => {
  resetRecents();
  const broken: Store = { getItem: () => { throw new Error("SecurityError"); }, setItem: () => { throw new Error("QuotaExceededError"); } };
  assert.deepEqual(readRecents(broken), []);
  assert.deepEqual(remember("a", broken), ["a"]);
  assert.deepEqual(readRecents(broken), ["a"]);
  resetRecents();
  assert.deepEqual(remember("b", null), ["b"]);
  resetRecents();
});

test("the empty palette shows recent picks first, only ones still offered, then the rest without them", () => {
  const restart: PaletteItem = { kind: "Action", name: "Copy restart command: Web" };
  const alerts: PaletteItem = { kind: "Page", name: "Alerts", href: "/app/alerts" };
  const base: PaletteItem[] = [
    { kind: "Page", name: "Host", href: "/app/host" },
    alerts,
    { kind: "Container", name: "Web", href: "/app/containers/web", children: [restart] },
  ];
  const gone = JSON.stringify(["Page", "Users", "/app/settings/users"]);
  const ids = [itemId(restart), gone, itemId(alerts)].filter((v): v is string => !!v);
  assert.deepEqual(recentItems(base, ids).map((i) => i.name), ["Copy restart command: Web", "Alerts"]);
  const { rows, recent } = paletteRows(base, "", ids);
  assert.equal(recent, 2);
  assert.deepEqual(rows.map((i) => i.name), ["Copy restart command: Web", "Alerts", "Host", "Web"]);
  // A query ignores recents.
  assert.deepEqual(paletteRows(base, "host", ids), { rows: [base[0]], recent: 0 });
  // Web searches are not remembered; at most RECENT_SHOWN are shown.
  assert.equal(itemId({ kind: "Search", name: "secret words" }), null);
  const many: PaletteItem[] = Array.from({ length: 9 }, (_, i) => ({ kind: "Page", name: `P${i}`, href: `/p${i}` }));
  assert.equal(recentItems(many, many.map((i) => itemId(i) ?? "")).length, RECENT_SHOWN);
});

test("settings controls and synonyms open their permitted destination", () => {
  const owner = settingsItems("owner", false);
  for (const [query, href] of [
    ["backup", "/app/settings/history"], ["snapshot", "/app/settings/history"],
    ["password", "/app/account"], ["invite", "/app/settings/users"],
    ["greeting", "/app/settings/general"], ["motion", "/app/settings/appearance"],
    ["credential", "/app/settings/integrations"], ["raw", "/app/settings/config"],
  ]) assert.ok(rankPalette(owner, query ?? "").some((row) => row.href === href), query);
  assert.ok(!settingsItems("admin", false).some((row) => row.href?.endsWith("/users")));
  assert.deepEqual(settingsItems("viewer", true).map((row) => row.href), ["/app/account"]);
  assert.ok(!rankPalette(settingsItems("admin", true), "backup").length);
});

test("logs plus a container name finds its logs even with a different title", () => {
  const log = containerLogsItem("svc001", "Web service");
  const base: PaletteItem[] = [{ kind: "Container", name: "Web service", keywords: "svc001", children: [log] }];
  for (const query of ["logs svc001", "log svc001", "logs web"]) {
    assert.equal(rankPalette(base, query)[0]?.href, "/app/containers/svc001/logs");
  }
  assert.ok(rankPalette(base, "svc001").includes(log), "normal container searches keep their Logs child");
  assert.equal(rankPalette(base, "logs missing").length, 0);
});

test("home board uses its name, matches home and occurs once", () => {
  const base = boardItems([{ id: "a", name: "Home" }, { id: "b", name: "Workshop" }], "b");
  assert.equal(base.filter((row) => row.name === "Home").length, 1);
  assert.equal(rankPalette(base, "workshop")[0]?.href, "/app/boards/b");
  assert.ok(rankPalette(base, "home").some((row) => row.href === "/app/boards/b"));
  assert.equal(base.filter((row) => row.href === "/app/boards/b").length, 1);
});
