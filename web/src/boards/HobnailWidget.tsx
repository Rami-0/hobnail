// A Hobnail widget on a board: the view the server named, drawn from the
// live host sample, the container list and stats, the strips, the history
// and overview reads and the log download. Builders are in hobnail.ts.
import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  ActivityIcon, ArrowDownUpIcon, BoxesIcon, ChartBarDecreasingIcon, ChartGanttIcon, ChartLineIcon, ChartSplineIcon, CheckIcon, ClockIcon, CpuIcon, HardDriveIcon,
  ChevronDownIcon, HistoryIcon, LayersIcon, ListClockIcon, MemoryStickIcon, ScrollTextIcon, ServerIcon, ThermometerIcon, TriangleAlertIcon, type LucideIcon,
} from "lucide-react";
import { logsHref } from "../app/paths.ts";
import { navigate } from "../app/router.ts";
import type { ContainerRow } from "../api/gen/ContainerRow.ts";
import type { DockerDisk } from "../api/gen/DockerDisk.ts";
import type { HistoryView } from "../api/gen/HistoryView.ts";
import type { HobnailOptions } from "../api/gen/HobnailOptions.ts";
import type { OverviewView } from "../api/gen/OverviewView.ts";
import { stats, useBootstrap, useContainers, useNow, useStatsMap, useStrips, useSystem, useVitalsRings } from "../live/index.ts";
import { useRead } from "../live/read.ts";
import { NearCharts } from "../routes/container/NearCharts.tsx";
import { DISK_PATH, MEASURING_POLL_MS, diskAvailable, tileRows } from "../routes/host/disk.ts";
import { bytes } from "../format/index.ts";
import { RelativeTime } from "../ui/RelativeTime.tsx";
import { useFit } from "../ui/fit.ts";
import { HealthStrip, Meter } from "../ui/Sparkline.tsx";
import { Pips, Trend } from "../ui/trend.ts";
import { CardButton } from "../ui/CardButton.tsx";
import { MemoryMap } from "./MemoryMap.tsx";
import { WidgetSkeleton } from "./WidgetSkeleton.tsx";
import { PulseWidget } from "./Pulse.tsx";
import { openPeek } from "./peek.ts";
import { useLook } from "./visit.ts";
import {
  activityWindow, allAttention, attentionCounts, hiddenAttention, axisTime, busiest, diskCaption, eventItems, historyFrame, hostTiles, hostValue, logLines, METRIC_LABEL, overviewPath,
  stackRows, stripRows, topContainers, withLive, type HostTile, type Live,
} from "./hobnail.ts";

/** One glyph per view: the tile's avatar, in Hobnail's brand colour. */
export const VIEW_GLYPH: Record<string, LucideIcon> = {
  pulse: BoxesIcon, activity: HistoryIcon, attention: TriangleAlertIcon, host: ServerIcon, strips: ChartGanttIcon, memory: MemoryStickIcon,
  charts: ChartLineIcon, containers: ChartBarDecreasingIcon, stacks: LayersIcon, events: ListClockIcon, logs: ScrollTextIcon,
  history: ChartSplineIcon, docker_disk: HardDriveIcon,
};

const LOG_POLL = 20_000;
const HISTORY_POLL = 60_000;
/** Recheck a settled summary every ten minutes, or a failure after a minute. */
const DISK_POLL_MS = 600_000;
const DISK_RETRY_MS = 60_000;
const DAY = 86_400;
const CHART_COLOR: Record<string, string> = { cpu: "cpu", mem: "mem", disk: "disk", load1: "load", net_rx: "rx", net_tx: "tx", temp: "temp", swap: "swap" };
const TOP_COLOR = { cpu: "--ch-cpu", memory: "--ch-mem" } as const;
const HOST_GLYPH: Record<string, LucideIcon> = {
  cpu: CpuIcon, memory: MemoryStickIcon, swap: ArrowDownUpIcon, disk: HardDriveIcon, network: ActivityIcon, load: ServerIcon, uptime: ClockIcon, temp: ThermometerIcon,
};
const waiting = (text: string) => <p className="tile-note">{text}</p>;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function useLive(): (row: ContainerRow) => Live {
  const map = useStatsMap(true);
  return (row) => {
    const stat = map.get(row.name);
    return { cpu: stat?.cpu_pct ?? row.cpu_pct, mem: stat?.mem_bytes ?? row.mem_bytes };
  };
}

