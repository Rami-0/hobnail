import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContainerRow } from "../api/gen/ContainerRow.ts";
import type { EventRow } from "../api/gen/EventRow.ts";
import type { GroupRow } from "../api/gen/GroupRow.ts";
import type { Strips } from "../api/gen/Strips.ts";
import type { SystemView } from "../api/gen/SystemView.ts";
import {
  activityWindow, allAttention, attentionCounts, diskCaption, expands, stateWhy, busiest, describeEvent, eventItems, historyFrame, hostTiles, logLines, lookAgain, metricValue,
  overviewPath, stackRows, withLive, stripRows, thin, topContainers, viewMeta, viewOptions,
} from "./hobnail.ts";

const GiB = 1024 ** 3;
const row = (name: string, cpu: number | null, mem: number | null, state = "running"): ContainerRow => ({
  name, title: name, stack: "lab", state, dot: state === "running" ? "ok" : "off", cpu_pct: cpu, mem_bytes: mem,
} as ContainerRow);

const live = (r: ContainerRow) => ({ cpu: r.cpu_pct, mem: r.mem_bytes });
const g = (title: string, running: number, stopped: number) => ({ name: title, title, running, stopped, containers: [row(title, 0, 0)] } as GroupRow);

const system = (over: Partial<SystemView> = {}) => ({
  cpu_pct: 12.5, cores: 4, load: [0.5, 0.75, 1], mem_total: 16 * GiB, mem_used: 4 * GiB, swap_total: 0, swap_used: 0,
  disks: [{ label: "/", total: 100, used: 50, avail: 50 }, { label: "/srv", total: 100, used: 90, avail: 10 }, { label: "/empty", total: 0, used: 0, avail: 0 }],
  net_rx_bps: 2048, net_tx_bps: null, temp_c: null, uptime_secs: 90_000, self_rss: null, self_rss_anon: null, at: 0, ...over,
}) as SystemView;

const none = { cpu: [], mem: [], net: [], swap: [], load: [], temp: [] };

test("host overview: always eight cells, the four that matter most first, honest about what the host lacks", () => {
  const tiles = hostTiles(system(), { ...none, cpu: [1, 2, 3], load: [0.5, 6] });
  assert.deepEqual(tiles.map((t) => [t.label, t.value, t.tier]), [
    ["CPU", "12%", 1], ["Memory", "25%", 1], ["Disk", "90%", 1], ["Network", "↓ 2.0 KiB/s", 1],
    ["Swap", "Off", 2], ["Load", "0.50", 2], ["Uptime", "1d 1h", 2], ["Temperature", "—", 2],
  ]);
  assert.deepEqual(tiles[0]?.series, [1, 2, 3]);
  assert.equal(tiles[2]?.sub, "10 B free on /srv", "the fullest disk, with what is free");
  assert.equal(tiles[2]?.meter, 90, "a share of a fixed total is a meter");
  assert.equal(tiles[5]?.sub, "5m 0.75 · 15m 1.00");
  assert.equal(tiles[5]?.max, 6, "load is drawn against the cores, or its peak above them");
  assert.equal(tiles[4]?.series, undefined, "no swap, no trend");
  const swapping = hostTiles(system({ swap_total: 4 * GiB, swap_used: GiB, temp_c: 41.6, disks: [] }), { ...none, swap: [20, 25], temp: [40, 42] });
  assert.deepEqual(swapping.map((t) => t.value), ["12%", "25%", "—", "↓ 2.0 KiB/s", "25%", "0.50", "1d 1h", "42 °C"]);
  assert.deepEqual([swapping[4]?.series, swapping[7]?.series], [[20, 25], [40, 42]], "swap and temperature are values over time");
});

const trail = (name: string) => ({ cpu: [name === "b" ? 30 : 1, 40], mem: [7] });

