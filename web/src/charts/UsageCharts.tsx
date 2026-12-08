// The usage and history charts, drawn as plain SVG: no chart library.
// The container page, the Host and History pages and the Hobnail board
// widget reach this module through a lazy import (NearCharts), so it is its
// own chunk and stays off the first route.
//
// A chart is a static plot (grid, axes, max band, fill, line, lone points,
// event marker lines), drawn from linear scales over the window, plus a
// hover layer (crosshair, active dot, tooltip). The hover layer is the only
// part that changes while the pointer moves: charts sharing a `sync` id
// follow one hovered time (a tiny store below), so moving across one chart
// re-renders the small overlays of all of them, never their plots.
// Lines break at the empty rows chartRows puts into gaps, and the tooltip
// there says "no data". Drag to zoom (pointer events on the plot: mouse,
// touch and pen; a tap under 8 px is no zoom; Esc cancels; the selection is
// an HTML overlay). Event markers are dashed lines in the SVG and named
// HTML buttons on the plot's floor. With the plot focused, the arrow keys
// (Home, End) step the crosshair and a live region reads the value.
import { memo, startTransition, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";

import type { HistoryMetric } from "../api/gen/HistoryMetric.ts";
import type { SeriesSet } from "../api/gen/SeriesSet.ts";
import { Button } from "../ui/Button.tsx";
import { bytes, pct } from "../format/index.ts";
import { toggleLayer, useLayersOff, type Layer } from "../ui/chartLayers.ts";
import { chartMarkers, chartRows, clipRows, lonePoints, nearest, rowsForWidth, tickLabel, ticks, yTop, zoomTo, type ChartRow, type Marker } from "./series.ts";
import "./charts.css";

export interface UsageChartsProps {
  series: Omit<SeriesSet, "range"> & Partial<Pick<SeriesSet, "range">>;
  /** A drag selected this window. */
  onZoom: (from: number, to: number) => void;
  /** A marker was activated: open its timeline row (`id`), at `at`. */
  onMarker: (id: number, at: number) => void;
  /** History is recording at all (else the empty charts say so). */
  recording?: boolean;
  metrics?: HistoryMetric[];
  /** Each chart shows its own layer toggles (false: the page has them in its range bar). */
  legend?: boolean;
}

type Kind = "cpu" | "mem";
type Unit = "pct" | "bytes" | "rate" | "scalar" | "temp";
const HISTORY: Record<string, [string, Unit]> = {
  mem_pct: ["Memory of limit", "pct"], log_error: ["Log errors", "scalar"], log_warn: ["Log warnings", "scalar"],
  cpu: ["CPU", "pct"], load1: ["Load (1 min)", "scalar"], mem: ["Memory", "bytes"],
  swap: ["Swap", "bytes"], disk: ["Disk used", "pct"], temp: ["Temperature", "temp"],
  net_rx: ["Network in", "rate"], net_tx: ["Network out", "rate"],
  throttled: ["Throttled periods", "pct"], cache: ["Page cache", "bytes"],
  anon: ["Anonymous memory", "bytes"], memory_limit: ["Memory limit", "bytes"],
  oom: ["OOM kills", "scalar"], block_read: ["Block read", "rate"],
  block_write: ["Block write", "rate"], pids: ["PIDs", "scalar"],
};

function metricLabel(key: string): [string, Unit] {
  const known = HISTORY[key];
  if (known) return known;
  const prefix = key.split(".")[0];
  if (prefix === "cpu" || prefix === "psi" || key.endsWith(".util")) return [key, "pct"];
  if (prefix === "temp") return [key.slice(5), "temp"];
  if (prefix === "mount" || prefix === "mem") return [key, "bytes"];
  if (prefix === "net" || prefix === "disk") return [key, "rate"];
  return [key, "scalar"];
}

function axisTrim(v: number): string {
  return String(Math.round(v * 100) / 100);
}

function format(unit: Unit, v: number): string {
  switch (unit) {
    case "pct": return pct(v);
    case "bytes": return bytes(v);
    case "rate": return `${bytes(v)}/s`;
    case "temp": return `${axisTrim(v)} °C`;
    case "scalar": return axisTrim(v);
  }
}

const Y_AXIS_WIDTH = 56;
const CHART_H = 180;
const PLOT_TOP = 10;
const PLOT_RIGHT = 10;
/** The plot's floor (the X axis labels sit below it), where the event marks sit. */
const PLOT_BOTTOM = CHART_H - 30;

// ---- the shared hovered time, per sync id ----

interface HoverState { t: number | null; listeners: Set<() => void>; subscribe: (l: () => void) => () => void; read: () => number | null }
const hovers = new Map<string, HoverState>();
function hoverOf(id: string): HoverState {
  let h = hovers.get(id);
  if (!h) {
    const listeners = new Set<() => void>();
    const state: HoverState = {
      t: null,
      listeners,
      subscribe: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
      read: () => state.t,
    };
    hovers.set(id, h = state);
  }
  return h;
}
function setHover(id: string, t: number | null) {
  const h = hoverOf(id);
  if (h.t === t) return;
  h.t = t;
  for (const l of h.listeners) l();
}
function useHover(id: string): number | null {
  const h = hoverOf(id);
  return useSyncExternalStore(h.subscribe, h.read, h.read);
}

const switchLayer = (l: Layer) => startTransition(() => toggleLayer(l));

export default function UsageCharts({ series, onZoom, onMarker, recording = true, metrics, legend = true }: UsageChartsProps) {
  const rows = useMemo(() => chartRows(series), [series]);
  const markers = useMemo(() => chartMarkers(series.markers, series.from, series.to), [series]);
  const { from, to } = series;
  const axis = useMemo(() => {
    const marks = ticks(from, to);
    return { marks, label: (t: number) => tickLabel(t, to - from) };
  }, [from, to]);
  const off = useLayersOff();
  const common = { series, markers, axis, off, toggle: switchLayer, onZoom, onMarker, recording, legend };
  return <div className="charts two">
    {metrics ? metrics.map((metric) => {
      const [title, unit] = metricLabel(metric.key);
      return <HistoryChart key={metric.key} metric={metric} title={title} unit={unit} {...common} />;
    }) : <>
      <OneChart kind="cpu" title="CPU" rows={rows} {...common} />
      <OneChart kind="mem" title="Memory" rows={rows} {...common} />
    </>}
  </div>;
}

function HistoryChart({ metric, ...props }: Omit<OneProps, "kind" | "rows"> & { metric: HistoryMetric }) {
  const rows = useMemo(() => chartRows({
    step: metric.step, cpu: metric.points, cpu_max: metric.max,
    mem: metric.yesterday ?? [], mem_max: null,
  }), [metric]);
  return <OneChart {...props} kind="cpu" rows={rows} testKey={metric.key} compare={metric.yesterday !== null} sync="history" />;
}

interface OneProps {
  kind: Kind;
  title: string;
  unit?: Unit;
  testKey?: string;
  compare?: boolean;
  sync?: string;
  rows: ChartRow[];
  series: Omit<SeriesSet, "range"> & Partial<Pick<SeriesSet, "range">>;
  markers: Marker[];
  axis: { marks: number[]; label: (t: number) => string };
  off: readonly string[];
  toggle: (l: Layer) => void;
  legend: boolean;
  onZoom: (from: number, to: number) => void;
  onMarker: (id: number, at: number) => void;
  recording: boolean;
}

/** The plot's linear scales; `x`/`y` map a time and a value to pixels. */
interface Scales { x: (t: number) => number; y: (v: number) => number; left: number; right: number; width: number }

const OneChart = memo(function OneChart({ kind, title, rows: allRows, series, markers, axis, off, toggle, onZoom, onMarker, recording, legend, unit = kind === "cpu" ? "pct" : "bytes", testKey = kind, compare = false, sync = "ctr-usage" }: OneProps) {
  const bandKey = kind === "cpu" ? "cpuBand" : "memBand";
  const { from, to } = series;
  // Only the window's rows: nothing is drawn outside the plot.
  const rows = useMemo(() => clipRows(allRows, from, to), [allRows, from, to]);
  const values = useMemo(() => rows.flatMap((row) => row[kind] ?? []), [rows, kind]);
  const last = values.at(-1) ?? null;
  const hasBand = rows.some((row) => row[bandKey] !== null);
  const showAvg = !off.includes("avg");
  const showMax = hasBand && !off.includes("max");
  const showCompare = compare && !off.includes("cmp");
  // A percentage that stays within 100 % (a core, a disk's busy time) tops out at 100 %.
  const cap = unit === "pct" ? 100 : Infinity;
  const top = useMemo(() => Math.max(yTop(rows, kind, showMax, cap), showCompare ? yTop(rows, "mem", false, cap) : 0), [rows, kind, showMax, showCompare, cap]);
  const bottom = unit === "temp" ? Math.min(0, ...values, ...rows.map((row) => showCompare ? row.mem ?? 0 : 0)) : 0;
  const span = to - from;
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const plotWidth = width - Y_AXIS_WIDTH - PLOT_RIGHT;
  const hasValues = last !== null || (showCompare && rows.some((row) => row.mem !== null));
  useEffect(() => {
    const canvas = wrap.current;
    if (!hasValues || !canvas) return;
    const size = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.floor(entry.contentRect.width));
    });
    size.observe(canvas);
    return () => size.disconnect();
  }, [hasValues]);

  const scales = useMemo<Scales | null>(() => {
    if (plotWidth <= 0) return null;
    const h = PLOT_BOTTOM - PLOT_TOP;
    const range = top - bottom || 1;
    const dt = Math.max(1, span);
    return {
      x: (t) => Y_AXIS_WIDTH + ((t - from) / dt) * plotWidth,
      y: (v) => PLOT_BOTTOM - ((v - bottom) / range) * h,
      left: Y_AXIS_WIDTH,
      right: Y_AXIS_WIDTH + plotWidth,
      width: plotWidth,
    };
  }, [plotWidth, top, bottom, from, span]);
  const plotRows = useMemo(() => plotWidth > 0 ? rowsForWidth(rows, from, to, plotWidth) : [], [rows, from, to, plotWidth]);

  const selection = useRef<HTMLDivElement>(null);
  const drag = useRef<(() => void) | null>(null);
  useEffect(() => () => drag.current?.(), []);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (e.target instanceof Element && e.target.closest(".mk")) return;
    const box = wrap.current;
    const sel = selection.current;
    if (!box || plotWidth <= 0 || !sel || drag.current) return;
    if (e.pointerType === "mouse") e.preventDefault();
    const r0 = box.getBoundingClientRect();
    const left = r0.left + Y_AXIS_WIDTH;
    const x0 = e.clientX - left;
    const end = (commitX: number | null) => {
      const d = drag.current;
      if (!d) return;
      d();
      drag.current = null;
      sel.hidden = true;
      if (commitX === null) return;
      const z = zoomTo(x0, commitX, plotWidth, from, to);
      if (z) onZoom(z.from, z.to);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      const x1 = ev.clientX - left;
      const a = Math.max(0, Math.min(x0, x1));
      const b = Math.min(plotWidth, Math.max(x0, x1));
      sel.hidden = b - a < 3;
      if (!sel.hidden) {
        sel.style.left = `${Y_AXIS_WIDTH + a}px`;
        sel.style.width = `${b - a}px`;
      }
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId === e.pointerId) end(ev.clientX - left);
    };
    const cancel = (ev: PointerEvent) => {
      if (ev.pointerId === e.pointerId) end(null);
    };
    const key = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        end(null);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    drag.current = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
    };
  };

  // Hover: one update per frame, as a time, shared with the synced charts.
  const frame = useRef(0);
  const pointerX = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const box = wrap.current;
    if (!box || plotWidth <= 0) return;
    pointerX.current = e.clientX - box.getBoundingClientRect().left - Y_AXIS_WIDTH;
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const px = pointerX.current;
      setHover(sync, px < 0 || px > plotWidth ? null : from + (px / plotWidth) * span);
    });
  };
  const onPointerLeave = () => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    setHover(sync, null);
  };
  const [reading, setReading] = useState(false);
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!plotRows.length) return;
    const now = hoverOf(sync).t;
    const at = now === null ? -1 : nearest(plotRows, now);
    const step = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const next = at < 0 ? (step > 0 ? 0 : plotRows.length - 1) : Math.max(0, Math.min(plotRows.length - 1, at + step));
    setReading(true);
    setHover(sync, (plotRows[next] as ChartRow).t);
  };

  const summary =
    last === null
      ? `${title}: no data in this window`
      : `${title}: last ${format(unit, last)}, highest ${format(unit, Math.max(...values))}, lowest ${format(unit, Math.min(...values))}`;

  return (
    <figure className={`chart ch-${kind}`} data-testid={`chart-${testKey}`} aria-label={summary}>
      <figcaption className="ch-h">
        <span className="ch-t">{title}</span>
        <span className="ch-v num">{last === null ? "—" : format(unit, last)}</span>
        {legend && <fieldset className="ch-lg">
          <legend className="sr">{`${title} layers`}</legend>
          <Button variant="ghost" size="sm" className="lg avg" aria-pressed={showAvg} onClick={() => toggle("avg")}>
            Average
          </Button>
          {hasBand && (
            <Button variant="ghost" size="sm" className="lg max" aria-pressed={!off.includes("max")} onClick={() => toggle("max")}>
              Max
            </Button>
          )}
          {compare && <Button variant="ghost" size="sm" className="lg" aria-pressed={showCompare} onClick={() => toggle("cmp")}>Yesterday</Button>}
        </fieldset>}
      </figcaption>
      {!hasValues ? (
        <p className="ch-empty muted">
          {recording ? "No data in this window." : "History is off: nothing is recorded, so there is nothing to draw."}
        </p>
      ) : (
        // A focusable plot: the arrow keys read it, a drag zooms (the chart's
        // summary is the figure's name). No ARIA role fits a plot read by keys.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex, jsx-a11y/no-noninteractive-element-interactions
        <div className="ch-canvas" ref={wrap} tabIndex={0} role="group" aria-label={`${title} plot: arrow keys read the values`}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerLeave={onPointerLeave}
          onKeyDown={onKeyDown} onBlur={() => { if (reading) { setReading(false); setHover(sync, null); } }}>
          {scales && <Plot rows={plotRows} kind={kind} scales={scales} bottom={bottom} top={top} unit={unit} axis={axis}
            showAvg={showAvg} showMax={showMax} showCompare={showCompare} markers={markers} />}
          {scales && <HoverLayer sync={sync} rows={plotRows} kind={kind} unit={unit} scales={scales} compare={showCompare}
            span={span} markers={markers} reading={reading} showAvg={showAvg} />}
          <div className="ch-sel" ref={selection} hidden aria-hidden="true" />
          {scales && markers.length > 0 && (
            <div className="ch-marks" style={{ left: Y_AXIS_WIDTH, width: plotWidth, top: PLOT_BOTTOM }}>
              {markers.map((m) => {
                const left = ((m.at - from) / Math.max(1, span)) * 100;
                if (!(left >= 0 && left <= 100)) return null;
                return (
                  <Button
                    key={m.id}
                    type="button"
                    className={`mk ${m.level}`}
                    style={{ left: `${left}%` }}
                    title={m.label}
                    aria-label={m.label}
                    onClick={() => onMarker(m.id, m.at)}
                  />
                );
              })}
            </div>
          )}
        </div>
      )}
    </figure>
  );
});