function useRows() {
  const { data, error } = useContainers();
  return { groups: data?.groups ?? null, rows: data?.groups.flatMap((group) => group.containers) ?? null, error };
}

/** The overview read (alerts, attention, the last hour), from `since`. */
function useOverview(since: number, nudge?: unknown) {
  const boot = useBootstrap();
  const allowed = boot?.scoped === false;
  const admin = allowed && boot.role !== "viewer";
  // Refreshed on alerts, every 15 s, and soon after a container changes.
  const read = useRead<OverviewView>(allowed ? overviewPath(since, admin) : null, "alerts", 15_000, undefined, nudge);
  return { ...read, scoped: !!boot?.scoped };
}

const TONE = { up: "ok", warn: "warn", down: "bad" } as const;

/** "+3 more": the rows a tile has no room for, on the page that lists them all. */
const More = ({ n, href }: { n: number; href: string }) => n > 0 ? <a className="hw-more" href={href}>+{n} more</a> : null;

/** A number that changed fades in again (CSS; none with reduced motion). */
const Tick = ({ value, className = "" }: { value: string; className?: string }) => <span key={value} className={`tick num ${className}`}>{value}</span>;

/** The chosen host metric drawn large, with a crosshair that reads any
 * sample under the pointer (plain SVG: the charts chunk stays lazy). */
function HostChart({ tile }: { tile: HostTile }) {
  const values = tile.series ?? [];
  const [at, setAt] = useState<number | null>(null);
  const n = values.length;
  const read = (e: ReactPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setAt(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / r.width) * (n - 1)))));
  };
  const i = at ?? n - 1;
  const x = n > 1 ? (i / (n - 1)) * 100 : 100;
  return <div className="hw-big" data-key={tile.key}>
    <div className="hw-big-plot" onPointerMove={read} onPointerLeave={() => setAt(null)}>
      <Trend className="hw-big-trend" values={values} max={tile.max} label={`${tile.label}, the last ${n} samples; now ${tile.value}`} color={tile.color} />
      {at !== null && <><i className="hw-cross" style={{ left: `${x}%` }} aria-hidden="true" />
        <span className="hw-scrub num" style={{ left: `${Math.max(8, Math.min(92, x))}%` }} aria-hidden="true">{hostValue(tile.key, values[i] ?? null)}{i === n - 1 ? ", now" : ""}</span></>}
    </div>
  </div>;
}

/** Host overview: eight cells, always; with room, the metrics are tabs over
 * one large chart of the chosen one (the sketch's host tile). */
function Host() {
  const system = useSystem();
  const rings = useVitalsRings();
  const [pick, setPick] = useState("cpu");
  if (!system) return <WidgetSkeleton view="host" />;
  const tiles = hostTiles(system, { cpu: rings.cpu.v, mem: rings.mem.v, net: rings.net.v, swap: rings.swap.v, load: rings.load.v, temp: rings.temp.v });
  const charted = tiles.filter((tile) => tile.series && tile.series.length > 1);
  const chosen = charted.find((tile) => tile.key === pick) ?? charted[0];
  return <div className="hw-hostv" data-chart={chosen ? "" : undefined}>
    <dl className="hw-host" data-testid="hobnail-host">{tiles.map((tile) => {
      const Glyph = HOST_GLYPH[tile.key] ?? ServerIcon;
      const mark = tile.series && tile.series.length > 1 ? <Trend values={tile.series} max={tile.max} label="" color={tile.color} />
        : tile.meter !== undefined ? <Meter value={tile.meter} max={100} label={`${tile.label} used`} /> : null;
      const can = !!tile.series && tile.series.length > 1;
      const on = chosen?.key === tile.key;
      return <div key={tile.key} className="hw-cell" data-key={tile.key} data-tier={tile.tier} data-on={on ? "" : undefined} style={tile.color ? { "--s": `var(${tile.color})` } as CSSProperties : undefined}>
        <dt><Glyph aria-hidden="true" /><i className="hw-key" aria-hidden="true" /><span>{tile.label}</span></dt>
        <dd className="hw-cell-value"><Tick value={tile.value} /></dd>
        <dd className="hw-cell-sub">{tile.sub}</dd>
        {mark && <dd className="hw-cell-mark">{mark}</dd>}
        {can && <CardButton type="button" className="hw-pick" aria-pressed={on} aria-label={`Chart ${tile.label}`} onClick={() => setPick(tile.key)} />}
      </div>;
    })}</dl>
    {chosen && <HostChart tile={chosen} />}
  </div>;
}

