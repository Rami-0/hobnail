import assert from "node:assert/strict";
import { test } from "node:test";

import type { ContainersView } from "../api/gen/ContainersView.ts";
import { backTarget, ringDash, stripCounts, stripLabel } from "./sidebar.ts";

const view = (dots: ("ok" | "warn" | "bad" | "off")[]) => ({ groups: [{ containers: dots.map((dot) => ({ dot })) }] }) as unknown as ContainersView;

test("the containers strip is an aggregate, whatever the number of containers", () => {
  assert.deepEqual(stripCounts(null), { ok: 0, warn: 0, bad: 0, off: 0 });
  const many = view([...Array<"ok">(150).fill("ok"), "bad", "warn", "off", "off"]);
  assert.deepEqual(stripCounts(many), { ok: 150, warn: 1, bad: 1, off: 2 });
  assert.equal(stripLabel(stripCounts(many)), "150 running, 1 starting or restarting, 1 with a problem, 2 stopped");
  assert.equal(stripLabel({ ok: 3, warn: 0, bad: 0, off: 0 }), "3 running");
});

test("a ring's empty part follows the percentage, clamped", () => {
  const full = ringDash(10, 100);
  assert.equal(full.offset, 0);
  assert.equal(ringDash(10, 0).offset, ringDash(10, 0).length);
  assert.equal(ringDash(10, null).offset, ringDash(10, null).length);
  assert.equal(ringDash(10, 150).offset, 0);
  assert.equal(ringDash(10, 50).offset, Math.round(Math.PI * 10 * 100) / 100);
});

test("Settings' back row returns to the page Settings was opened from", () => {
  assert.equal(backTarget(null, "/app"), "/app");
  assert.equal(backTarget("/app/containers?stack=web", "/app"), "/app/containers?stack=web");
  assert.equal(backTarget("/app/settings/boards", "/app/boards/x"), "/app/boards/x");
  assert.equal(backTarget("/app/settings", "/app"), "/app");
});
