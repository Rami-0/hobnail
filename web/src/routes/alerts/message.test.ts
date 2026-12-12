import assert from "node:assert/strict";
import { test } from "node:test";
import { alertMessage } from "./message.ts";

test("alert log omits only an identical appended restart count", () => {
  assert.equal(alertMessage("loop: restarting (15 restarts in 10m) (15)"), "loop: restarting (15 restarts in 10m)");
  for (const text of ["loop: restarting (15 restarts in 10m) (16)", "usage: above threshold (15)", "loop: stopped", ""]) {
    assert.equal(alertMessage(text), text);
  }
});
