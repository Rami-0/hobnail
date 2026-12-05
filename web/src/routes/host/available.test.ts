import assert from "node:assert/strict";
import { test } from "node:test";
import { hostStatsUnavailable } from "./available.ts";

test("host stats are unavailable only with no cores and no CPU reading", () => {
  assert.equal(hostStatsUnavailable({ cpu_cores: 0, cpu_pct: null }), true);
  // The first sample has cores but no rate yet: still a real host.
  assert.equal(hostStatsUnavailable({ cpu_cores: 8, cpu_pct: null }), false);
  assert.equal(hostStatsUnavailable({ cpu_cores: 8, cpu_pct: 12.5 }), false);
  assert.equal(hostStatsUnavailable({ cpu_cores: 0, cpu_pct: 3 }), false);
});
