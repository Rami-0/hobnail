// Hobnail's own board widgets: pure builders from the data the client
// already has (host sample, vitals rings, container list, strips, history,
// overview, log text) to what the views draw. The hooks and markup live in
// HobnailWidget.tsx.
import type { ContainerRow } from "../api/gen/ContainerRow.ts";
import type { DiskSummary } from "../api/gen/DiskSummary.ts";
import type { EventRow } from "../api/gen/EventRow.ts";
import type { GroupRow } from "../api/gen/GroupRow.ts";
import type { Health } from "../api/gen/Health.ts";
import type { HobnailOptions } from "../api/gen/HobnailOptions.ts";
import type { OverviewAttention } from "../api/gen/OverviewAttention.ts";
import type { Strips } from "../api/gen/Strips.ts";
import type { SystemView } from "../api/gen/SystemView.ts";
import { containerHref, logsHref } from "../app/paths.ts";
import { ago, bytes, clockTime, duration, pct } from "../format/index.ts";
import { isProblem } from "../live/problems.ts";
import { eventLabel } from "../routes/container/events.ts";
import { DISK_HREF, totalSize } from "../routes/host/disk.ts";
import type { PipState } from "../ui/trend.ts";

const MAX_SERIES = 48;
const newest = (values: readonly number[]) => values.slice(-MAX_SERIES);
const round = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The Docker disk tile's caption under its figure. */
export function diskCaption(summary: DiskSummary): string {
  const total = bytes(totalSize(summary));
  return summary.reclaimable > 0 ? `of ${total} Docker uses` : `Docker uses ${total}`;
}

/** Bytes per second as "1.2 MiB/s". */
export const rate = (bps: number | null) => bps === null ? "—" : `${bytes(bps)}/s`;

export interface Trends {
  cpu: readonly number[]; mem: readonly number[]; net: readonly number[];
  swap: readonly number[]; load: readonly number[]; temp: readonly number[];
}

/** One cell of the host overview. A value over time carries its `series`
 * (drawn as a Trend on `max`, in `color`); the fullest disk, a share of a
 * fixed total, its `meter` percent. Tier 1 cells stay when the tile is too
 * small for all eight. */
export interface HostTile {
  key: string; label: string; value: string; sub: string; tier: 1 | 2;
  series?: readonly number[]; max?: number; color?: string; meter?: number;
}

/** Host overview: always the same eight cells (so the grid has no gaps), an
 * honest "off" or "no sensor" where the host has none. */
export function hostTiles(system: SystemView, trends: Trends): HostTile[] {
  const memPct = system.mem_total ? (system.mem_used / system.mem_total) * 100 : 0;
  const disk = system.disks.filter((d) => d.total > 0).toSorted((a, b) => b.used / b.total - a.used / a.total)[0];
  const [l1 = 0, l5 = 0, l15 = 0] = system.load;
  const load = newest(trends.load);
  return [
    { key: "cpu", label: "CPU", value: pct(system.cpu_pct), sub: plural(system.cores, "core"), tier: 1, series: newest(trends.cpu), max: 100, color: "--ch-cpu" },
    { key: "memory", label: "Memory", value: pct(memPct), sub: `${bytes(system.mem_used)} of ${bytes(system.mem_total)}`, tier: 1, series: newest(trends.mem), max: 100, color: "--ch-mem" },
    disk
      ? { key: "disk", label: "Disk", value: pct((disk.used / disk.total) * 100), sub: `${bytes(disk.avail)} free on ${disk.label}`, tier: 1, meter: round((disk.used / disk.total) * 100) }
      : { key: "disk", label: "Disk", value: "—", sub: "No disk reported", tier: 1 },
    { key: "network", label: "Network", value: `↓ ${rate(system.net_rx_bps)}`, sub: `↑ ${rate(system.net_tx_bps)}`, tier: 1, series: newest(trends.net), color: "--ch-rx" },
    system.swap_total > 0
      ? { key: "swap", label: "Swap", value: pct((system.swap_used / system.swap_total) * 100), sub: `${bytes(system.swap_used)} of ${bytes(system.swap_total)}`, tier: 2, series: newest(trends.swap), max: 100, color: "--ch-swap" }
      : { key: "swap", label: "Swap", value: "Off", sub: "No swap configured", tier: 2 },
    // Load is drawn against the core count: a full line is every core busy.
    { key: "load", label: "Load", value: l1.toFixed(2), sub: `5m ${l5.toFixed(2)} · 15m ${l15.toFixed(2)}`, tier: 2, series: load, max: Math.max(system.cores, ...load), color: "--ch-load" },
    { key: "uptime", label: "Uptime", value: duration(system.uptime_secs), sub: "since last boot", tier: 2 },
    system.temp_c === null
      ? { key: "temp", label: "Temperature", value: "—", sub: "No sensor", tier: 2 }
      : { key: "temp", label: "Temperature", value: `${Math.round(system.temp_c)} °C`, sub: "CPU package", tier: 2, series: newest(trends.temp), max: 100, color: "--ch-temp" },
  ];
}

