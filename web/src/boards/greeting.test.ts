import assert from "node:assert/strict";
import { test } from "node:test";
import { firstName, greet, slotOf } from "./greeting.ts";

const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 30); // Dec 2026: the 7th is a Monday

test("slots cover the day", () => {
  assert.deepEqual([0, 4, 5, 8, 12, 14, 18, 22, 23].map(slotOf),
    ["small-hours", "small-hours", "early", "morning", "midday", "afternoon", "evening", "night", "night"]);
});

test("first names: capitalised, role accounts unnamed", () => {
  assert.equal(firstName("rami"), "Rami");
  assert.equal(firstName("rami.ragy"), "Rami");
  assert.equal(firstName("rami-admin"), "Rami");
  assert.equal(firstName("admin"), undefined);
  assert.equal(firstName(null), undefined);
});

test("a greeting is stable within a slot and names the viewer", () => {
  const a = greet({ now: at(8, 23), name: "rami" });
  assert.equal(a, greet({ now: new Date(2026, 11, 8, 23, 59), name: "rami" }));
  assert.match(a, /Rami/);
  assert.ok(!/\{|\}/.test(a));
});

test("without a name the line still reads", () => {
  for (let day = 1; day <= 14; day++) for (let hour = 0; hour < 24; hour++) {
    const line = greet({ now: at(day, hour), name: "admin" });
    assert.ok(!/\{|\}|,\s*[,.?!]|\s[,.?!]|^\W/.test(line), `${day} ${hour}: ${line}`);
  }
});

test("crashes since the last visit set the tone", () => {
  assert.match(greet({ now: at(8, 10), name: "rami", crashes: 4 }), /Rami/);
  assert.match(greet({ now: at(8, 10), name: "rami", crashes: 4 }), /crashes|fell over/);
});

test("late at night it can ask about working late", () => {
  const seen = new Set<string>();
  for (let day = 1; day <= 31; day++) seen.add(greet({ now: at(day, 23), name: "rami" }));
  assert.ok([...seen].some((line) => line === "Hey Rami, working late tonight?"), [...seen].join(" | "));
});
