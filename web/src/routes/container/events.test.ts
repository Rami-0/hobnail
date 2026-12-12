import assert from "node:assert/strict";
import { test } from "node:test";
import { eventLabel } from "./events.ts";

test("administration events describe their action in the timeline", () => {
  assert.equal(eventLabel("auth.logout"), "signed out");
  assert.equal(eventLabel("auth.role_changed"), "account role changed");
  assert.equal(eventLabel("auth.invite_accepted"), "invitation accepted");
  assert.equal(eventLabel("auth.integration_credentials_changed"), "integration credentials changed");
  assert.equal(eventLabel("auth.channel_changed"), "notification channel changed");
});
