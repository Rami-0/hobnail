import assert from "node:assert/strict";
import { test } from "node:test";
import { widgetFreshness } from "./widget-state.ts";

test("a failed fetch never claims the data was just updated", () => {
  assert.deepEqual(widgetFreshness({ status: "error", last_good_at: null, fetched_at: 100 }), { label: "Last attempt", at: 100 });
  assert.deepEqual(widgetFreshness({ status: "stale", last_good_at: 50, fetched_at: 100 }), { label: "Last success", at: 50 });
  assert.deepEqual(widgetFreshness({ status: "ok", last_good_at: null, fetched_at: 100 }), { label: "Updated", at: 100 });
  assert.equal(widgetFreshness({ status: "waiting", last_good_at: null, fetched_at: null }), null);
});
