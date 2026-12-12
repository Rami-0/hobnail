import assert from "node:assert/strict";
import { test } from "node:test";
import { administrationDetail } from "./security.ts";

test("administration targets and older authentication details remain readable", () => {
  assert.equal(administrationDetail('{"target":"account 2 (guest)"}'), "Target: account 2 (guest)");
  assert.equal(administrationDetail("changed in the app"), "changed in the app");
  assert.equal(administrationDetail(""), "");
  assert.equal(administrationDetail("null"), "null");
});