/** A host series' sample as text: percent, a rate, a load or degrees (the chart's crosshair). */
export function hostValue(key: string, value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  switch (key) {
    case "network": return rate(value);
    case "load": return value.toFixed(2);
    case "temp": return `${Math.round(value)} °C`;
    default: return pct(value);
  }
}

const DOT: Record<string, Health> = { ok: "up", warn: "warn", bad: "down" };
export const rowHealth = (row: Pick<ContainerRow, "dot" | "state">): Health =>
  DOT[row.dot] ?? (row.state === "running" ? "up" : "down");

export interface Live { cpu: number | null; mem: number | null }

/** A list row whose title opens the page behind it (a container, a stack). */
export interface LinkedRow { title: string; href: string; status: Health; secondary?: string; value?: string }

/** A Top containers row, with the sorted number's recent samples. */
export type TopRow = LinkedRow & { trail: readonly (number | null)[] };

/** The busiest running containers by CPU or memory. `trail` gives a
 * container's recent samples (the stats hub's). */
export function topContainers(rows: readonly ContainerRow[], live: (row: ContainerRow) => Live, sort: string, count: number,
  trail: (name: string) => { cpu: readonly (number | null)[]; mem: readonly (number | null)[] } = () => ({ cpu: [], mem: [] })): TopRow[] {
  const byMemory = sort === "memory";
  return rows
    .filter((row) => row.state === "running")
    .map((row) => { const stat = live(row); return { row, cpu: stat.cpu, mem: stat.mem }; })
    .toSorted((a, b) => (byMemory ? (b.mem ?? -1) - (a.mem ?? -1) : (b.cpu ?? -1) - (a.cpu ?? -1)) || a.row.name.localeCompare(b.row.name))
    .slice(0, count)
    .map(({ row, cpu, mem }) => ({
      title: row.title,
      href: containerHref(row.name),
      secondary: [row.stack, byMemory ? pct(cpu) + " CPU" : mem === null ? null : bytes(mem)].filter(Boolean).join(" · "),
      value: byMemory ? (mem === null ? "—" : bytes(mem)) : pct(cpu),
      status: rowHealth(row),
      trail: byMemory ? trail(row.name).mem : trail(row.name).cpu,
    }));
}

/** Each stack, running of total: partly running first, then healthy, then stopped. */
const stackRank = (g: GroupRow) => g.running === 0 ? 2 : g.stopped > 0 ? 0 : 1;
const stackHref = (name: string) => `/app/containers?stack=${encodeURIComponent(name)}`;
const PIP_ORDER: Record<PipState, number> = { ok: 0, warn: 1, bad: 2, off: 3 };
const pipOf = (row: Pick<ContainerRow, "dot" | "state">): PipState =>
  row.dot === "ok" || row.dot === "warn" || row.dot === "bad" ? row.dot : row.state === "running" ? "ok" : "off";

/** A stack row: its members as pips (healthy, then warning, problem, stopped). */
export type StackRow = LinkedRow & { pips: PipState[]; count: string };

export function stackRows(groups: readonly GroupRow[]): StackRow[] {
  return groups
    .filter((group) => group.containers.length > 0)
    .toSorted((a, b) => stackRank(a) - stackRank(b) || a.title.localeCompare(b.title))
    .map((group) => {
      const total = group.running + group.stopped;
      const health: Health = group.running === 0 ? "down" : group.stopped > 0 ? "warn" : "up";
      return {
        title: group.title, href: stackHref(group.name), secondary: `${group.running} of ${total} running`, status: health,
        count: `${group.running}/${total}`, pips: group.containers.map(pipOf).toSorted((a, b) => PIP_ORDER[a] - PIP_ORDER[b]),
      };
    });
}

export interface StripRow { name: string; title: string; href: string; count: string; codes: number[] }

/** "Last 24 h": every stack that has a strip, in the container list's order.
 * `null` while history has not recorded a single cell yet. */
export function stripRows(groups: readonly GroupRow[], strips: Strips): StripRow[] | null {
  if (!Object.values(strips.stacks).some((codes) => codes.some((code) => code > 0))) return null;
  return groups.flatMap((group) => {
    const codes = strips.stacks[group.name];
    return codes ? [{ name: group.name, title: group.title, href: stackHref(group.name), count: `${group.running}/${group.running + group.stopped}`, codes }] : [];
  });
}

