import assert from "node:assert/strict";
import { test } from "node:test";
import { skeletonShape } from "./loading.ts";

test("loading follows a widget's data shape", () => {
  for (const [view, shape] of [["host", "cells"], ["memory", "map"], ["history", "chart"], ["pulse", "ribbon"], ["logs", "log"], ["stacks", "rows"]] as const) assert.equal(skeletonShape(view), shape);
});
