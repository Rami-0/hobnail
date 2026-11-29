import assert from "node:assert/strict";
import { test } from "node:test";
import { steady, treemap } from "./treemap.ts";

test("the treemap fills the area and folds small tiles", () => {
  const { boxes, shown } = treemap([95, 2, 1, 1, 1], 360, 180, [58, 24]);
  assert.equal(boxes.length, shown + 1);
  assert.ok(shown < 5);
  assert.ok(Math.abs(boxes.reduce((a, box) => a + box[2] * box[3], 0) - 64800) < 0.001);
  assert.deepEqual(treemap([], 360, 180, [58, 24]), { boxes: [], shown: 0, others: false });
  // Many similar containers: the biggest still show beside a large "others".
  const many = Array.from({ length: 120 }, (_, i) => 2000 - i * 10);
  const map = treemap(many, 720, 330, [72, 40]);
  assert.ok(map.shown >= 6 && !map.others && map.boxes.length === map.shown, "most of the memory in small ones: the biggest fill the map, the rest are words");
});

test("the layout holds while shares drift a little, and moves when they change", () => {
  const a = steady(null, ["x", "y"], [600, 400]);
  assert.equal(steady(a, ["x", "y"], [610, 395]), a);
  assert.equal(steady(a, ["y", "x"], [405, 598]), a);
  assert.notEqual(steady(a, ["y", "x"], [700, 300]), a);
  assert.notEqual(steady(a, ["x", "y", "z"], [600, 400, 10]), a);
});