function Containers({ options, expanded }: { options: HobnailOptions; expanded: boolean }) {
  const { rows, error } = useRows();
  const live = useLive();
  const sort = options.sort === "memory" ? "memory" : "cpu";
  // Expanded: every running container the list already has, up to fifty.
  const list = rows ? topContainers(rows, live, sort, expanded ? 50 : options.count ?? 6, stats.trail) : [];
  const [box, shown] = useFit<HTMLDivElement>(list.length);
  if (!rows) return error ? waiting(error) : <WidgetSkeleton view="containers" />;
  if (!list.length) return waiting("No container is running.");
  // CPU rows share one scale, so a busier line is a taller one.
  const top = sort === "cpu" ? Math.max(1, ...list.flatMap((row) => row.trail.filter((n): n is number => n !== null))) : undefined;
  return <div className="hw-fit fit" ref={box}>
    <ul className="hw-rows">{list.slice(0, shown).map((row) => <li key={row.href} className="rl" data-row="">
      <span className={`dot ${TONE[row.status]}`} aria-hidden="true" />
      <span className="hw-row-text"><a className="hw-row-link row-link" href={row.href}>{row.title}</a><span className="hw-row-sub">{row.secondary}</span></span>
      <Trend className="hw-row-trend" values={row.trail} max={top} label="" color={TOP_COLOR[sort]} />
      <Tick className="hw-row-value" value={row.value ?? ""} />
    </li>)}</ul>
    <More n={list.length - shown} href={`/app/containers?sort=${sort === "memory" ? "mem" : "cpu"}`} />
  </div>;
}

function Stacks() {
  const { groups, error } = useRows();
  const list = groups ? stackRows(groups) : [];
  const [box, shown] = useFit<HTMLDivElement>(list.length);
  if (!groups) return error ? waiting(error) : <WidgetSkeleton view="stacks" />;
  if (!list.length) return waiting("No stacks yet.");
  return <div className="hw-fit fit" ref={box}>
    <ul className="hw-rows">{list.slice(0, shown).map((row) => <li key={row.href} className="rl" data-row="">
      <span className={`dot ${TONE[row.status]}`} aria-hidden="true" />
      <span className="hw-row-text"><a className="hw-row-link row-link" href={row.href}>{row.title}</a></span>
      <Pips className="hw-row-pips" states={row.pips} label={row.secondary ?? ""} />
      <Tick className="hw-row-value" value={row.count} />
    </li>)}</ul>
    <More n={list.length - shown} href="/app/containers" />
  </div>;
}

/** The old Overview's "Last 24h": each stack's running count and strip. */
function Strips() {
  const { groups, error } = useRows();
  const strips = useStrips();
  const rows = groups && strips ? stripRows(groups, strips) : null;
  const [box, shown] = useFit<HTMLDivElement>(rows?.length ?? 0);
  if (!groups) return error ? waiting(error) : <WidgetSkeleton view="stacks" />;
  return <div className="hw-strips" data-testid="hobnail-strips">
    <p className="hw-strips-key" aria-hidden="true"><i className="o" />running<i className="w" />restarted<i className="b" />problem<i className="f" />stopped</p>
    {rows && strips ? <div className="hw-fit fit" ref={box}><ul className="hw-strip-list">{rows.slice(0, shown).map((row) => <li key={row.name} data-row="">
      <a className="hw-strip-name" href={row.href}>{row.title}</a>
      <span className="hw-strip-count num">{row.count}</span>
      <HealthStrip codes={row.codes} step={strips.step} label={row.title} />
    </li>)}</ul><More n={rows.length - shown} href="/app/containers" /></div>
      : strips ? waiting("Health strips fill in as history records (one cell per 15 minutes).") : <WidgetSkeleton view="strips" />}
  </div>;
}

function Memory() {
  const { rows, error } = useRows();
  const live = useLive();
  if (!rows) return error ? waiting(error) : <WidgetSkeleton view="memory" />;
  const memory = rows.flatMap((row) => {
    const mem = live(row).mem;
    return row.state === "running" && mem ? [{ name: row.name, title: row.title, stack: row.stack, mem }] : [];
  }).toSorted((a, b) => b.mem - a.mem);
  return memory.length ? <MemoryMap rows={memory} /> : waiting("No memory samples yet.");
}

