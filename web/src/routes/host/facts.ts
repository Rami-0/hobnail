// The Host page's facts (GET /api/v1/host `groups`) reshaped for its tabs:
// "sda read", "sda write" … become one record per device, interface, mount
// or sensor. Pure, so Node's test runner loads it (facts.test.ts).
import type { HostValue } from "../../api/gen/HostValue.ts";
import type { HostView } from "../../api/gen/HostView.ts";
import { bytes, pct } from "../../format/index.ts";

/** One value in words, by the unit the server gave it. */
export function format(value: number | null | undefined, unit: string): string {
  if (value === null || value === undefined) return "—";
  if (unit === "pct") return pct(value);
  if (unit === "bytes") return bytes(value);
  if (unit === "rate") return `${bytes(value)}/s`;
  if (unit === "temp") return `${value.toFixed(1)} °C`;
  if (unit === "mbps") return value >= 1000 ? `${value / 1000} Gbit/s` : `${value} Mbit/s`;
  if (unit === "rpm") return `${Math.round(value)} rpm`;
  if (unit === "per_sec") return `${value.toFixed(1)}/s`;
  return String(value);
}

export type Facts = ReadonlyMap<string, HostValue[]>;

export const factsOf = (host: HostView | null | undefined): Facts => new Map(host?.groups.map((g) => [g.name, g.values]));

/** Values whose label is `<name> <suffix>`, by name then suffix; names keep
 * the order they first appear in. Suffixes are matched longest first, so a
 * name may hold spaces ("coretemp Package id 0 high"). */
export function byName(values: readonly HostValue[] | undefined, suffixes: readonly string[]): Map<string, Map<string, HostValue>> {
  const out = new Map<string, Map<string, HostValue>>();
  const sorted = suffixes.toSorted((a, b) => b.length - a.length);
  for (const v of values ?? []) {
    const suffix = sorted.find((s) => v.label.endsWith(` ${s}`));
    if (!suffix) continue;
    const name = v.label.slice(0, -suffix.length - 1);
    if (!out.has(name)) out.set(name, new Map());
    out.get(name)?.set(suffix, v);
  }
  return out;
}

const num = (v: HostValue | undefined): number | null => v?.value ?? null;

export interface DiskFacts { name: string; capacity: number | null; read: number | null; write: number | null; busy: number | null; iops: number | null }
export function disks(facts: Facts): DiskFacts[] {
  return [...byName(facts.get("Disks"), ["capacity", "read", "write", "busy", "I/O operations"])].map(([name, m]) => ({
    name, capacity: num(m.get("capacity")), read: num(m.get("read")), write: num(m.get("write")), busy: num(m.get("busy")), iops: num(m.get("I/O operations")),
  }));
}

export interface MountFacts { mount: string; used: number | null; avail: number | null }
export function mounts(facts: Facts): MountFacts[] {
  return [...byName(facts.get("Mounts"), ["used", "available"])].map(([mount, m]) => ({ mount, used: num(m.get("used")), avail: num(m.get("available")) }));
}

export interface NetFacts { name: string; rx: number | null; tx: number | null; speed: number | null; rxTotal: number | null; txTotal: number | null; errors: number | null }
export function nets(facts: Facts): NetFacts[] {
  return [...byName(facts.get("Network"), ["received", "sent", "link speed", "received total", "sent total", "errors / drops"])].map(([name, m]) => ({
    name, rx: num(m.get("received")), tx: num(m.get("sent")), speed: num(m.get("link speed")),
    rxTotal: num(m.get("received total")), txTotal: num(m.get("sent total")), errors: num(m.get("errors / drops")),
  }));
}

export interface SensorFacts { label: string; unit: string; value: number | null; high: number | null; critical: number | null }
/** Sensors: each reading with its limits ("<label> high", "<label> critical"). */
export function sensors(facts: Facts): SensorFacts[] {
  const values = facts.get("Sensors") ?? [];
  const limits = new Map(values.map((v) => [v.label, v.value]));
  return values.filter((v) => !/ (high|critical)$/.test(v.label)).map((v) => ({
    label: v.label, unit: v.unit, value: v.value, high: limits.get(`${v.label} high`) ?? null, critical: limits.get(`${v.label} critical`) ?? null,
  }));
}

/** The hottest temperature reading and its label, or null. */
export function hottest(list: readonly SensorFacts[]): SensorFacts | null {
  let top: SensorFacts | null = null;
  for (const s of list) if (s.unit === "temp" && s.value !== null && (top?.value ?? -Infinity) < s.value) top = s;
  return top;
}

/** Pressure "some" over 10 s per resource, for the overview. */
export function pressure(facts: Facts): { cpu: number | null; memory: number | null; io: number | null } {
  const m = new Map(facts.get("Pressure")?.map((v) => [v.label, v.value]));
  return { cpu: m.get("cpu some 10 s") ?? null, memory: m.get("memory some 10 s") ?? null, io: m.get("io some 10 s") ?? null };
}

/** Tone of a share in percent: the vitals thresholds (amber from 80, red from 90). */
export const tone = (share: number | null | undefined): "" | "warn" | "bad" =>
  share === null || share === undefined ? "" : share >= 90 ? "bad" : share >= 80 ? "warn" : "";

/** The original API counts logical CPUs in cpu_cores. */
export const threads = (n: number): string => `${n} ${n === 1 ? "thread" : "threads"}`;

export function cpuTopology(host: Pick<HostView, "cpu_cores" | "hardware">): string {
  const n = host.hardware?.physical_cores;
  return [n ? `${n} ${n === 1 ? "core" : "cores"}` : null, host.cpu_cores ? threads(host.cpu_cores) : null].filter(Boolean).join(" · ");
}

export function memory(facts: Facts) {
  const m = new Map(facts.get("Memory")?.map((v) => [v.label, v.value]));
  return { total: m.get("Total") ?? 0, used: m.get("Used") ?? 0, available: m.get("Available") };
}