test("top containers by CPU or memory, running only, linked to their page, with their recent samples", () => {
  const rows = [row("a", 5, 10 * 1024 ** 2), row("b", 40, 1024 ** 2), row("c", null, null), row("off", 99, 99, "exited")];
  assert.deepEqual(topContainers(rows, live, "cpu", 2, trail).map((r) => [r.title, r.value, r.href, r.trail]),
    [["b", "40%", "/app/containers/b", [30, 40]], ["a", "5.0%", "/app/containers/a", [1, 40]]]);
  assert.deepEqual(topContainers(rows, live, "memory", 3).map((r) => [r.title, r.trail.length]), [["a", 0], ["b", 0], ["c", 0]]);
  assert.equal(busiest(rows, live), "b");
});

test("stacks: partly running first, stopped last, linked to the stack filter, one pip per container", () => {
  assert.deepEqual(stackRows([g("idle", 0, 3), g("ok", 2, 0), g("half", 1, 1)]).map((r) => [r.title, r.status, r.count]),
    [["half", "warn", "1/2"], ["ok", "up", "2/2"], ["idle", "down", "0/3"]]);
  assert.equal(stackRows([g("my stack", 1, 0)])[0]?.href, "/app/containers?stack=my%20stack");
  const mixed = { name: "m", title: "m", running: 2, stopped: 1, containers: [row("x", 0, 0, "exited"), { ...row("y", 0, 0), dot: "bad" }, row("z", 0, 0)] } as GroupRow;
  assert.deepEqual(stackRows([mixed])[0]?.pips, ["ok", "bad", "off"], "healthy first, stopped last");
});

test("strips: one row per stack with a strip, none before history recorded", () => {
  const strips = { now: 0, step: 900, buckets: 3, containers: {}, stacks: { a: [0, 1, 1], b: [0, 0, 2] } } as Strips;
  assert.deepEqual(stripRows([g("a", 2, 1), g("gone", 1, 0), g("b", 0, 1)], strips)?.map((r) => [r.title, r.count, r.codes.length]),
    [["a", "2/3", 3], ["b", "0/1", 3]]);
  assert.equal(stripRows([g("a", 1, 0)], { ...strips, stacks: { a: [0, 0, 0] } }), null);
});

const ev = (id: number, at: number, kind: string, message = "", subject = "web"): EventRow => ({ id, at, kind, level: "info", subject, message });

test("every event says what happened, toned by how bad it is", () => {
  assert.deepEqual(describeEvent(ev(1, 0, "container.start")), { what: "started", tone: "neutral", clean: true });
  assert.deepEqual(describeEvent(ev(1, 0, "container.die", "exit code 137")), { what: "exited (code 137)", tone: "bad", clean: false });
  assert.deepEqual(describeEvent(ev(1, 0, "container.die", "exit code 0")), { what: "exited (code 0)", tone: "neutral", clean: true });
  assert.deepEqual(describeEvent(ev(1, 0, "container.oom", "killed: out of memory")), { what: "out of memory", tone: "bad", clean: false });
  assert.deepEqual(describeEvent(ev(1, 0, "container.health", "unhealthy")), { what: "health: unhealthy", tone: "bad", clean: false });
  assert.equal(describeEvent(ev(1, 0, "container.health", "healthy")).tone, "ok");
  assert.equal(describeEvent(ev(1, 0, "container.stop")).what, "stopped");
});

test("events: newest first, links for containers that still exist, clean ones optional", () => {
  const events = [ev(1, 100, "container.start"), ev(2, 200, "container.die", "exit code 1", "gone"), ev(3, 300, "alert.fired"), ev(4, 400, "container.stop")];
  const all = eventItems(events, new Set(["web"]), 1000, { count: 8, clean: true });
  assert.deepEqual(all.map((e) => [e.id, e.what, e.tone]), [[4, "stopped", "neutral"], [2, "exited (code 1)", "bad"], [1, "started", "neutral"]]);
  assert.equal(all[0]?.href, "/app/containers/web");
  assert.equal(all[0]?.logs, "/app/containers/web/logs#t=400000");
  assert.equal(all[1]?.href, null, "a removed container is not linked");
  assert.deepEqual(eventItems(events, new Set(), 1000, { count: 8, clean: false }).map((e) => e.id), [2]);
  assert.equal(eventItems(events, new Set(), 1000, { count: 2, clean: true }).length, 2);
});