/** A path through the rows' values, broken at every null (a gap). */
function linePath(rows: readonly ChartRow[], key: Kind, s: Scales): string {
  let d = "";
  let open = false;
  for (const row of rows) {
    const v = row[key];
    if (v === null) { open = false; continue; }
    d += `${open ? "L" : "M"}${s.x(row.t).toFixed(1)},${s.y(v).toFixed(1)}`;
    open = true;
  }
  return d;
}

/** The soft fill under the line, broken where the line breaks. */
function areaPath(rows: readonly ChartRow[], key: Kind, s: Scales, floor: number): string {
  const base = s.y(floor).toFixed(1);
  let d = "";
  let run: string[] = [];
  let first = "", last = "";
  const close = () => {
    if (run.length > 1) d += `M${first},${base}L${run.join("L")}L${last},${base}Z`;
    run = [];
  };
  for (const row of rows) {
    const v = row[key];
    if (v === null) { close(); continue; }
    const px = s.x(row.t).toFixed(1);
    if (!run.length) first = px;
    last = px;
    run.push(`${px},${s.y(v).toFixed(1)}`);
  }
  close();
  return d;
}

/** The band between the average and the bucket maximum. */
function bandPath(rows: readonly ChartRow[], key: "cpuBand" | "memBand", s: Scales): string {
  let d = "";
  let high: string[] = [];
  let low: string[] = [];
  const close = () => {
    if (high.length) d += `M${high.join("L")}L${low.toReversed().join("L")}Z`;
    high = [];
    low = [];
  };
  for (const row of rows) {
    const band = row[key];
    if (!band) { close(); continue; }
    const px = s.x(row.t).toFixed(1);
    high.push(`${px},${s.y(band[1]).toFixed(1)}`);
    low.push(`${px},${s.y(band[0]).toFixed(1)}`);
  }
  close();
  return d;
}