export type Tone = "neutral" | "ok" | "warn" | "bad";

export interface EventItem { id: number; at: number; name: string; what: string; tone: Tone; href: string | null; logs: string | null; when: string }

/** What a container event says in words, and how worrying it is. A clean
 * start, stop or exit is neutral; a crash, a kill or out of memory is bad. */
export function describeEvent(event: Pick<EventRow, "kind" | "message">): { what: string; tone: Tone; clean: boolean } {
  const word = eventLabel(event.kind);
  switch (event.kind) {
    case "container.die": {
      const code = /exit code (\S+)/.exec(event.message)?.[1] ?? "?";
      return { what: `${word} (code ${code})`, tone: code === "0" ? "neutral" : "bad", clean: code === "0" };
    }
    case "container.oom": return { what: word, tone: "bad", clean: false };
    case "container.health": {
      const state = event.message.trim() || "changed";
      return { what: `${word}: ${state}`, tone: state === "unhealthy" ? "bad" : state === "healthy" ? "ok" : "neutral", clean: false };
    }
    case "container.start": case "container.stop": return { what: word, tone: "neutral", clean: true };
    default: return { what: word, tone: "neutral", clean: false };
  }
}

/** Container events, newest first. `names` are the containers that still
 * exist (their names link); clean starts and stops only when asked. */
export function eventItems(events: readonly EventRow[], names: ReadonlySet<string>, now: number, options: { count: number; clean: boolean }): EventItem[] {
  return events
    .filter((event) => event.kind.startsWith("container."))
    .map((event) => Object.assign(describeEvent(event), { event }))
    .filter(({ clean }) => options.clean || !clean)
    .toSorted((a, b) => b.event.at - a.event.at || b.event.id - a.event.id)
    .slice(0, options.count)
    .map(({ event, what, tone }) => {
      const known = names.has(event.subject);
      return { id: event.id, at: event.at, name: event.subject, what, tone, href: known ? containerHref(event.subject) : null, logs: known ? logsHref(event.subject, event.at) : null, when: ago(event.at, now) };
    });
}

/** The busiest running container, for a log tail without a chosen one. */
export function busiest(rows: readonly ContainerRow[], live: (row: ContainerRow) => Live): string | null {
  return rows.filter((row) => row.state === "running")
    .map((row) => ({ name: row.name, cpu: live(row).cpu ?? -1 }))
    .toSorted((a, b) => b.cpu - a.cpu || a.name.localeCompare(b.name))[0]?.name ?? null;
}

/** The last `count` lines of a log download, with ISO stamps cut to the time. */
export function logLines(text: string, count: number): string[] {
  return text.split("\n").filter((line) => line.trim() !== "").slice(-count)
    .map((line) => line.replace(/^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2}:\d{2})(\.\d+)?Z?\s/, "$1 ").slice(0, 400));
}

export const METRIC_LABEL: Record<string, string> = {
  cpu: "CPU", mem: "Memory", disk: "Disk", load1: "Load", net_rx: "Network in", net_tx: "Network out", temp: "Temperature", swap: "Swap",
};

/** A history value as text, by series. */
export function metricValue(metric: string, value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (metric === "net_rx" || metric === "net_tx") return rate(value);
  if (metric === "load1") return value.toFixed(2);
  if (metric === "mem" || metric === "swap") return bytes(value);
  if (metric === "temp") return `${Math.round(value)} °C`;
  return pct(value);
}

/** The live host sample's value of a history series (bytes, percent, …,
 * as history stores it); null where the sample has none (disk). */
export function liveValue(metric: string, s: SystemView): number | null {
  switch (metric) {
    case "cpu": return s.cpu_pct;
    case "mem": return s.mem_used;
    case "swap": return s.swap_total > 0 ? s.swap_used : null;
    case "load1": return s.load[0] ?? null;
    case "net_rx": return s.net_rx_bps;
    case "net_tx": return s.net_tx_bps;
    case "temp": return s.temp_c;
    default: return null;
  }
}

/** History points with the live sample as the newest point, when it is newer. */
export function withLive(points: readonly (readonly [number, number])[], metric: string, s: SystemView | null): (readonly [number, number])[] {
  const value = s ? liveValue(metric, s) : null;
  const last = points.at(-1)?.[0] ?? -Infinity;
  return s && value !== null && s.at > last ? [...points, [s.at, value]] : [...points];
}

/** Percent series have a fixed 0–100 scale; the rest (memory and swap are
 * bytes) scale to their peak. */
