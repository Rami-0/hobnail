import { LockIcon } from "lucide-react";
import { PageHeader } from "../../ui/PageHeader.tsx";
import { eventLabel, levelClass } from "../container/events.ts";
import { LayerChips } from "../container/LayerChips.tsx";
import { EmptyState, Note } from "../../ui/Note.tsx";
import { memo, useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import { NearCharts } from "../container/NearCharts.tsx";
import type { HistoryView } from "../../api/gen/HistoryView.ts";
import { useRead } from "../../live/read.ts";
import { containerHref, logsHref } from "../../app/paths.ts";
import { navigate, setSearch, useRoute } from "../../app/router.ts";
import { useBootstrap, useContainers } from "../../live/index.ts";
import { Button } from "../../ui/Button.tsx";
import { ChartPlaceholder } from "../../ui/Sparkline.tsx";
import { RelativeTime } from "../../ui/RelativeTime.tsx";
import { historyWindow, RANGES, windowSteps } from "./window.ts";
import { MAX_DEFER_MS, QUIET_MS, quietDelay } from "./quiet.ts";
import "../../styles/sheet.css";
import "./history.css";
import { SegThumb } from "../../ui/SegThumb.tsx";

/** Apply background History reads once the current gesture has settled. */
function useQuietCommit() {
  const input = useRef({ pressed: new Set<number | string>(), until: 0 });
  useEffect(() => {
    const current = input.current;
    const track = (event: PointerEvent | KeyboardEvent) => {
      const id = "pointerId" in event ? event.pointerId : event.code;
      if (event.type.endsWith("down")) current.pressed.add(id);
      else current.pressed.delete(id);
      current.until = performance.now() + QUIET_MS;
    };
    const clear = () => { current.pressed.clear(); current.until = 0; };
    const lifetime = new AbortController();
    for (const event of ["pointerdown", "pointerup", "pointercancel", "lostpointercapture", "keydown", "keyup"] as const) {
      window.addEventListener(event, track, { capture: true, signal: lifetime.signal });
    }
    window.addEventListener("blur", clear, { signal: lifetime.signal });
    document.addEventListener("visibilitychange", clear, { signal: lifetime.signal });
    return () => lifetime.abort();
  }, []);

  return useCallback((commit: () => void) => {
    const current = input.current;
    const deadline = performance.now() + MAX_DEFER_MS;
    const apply = () => {
      const delay = quietDelay(current.pressed.size > 0, current.until, deadline, performance.now());
      if (delay > 0) timer = window.setTimeout(apply, delay);
      else commit();
    };
    // Give already queued input a chance to arrive before applying the reply.
    let timer = window.setTimeout(apply, 0);
    return () => window.clearTimeout(timer);
  }, []);
}

export default function History() {
  const { search, hash } = useRoute();
  const { query, level, zoomed, range } = historyWindow(search);
  const bootstrap = useBootstrap();
  const sessionScoped = bootstrap?.scoped;
  const { data: containers } = useContainers();
  const quietCommit = useQuietCommit();
  const { data, error } = useRead<HistoryView>(sessionScoped === false ? `/api/v1/history?${query}` : null, undefined, undefined, quietCommit);

  const selected = hash.startsWith("#ev-") ? Number(hash.slice(4)) : null;
  const extra = data?.markers.find((e) => e.id === selected && !data.events.some((row) => row.id === e.id));
  useEffect(() => {
    if (!data) return;
    const target = selected === null ? (hash === "#events" ? "events" : "") : `ev-${selected}`;
    if (target) document.getElementById(target)?.scrollIntoView({ block: "nearest" });
  }, [selected, hash, data]);
  const names = useMemo(() => new Set(containers?.groups.flatMap((g) => g.containers.map((c) => c.name))), [containers]);
  if (sessionScoped) return <div className="page narrow"><div className="card-list"><EmptyState compact level={2} icon={<LockIcon aria-hidden="true" />} title="History is unavailable with board-scoped access.">Ask the owner if you need it.</EmptyState></div></div>;

  const steps = data ? windowSteps(data.from, data.to, data.now) : null;
  const starts = data ? Object.entries(data.starts_per_day) : [];
  // Starts per day over every container, oldest day first (the API lists newest first).
  const totals = Array.from({ length: 7 }, (_, i) => starts.reduce((sum, [, days]) => sum + (days[6 - i] ?? 0), 0));
  const most = Math.max(1, ...totals);
  // Busiest first: the few lines shown before the fold are the ones worth reading.
  const busiest = starts.toSorted((a, b) => sum(b[1]) - sum(a[1]));
  const events = data ? [...(extra ? [extra] : []), ...data.events] : [];
  const dayName = (i: number) => new Date(((data?.now ?? 0) - (6 - i) * 86400) * 1000).toLocaleDateString(undefined, { weekday: "short" });
  return <div className="page" data-testid="history">
    <PageHeader title="History" description="What changed while you were away: host metrics and incidents from the local history database." />
    <div className="rangebar hist-bar">
      <nav className="seg" aria-label="Range">
        <SegThumb />
        {RANGES.map((r) => {
          const rangeQuery = new URLSearchParams(search);
          rangeQuery.set("range", r);
          for (const key of ["from", "to", "before"]) rangeQuery.delete(key);
          return <a key={r} href={"/app/history?" + rangeQuery.toString()} aria-current={!zoomed && r === range ? "true" : undefined}>{r}</a>;
        })}
      </nav>
      {steps && <nav className="moves" aria-label="Move or zoom the window">
        {(["earlier", "in", "out", "later"] as const).map((key, index) => <Button variant="ghost" size="sm" key={key}
          disabled={!steps[key]} onClick={() => { if (steps[key]) setSearch(steps[key]); }}>{["‹ Earlier", "Zoom in", "Zoom out", "Later ›"][index]}</Button>)}
      </nav>}
      {zoomed && <Button variant="ghost" size="sm" onClick={() => setSearch({ from: null, to: null, before: null })}>Reset zoom</Button>}
      <span className="grow" />
      <LayerChips band={!!data?.metrics.some((m) => m.max !== null)} yesterday={{
        on: search.get("cmp") === "1",
        disabled: !!data && data.to - data.from > 86400,
        set: (on) => setSearch({ cmp: on ? "1" : null }),
      }} />
    </div>
    {!zoomed && <p className="hint-line">Drag across a chart to zoom in.</p>}
    {error && <Note kind="bad">{error}</Note>}
    {!data ? !error && <ChartPlaceholder count={8} /> : <>
      <HistoryCharts data={data} />
      <section className="sec">
        <div className="sec-h"><h2>Container starts per day</h2></div>
        {starts.length === 0 ? <div className="card-list"><p className="line muted">No container starts recorded in the last seven days.</p></div> : <div className="card-list">
          <div className="daybars" aria-hidden="true">{totals.map((n, i) => <span key={dayName(i)} title={`${dayName(i)}: ${n} starts`}>
            <i style={{ height: `${Math.max(2, (n / most) * 100)}%` }} /><small>{dayName(i)}</small></span>)}</div>
          <Folded className="history-starts" rows={busiest} keep={KEEP_STARTS} what="containers" render={([name, days]) => <li className="line" key={name}>
            <span className="grow">{names.has(name) ? <a href={containerHref(name)}>{name}</a> : name}</span>
            <span className="dim" aria-label="Starts per day, newest first">{days.join(" · ")}</span>
          </li>} />
        </div>}
      </section>
      <section className="sec" id="events" aria-label="Incident timeline">
        <div className="sec-h"><h2>Incident timeline</h2></div>
        <div className="chips" role="group" aria-label="Incident severity" data-testid="history-severity">
          {["incidents", "all", "info", "warn", "error"].map((item) => <Button key={item} className="chip" aria-pressed={level === item} onClick={() => { if (item !== level || search.has("before")) setSearch({ level: item, before: null }); }}>{item === "all" ? "All events" : item}</Button>)}
        </div>
        {events.length === 0 && <div className="card-list"><p className="line muted">No matching events in this window.</p></div>}
        {events.length > 0 && <div className="card-list">
          <Folded className="history-events" rows={events} keep={KEEP_EVENTS} what="events"
            open={events.findIndex((event) => event.id === selected) >= KEEP_EVENTS} render={(event) => <li key={event.id} id={`ev-${event.id}`} className="line ev" data-selected={event.id === selected || undefined}>
            <span className={`dot ${levelClass(event.level) || "ok"}`} aria-hidden="true" />
            <span className="grow ev-t"><span className="ev-k">{eventLabel(event.kind)}</span>
              {names.has(event.subject) ? <a href={containerHref(event.subject)}>{event.subject}</a> : <span>{event.subject}</span>}
              {event.message && <span className="ev-s">{event.message}</span>}</span>
            <span className="when"><RelativeTime at={event.at} /></span>
            {names.has(event.subject) ? <a className="btn sm ghost" href={logsHref(event.subject, event.at)} aria-label={`Logs of ${event.subject} at that moment`}>Logs</a> : <span className="ev-pad" aria-hidden="true" />}
          </li>} />
        </div>}
        <div className="toolbar-tight">
          {data.older !== null && <Button size="sm" variant="ghost" onClick={() => setSearch({ before: String(data.older) })}>Older events</Button>}
          {search.has("before") && <Button size="sm" variant="ghost" onClick={() => setSearch({ before: null })}>Back to newest</Button>}
        </div>
      </section>
    </>}
  </div>;
}

const sum = (days: number[]) => days.reduce((a, b) => a + b, 0);

/** Rows shown before the fold. */
const KEEP_STARTS = 5;
const KEEP_EVENTS = 8;

/** A long list as its first `keep` rows, the rest behind a closed
 *  "N more" line of the card (`open` when something past the fold is
 *  selected). Seven days of starts or a busy timeline run to 100+ lines. */
function Folded<T>({ rows, keep, what, open = false, className, render }: {
  rows: T[]; keep: number; what: string; open?: boolean; className: string; render: (row: T) => ReactNode;
}) {
  const head = rows.slice(0, keep), rest = rows.slice(keep);
  return <>
    <ul className={className}>{head.map(render)}</ul>
    {rest.length > 0 && <details className="line-fold" open={open || undefined} data-testid={`more-${what}`}>
      <summary>{rest.length} more {what}</summary>
      <ul className={className}>{rest.map(render)}</ul>
    </details>}
  </>;
}

const HistoryCharts = memo(function HistoryCharts({ data }: { data: HistoryView }) {
  return <NearCharts
    series={{ from: data.from, to: data.to, step: 0, cpu: [], mem: [], cpu_max: null, mem_max: null, markers: data.markers }}
    metrics={data.metrics}
    recording={data.recording}
    onZoom={(from, to) => setSearch({ from: String(from), to: String(to), before: null })}
    legend={false}
    onMarker={(id) => navigate(`/app/history?${historyWindow(new URLSearchParams(window.location.search)).query}#ev-${id}`)}
  />;
});