test("logs, history values and the history chart frame", () => {
  assert.deepEqual(logLines("2026-11-23T12:04:01.123Z GET /\n\nplain line\n2026-11-23T12:04:02Z done\n", 2), ["plain line", "12:04:02 done"]);
  assert.equal(metricValue("net_rx", 1024), "1.0 KiB/s");
  assert.equal(metricValue("temp", 41.6), "42 °C");
  assert.equal(metricValue("mem", 2 * GiB), "2.0 GiB", "memory history is in bytes");
  assert.equal(metricValue("cpu", null), "—");
  assert.deepEqual(thin([[1, 1], [2, 2], [3, 3], [4, 4], [5, 5]], 3), [1, 3, 5]);
  assert.deepEqual(thin([[1, 1], [2, 2], [3, 3], [4, 4], [5, 5]], 2), [2, 5]);
  const frame = historyFrame([[0, 10], [1800, 50], [3600, 20]], "cpu");
  assert.equal(frame?.top, "100%");
  assert.equal(frame?.last, "20%");
  assert.deepEqual([frame?.start, frame?.end], [0, 3600]);
  assert.deepEqual(frame?.peak, { x: 50, y: 50, value: "50%", at: 1800 });
  const bytes = historyFrame([[0, GiB], [3600, 2 * GiB]], "mem");
  assert.equal(bytes?.top, "2.0 GiB", "byte series scale to their peak");
  assert.ok(Math.abs((bytes?.peak.y ?? 0) - 100 / 24) < 1e-9, "the peak of a byte series is the top of the line");
  assert.equal(bytes?.peak.x, 100);
  assert.equal(historyFrame([], "cpu"), null);
});

test("needs attention: live counts, problems and clean stops", () => {
  const problem = { ...row("db", 1, 1, "exited"), attention: { reason: "exit", severity: "bad" } } as ContainerRow;
  const clean = { ...row("job", null, null, "exited"), attention: null } as ContainerRow;
  const ok = { ...row("web", 1, 1), attention: null } as ContainerRow;
  const groups = [{ name: "lab", title: "lab", running: 1, stopped: 2, containers: [problem, clean, ok] } as GroupRow];
  const view = { running: 9, stopped: 9, problems: 9, firing: 2 };
  assert.deepEqual(attentionCounts(groups, view), { running: 1, stopped: 2, problems: 1, firing: 2, cleanStops: 1 });
  assert.deepEqual(attentionCounts(null, view), { ...view, cleanStops: 0 });
});

test("needs attention, expanded: the overview's rows, then every other problem from the live list (R-06)", () => {
  const p = (name: string, severity: "bad" | "warn", over: Partial<ContainerRow> = {}) => ({ ...row(name, 1, 1, "running"), label: "unhealthy", exit_code: null, restarts: 0, attention: { reason: `${name} why`, severity }, ...over }) as ContainerRow;
  const groups = [{ name: "lab", title: "lab", running: 4, stopped: 1, containers: [p("a", "bad"), p("b", "warn"), p("c", "bad", { exit_code: 1, state: "exited" }), { ...row("ok", 1, 1), attention: null } as ContainerRow, p("d", "warn", { restarts: 3 })] } as GroupRow];
  const first = { name: "a", title: "a", href: "/app/containers/a", container: true, reason: "unhealthy", severity: "bad", detail: "a why", since: 5, probe: "probe" };
  const alert = { name: "disk", title: "disk", href: "/app/alerts", container: false, reason: "alert", severity: "bad", detail: "firing · disk", since: 6, probe: null };
  const all = allAttention([first, alert], groups);
  assert.deepEqual(all.map((x) => [x.name, x.reason, x.severity, x.detail]), [
    ["a", "unhealthy", "bad", "a why"], ["disk", "alert", "bad", "firing · disk"],
    ["c", "exit", "bad", "c why"], ["b", "unhealthy", "warn", "b why"], ["d", "repeated_exits", "warn", "d why"],
  ]);
  assert.equal(all[2]?.since, null, "no time the live row does not have");
  assert.equal(all[2]?.href, "/app/containers/c");
  assert.deepEqual(allAttention([first], null), [first]);
  assert.ok(expands("attention") && expands("events") && expands("host"));
  assert.ok(!expands("activity"), "three counts have no larger view");
});