export const percentMetric = (metric: string) => ["cpu", "disk"].includes(metric);

/** Points thinned to at most `max` values (every n-th, keeping the newest). */
export function thin(points: readonly (readonly [number, number])[], max = 120): number[] {
  const step = Math.max(1, Math.ceil(points.length / max));
  const out: number[] = [];
  for (let i = points.length - 1; i >= 0; i -= step) out.push(points[i]?.[1] ?? 0);
  return out.toReversed();
}

/** A history chart's frame: the thinned line, its scale, the times of the
 * first and last samples and where the peak sits (x and y in percent of
 * the plot, as the sparkline draws it). */
export interface HistoryFrame {
  values: number[]; max: number | undefined; top: string; last: string;
  start: number; end: number;
  peak: { x: number; y: number; value: string; at: number };
}

export function historyFrame(points: readonly (readonly [number, number])[], metric: string): HistoryFrame | null {
  const first = points[0];
  if (!first) return null;
  let index = 0;
  points.forEach(([, value], i) => { if (value > (points[index]?.[1] ?? value)) index = i; });
  const peak = points[index] ?? first;
  const max = percentMetric(metric) ? 100 : undefined;
  const scale = max ?? (peak[1] || 1);
  // The sparkline's own geometry (svg.ts): a 24-unit box, 1 unit of margin.
  const y = (23 - (Math.min(peak[1], scale) / scale) * 22) / 24 * 100;
  return {
    values: thin(points), max,
    top: max ? "100%" : metricValue(metric, peak[1]),
    last: metricValue(metric, points.at(-1)?.[1]),
    start: first[0], end: points.at(-1)?.[0] ?? first[0],
    peak: { x: points.length > 1 ? (index / (points.length - 1)) * 100 : 50, y, value: metricValue(metric, peak[1]), at: peak[0] },
  };
}

export interface Counts { running: number; stopped: number; problems: number; firing: number; cleanStops: number }

/** Needs attention: container counts from the live list when it is there
 * (else the overview read), and the alerts firing now. */
export function attentionCounts(groups: readonly GroupRow[] | null, view: { running: number; stopped: number; problems: number; firing: number }): Counts {
  if (!groups) return { ...view, cleanStops: 0 };
  const rows = groups.flatMap((group) => group.containers);
  return {
    running: groups.reduce((n, group) => n + group.running, 0),
    stopped: groups.reduce((n, group) => n + group.stopped, 0),
    problems: rows.filter(isProblem).length,
    firing: view.firing,
    cleanStops: rows.filter((row) => row.state !== "running" && !isProblem(row)).length,
  };
}

// The footer counts current container problems separately from alerts and
// recovered events that also appear in Needs attention.
export function hiddenAttention(items: readonly OverviewAttention[], shown: number, groups: readonly GroupRow[] | null, total: number): { problems: number; other: number } {
  const names = groups ? new Set(groups.flatMap((g) => g.containers).filter(isProblem).map((r) => r.name)) : null;
  const current = (item: OverviewAttention) => item.container && (names ? names.has(item.name) : item.reason !== "recovered");
  const visible = new Set(items.slice(0, shown).filter(current).map((item) => item.name));
  return { problems: Math.max(0, total - visible.size), other: items.slice(shown).filter((item) => !current(item)).length };
}

/**
 * Every problem, for the expanded Needs attention (R-06): the overview's
 * rows (at most eight, with their incident time and probe) and then every
 * other container the live list marks as a problem, from its own row: the
 * same reason, severity and wording the overview derives from it
 * (src/api/overview.rs), without a time or a probe it does not have.
 */
export function allAttention(items: readonly OverviewAttention[], groups: readonly GroupRow[] | null): OverviewAttention[] {
  const listed = new Set(items.filter((item) => item.container).map((item) => item.name));
  const more: OverviewAttention[] = [];
  for (const row of groups?.flatMap((group) => group.containers) ?? []) {
    if (!row.attention || listed.has(row.name)) continue;
    more.push({
      name: row.name,
      title: row.title,
      href: containerHref(row.name),
      container: true,
      reason: row.exit_code !== null ? "exit" : row.restarts > 1 ? "repeated_exits" : row.label,
      severity: row.attention.severity,
      detail: row.attention.reason,
      since: null,
      probe: null,
    });
  }
  more.sort((a, b) => Number(a.severity !== "bad") - Number(b.severity !== "bad") || a.title.localeCompare(b.title));
  return [...items, ...more];
}

const DAY = 86_400;
/** Under this long since the last visit, show the last day instead. */
const RECENT = 300;