/** The old Overview's host charts: the last hour, events marked; a drag
 * opens that window in History. Recharts loads lazily, near the viewport. */
function Charts() {
  const boot = useBootstrap();
  const [since] = useState(() => Math.floor(Date.now() / 1000) - 3600);
  const { data, error, scoped } = useOverview(since);
  if (scoped) return waiting("Host charts are not available with board-scoped access.");
  if (!data) return error ? waiting(error) : <WidgetSkeleton view="charts" />;
  if (!data.hour.length) return waiting("Host metrics are off in this Hobnail's configuration.");
  return <div className="hw-charts" data-testid="hobnail-charts">
    <NearCharts series={{ from: data.now - 3600, to: data.now, range: "1h", step: 0, cpu: [], mem: [], cpu_max: null, mem_max: null, markers: data.markers }}
      metrics={data.hour} recording={boot?.features.history ?? false}
      onZoom={(from, to) => navigate(`/app/history?from=${from}&to=${to}`)}
      onMarker={(id, at) => navigate(`/app/history?from=${at - 1800}&to=${at + 1800}#ev-${id}`)} />
  </div>;
}

/** The old Overview's header: who is here, when, and what changed since the
 * last visit (the last day on a first visit). */
function Activity({ preview }: { preview: boolean }) {
  const now = useNow();
  // Leaving is remembered as the visit the next look counts from (not from a picker preview).
  const look = useLook(!preview);
  const win = activityWindow(look.seen, look.at);
  const { data, error, scoped } = useOverview(win.since, useContainers().data);
  if (scoped) return waiting("Activity is not available with board-scoped access.");
  const date = new Date(now * 1000);
  // The board heading greets by the time of day; the tile leads with a
  // configured greeting, or else the date, so the line is not said twice.
  const day = date.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
  const cells = data ? [
    { n: data.starts_since, label: data.starts_since === 1 ? "start" : "starts", href: "/app/history#events", hot: false },
    { n: data.crashes_since, label: data.crashes_since === 1 ? "crash" : "crashes", href: "/app/history#events", hot: data.crashes_since > 0 },
    { n: data.alerts_since, label: data.alerts_since === 1 ? "alert" : "alerts", href: "/app/alerts", hot: data.alerts_since > 0 },
  ] : [];
  return <div className="hw-activity" data-testid="hobnail-activity">
    <div className="hw-hello">
      <strong className="hw-greeting">{data?.greeting || day}</strong>
      <span className="hw-today num">{data?.greeting ? `${day} · ` : ""}{date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
    </div>
    <p className="hw-window">{win.lastVisit ? <>Since you last looked, <RelativeTime at={win.since} /></> : "In the last 24 hours"}</p>
    {data ? <ul className="hw-counts hw-counts-3" aria-label="Since then">{cells.map(({ n, label, href, hot }) =>
      <li key={label}><a href={href} className="hw-count" data-hot={hot ? "" : undefined} data-zero={n === 0 ? "" : undefined}>
        <Tick value={String(n)} /><span>{label}</span>
      </a></li>)}
    </ul> : error ? waiting(error) : <WidgetSkeleton view="activity" />}
  </div>;
}

function Events({ options, expanded }: { options: HobnailOptions; expanded: boolean }) {
  const now = useNow();
  const { data: view } = useContainers();
  // A container that starts or stops changes the list: read the events again.
  const { data, error } = useRead<HistoryView>("/api/v1/history?range=24h&metric=none&events=all", undefined, HISTORY_POLL, undefined, view);
  const clean = options.clean ?? true;
  const names = new Set(view?.groups.flatMap((group) => group.containers.map((row) => row.name)));
  const items = data ? eventItems(data.events, names, now, { count: expanded ? 100 : options.count ?? 8, clean }) : [];
  const [box, shown] = useFit<HTMLDivElement>(items.length);
  // Events that arrive while the tile is open fade in, marked new.
  const [first, setFirst] = useState<ReadonlySet<number> | null>(null);
  if (data && !first) setFirst(new Set(items.map((item) => item.id)));
  if (!data) return error ? waiting(error) : <WidgetSkeleton view="events" />;
  if (!items.length) return waiting(clean ? "No container events in the last 24 hours." : "No crashes, kills or health changes in the last 24 hours.");
  return <div className="hw-fit fit" ref={box}>
    <ul className="hw-events" data-testid="hobnail-events">{items.slice(0, shown).map((item) => <li key={item.id} data-row="" data-tone={item.tone} data-new={first && !first.has(item.id) ? "" : undefined}>
      <span className={`dot ${item.tone === "neutral" ? "off" : item.tone}`} aria-hidden="true" />
      {item.href ? <a className="hw-ev-name" href={item.href}>{item.name}</a> : <span className="hw-ev-name">{item.name}</span>}
      <span className="hw-ev-what">{item.what}</span>
      <time className="hw-ev-when num" dateTime={new Date(item.at * 1000).toISOString()} title={new Date(item.at * 1000).toLocaleString()}>{item.when}</time>
      {item.logs ? <a className="hw-icon-link" href={item.logs} aria-label={`Logs of ${item.name} at that time`} title="Logs at that time"><ScrollTextIcon aria-hidden="true" /></a> : <span />}
    </li>)}</ul>
    <More n={items.length - shown} href="/app/history#events" />
  </div>;
}

function Logs({ options, expanded }: { options: HobnailOptions; expanded: boolean }) {
  const { rows } = useRows();
  const live = useLive();
  const [busy] = useState(() => options.container || (rows ? busiest(rows, live) : null));
  // The busiest container is chosen once per tile: a tail that jumps between containers reads as noise.
  const name = options.container || busy || (rows ? busiest(rows, live) : null);
  const count = expanded ? Math.max(100, options.count ?? 12) : options.count ?? 12;
  const [state, setState] = useState<{ name: string | null; lines: string[] | null; error: string }>({ name: null, lines: null, error: "" });
  useEffect(() => {
    if (!name) return;
    const controller = new AbortController();
    const load = async () => {
      if (document.hidden) return;
      try {
        const response = await fetch(`/api/logs/download?c=${encodeURIComponent(name)}&tail=${count}`, { credentials: "same-origin", signal: controller.signal });
        const text = await response.text();
        if (controller.signal.aborted) return;
        setState(response.ok ? { name, lines: logLines(text, count), error: "" } : { name, lines: null, error: text.trim() || `HTTP ${response.status}` });
      } catch {
        if (!controller.signal.aborted) setState((previous) => ({ ...previous, error: "Could not read the log." }));
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), LOG_POLL);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [name, count]);
  const lines = state.name === name ? state.lines : null;
  // A tail reads from the bottom: the newest line in view after each read.
  const log = useRef<HTMLPreElement>(null);
  useEffect(() => { if (log.current && lines?.length) log.current.scrollTop = log.current.scrollHeight; }, [lines]);
  if (!name) return rows ? waiting("No container is running.") : <WidgetSkeleton view="logs" />;
  return <div className="hw-logs" data-testid="hobnail-logs">
    <p className="hw-caption"><a href={logsHref(name)}>{name}</a>{!options.container && " · busiest now"}</p>
    {lines ? (lines.length ? <pre className="hw-log" ref={log}>{lines.join("\n")}</pre> : waiting("No log lines yet."))
      : state.error ? waiting(state.error) : <WidgetSkeleton view="logs" />}
  </div>;
}

function History({ options }: { options: HobnailOptions }) {
  const metric = options.metric ?? "cpu";
  const range = options.range ?? "6h";
  const system = useSystem();
  const { data, error } = useRead<HistoryView>(`/api/v1/history?range=${encodeURIComponent(range)}&metric=${encodeURIComponent(metric)}`, undefined, HISTORY_POLL);
  if (!data) return error ? waiting(error) : <WidgetSkeleton view="history" />;
  // The read every minute, then the live sample as "now" between reads.
  const frame = historyFrame(withLive(data.metrics[0]?.points ?? [], metric, system), metric);
  if (!frame) return waiting(data.recording ? "No samples in this range yet." : "History recording is off.");
  const label = `${METRIC_LABEL[metric] ?? metric}, ${range}`;
  return <div className="hw-history" data-testid="hobnail-history">
    <div className="hw-history-head">
      <strong><Tick value={frame.last} /></strong><span className="hw-caption">now</span>
      <span className="hw-history-peak">peak <b className="num">{frame.peak.value}</b> at {axisTime(frame.peak.at, range)}</span>
    </div>
    <div className="hw-plot">
      <span className="hw-axis-y" aria-hidden="true"><span>{frame.top}</span><span>0</span></span>
      <div className="hw-plot-area">
        <Trend className="hw-chart" values={frame.values} max={frame.max} label={label} color={`--ch-${CHART_COLOR[metric] ?? "cpu"}`} />
        <span className="hw-peak" style={{ left: `${frame.peak.x}%`, top: `${frame.peak.y}%` }} title={`Peak ${frame.peak.value}`} aria-hidden="true" />
      </div>
      <span className="hw-axis-x" aria-hidden="true"><span>{axisTime(frame.start, range)}</span><span>{axisTime(frame.end, range)}</span></span>
    </div>
  </div>;
}

/** Container counts, what needs you now, and the alerts of the last day. */
function Attention({ expanded }: { expanded: boolean }) {
  // Fixed at mount: the read refreshes on alerts, every 15 s and when a container changes.
  const [since] = useState(() => Math.floor(Date.now() / 1000) - DAY);
  const { data: view } = useContainers();
  const { data, error, scoped } = useOverview(since, view);
  const groups = view?.groups ?? null;
  // Expanded, every problem (the overview's rows, then the live list's), scrolling.
  const items = data ? (expanded ? allAttention(data.attention, groups) : data.attention) : [];
  const [box, fitted] = useFit<HTMLDivElement>(items.length, 0);
  const shown = expanded ? items.length : fitted;
  const [unfolded, setUnfolded] = useState<string | null>(null);
  const uid = useId();
  if (scoped) return waiting("Needs attention is not available with board-scoped access.");
  if (!data) return error ? waiting(error) : <WidgetSkeleton view="attention" />;
  const counts = attentionCounts(groups, data);
  const total = counts.running + counts.stopped;
  const cells = [
    { n: counts.running, label: "running", href: "/app/containers?state=running", hot: false },
    { n: counts.stopped, label: "stopped", href: "/app/containers?state=stopped", hot: false },
    { n: counts.problems, label: counts.problems === 1 ? "problem" : "problems", href: "/app/containers?state=problem", hot: counts.problems > 0 },
    { n: counts.firing, label: counts.firing === 1 ? "alert" : "alerts", href: "/app/alerts", hot: counts.firing > 0 },
  ];
  // Problems the list leaves out: those it has no row for, and rows with no room.
  const extra = hiddenAttention(items, shown, groups, counts.problems);
  return <div className="hw-attn" data-testid="hobnail-attention">
    <ul className="hw-counts" aria-label="Containers and alerts">{cells.map(({ n, label, href, hot }) =>
      <li key={href}><a href={href} className="hw-count" data-hot={hot ? "" : undefined} data-zero={n === 0 ? "" : undefined}>
        <Tick value={String(n)} /><span>{label}</span>
      </a></li>)}
    </ul>
    {items.length ? <div className="hw-fit fit" ref={box}><ul className="hw-attn-list">{items.slice(0, shown).map((item) => {
      const key = [item.name, item.reason, item.detail].join(":");
      const open = unfolded === key;
      return <li key={key} data-row="" data-open={open ? "" : undefined}>
        <CardButton type="button" className="hw-attn-head" aria-expanded={open} aria-controls={`${uid}-${item.name}`} onClick={() => setUnfolded(open ? null : key)}>
          <span className={`dot ${item.severity}`} aria-hidden="true" />
          <span className="hw-attn-name" title={item.title}>{item.title}</span>
          <span className="hw-attn-why">{item.detail}</span>
          <span className="hw-attn-when num">{item.since !== null && <RelativeTime at={item.since} />}</span>
          <ChevronDownIcon className="hw-chev" aria-hidden="true" />
        </CardButton>
        <div className="fold" id={`${uid}-${item.name}`}><div>
          <pre className="snip">{item.detail}{item.probe && `\n${item.probe}`}</pre>
          <p className="hw-attn-acts">
            {item.container && <a className="btn sm btn-default" href={logsHref(item.name, item.since)}><ScrollTextIcon aria-hidden="true" />Open logs</a>}
            {item.container ? <CardButton type="button" className="btn sm" onClick={() => openPeek(item.name)}>Details</CardButton> : <a className="btn sm" href={item.href}>Open</a>}
          </p>
        </div></div>
      </li>;
    })}
    </ul></div> : !data.known ? waiting("Nothing to check yet: Docker isn’t connected.")
      : <p className="hw-ok"><CheckIcon aria-hidden="true" />{total ? <>All clear <span>· {plural(total, "container")}, nothing needs you</span></> : "No containers yet"}</p>}
    <p className="hw-attn-foot">
      {extra.problems > 0 && <a href="/app/containers?state=problem">{plural(extra.problems, "more problem")}</a>}
      {extra.other > 0 && <span>{plural(extra.other, "more item")} in expanded view</span>}
      {counts.cleanStops > 0 && <a href="/app/containers?state=stopped">{counts.cleanStops} stopped cleanly</a>}
      <a href="/app/alerts">{data.alerts_since ? `${plural(data.alerts_since, "alert")} in 24 h` : "No alerts in 24 h"}</a>
    </p>
  </div>;
}

/** Docker's disk use and what could be reclaimed. Asked when the tile is
 * drawn, then polled while Docker measures. The server caches the
 * result and never schedules a measurement on its own,
 * so a board nobody has open costs nothing. Not in the picker's gallery,
 * where browsing would measure. The tile's own title link is the way to
 * the Host section; the body is text only. */
function DockerDiskTile({ preview }: { preview: boolean }) {
  const boot = useBootstrap();
  const [interval, setIntervalMs] = useState(DISK_POLL_MS);
  const { data, error, errorCode } = useRead<DockerDisk>(diskAvailable(boot) && !preview ? DISK_PATH : null, undefined, interval);
  const measuring = errorCode === "docker_measuring" || (!error && data?.measuring);
  const next = measuring ? MEASURING_POLL_MS : error || data?.last_error ? DISK_RETRY_MS : DISK_POLL_MS;
  if (next !== interval) setIntervalMs(next);
  const rows = data ? tileRows(data.summary) : [];
  // Whole rows only, as every list tile (a wall's larger text fits fewer).
  const [box, shown] = useFit<HTMLDivElement>(rows.length, 0);
  if (boot?.scoped) return waiting("Docker disk is not available with board-scoped access.");
  if (boot && !boot.features.docker) return waiting("Docker discovery is off in the config, so its disk use is not measured.");
  if (preview) return waiting("What Docker’s images, containers, volumes and build cache take, and how much could be reclaimed. Measured once the tile is on a board.");
  if (!data && measuring) return waiting("Measuring Docker’s disk use…");
  if (!data) return error ? waiting(`${error} The tile asks again every minute.`) : <WidgetSkeleton view="docker_disk" />;
  const s = data.summary;
  return <div className="hw-disk" data-testid="hobnail-docker-disk">
    <p className="hw-disk-head">
      <strong className="num">{s.reclaimable > 0 ? bytes(s.reclaimable) : "Nothing"}</strong><span>{s.reclaimable > 0 ? "reclaimable" : "to reclaim"}</span>
    </p>
    {rows.length > 0 && <div className="hw-fit fit" ref={box}><dl className="hw-disk-rows">{rows.slice(0, shown).map((row) => <div key={row.key} data-row=""><dt>{row.label}</dt><dd className="num">{bytes(row.reclaimable)}</dd></div>)}</dl></div>}
    <p className="hw-caption">{diskCaption(s)}, measured <RelativeTime at={data.at} /></p>
  </div>;
}

/** `preview`: drawn in the picker's gallery (inert); nothing is remembered. */
export function HobnailWidget({ view, options, preview = false, expanded = false }: { view: string; options: HobnailOptions; preview?: boolean; expanded?: boolean }) {
  let body: ReactNode;
  switch (view) {
    case "pulse": body = <PulseWidget />; break;
    case "activity": body = <Activity preview={preview} />; break;
    case "attention": body = <Attention expanded={expanded} />; break;
    case "host": body = <Host />; break;
    case "strips": body = <Strips />; break;
    case "memory": body = <Memory />; break;
    case "charts": body = <Charts />; break;
    case "containers": body = <Containers options={options} expanded={expanded} />; break;
    case "stacks": body = <Stacks />; break;
    case "events": body = <Events options={options} expanded={expanded} />; break;
    case "logs": body = <Logs options={options} expanded={expanded} />; break;
    case "history": body = <History options={options} />; break;
    case "docker_disk": body = <DockerDiskTile preview={preview} />; break;
    default: body = waiting("This Hobnail widget needs a newer page. Reload to update.");
  }
  return <div className="widget-content hobnail-widget" data-view={view}>{body}</div>;
}