test("the peek's reason beside the state pill never repeats it (R-13)", () => {
  assert.equal(stateWhy("restarting", "restarting"), null);
  assert.equal(stateWhy("Unhealthy", " unhealthy"), null);
  assert.equal(stateWhy("running", "health check failed 3 times"), "health check failed 3 times");
  assert.equal(stateWhy("stopped", null), null);
});

test("since you last looked: the last visit, else the last day", () => {
  assert.deepEqual(activityWindow(1000, 10_000), { since: 1000, lastVisit: true });
  assert.deepEqual(activityWindow(9900, 10_000), { since: 10_000 - 86_400, lastVisit: false }, "a moment ago is not a visit");
  assert.deepEqual(activityWindow(0, 100_000), { since: 100_000 - 86_400, lastVisit: false });
  assert.equal(overviewPath(5, true), "/api/v1/overview?since=5&probes=1");
});

test("view options from field values, and each tile's caption and page", () => {
  assert.deepEqual(viewOptions("events", { count: "8", clean: false }), { count: 8, clean: false });
  assert.deepEqual(viewOptions("logs", { container: "", lines: 12 }), { container: undefined, count: 12 });
  assert.deepEqual(viewOptions("history", { metric: "mem", range: "24h" }), { metric: "mem", range: "24h" });
  assert.deepEqual(viewOptions("host", { anything: 1 }), {});
  assert.deepEqual(viewMeta("containers", { sort: "memory", count: 5 }), { caption: "Top 5 by memory", href: "/app/containers?sort=mem" });
  assert.deepEqual(viewMeta("history", { metric: "temp", range: "24h" }), { caption: "Temperature · last 24 h", href: "/app/history" });
  assert.equal(viewMeta("logs", { container: "db", count: 20 }).href, "/app/containers/db/logs");
  assert.equal(viewMeta("events", {}).href, "/app/history#events");
  assert.equal(viewMeta("host", {}).href, "/app/host");
  assert.deepEqual(viewMeta("docker_disk", {}), { caption: "Docker disk, what you can reclaim", href: "/app/host?tab=storage#docker-disk" });
});

const diskCat = (size: number, reclaimable: number) => ({ count: 1, active: 0, size, reclaimable, unknown: false });

test("the Docker disk tile's caption gives Docker's whole footprint", () => {
  const c = diskCat;
  const summary = { images: c(GiB, GiB / 2), containers: c(0, 0), volumes: c(GiB, 0), build_cache: c(0, 0), reclaimable: GiB / 2, unused_images: [], unused_image_count: 0 };
  assert.equal(diskCaption(summary), "of 2.0 GiB Docker uses");
  assert.equal(diskCaption({ ...summary, reclaimable: 0 }), "Docker uses 2.0 GiB");
});

test("history charts end with the live sample, so now ticks between reads", () => {
  const points: [number, number][] = [[10, 1], [20, 2]];
  assert.deepEqual(withLive(points, "cpu", system({ at: 30 })), [[10, 1], [20, 2], [30, 12.5]]);
  assert.deepEqual(withLive(points, "cpu", system({ at: 20 })), points, "not older than the read");
  assert.deepEqual(withLive(points, "disk", system({ at: 30 })), points, "disk has no live value");
  assert.deepEqual(withLive(points, "load1", null), points);
});

test("a tab shown again is a new look only after a while away", () => {
  const look = { seen: 1000, at: 10_000 };
  assert.equal(lookAgain(look, 19_900, 20_000), look, "hidden for a moment: the same look");
  assert.deepEqual(lookAgain(look, 20_000, 30_000), { seen: 20_000, at: 30_000 });
  assert.equal(lookAgain(look, 0, 30_000), look, "nothing remembered: the same look");
});