/** The window "Since you last looked" counts: from the last visit when
 * there was one (and it was not a moment ago), else the last 24 hours. */
export function activityWindow(seen: number, now: number): { since: number; lastVisit: boolean } {
  return seen > 0 && now - seen >= RECENT ? { since: seen, lastVisit: true } : { since: Math.floor(now) - DAY, lastVisit: false };
}

/** One look at a page that says what changed "since you last looked":
 * the visit before it (0 when there was none) and when the look began, in
 * seconds. */
export interface Look { seen: number; at: number }

/** The tab is shown again: a new look when the viewer was gone long enough
 * for it to count as a visit, else the same look goes on. */
export function lookAgain(look: Look, seen: number, now: number): Look {
  return activityWindow(seen, now).lastVisit ? { seen, at: now } : look;
}

/** The overview read the attention and activity views use. */
export function overviewPath(since: number, admin: boolean): string {
  return `/api/v1/overview?since=${since}${admin ? "&probes=1" : ""}`;
}

/** The options a view draws with, from catalog field values (defaults in
 * the picker, or a placement's saved options), as the server maps them. */
export function viewOptions(view: string, values: Record<string, unknown>): HobnailOptions {
  const text = (key: string) => typeof values[key] === "string" && values[key] !== "" ? values[key] : undefined;
  const number = (key: string) => { const n = Number(values[key]); return values[key] === undefined || values[key] === "" || !Number.isFinite(n) ? undefined : n; };
  switch (view) {
    case "containers": return { sort: text("sort"), count: number("count") };
    case "events": return { count: number("count"), clean: values.clean === undefined ? undefined : values.clean === true || values.clean === "true" };
    case "logs": return { container: text("container"), count: number("lines") };
    case "history": return { metric: text("metric"), range: text("range") };
    default: return {};
  }
}

const RANGE_WORDS: Record<string, string> = { "1h": "last hour", "6h": "last 6 h", "24h": "last 24 h" };

/** A Hobnail tile's caption under its title, and the page with the full data. */
/** The reason beside a state pill, unless it only repeats the pill ("restarting restarting", R-13). */
export function stateWhy(label: string, reason: string | null | undefined): string | null {
  if (!reason) return null;
  return reason.trim().toLowerCase() === label.trim().toLowerCase() ? null : reason;
}

/**
 * Whether a view has more to show expanded than in its tile (R-06). "Since
 * you last looked" is three counts and a greeting at any size: it has no
 * larger view; nor has the at-a-glance ribbon, which already shows every
 * container.
 */
export function expands(view: string): boolean {
  return view !== "activity" && view !== "pulse";
}

export function viewMeta(view: string, options: HobnailOptions): { caption: string; href: string } {
  switch (view) {
    case "pulse": return { caption: "Every container, what needs you", href: "/app/containers" };
    case "activity": return { caption: "Starts, crashes and alerts", href: "/app/history#events" };
    case "attention": return { caption: "Containers and alerts now", href: "/app/containers?state=problem" };
    case "host": return { caption: "This host, live", href: "/app/host" };
    case "strips": return { caption: "Each stack, last 24 h", href: "/app/containers" };
    case "memory": return { caption: "Memory now, by container", href: "/app/containers?sort=mem" };
    case "charts": return { caption: "This host, last hour", href: "/app/history" };
    case "containers": {
      const memory = options.sort === "memory";
      return { caption: `Top ${options.count ?? 6} by ${memory ? "memory" : "CPU"}`, href: `/app/containers?sort=${memory ? "mem" : "cpu"}` };
    }
    case "stacks": return { caption: "Running of each stack", href: "/app/containers" };
    case "events": return { caption: options.clean === false ? "Problems, last 24 h" : "Containers, last 24 h", href: "/app/history#events" };
    case "logs": return options.container
      ? { caption: `${options.container} · ${options.count ?? 12} lines`, href: logsHref(options.container) }
      : { caption: `Busiest container · ${options.count ?? 12} lines`, href: "/app/logs" };
    case "docker_disk": return { caption: "Docker disk, what you can reclaim", href: DISK_HREF };
    case "history": return { caption: `${METRIC_LABEL[options.metric ?? "cpu"] ?? options.metric} · ${RANGE_WORDS[options.range ?? "6h"] ?? options.range}`, href: "/app/history" };
    default: return { caption: "Hobnail", href: "/app" };
  }
}

/** "14:05" or, for a day-long window, "Tue 14:05" at a chart's axis end. */
export const axisTime = (at: number, range: string) => range === "24h"
  ? `${new Date(at * 1000).toLocaleDateString([], { weekday: "short" })} ${clockTime(at)}` : clockTime(at);