interface PlotProps {
  rows: ChartRow[]; kind: Kind; scales: Scales; bottom: number; top: number; unit: Unit;
  axis: { marks: number[]; label: (t: number) => string };
  showAvg: boolean; showMax: boolean; showCompare: boolean; markers: Marker[];
}

/** The static plot: it redraws only when the data, the size or a layer changes. */
const Plot = memo(function Plot({ rows, kind, scales: s, bottom, top, unit, axis, showAvg, showMax, showCompare, markers }: PlotProps) {
  const yTicks = [bottom, (top + bottom) / 2, top];
  const lone = showAvg ? lonePoints(rows, kind) : [];
  const yLabel = (v: number) => v === 0 ? "0" : format(unit, v);
  return <svg className="ch-svg" width={s.right + PLOT_RIGHT} height={CHART_H} aria-hidden="true">
    <g className="ch-grid">{yTicks.map((v) => {
      const py = s.y(v);
      return <line key={v} x1={s.left} x2={s.right} y1={py} y2={py} />;
    })}</g>
    <g className="ch-ticks">
      {yTicks.map((v) => <text key={v} className="ch-tick" x={s.left - 8} y={s.y(v)} dy="0.355em" textAnchor="end">{yLabel(v)}</text>)}
      {axis.marks.map((t) => <text key={t} className="ch-tick" x={s.x(t)} y={PLOT_BOTTOM + 8} dy="0.71em" textAnchor="middle">{axis.label(t)}</text>)}
    </g>
    {showMax && <path d={bandPath(rows, kind === "cpu" ? "cpuBand" : "memBand", s)} fill="currentColor" fillOpacity={.16} />}
    {showAvg && <path className="ch-area" d={areaPath(rows, kind, s, bottom)} fill="currentColor" />}
    {showAvg && <path className="ch-line" d={linePath(rows, kind, s)} fill="none" stroke="currentColor" strokeWidth={2} />}
    {showCompare && <path className="ch-line" d={linePath(rows, "mem", s)} fill="none" stroke="currentColor" strokeOpacity={0.55} strokeDasharray="4 3" />}
    {lone.map((i) => {
      const row = rows[i] as ChartRow;
      return <circle key={row.t} cx={s.x(row.t)} cy={s.y(row[kind] as number)} r={2.5} fill="currentColor" />;
    })}
    <g className="ch-mlines">{markers.map((m) => {
      const px = s.x(m.at);
      if (!(px >= s.left && px <= s.right)) return null;
      return <line key={m.id} className={`mk-l ${m.level}`} x1={px} x2={px} y1={PLOT_TOP} y2={PLOT_BOTTOM} />;
    })}</g>
  </svg>;
});

