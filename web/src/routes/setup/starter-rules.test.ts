import assert from "node:assert/strict";
import { test } from "node:test";
import { STARTER_RULES, starterRules } from "./starter-rules.ts";

test("starter alerts are opt-in, use sustained thresholds and notify nobody without a channel", () => {
  assert.deepEqual(starterRules([], []), []);
  const rules = starterRules(STARTER_RULES.map(({ name }) => name), []);
  assert.equal(rules.length, 3);
  assert.ok(rules.every((rule) => rule.enabled === true && Array.isArray(rule.channels) && rule.channels.length === 0));
  const container = rules[0];
  assert.ok(container);
  assert.deepEqual(container.on, ["stopped"]);
  assert.equal(container.for, "1m");
  assert.ok(rules.slice(1).every((rule) => rule.above === 90 && rule.for === "5m"));
});

test("retrying or returning to setup never overwrites an existing rule", () => {
  const names = STARTER_RULES.map(({ name }) => name);
  assert.deepEqual(starterRules(names, names), []);
  assert.deepEqual(starterRules([STARTER_RULES[0].name, "unknown"], [STARTER_RULES[1].name]).map((rule) => rule.name), [STARTER_RULES[0].name]);
  assert.equal(starterRules(names, [STARTER_RULES[0].name]).length, 2);
});
