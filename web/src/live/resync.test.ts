import assert from "node:assert/strict";
import { test } from "node:test";

import { FIRST_FETCH_MAX_MS, RESYNC_MAX_MS, RESYNC_MIN_MS } from "./backoff.ts";
import { Resync, retryUntil } from "./resync.ts";

function clock() {
  let now = 100000;
  let id = 0;
  const timers = new Map<number, { fn: () => void; at: number }>();
  const deps = {
    setTimeout: (fn: () => void, ms: number) => {
      timers.set(++id, { fn, at: now + ms });
      return id;
    },
    clearTimeout: (t: unknown) => {
      timers.delete(t as number);
    },
    now: () => now,
  };
  /** Move the clock on, running the timers that come due. */
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers].filter(([, t]) => t.at <= end).toSorted((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].fn();
    }
    now = end;
  };
  return { deps, timers, advance, now: () => now };
}

test("resync: the first reopen refetches at once", () => {
  const c = clock();
  const runs: number[] = [];
  const r = new Resync(c.deps, () => runs.push(c.now()));
  r.request();
  assert.deepEqual(runs, [100000]);
  assert.equal(r.pending(), false);
});

test("resync: reopens close together are one refetch, and a flapping stream backs off", () => {
  const c = clock();
  const runs: number[] = [];
  const r = new Resync(c.deps, () => runs.push(c.now()));
  r.request(); // at 0 s: at once
  c.advance(500);
  r.request(); // 0.5 s later: waits, gap doubled to 4 s
  r.request();
  r.request();
  assert.equal(runs.length, 1, "coalesced while one waits");
  assert.equal(r.pending(), true);
  c.advance(3500);
  assert.deepEqual(runs.map((t) => t - 100000), [0, 4000]);
  // It keeps flapping: each refetch waits twice as long, up to the cap.
  const gaps: number[] = [];
  for (let i = 0; i < 6; i++) {
    const before: number = runs.length;
    c.advance(100);
    r.request();
    while (runs.length === before) c.advance(100);
    gaps.push((runs[runs.length - 1] ?? 0) - (runs[runs.length - 2] ?? 0));
  }
  assert.deepEqual(gaps, [8000, 16000, RESYNC_MAX_MS, RESYNC_MAX_MS, RESYNC_MAX_MS, RESYNC_MAX_MS]);
});

test("resync: a quiet spell resets the wait", () => {
  const c = clock();
  const runs: number[] = [];
  const r = new Resync(c.deps, () => runs.push(c.now()));
  r.request();
  c.advance(100);
  r.request();
  c.advance(RESYNC_MIN_MS * 2);
  assert.equal(runs.length, 2);
  c.advance(RESYNC_MAX_MS * 2); // quiet
  r.request();
  assert.equal(runs.length, 3, "at once again");
  c.advance(100);
  r.request();
  c.advance(RESYNC_MIN_MS * 2 - 100 - 1);
  assert.equal(runs.length, 3);
  c.advance(1);
  assert.equal(runs.length, 4, "the short wait again");
});

test("retryUntil: tries again with back-off until settled, then stops", async () => {
  const c = clock();
  const answers = [false, false, false, false, false, false, false, true];
  const tries: number[] = [];
  const load = () => {
    tries.push(c.now());
    return Promise.resolve(answers.shift() ?? true);
  };
  retryUntil(load, c.deps);
  for (let i = 0; i < 12; i++) {
    await Promise.resolve();
    await Promise.resolve();
    const next = [...c.timers.values()][0];
    if (!next) break;
    c.advance(next.at - c.now());
  }
  const waits = tries.slice(1).map((t, i) => t - (tries[i] ?? 0));
  assert.deepEqual(waits, [1000, 2000, 4000, 8000, 16000, FIRST_FETCH_MAX_MS, FIRST_FETCH_MAX_MS]);
  assert.equal(c.timers.size, 0, "settled: no further try");
});

test("retryUntil: a first answer means one fetch", async () => {
  const c = clock();
  let n = 0;
  retryUntil(() => Promise.resolve(++n > 0), c.deps);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(n, 1);
  assert.equal(c.timers.size, 0);
  assert.ok(RESYNC_MIN_MS < RESYNC_MAX_MS);
});
