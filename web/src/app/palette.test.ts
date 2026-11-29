import assert from "node:assert/strict";
import { test } from "node:test";
import { addActions, paletteIndex, rankPalette, type PaletteItem } from "./palette.ts";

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
