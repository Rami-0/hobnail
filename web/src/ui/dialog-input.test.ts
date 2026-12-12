import assert from "node:assert/strict";
import { test } from "node:test";
import { inputChanged } from "./dialog-input.ts";

test("dialog guards changed text, including credentials, until reverted", () => {
  const field = { value: "original", isConnected: true };
  const inputs = new Map([[field, field.value]]);
  assert.equal(inputChanged(inputs), false);
  field.value = "edited";
  assert.equal(inputChanged(inputs), true);
  field.value = "original";
  assert.equal(inputChanged(inputs), false);
  field.value = "edited";
  field.isConnected = false;
  assert.equal(inputChanged(inputs), false);
});

test("dialog guards checkbox changes and leaves empty dialogs alone", () => {
  const field = { value: "on", type: "checkbox", checked: false, isConnected: true };
  const inputs = new Map([[field, "false"]]);
  assert.equal(inputChanged(inputs), false);
  field.checked = true;
  assert.equal(inputChanged(inputs), true);
  field.checked = false;
  assert.equal(inputChanged(inputs), false);
  assert.equal(inputChanged(new Map()), false);
});
