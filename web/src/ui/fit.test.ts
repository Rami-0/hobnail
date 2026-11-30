import assert from "node:assert/strict";
import { test } from "node:test";
import { fitRows } from "./fit.ts";

test("whole rows fit; a '+N more' line takes its room only when rows are left out", () => {
  assert.equal(fitRows(5, 200, 40, 22), 5);
  assert.equal(fitRows(6, 200, 40, 22), 4);
  assert.equal(fitRows(6, 30, 40, 22), 0);
  assert.equal(fitRows(3, 100, 0, 22), 3, "rows not measured yet: all of them");
  assert.equal(fitRows(3, 0, 40, 22), 0, "a box with no room shows none");
  assert.equal(fitRows(4, 119.9, 30, 22), 4, "sub-pixel heights do not drop a row");
});
