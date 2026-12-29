import assert from "node:assert/strict";
import { test } from "node:test";
import type { Field } from "../api/gen/Field.ts";
import { connectionValues, initial, savedValues, schemaValues, secretHint, visibleFields } from "./schema.ts";

const field = (id: string, kind: Field["kind"], options: Partial<Field> = {}): Field => ({
  id, kind, label: id, required: false, max_length: null, min: null, max: null, choices: [], default: null, help: "", ...options,
});

test("conditional fields follow the chosen value, or the default before a choice", () => {
  const schema = [
    field("version", "select", { choices: ["v6", "v5"], default: "v6" }),
    field("password", "secret", { when: { field: "version", equals: "v6" } }),
    field("api_token", "secret", { when: { field: "version", equals: "v5" } }),
    field("base_url", "url"),
  ];
  const ids = (values: Record<string, unknown>) => visibleFields(schema, values).map((f) => f.id);
  assert.deepEqual(ids({}), ["version", "password", "base_url"]);
  assert.deepEqual(ids({ version: "v5" }), ["version", "api_token", "base_url"]);
});

test("validates URL, credential, interval and list beside their fields", () => {
  const schema = [
    field("url", "url", { required: true }), field("token", "secret"),
    field("refresh", "number", { min: 15, max: 3600, default: "60" }), field("paths", "list", { max_length: 6 }),
  ];
  assert.deepEqual(initial(schema), { refresh: "60" });
  assert.deepEqual(Object.keys(schemaValues(schema, {
    url: "https://user@fixture.test", token: "not a\ntoken", refresh: "1", paths: "too long",
  }).errors), ["url", "token", "refresh", "paths"]);
  assert.deepEqual(schemaValues(schema, {
    url: "https://fixture.test/status", token: "", refresh: "60", paths: "a\n\nb.c",
  }), { values: { url: "https://fixture.test/status", refresh: 60, paths: ["a", "b.c"] }, errors: {} });
});

test("saved credentials are status only and clear and origin mismatch are distinct states", () => {
  const bound = "https://fixture.test";
  assert.match(secretHint(bound, `${bound}/new-path`), /^Saved for /);
  assert.match(secretHint(bound, "https://other.test"), /^Origin changed/);
  assert.match(secretHint(bound, "https://other.test", true), /will be cleared/);
  assert.equal(secretHint(null, bound), "");
  assert.deepEqual(initial([field("token", "secret")]), {});
  assert.deepEqual(schemaValues([field("token", "secret")], { token: "replacement" }).values, { token: "replacement" });
});

test("connection schema keeps, replaces and clears each credential independently", () => {
  const schema = [field("base_url", "url"), field("enabled", "bool"), field("password", "secret"),
    field("token", "secret"), field("required", "secret", { required: true }), field("version", "text")];
  const base_url = "https://fixture.test";
  const bound = { password: base_url, token: base_url, required: base_url };
  const values = { base_url, enabled: true, version: "v6", password: "fixture password", token: "" };
  assert.deepEqual(connectionValues(schema, values, bound, { token: true }), {
    base_url, enabled: true, options: { version: "v6" },
    credentials: { password: "fixture password", token: null }, errors: {},
  });
  assert.deepEqual(Object.keys(connectionValues(schema, { ...values, base_url: "https://other.test" }, bound).errors),
    ["token", "required"]);
});

test("a saved tile takes the default of each option it lacks and keeps what it saved", () => {
  const fields = [field("system", "text"), field("gpu", "bool", { default: "true" }), field("load", "bool", { default: "true" }),
    field("zones", "list", { default: '["local"]' })];
  const saved = { load: false };
  // No entry for `system`: without a default it stays empty.
  assert.deepEqual(savedValues(fields, saved), { gpu: true, load: false, zones: ["local"] });
  assert.deepEqual(saved, { load: false });
});

test("an option a saved tile has but its widget no longer declares is not sent back", () => {
  const fields = [field("system", "text"), field("gpu", "bool", { default: "true" })];
  const values = savedValues(fields, { system: "mini", view: "Other" });
  assert.deepEqual(schemaValues(fields, values), { values: { system: "mini", gpu: true }, errors: {} });
});
