import assert from "node:assert/strict";
import { test } from "node:test";
import { addActions, copyRestartItem, dockerDiskItem, paletteIndex, rankPalette, wallActions, type PaletteItem } from "./palette.ts";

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
  assert.deepEqual(rankPalette(list, "web").map((i) => i.name), ["Web", "Copy restart command: Web"]);
});

test("Docker disk opens the Host section, is found by what it does, and is not offered to scoped accounts", () => {
  const [item] = dockerDiskItem(false);
  assert.equal(item?.href, "/app/host#docker-disk");
  assert.deepEqual(rankPalette(dockerDiskItem(false), "prune").map((i) => i.name), ["Docker disk"]);
  assert.deepEqual(rankPalette(dockerDiskItem(false), "reclaim").map((i) => i.name), ["Docker disk"]);
  assert.deepEqual(dockerDiskItem(true), []);
});

test("wall mode: two actions on a board (cycling only with more than one), the way out while in it", () => {
  const id = "c".repeat(32);
  assert.deepEqual(wallActions(null, 3, false), []);
  const two = wallActions(id, 2, false);
  assert.deepEqual(two.map((item) => [item.name, item.href]), [
    ["Wall mode", `/app/boards/${id}?wall=1`],
    ["Wall mode, cycling boards", `/app/boards/${id}?wall=1&cycle=60`],
  ]);
  assert.deepEqual(wallActions(id, 1, false).map((item) => item.name), ["Wall mode"]);
  assert.deepEqual(wallActions(id, 2, true).map((item) => [item.name, item.href]), [["Exit wall mode", `/app/boards/${id}`]]);
  // Found by what it is for.
  assert.equal(rankPalette(two, "kiosk")[0]?.name, "Wall mode");
  assert.equal(rankPalette(two, "rotate")[0]?.name, "Wall mode, cycling boards");
});
