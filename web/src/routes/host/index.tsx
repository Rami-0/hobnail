import { logsHref } from "../../app/paths.ts";
import { LockIcon, ServerOffIcon } from "lucide-react";
import { PageHeader } from "../../ui/PageHeader.tsx";
import { lazy, memo, useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { NearCharts } from "../container/NearCharts.tsx";
import type { HostValue } from "../../api/gen/HostValue.ts";
import type { HostView } from "../../api/gen/HostView.ts";
import type { HostHistory } from "../../api/gen/HostHistory.ts";
import { navigate, useRoute } from "../../app/router.ts";
import { bytes, duration, pct } from "../../format/index.ts";
import { useBootstrap, useNow, watchReadTopic } from "../../live/index.ts";
import { useRead } from "../../live/read.ts";
import { Button } from "../../ui/Button.tsx";
import { RelativeTime } from "../../ui/RelativeTime.tsx";
import { EmptyState, Note } from "../../ui/Note.tsx";
import { LayerChips } from "../container/LayerChips.tsx";
import { ChartPlaceholder, Meter } from "../../ui/Sparkline.tsx";
import { RANGES, windowSteps } from "../history/window.ts";
import { DOCKER_DOCS } from "../../app/docs.ts";
import { hostStatsUnavailable } from "./available.ts";
import { LoadBoundary } from "../../ui/LoadBoundary.tsx";
import { diskAvailable } from "./disk.ts";
import { apiQuery, parseWindow } from "../container/range.ts";
import { historyHref } from "../container/events.ts";
import "../../styles/sheet.css";
import "../history/history.css";
import "./host.css";

// Docker disk sits below the fold and asks Docker only once in view: its
// code (and the copy helpers) loads after the page, off the first paint.
const LazyDockerDisk = lazy(() => import("./DockerDisk.tsx").then((m) => ({ default: m.DockerDisk })));
const DockerDisk = () => <LoadBoundary fallback={null}><LazyDockerDisk /></LoadBoundary>;
import { SegThumb } from "../../ui/SegThumb.tsx";
import { useGlides } from "../../ui/useGlides.ts";

const HISTORY = [["cpu", "CPU"], ["psi", "Pressure"], ["mem swap", "Memory"], ["disk mount", "Disks"], ["net", "Network"], ["temp", "Temperatures"]];

function format(value: number | null, unit: string): string {
  if (value === null) return "—";
  if (unit === "pct") return pct(value);
  if (unit === "bytes") return bytes(value);
  if (unit === "rate") return `${bytes(value)}/s`;
  if (unit === "temp") return `${value.toFixed(1)} °C`;
  if (unit === "mbps") return `${value} Mbit/s`;
  if (unit === "rpm") return `${Math.round(value)} rpm`;
  if (unit === "per_sec") return `${value.toFixed(1)}/s`;
  return String(value);
}

/**
 * One bar per core. A bar is scaled (a compositor-only transform) and
 * glides only on a real move, so an open Host page does not lay out or
 * animate on every sample (R-02).
 */
function Cores({ cores }: { cores: HostValue[] }) {
  const glide = useGlides(Object.fromEntries(cores.map((entry) => [entry.label, entry.value])));
  return <ul className="cores" aria-label="CPU cores">{cores.map((entry) => <li key={entry.label} title={`${entry.label}: ${format(entry.value, entry.unit)}`}>
    <span className="core-bar" aria-hidden="true"><i className={glide[entry.label] ? "moving" : undefined} style={{ transform: `scaleY(${Math.max(0, Math.min(100, entry.value ?? 0)) / 100})` }} />
      <small>{entry.label.replace(/^Core /, "")}</small></span>
    <b>{format(entry.value, entry.unit)}</b>
    <span className="sr">{entry.label}</span>
  </li>)}</ul>;
}

export default function Host() {
  const boot = useBootstrap();
  const allowed = boot?.scoped === false;
  const disk = diskAvailable(boot);
  const { data: initial, error } = useRead<HostView>(allowed ? "/api/v1/host" : null);
  const [live, setLive] = useState<HostView>();
  useEffect(() => {
    if (!allowed) return;
    let release: (() => void) | undefined;
    const sync = () => {
      release?.();
      release = document.hidden ? undefined : watchReadTopic("host", (value) => setLive(value as HostView));
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => { document.removeEventListener("visibilitychange", sync); release?.(); };
  }, [allowed]);
  if (boot?.scoped) return <div className="page narrow"><div className="card-list"><EmptyState compact level={2} icon={<LockIcon aria-hidden="true" />} title="Host is unavailable with board-scoped access.">Ask the owner if you need it.</EmptyState></div></div>;
  const host = live ?? initial;
  const facts = new Map(host?.groups.map((group) => [group.name, group.values]));
  const memory = new Map(facts.get("Memory")?.map((entry) => [entry.label, entry.value]));
  const used = memory.get("Used");
  const total = memory.get("Total");
  const viewer = boot?.role === "viewer";
  const cores = facts.get("CPU cores") ?? [];
  const groupsMax = Math.max(1, ...(host?.process_groups ?? []).map((g) => g.cpu_pct ?? 0));
  if (host && hostStatsUnavailable(host)) return <div className="page hx" data-testid="host">
    <PageHeader title="Host" description={host.hostname} />
    {error && <Note kind="bad">{error}</Note>}
    <div className="card-list hx-none"><EmptyState level={2} icon={<ServerOffIcon aria-hidden="true" />} title="Host stats aren’t available here" testId="host-unavailable"
      actions={<a className="btn btn-outline" href={DOCKER_DOCS} target="_blank" rel="noreferrer">How to set it up<span className="sr"> (opens in a new tab)</span></a>}>
      <p>Hobnail reads CPU, memory, disks and sensors from the host’s /proc and /sys, and it can’t see them in this install.</p>
      <p>In Docker, mount them read-only the way the provided compose file does: <code className="wrap">-v /proc:/host/proc:ro -v /sys:/host/sys:ro</code></p>
      <p>On Docker Desktop (macOS, Windows) they describe Docker’s Linux VM rather than your computer.</p>
    </EmptyState></div>
    {disk && <DockerDisk />}
  </div>;
  return <div className="page hx" data-testid="host">
    <PageHeader title="Host" description={host
      ? <>{host.hostname}, updated <RelativeTime at={host.at} />, up {duration(host.uptime_secs)}. Rates are averages since the previous reading.</>
      : "Live kernel metrics for this machine."} />
    {error && <Note kind="bad">{error}</Note>}
    {host ? <>
      <div className="duo stretch">
        <section className="card hx-cpu" data-testid="host-sample" data-sampled-at={host.at}>
          <div className="ch"><h2>CPU</h2><span className="dim">load {host.load.map((n) => n.toFixed(2)).join(", ")}</span></div>
          <div className="cbody">
            <div className="big">{pct(host.cpu_pct)}<small>busy, {host.cpu_cores} cores</small></div>
            <Meter value={host.cpu_pct ?? 0} max={100} label="Total CPU usage" className="m-cpu thick" />
            <div className="legendline">{facts.get("CPU time")?.map((entry) => <span key={entry.label}>
              <i className="hs" style={{ "--hs": SPLIT[entry.label] ?? "var(--muted-foreground)" } as CSSProperties} aria-hidden="true" />{entry.label} <b>{format(entry.value, entry.unit)}</b>
            </span>)}</div>
            {cores.length > 0 && <Cores cores={cores} />}
          </div>
        </section>
        <section className="card hx-mem">
          <div className="ch"><h2>Memory</h2><span className="dim">{format(used ?? null, "bytes")} of {format(total ?? null, "bytes")}</span></div>
          <div className="cbody">
            <div className="big">{total ? pct(((used ?? 0) / total) * 100) : "—"}<small>in use</small></div>
            <Meter value={used ?? 0} max={total || 1} label="Memory in use" className="m-mem thick" />
            <div className="card-list inset">
              <Facts values={facts.get("Memory")?.filter((entry) => !["Used", "Total"].includes(entry.label))} />
              <details className="line-fold hx-more" data-testid="host-disclosure"><summary>Paging activity</summary><Facts values={facts.get("Paging activity")} /></details>
            </div>
          </div>
        </section>
      </div>
      <div className="duo">
        <section className="sec">
          <div className="sec-h"><h2>Pressure stall</h2></div>
          <Pressure values={facts.get("Pressure")} />
        </section>
        <section className="sec">
          <div className="sec-h"><h2>Sensors</h2></div>
          <div className="card-list">{facts.has("Sensors") ? facts.get("Sensors")?.map((entry) => <div className="line" key={entry.label}>
            <span className="grow">{entry.label}</span>
            {entry.unit === "temp" && <Meter value={entry.value ?? 0} max={100} label={entry.label} className="m-temp" />}
            <b>{format(entry.value, entry.unit)}</b>
          </div>) : <p className="line muted">No hwmon temperatures or fans are exposed under /sys/class/hwmon.</p>}</div>
        </section>
      </div>
      {disk && <DockerDisk />}
      {host.processes && !viewer && <section className="sec">
        <div className="sec-h"><h2>Top processes</h2></div>
        {/* It scrolls sideways on phones; keyboard users need to reach it (axe scrollable-region-focusable), and a tab stop needs a name. */}
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
        {host.processes.length ? <div className="card-list tw host-table" role="region" aria-label="Top processes" tabIndex={0}><table className="tbl"><thead><tr>
          <th scope="col">PID</th><th scope="col">Command</th><th scope="col">Container</th>
          <th scope="col" className="num">UID</th><th scope="col" className="num">CPU</th><th scope="col" className="num">RSS</th><th scope="col" className="num">Threads</th>
        </tr></thead><tbody>{host.processes.map((p) => <tr key={p.pid}>
          <td className="num-l">{p.pid}</td><td><code>{p.command}</code></td><td>{p.container === null ? "Host" : <a href={logsHref(p.container)}>{p.container}</a>}</td>
          <td className="num">{p.uid ?? "—"}</td><td className="num">{pct(p.cpu_pct)}</td><td className="num">{bytes(p.rss_bytes)}</td><td className="num">{p.threads}</td>
        </tr>)}</tbody></table></div> : <div className="card-list"><p className="line muted">No processes visible.</p></div>}
      </section>}
      {!!host.process_groups?.length && !viewer && <section className="sec">
        <div className="sec-h"><h2>Process usage by container</h2>{host.process_lifetime && <span className="muted small">CPU averages since the processes started.</span>}</div>
        <ul className="card-list">{host.process_groups.map((group) => <li className="line" key={group.container ?? "host"}>
          <span className="t">{group.container ? <a href={logsHref(group.container)}>{group.container}</a> : "Host"}
            <small>{group.count} processes, {bytes(group.rss_bytes)}</small></span>
          <Meter value={group.cpu_pct ?? 0} max={groupsMax} label={`${group.container ?? "Host"} CPU`} className="m-cpu" />
          <b>{pct(group.cpu_pct)}</b>
        </li>)}</ul>
      </section>}
      <div className="hx-dev">
        {["Disks", "Mounts", "Network", "GPU"].filter((name) => facts.has(name)).map((name) =>
          <section className="sec" key={name}><div className="sec-h"><h2>{name}</h2></div><Grid name={name} values={facts.get(name) ?? []} /></section>
        )}
      </div>
      <History recording={boot?.features.history ?? false} />
    </> : !error && <div className="duo stretch" role="status" aria-label="Loading host facts">
      <div className="card hx-wait"><div className="cbody"><div className="skel"><i /><i /><i /></div></div></div>
      <div className="card hx-wait"><div className="cbody"><div className="skel"><i /><i /><i /></div></div></div>
    </div>}
  </div>;
}

/** The CPU time split's colours (the sketch's legend). */
const SPLIT: Record<string, string> = { User: "var(--ch-cpu)", System: "var(--plum)", "I/O wait": "var(--warn)", Interrupts: "var(--sea)", Steal: "var(--copper)" };

function Facts({ values }: { values: HostValue[] | undefined }) {
  return <dl className="kv">{values?.map((entry) => <div className="kv-r" key={entry.label}>
    <dt>{entry.label}</dt><dd>{format(entry.value, entry.unit)}</dd>
  </div>)}</dl>;
}

/** "sda read", "sda write", "nvme0 read" … as a table (device by measure);
 * values that do not form one stay label/value lines. */
function Grid({ name, values }: { name: string; values: HostValue[] }) {
  const rows = new Map<string, Map<string, HostValue>>();
  const cols: string[] = [];
  let table = values.length > 1;
  for (const v of values) {
    const i = v.label.indexOf(" ");
    if (i < 1) { table = false; break; }
    const row = v.label.slice(0, i), col = v.label.slice(i + 1);
    if (!rows.has(row)) rows.set(row, new Map());
    rows.get(row)?.set(col, v);
    if (!cols.includes(col)) cols.push(col);
  }
  if (!table || cols.length > 8 || [...rows.values()].some((r) => r.size < 2)) return <div className="card-list"><Facts values={values} /></div>;
  // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
  return <div className="card-list tw" role="region" aria-label={name} tabIndex={0}><table className="tbl"><thead><tr>
    <th scope="col"><span className="sr">{name === "Mounts" ? "Mount" : "Device"}</span></th>
    {cols.map((c) => <th scope="col" className="num" key={c}>{c[0]?.toUpperCase() + c.slice(1)}</th>)}
  </tr></thead><tbody>{[...rows].map(([row, byCol]) => <tr key={row}>
    <th scope="row"><code>{row}</code></th>
    {cols.map((c) => { const v = byCol.get(c); return <td className="num" key={c}>{v ? format(v.value, v.unit) : "—"}</td>; })}
  </tr>)}</tbody></table></div>;
}

const pressureWindows = ["some now", "some 10 s", "some 1 min", "some 5 min", "full 10 s"];

function Pressure({ values }: { values: HostValue[] | undefined }) {
  if (!values?.length) return <div className="card-list"><p className="line muted">Pressure information is unavailable.</p></div>;
  const byLabel = new Map(values.map((entry) => [entry.label, entry.value]));
  return <>
    <div className="card-list tw"><table className="tbl hx-t"><thead><tr><th scope="col"><span className="sr">Resource</span></th>
      {["Now", "10 s", "1 min", "5 min", "Full 10 s"].map((label) => <th scope="col" className="num" key={label}>{label}</th>)}
    </tr></thead><tbody>{[["cpu", "CPU"], ["memory", "Memory"], ["io", "I/O"]].map(([key, label]) => <tr key={key}>
      <th scope="row">{label}</th>
      {pressureWindows.map((window) => <td className="num" key={window}>{format(byLabel.get(key + " " + window) ?? null, "pct")}</td>)}
    </tr>)}</tbody></table></div>
    <p className="hint-line small">Share of time tasks were stalled waiting for this resource. <strong>Some</strong>: at least one task waited. <strong>Full</strong>: all non-idle tasks waited at once.</p>
  </>;
}

/**
 * The history charts. Memoised with stable chart props: the Host page
 * re-renders on every live sample, and a new `series` object or handler
 * would redraw every chart each time. While another window or group loads,
 * the last one stays on screen (dimmed) instead of unmounting the charts.
 */
const History = memo(function History({ recording }: { recording: boolean }) {
  const { search, setSearch } = useRoute();
  const now = useNow();
  const window = parseWindow(search.size ? `?${search}` : "?range=1h");
  const defaulted = !search.has("range") && !search.has("from") && !search.has("to") && window.kind === "range";
  const range = defaulted ? "1h" : window.kind === "range" ? window.range : "1h";
  const group = search.get("group") ?? "cpu";
  const query = `${window.kind === "zoom" ? apiQuery(window) : `range=${range}`}&group=${encodeURIComponent(group)}`;
  const { data: fresh, error } = useRead<HostHistory>(`/api/v1/host/history?${query}`);
  const [kept, setKept] = useState<{ data: HostHistory; group: string } | null>(null);
  if (fresh && kept?.data !== fresh) setKept({ data: fresh, group });
  // The last answer for this group while the next window loads.
  const data = fresh ?? (kept?.group === group ? kept.data : null);
  const loading = !fresh && !!data;
  const metrics = useMemo(
    () => data?.metrics.filter((m) => group.split(" ").some((prefix) => m.key.startsWith(`${prefix}.`))) ?? [],
    [data, group],
  );
  const series = useMemo(() => data && ({ from: data.from, to: data.to, range, step: 0, cpu: [], mem: [], cpu_max: null, mem_max: null, markers: data.markers }), [data, range]);
  const onZoom = useCallback((from: number, to: number) => setSearch({ from: String(from), to: String(to) }), [setSearch]);
  const markers = data?.markers;
  const onMarker = useCallback((id: number, at: number) =>
    navigate(historyHref(id, at, markers?.find((e) => e.id === id)?.level ?? "warn")), [markers]);
  const steps = data ? windowSteps(data.from, data.to, Math.floor(now)) : null;
  return <section className="sec hx-hist" id="history" aria-label="Host history" aria-busy={loading}>
    <div className="sec-h"><h2>History</h2></div>
    <div className="rangebar">
      <div className="seg" role="group" aria-label="Range"><SegThumb />{RANGES.map((r) => <Button key={r} aria-pressed={r === range && window.kind !== "zoom"}
        onClick={() => setSearch({ range: r, from: null, to: null })}>{r}</Button>)}</div>
      {steps && <div className="moves">{(["earlier", "in", "out", "later"] as const).map((k, i) => <Button variant="ghost" size="sm" key={k} disabled={!steps[k]}
        onClick={() => { if (steps[k]) setSearch(steps[k]); }}>{["‹ Earlier", "Zoom in", "Zoom out", "Later ›"][i]}</Button>)}</div>}
      {window.kind === "zoom" && <Button variant="ghost" size="sm" onClick={() => setSearch({ from: null, to: null })}>Reset zoom</Button>}
      <span className="grow" />
      <LayerChips band={metrics.some((m) => m.max !== null)} />
    </div>
    <div className="chips" role="group" aria-label="Metric group">
      {HISTORY.map(([key, label]) => <Button key={key} className="chip" aria-pressed={key === group} onClick={() => setSearch({ group: key ?? null })}>{label}</Button>)}
    </div>
    {error && <Note kind="bad">{error}</Note>}
    {!metrics.length && (data ? <div className="card-list"><p className="line muted">No samples for this group.</p></div> : <ChartPlaceholder count={2} />)}
    {series && !!metrics.length && <div className={loading ? "hx-loading" : undefined}><NearCharts
      series={series}
      metrics={metrics}
      recording={recording}
      legend={false}
      onZoom={onZoom}
      onMarker={onMarker}
    /></div>}
  </section>;
});
