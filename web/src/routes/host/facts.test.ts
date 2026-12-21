import assert from "node:assert/strict";
import { test } from "node:test";
import { byName, cpuTopology, disks, factsOf, hottest, memory, nets, sensors, tone } from "./facts.ts";
import { healthVerdict, noBattery, statusWord, timeLeft } from "./battery.ts";
import type { HostView } from "../../api/gen/HostView.ts";

const host = {
  groups: [
    { name: "Disks", values: [
      { label: "nvme0n1 capacity", unit: "bytes", value: 512e9 },
      { label: "nvme0n1 read", unit: "rate", value: 1000 },
      { label: "nvme0n1 I/O operations", unit: "per_sec", value: 3 },
    ] },
    { name: "Network", values: [
      { label: "eth0 received", unit: "rate", value: 10 },
      { label: "eth0 received total", unit: "bytes", value: 99 },
      { label: "eth0 link speed", unit: "mbps", value: 1000 },
    ] },
    { name: "Sensors", values: [
      { label: "coretemp Package id 0", unit: "temp", value: 61 },
      { label: "coretemp Package id 0 high", unit: "temp", value: 84 },
      { label: "coretemp Package id 0 critical", unit: "temp", value: 100 },
      { label: "nvme Composite", unit: "temp", value: 40 },
      { label: "thinkpad fan1", unit: "rpm", value: 2000 },
    ] },
  ],
} as unknown as HostView;

test("facts group by device, the longest suffix first", () => {
  const f = factsOf(host);
  assert.deepEqual(disks(f), [{ name: "nvme0n1", capacity: 512e9, read: 1000, write: null, busy: null, iops: 3 }]);
  const [eth] = nets(f);
  assert.equal(eth?.rx, 10);
  assert.equal(eth?.rxTotal, 99);
  assert.equal(eth?.speed, 1000);
  assert.equal(byName([{ label: "a b received total", unit: "bytes", value: 1 }], ["received", "received total"]).get("a b")?.has("received total"), true);
});

test("sensors carry their limits and the hottest is found", () => {
  const s = sensors(factsOf(host));
  assert.equal(s.length, 3);
  assert.deepEqual(s[0], { label: "coretemp Package id 0", unit: "temp", value: 61, high: 84, critical: 100 });
  assert.equal(hottest(s)?.label, "coretemp Package id 0");
  assert.equal(hottest([]), null);
});

test("tones follow the vitals thresholds", () => {
  assert.equal(tone(79.9), "");
  assert.equal(tone(80), "warn");
  assert.equal(tone(90), "bad");
  assert.equal(tone(null), "");
});

test("battery words", () => {
  assert.deepEqual(healthVerdict(85), { tone: "good", word: "Good" });
  assert.deepEqual(healthVerdict(52.7), { tone: "bad", word: "Replace soon" });
  assert.equal(healthVerdict(70)?.tone, "warn");
  assert.equal(healthVerdict(null), null);
  assert.equal(statusWord({ status: "Not charging" }, true), "Plugged in, not charging");
  assert.equal(statusWord({ status: "Discharging" }, false), "On battery");
  assert.equal(timeLeft({ status: "Charging", time_left_secs: null }), null);
  assert.match(timeLeft({ status: "Discharging", time_left_secs: 7800 }) ?? "", /left$/);
  assert.equal(noBattery({ ac_online: null, batteries: [] }), "No battery found");
  assert.equal(noBattery({ ac_online: true, batteries: [] }), "No battery, on mains power");
});

test("only counts physical cores when the topology is available", () => {
  const hardware = { system_model: null, cpu_model: null, physical_cores: 2, graphics: [], drives: [] };
  assert.equal(cpuTopology({ cpu_cores: 4, hardware }), "2 cores · 4 threads");
  assert.equal(cpuTopology({ cpu_cores: 1, hardware: { ...hardware, physical_cores: 1 } }), "1 core · 1 thread");
  assert.equal(cpuTopology({ cpu_cores: 8, hardware: { ...hardware, physical_cores: null } }), "8 threads");
});

test("memory specs distinguish zero available from a missing reading", () => {
  assert.equal(memory(new Map()).available, undefined);
  assert.deepEqual(memory(new Map([["Memory", [
    { label: "Total", value: 100, unit: "bytes" },
    { label: "Used", value: 100, unit: "bytes" },
    { label: "Available", value: 0, unit: "bytes" },
  ]]])), { total: 100, used: 100, available: 0 });
});
