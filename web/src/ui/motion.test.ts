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

test("a layer leaves the way it came: the entry reversed, ending transparent", () => {
  const e = entryFor("dialog");
  assert.deepEqual(e.frames, [{ opacity: 0, transform: "translateY(18px) scale(.94)" }, { opacity: 1, transform: "none" }]);
  assert.deepEqual(exitFrames(e, "dialog"), [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(18px) scale(.94)" }]);
  // reversing does not change the entry itself
  assert.equal(e.frames[0]?.opacity, 0);
  // a sheet slides off the edge rather than fading
  const sheet = entryFor("sheet");
  assert.deepEqual(exitFrames(sheet, "sheet"), [{ transform: "none" }, { transform: "translateY(100%)" }]);
  assert.ok(exitMs(e) < e.ms && exitMs(e) >= 160);
});

test("a dialog grows out of the control that opened it and goes back into it", () => {
  const to = { left: 400, top: 200, width: 400, height: 300 }; // centre 600,350
  const from = { left: 90, top: 40, width: 20, height: 20 }; // centre 100,50
  const e = entryFor("dialog", to, from);
  assert.equal(e.frames[0]?.transform, "translate(-275.0px,-165.0px) scale(.4)");
  assert.equal(exitFrames(e, "dialog").at(-1)?.transform, "translate(-275.0px,-165.0px) scale(.4)");
  // no control (opened by a key or by the page): it rises in place
  assert.equal(entryFor("dialog", to, null).frames[0]?.transform, "translateY(18px) scale(.94)");
  assert.equal(entryFor("dialog", to, { left: 0, top: 0, width: 0, height: 0 }).frames[0]?.transform, "translateY(18px) scale(.94)");
});

test("an expanded tile grows out of the tile and shrinks back into it", () => {
  const to = { left: 250, top: 150, width: 940, height: 600 }; // centre 720,450
  const from = { left: 100, top: 100, width: 470, height: 200 }; // centre 335,200
  const e = entryFor("focus", to, from);
  assert.equal(e.frames[0]?.transform, "translate(-385.0px,-250.0px) scale(0.500,0.333)");
  assert.equal(exitFrames(e, "focus").at(-1)?.opacity, 0);
  // side sheets and the tray slide off their edge without fading
  assert.equal(exitFrames(entryFor("peek"), "peek").at(-1)?.opacity, undefined);
  assert.equal(exitFrames(entryFor("tray"), "tray").at(-1)?.transform, "translateY(108%)");
});

test("FLIP: offsets from the old box to the new, none for a still element", () => {
  assert.deepEqual(flipFrom({ left: 10, top: 20, width: 100, height: 50 }, { left: 30, top: 20, width: 200, height: 50 }), { dx: -20, dy: 0, sx: 0.5, sy: 1 });
  assert.equal(flipFrom({ left: 10, top: 20, width: 100, height: 50 }, { left: 10.2, top: 20.3, width: 100, height: 50 }), null);
});
