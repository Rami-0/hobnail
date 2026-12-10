import assert from "node:assert/strict";
import { test } from "node:test";

import { HELD_MS, holdView, nextBoard, takeView } from "./wall.ts";

test("nextBoard moves on in order and wraps round", () => {
  assert.equal(nextBoard(["a", "b", "c"], "a"), "b");
  assert.equal(nextBoard(["a", "b", "c"], "b"), "c");
  assert.equal(nextBoard(["a", "b", "c"], "c"), "a");
  assert.equal(nextBoard(["a", "b"], "b"), "a");
});

test("nextBoard: one board or none stays put; an unknown board goes to the first", () => {
  assert.equal(nextBoard([], "a"), null);
  assert.equal(nextBoard(["a"], "a"), null);
  assert.equal(nextBoard(["a", "a"], "a"), null, "a repeated id is one board");
  assert.equal(nextBoard(["a", "b"], "gone"), "a");
  assert.equal(nextBoard([], "gone"), null);
});

test("a view read ahead is taken once, and only while fresh", () => {
  holdView("b", { name: "B" }, 1000);
  assert.equal(takeView("a", 1001), null);
  assert.deepEqual(takeView("b", 1500), { name: "B" });
  assert.equal(takeView("b", 1500), null);
  holdView("b", { name: "B" }, 1000);
  assert.equal(takeView("b", 1000 + HELD_MS), null);
  holdView("a", 1, 0);
  holdView("b", 2, 0);
  assert.equal(takeView("a", 1), null, "only the latest is kept");
});
