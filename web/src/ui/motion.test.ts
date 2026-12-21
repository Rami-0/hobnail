import assert from "node:assert/strict";
import { test } from "node:test";

import { entryFor, exitFrames, exitMs, flipFrom, isMotion, motionScale, readMotion, scaled, springFor, writeMotion, MOTION_KEY } from "./motion.ts";

const store = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

test("the setting is read and written per browser, Lively by default", () => {
  assert.equal(readMotion(null), "lively");
  assert.equal(readMotion(store()), "lively");
  assert.equal(readMotion(store({ [MOTION_KEY]: "nonsense" })), "lively");
  const s = store();
  writeMotion(s, "calm");
  assert.equal(s.m.get(MOTION_KEY), "calm");
  assert.equal(readMotion(s), "calm");
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  assert.equal(readMotion(broken), "lively");
  writeMotion(broken, "off"); // blocked storage is not an error
  assert.ok(isMotion("off") && !isMotion("fast"));
});

test("reduced motion always wins; Calm is shorter and does not overshoot", () => {
  assert.equal(motionScale("lively", false), 1);
  assert.equal(motionScale("calm", false), 0.65);
  assert.equal(motionScale("off", false), 0);
  for (const m of ["lively", "calm", "off"] as const) assert.equal(motionScale(m, true), 0);
  assert.equal(scaled(480, "calm", false), 312);
  assert.equal(scaled(480, "lively", true), 0);
  assert.equal(springFor("calm"), "cubic-bezier(.22,1,.36,1)");
  assert.notEqual(springFor("lively"), springFor("calm"));
});

test("drawers and phone sheets slide back off the same edge without fading", () => {
  for (const [kind, transform] of [["drawer", "translateX(104%) scale(.96)"], ["sheet", "translateY(100%)"]] as const) {
    const e = entryFor(kind);
    assert.deepEqual(e.frames, [{ transform }, { transform: "none" }]);
    assert.deepEqual(exitFrames(e, kind), [{ transform: "none" }, { transform }]);
    assert.ok(exitMs(e) < e.ms && exitMs(e) >= 160);
  }
});

test("the backdrop fades out without changing its entry", () => {
  const e = entryFor("backdrop");
  assert.deepEqual(exitFrames(e, "backdrop"), [{ opacity: 1 }, { opacity: 0 }]);
  assert.equal(e.frames[0]?.opacity, 0);
});

test("FLIP: offsets from the old box to the new, none for a still element", () => {
  assert.deepEqual(flipFrom({ left: 10, top: 20, width: 100, height: 50 }, { left: 30, top: 20, width: 200, height: 50 }), { dx: -20, dy: 0, sx: 0.5, sy: 1 });
  assert.equal(flipFrom({ left: 10, top: 20, width: 100, height: 50 }, { left: 10.2, top: 20.3, width: 100, height: 50 }), null);
});
