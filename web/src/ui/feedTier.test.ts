import assert from "node:assert/strict";
import { test } from "node:test";
import { age, cards, feedTier, fitted, heroIndex, keyMove, rowLook, showImages } from "./feedTier.ts";

test("the tier follows the body's own size across the boundaries", () => {
  const table: [number, number, string][] = [
    [150, 90, "xs"], [219, 300, "xs"], [300, 129, "xs"], // 2×2, a narrow rail, a short strip
    [220, 130, "s"], [250, 170, "s"], [299, 400, "s"], [479, 199, "s"], // 3×3
    [300, 200, "m"], [340, 250, "m"], [479, 379, "m"], // 4×4
    [480, 200, "l"], [530, 250, "l"], [679, 379, "l"], // 6×4
    [300, 380, "tall"], [340, 410, "tall"], [679, 600, "tall"], // 4×6
    [680, 130, "wide"], [720, 250, "wide"], [1200, 600, "wide"], // 8×4 and up
  ];
  for (const [w, h, tier] of table) assert.equal(feedTier(w, h), tier, `${w}×${h}`);
  // Unmeasured, or a phone column that grows with its content: by width.
  assert.equal(feedTier(0, 0), "m");
  assert.equal(feedTier(360, 0), "m");
  assert.equal(feedTier(250, 0), "s");
  assert.equal(feedTier(600, 0), "l");
});

const entries = (n: number, of: number) => Array.from({ length: of }, (_, i) => ({ image: i < n ? `id${i}` : null }));

test("thumbnails only when at most half the entries lack one", () => {
  assert.equal(showImages(entries(0, 4)), false);
  assert.equal(showImages(entries(1, 4)), false, "three of four have none: none for all");
  assert.equal(showImages(entries(2, 4)), true);
  assert.equal(showImages(entries(3, 5)), true);
  assert.equal(showImages([]), false);
  assert.equal(cards("wide", true, 300), true);
  assert.equal(cards("wide", true, 200), false, "a short wide tile keeps rows");
  assert.equal(cards("wide", false, 600), false, "a text feed never gets empty cards");
});

test("a row without an image takes the no-image layout of its tier", () => {
  const withImage = { image: "a", summary: "s" }, without = { image: null, summary: "s" };
  assert.deepEqual(rowLook("m", true, withImage), { thumb: "square", summary: "toggle", meta: "source" });
  assert.deepEqual(rowLook("m", true, without), { thumb: "none", summary: "toggle", meta: "source" });
  assert.equal(rowLook("l", true, withImage).thumb, "wide");
  assert.equal(rowLook("l", false, withImage).thumb, "none", "images off for the feed: no slot");
  assert.equal(rowLook("s", true, withImage).thumb, "none", "small rows have no images");
  assert.equal(rowLook("l", true, withImage).summary, "shown");
  assert.equal(rowLook("tall", false, withImage).summary, "shown", "a tall text feed opens summaries");
  assert.equal(rowLook("tall", true, withImage).summary, "toggle");
  assert.equal(rowLook("s", false, { image: null, summary: null }).summary, "none");
  assert.equal(rowLook("xs", false, withImage).meta, "time");
});

test("the lead story is an entry with an image, near the top", () => {
  const items = [{ image: null }, { image: "b" }, { image: "c" }];
  assert.equal(heroIndex("tall", true, items), 1);
  assert.equal(heroIndex("tall", false, items), -1);
  assert.equal(heroIndex("m", true, items), -1);
  assert.equal(heroIndex("tall", true, [{ image: null }, { image: null }, { image: null }, { image: "d" }]), -1);
});

test("whole rows fit by their measured bottoms", () => {
  assert.equal(fitted([40, 80, 120], 120, 22), 3, "all fit: no foot");
  assert.equal(fitted([40, 80, 120, 160], 120, 22), 2, "a foot takes its room");
  assert.equal(fitted([60, 60, 120, 120], 110, 22), 2, "two columns share a line");
  assert.equal(fitted([50, 130], 120.4, 22), 1, "rows of different heights");
  assert.equal(fitted([], 100, 22), 0);
  assert.equal(fitted([30], 10, 22), 0);
});

test("the keyboard moves through the list and stays in it", () => {
  assert.deepEqual(keyMove("ArrowDown", 0, 3), { focus: 1 });
  assert.deepEqual(keyMove("ArrowDown", 2, 3), { focus: 2 });
  assert.deepEqual(keyMove("ArrowUp", 0, 3), { focus: 0 });
  assert.deepEqual(keyMove("End", 0, 3), { focus: 2 });
  assert.deepEqual(keyMove("Home", 2, 3), { focus: 0 });
  assert.deepEqual(keyMove("ArrowRight", 1, 3), { action: "expand" });
  assert.deepEqual(keyMove("ArrowLeft", 1, 3), { action: "collapse" });
  assert.deepEqual(keyMove("r", 1, 3), { action: "refresh" });
  assert.equal(keyMove("Enter", 1, 3), null, "Enter is the link's own");
  assert.equal(keyMove("x", 1, 3), null);
});

test("ages read at a glance", () => {
  const now = 1_800_000_000;
  assert.equal(age(now - 5, now), "now");
  assert.equal(age(now - 125, now), "2m");
  assert.equal(age(now - 3 * 3600, now), "3h");
  assert.equal(age(now - 2 * 86_400, now), "2d");
  assert.equal(age(now + 60, now), "now", "a future time is now");
  assert.match(age(now - 30 * 86_400, now), /\d/);
});