let tipDate: Intl.DateTimeFormat | undefined;

interface HoverProps {
  sync: string; rows: ChartRow[]; kind: Kind; unit: Unit; scales: Scales; compare: boolean;
  span: number; markers: Marker[]; reading: boolean; showAvg: boolean;
}

/** The crosshair, active dot and tooltip at the shared hovered time (HTML over the plot). */
function HoverLayer({ sync, rows, kind, unit, scales: s, compare, span, markers, reading, showAvg }: HoverProps) {
  const t = useHover(sync);
  const at = t === null ? -1 : nearest(rows, t);
  const row = rows[at];
  if (!row) return reading ? <span className="sr" aria-live="polite" /> : null;
  const px = s.x(row.t);
  const v = row[kind];
  const max = (kind === "cpu" ? row.cpuBand : row.memBand)?.[1];
  // A marker within 1 % of the window from the crosshair says what happened (OV-17).
  const mk = markers.find((m) => Math.abs(m.at - row.t) <= span / 100);
  const when = span <= 86400 ? tickLabel(row.t, span)
    : (tipDate ??= new Intl.DateTimeFormat([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })).format(row.t * 1000);
  const value = typeof v === "number" ? format(unit, v) : "no data";
  // The tip sits right of the crosshair, or left of it past 60 % of the plot.
  const flip = px - s.left > s.width * 0.6;
  return <>
    <div className="ch-cursor" data-testid="crosshair" style={{ left: px, top: PLOT_TOP, height: PLOT_BOTTOM - PLOT_TOP }} aria-hidden="true" />
    {showAvg && typeof v === "number" && <div className="ch-dot" style={{ left: px, top: s.y(v) }} aria-hidden="true" />}
    <div className={`ch-tip${flip ? " flip" : ""}`} data-testid="chart-tooltip" style={{ left: px }} aria-hidden="true">
      <span className="ch-tip-t">{when}</span>
      <span className="ch-tip-v">{value}</span>
      {typeof max === "number" && <span className="ch-tip-m">max {format(unit, max)}</span>}
      {compare && typeof row.mem === "number" && <span className="ch-tip-m">yesterday {format(unit, row.mem)}</span>}
      {mk && <span className="ch-tip-mk">{mk.label}</span>}
    </div>
    {reading && <span className="sr" aria-live="polite">{`${when}: ${value}${typeof max === "number" ? `, max ${format(unit, max)}` : ""}${mk ? `. ${mk.label}` : ""}`}</span>}
  </>;
}
