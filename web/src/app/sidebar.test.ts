import assert from "node:assert/strict";
import { test } from "node:test";

import type { ContainersView } from "../api/gen/ContainersView.ts";
import { bytes } from "./fmt.ts";
import { backTarget, footprintDetail, FOOTPRINT_HOLD_MS, holdFootprint, ringDash, stripCounts, stripLabel } from "./sidebar.ts";

const view = (dots: ("ok" | "warn" | "bad" | "off")[]) => ({ groups: [{ containers: dots.map((dot) => ({ dot })) }] }) as unknown as ContainersView;

test("the containers strip is an aggregate, whatever the number of containers", () => {
  assert.deepEqual(stripCounts(null), { ok: 0, warn: 0, bad: 0, off: 0 });
  const many = view([...Array<"ok">(150).fill("ok"), "bad", "warn", "off", "off"]);
  assert.deepEqual(stripCounts(many), { ok: 150, warn: 1, bad: 1, off: 2 });
  assert.equal(stripLabel(stripCounts(many)), "150 running, 1 starting, paused or restarting, 1 unhealthy, 2 stopped");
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

const MiB = 1024 * 1024;

test("the footprint shows Hobnail's own memory and hides without a reading", () => {
  const first = holdFootprint(null, 4.1 * MiB, 0);
  assert.deepEqual(first, { bytes: 4.1 * MiB, at: 0 });
  assert.equal(bytes(first?.bytes ?? 0), "4.1 MiB");
  assert.equal(holdFootprint(null, null, 0), null);
  assert.equal(holdFootprint(null, undefined, 0), null);
  assert.equal(holdFootprint(first, null, 1000), null, "a lost reading hides it");
  assert.equal(holdFootprint(null, 0, 0), null);
  assert.equal(holdFootprint(null, Number.NaN, 0), null);
});

test("the footprint holds still for small changes, at most a minute", () => {
  const held = { bytes: 4.1 * MiB, at: 0 };
  // Within 0.1 MiB: the same object, so nothing re-renders.
  assert.equal(holdFootprint(held, 4.1 * MiB + 50 * 1024, 2_000), held);
  assert.equal(holdFootprint(held, 4.1 * MiB - 90 * 1024, 30_000), held);
  // A change of 0.1 MiB or more shows at once.
  assert.deepEqual(holdFootprint(held, 4.2 * MiB, 2_000), { bytes: 4.2 * MiB, at: 2_000 });
  assert.deepEqual(holdFootprint(held, 3.9 * MiB, 2_000), { bytes: 3.9 * MiB, at: 2_000 });
  // After a minute the small drift shows too.
  const drift = 4.1 * MiB + 10 * 1024;
  assert.deepEqual(holdFootprint(held, drift, FOOTPRINT_HOLD_MS), { bytes: drift, at: FOOTPRINT_HOLD_MS });
});

test("Settings shows the footprint with its private part", () => {
  assert.equal(footprintDetail(4.1 * MiB, 1.8 * MiB, bytes), "4.1 MiB (1.8 MiB private)");
  assert.equal(footprintDetail(4.1 * MiB, null, bytes), "4.1 MiB");
  assert.equal(footprintDetail(null, 1.8 * MiB, bytes), null);
  assert.equal(footprintDetail(undefined, undefined, bytes), null);
});
