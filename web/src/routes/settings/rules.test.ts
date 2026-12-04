import assert from "node:assert/strict";
import { test } from "node:test";
import { settleChoices } from "./forms.ts";
import { compareChoices, ruleDelivery, ruleErrors, ruleForm, ruleRequest, ruleSummary } from "./rules.ts";

test("a saved threshold becomes one comparison and a limit, and back", () => {
  const saved = { name: "disk-full", type: "host", metric: "disk", above: 90 };
  const form = ruleForm(saved);
  assert.deepEqual([form.compare, form.limit], ["above", 90]);
  // Flipping the comparison removes the old key and writes the new one.
  assert.deepEqual(ruleRequest({ compare: "below" }, { ...form, compare: "below", limit: "90" }, [], form),
    { name: "disk-full", type: "host", above: null, below: 90 });
  // A new rule sends its one threshold and never the form's own keys.
  assert.deepEqual(ruleRequest({ name: "hot", type: "host", metric: "temp", compare: "above", limit: "80" },
    { name: "hot", type: "host", metric: "temp", compare: "above", limit: "80" }, ["url"]),
    { name: "hot", type: "host", metric: "temp", above: 80 });
});

test("the row's on/off switch sends nothing but the switch", () => {
  const form = ruleForm({ name: "w", type: "widget", widget: "queue", field: "depth", equals: "5" });
  assert.deepEqual(ruleRequest({ enabled: false }, form, []), { name: "w", type: "widget", enabled: false });
});

test("a widget value keeps its type; a host limit is a number", () => {
  const input = { name: "w", type: "widget", widget: "queue", field: "state", compare: "equals", limit: "down" };
  assert.equal(ruleRequest(input, input, []).equals, "down");
  assert.equal(ruleRequest({ ...input, limit: "5" }, { ...input, limit: "5" }, []).equals, 5);
  assert.equal(ruleRequest({ ...input, limit: "true" }, { ...input, limit: "true" }, []).equals, true);
});

test("changing the kind clears what the old kind set", () => {
  const original = ruleForm({ name: "r", type: "host", metric: "disk", disk: "/data", above: 90 });
  const input = { name: "r", type: "container", on: ["stopped"], compare: null, limit: null };
  assert.deepEqual(ruleRequest({ type: "container", on: ["stopped"] }, input, ["metric", "disk", "compare", "limit", "url"], original),
    { name: "r", type: "container", on: ["stopped"], metric: null, disk: null, above: null });
});

test("the form says what is missing before the server has to", () => {
  assert.deepEqual(ruleErrors({ type: "host", compare: "above", limit: null }), { limit: "Enter a value." });
  assert.deepEqual(ruleErrors({ type: "host", compare: "above", limit: "lots" }), { limit: "Enter a number." });
  assert.deepEqual(ruleErrors({ type: "widget", compare: "equals", limit: "down" }), {});
  assert.deepEqual(ruleErrors({ type: "host", compare: "equals", limit: "5" }), { compare: "Pick a comparison." });
  assert.deepEqual(ruleErrors({ type: "container", on: null }), { on: "Pick at least one." });
  assert.ok(ruleErrors({ type: "log_match", pattern: "x", containers: null, stack: null }).containers);
  assert.deepEqual(ruleErrors({ type: "http", url: "https://x" }), {});
});

test("a comparison a kind does not offer moves to one it does", () => {
  const fields = [
    { key: "type", options: ["host", "widget"] },
    { key: "compare", default: "above", options: (values: Record<string, unknown>) => compareChoices(values.type) },
    { key: "channels", format: "choices", options: ["slack"] },
  ];
  assert.equal(settleChoices(fields, { type: "host", compare: "equals", channels: "gone" }).compare, "above");
  const kept = { type: "widget", compare: "equals", channels: "gone" };
  assert.equal(settleChoices(fields, kept), kept);
});

test("a rule reads as a sentence", () => {
  assert.equal(ruleSummary({ type: "host", metric: "disk", above: 90 }), "When disk usage goes above 90%");
  assert.equal(ruleSummary({ type: "host", metric: "disk", disk: "/data", above: 90, for: "5m" }), "When disk usage on /data goes above 90% for 5m");
  assert.equal(ruleSummary({ type: "host", metric: "temp", above: 80 }), "When the temperature goes above 80°C");
  assert.equal(ruleSummary({ type: "host", metric: "memory", below: 5 }), "When memory use drops below 5%");
  assert.equal(ruleSummary({ type: "container" }), "When any container stops, turns unhealthy or keeps restarting");
  assert.equal(ruleSummary({ type: "container", containers: ["web-*", "db"], on: ["exit_nonzero"], for: 30 }),
    "When a container matching web-*, db exits with an error for 30s");
  assert.equal(ruleSummary({ type: "http", url: "https://example.com/health" }), "When example.com/health stops answering as expected");
  assert.equal(ruleSummary({ type: "log_match", pattern: "panic", stack: "shop" }), "When the shop stack logs “panic”");
  assert.equal(ruleSummary({ type: "log_match", pattern: "panic", containers: ["api"] }), "When a container matching api logs “panic”");
  assert.equal(ruleSummary({ type: "widget", widget: "queue", field: "depth", above: 100 }), "When queue › depth goes above 100");
  assert.equal(ruleSummary({ type: "widget", widget: "queue", field: "state", not_equals: "ok" }), "When queue › state is not ok");
});

test("a rule says where it is sent", () => {
  assert.equal(ruleDelivery({ channels: ["slack", "mail"] }), "Sent to slack, mail");
  assert.equal(ruleDelivery({ channels: [] }), "Shown on this page only");
  assert.equal(ruleDelivery({}), "Shown on this page only");
});
