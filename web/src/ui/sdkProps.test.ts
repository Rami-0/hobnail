import assert from "node:assert/strict";
import { test } from "node:test";

import { registerSdkProperties, SDK_PROPERTIES, type PropertyDefinition } from "./sdkProps.ts";

test("the SDK's properties are registered once, at boot, with its definitions (R-03)", () => {
  const seen = new Map<string, PropertyDefinition>();
  const css = {
    registerProperty(d: PropertyDefinition) {
      if (seen.has(d.name)) throw new Error("InvalidModificationError");
      seen.set(d.name, d);
    },
  };
  assert.equal(registerSdkProperties(css), 6);
  assert.deepEqual([...seen.keys()], ["--available-height", "--available-width", "--drawer-progress", "--drawer-dim", "--drawer-expand", "--drawer-stack"]);
  assert.deepEqual(seen.get("--available-width"), { name: "--available-width", syntax: "*", inherits: false });
  assert.deepEqual(seen.get("--drawer-stack"), { name: "--drawer-stack", syntax: "<number>", inherits: false, initialValue: "0" });
  // a second call (or the SDK's own) fails quietly
  assert.equal(registerSdkProperties(css), 0);
  assert.equal(registerSdkProperties(undefined), 0);
  assert.equal(registerSdkProperties({}), 0);
  assert.equal(SDK_PROPERTIES.length, 6);
});
