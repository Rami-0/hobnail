// Container detail routes share the time window and subscribe to live stats.
import { BoxIcon, CircleAlertIcon, ExternalLinkIcon, PencilIcon, TerminalIcon, TriangleAlertIcon } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { NearCharts } from "./NearCharts.tsx";
import type { ContainerDetail } from "../../api/gen/ContainerDetail.ts";
import type { ContainerRow } from "../../api/gen/ContainerRow.ts";
import type { Why } from "../../api/gen/Why.ts";
import { api, useSession } from "../../api/session.ts";
import { navigate, useRoute } from "../../app/router.ts";
import { bindingLink, bytes, duration, localTime, pct, rowLink, viewerHost } from "../../format/index.ts";
import { onConfigChange, useBootstrap, useContainers, useNow, useStat } from "../../live/index.ts";
import { copyAndTell } from "../../ui/clipboard.ts";
import { Menu } from "../../ui/Menu.tsx";
import { EmptyState } from "../../ui/Note.tsx";
import { Sparkline } from "../../ui/Sparkline.tsx";
import { RelativeTime } from "../../ui/RelativeTime.tsx";
import { TabNav } from "../../ui/TabNav.tsx";
import { LayerChips } from "./LayerChips.tsx";
import { play, type Entry } from "../../ui/motion.ts";
import { ServiceIcon, StatusDot } from "../containers/parts.tsx";
import { SPARK_POINTS } from "../containers/liveCells.ts";
import { commandsFor } from "./commands.ts";
import { EditDialog } from "./EditDialog.tsx";
import { Fold, Pairs } from "./bits.tsx";
import { eventLabel, historyHref } from "./events.ts";
import {
  apiQuery,
  historyNote,
  logsAt,
  parseWindow,
  rangeSearch,
  RANGES,
  resetSearch,
  tabs,
  withParams,
  zoomSearch,
} from "./range.ts";
import "../containers/containers.css";
import "../../styles/sheet.css";
import "./container.css";
import "../history/history.css";

const ExtraTab = lazy(() => import("./Tabs.tsx"));

type Load =
  | { kind: "loading" }
  | { kind: "ok"; data: ContainerDetail; key: string }
  | { kind: "missing"; message: string }
  | { kind: "error"; message: string };

/** Labels Docker Compose and image builds add on their own (OV-44). */
const STATUS = "status";

function isBookkeeping(k: string): boolean {
  return ["com.docker.compose.", "org.opencontainers.image.", "com.docker.desktop."].some((p) => k.startsWith(p));
}

export default function ContainerPage() {
  const loc = useRoute();
  const name = loc.params.name ?? "";
  const win = parseWindow(loc.query);
  const q = apiQuery(win);
  const session = useSession();
  const role = session.session?.user?.role;
  const bootstrap = useBootstrap();
  const canEdit = !!bootstrap && !bootstrap.scoped && (role === "admin" || role === "owner");
  const live = useContainers();
  const now = useNow();
  const host = viewerHost(window.location.hostname);

  // ---- the detail, once per window (and again after a config change or a save) ----
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const key = `${name}?${q}`;
  /** One GET of the detail: what the page shows next (null: aborted). */
  const fetchDetail = useCallback(
    async (signal?: AbortSignal): Promise<Load | null> => {
      const r = await api.get<ContainerDetail>(`/api/v1/containers/${encodeURIComponent(name)}?${q}`, signal ? { signal } : {});
      if (signal?.aborted) return null;
      if (r.kind === "ok") return { kind: "ok", data: r.data, key };
      if (r.kind === "error" && r.status === 404) return { kind: "missing", message: r.message };
      return { kind: "error", message: r.message };
    },
    [name, q, key],
  );
  // A failed refresh keeps what is shown.
  const apply = useCallback(
    (next: Load | null) => {
      if (next) setLoad((l) => (next.kind === "error" && l.kind === "ok" && l.data.row.name === name ? l : next));
    },
    [name],
  );
  const refetch = useCallback(() => void fetchDetail().then(apply), [fetchDetail, apply]);
  useEffect(() => {
    if (!name) return;
    const ac = new AbortController();
    void fetchDetail(ac.signal).then(apply);
    return () => ac.abort();
  }, [name, fetchDetail, apply]);
  useEffect(() => onConfigChange(refetch), [refetch]);

  // The live row (header tiles), and a fresh detail when its state changes.
  const liveRow = useMemo<ContainerRow | null>(() => {
    for (const g of live.data?.groups ?? []) for (const r of g.containers) if (r.name === name) return r;
    return null;
  }, [live.data, name]);
  const stateKey = liveRow ? `${liveRow.state}|${liveRow.label}|${liveRow.started_at ?? ""}` : "";
  const lastState = useRef(stateKey);
  useEffect(() => {
    const was = lastState.current;
    lastState.current = stateKey;
    if (was && stateKey && stateKey !== was) refetch();
  }, [stateKey, refetch]);


  // Tile sparklines: the newest history points, then the live readings.
  // Another container's detail (a link from one page to the next) is not shown under this name.
  const detail = load.kind === "ok" && load.data.row.name === name ? load.data : null;
  const seedCpu = useMemo(() => detail?.series.cpu.slice(-SPARK_POINTS).map((p) => p[1]) ?? [], [detail]);
  const seedMem = useMemo(() => detail?.series.mem.slice(-SPARK_POINTS).map((p) => p[1]) ?? [], [detail]);

  const onZoom = useCallback((from: number, to: number) => navigate(loc.pathname + zoomSearch(loc.query, from, to), { keepScroll: true }), [loc.pathname, loc.query]);
  const onMarker = useCallback((id: number, at: number) => {
    const el = document.getElementById(`ev-${id}`);
    if (el) {
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.classList.remove("flash");
      void el.offsetWidth;
      el.classList.add("flash");
      el.focus({ preventScroll: true });
      return;
    }
    if (bootstrap?.scoped) return;
    // Open the matching row in History when it is outside the overview timeline.
    const ev = detail?.series.markers.find((m) => m.id === id);
    navigate(historyHref(id, at, ev?.level ?? "warn"));
  }, [bootstrap?.scoped, detail]);

  if (load.kind === "missing" && !detail) {
    return (
      <div className="page cd-page">
        <EmptyState
          icon={<BoxIcon aria-hidden="true" />}
          title="No such container"
          testId="ctr-missing"
          actions={<a className="btn sm" href="/app/containers">All containers</a>}
        >
          Nothing called <code>{name}</code> is listed. It may have been removed or renamed, or it is hidden.
        </EmptyState>
      </div>
    );
  }
  if (!detail) {
    return (
      <div className="page cd-page">
        {load.kind === "error" ? (
          <EmptyState icon={<CircleAlertIcon aria-hidden="true" />} title="Could not load this container" tone="bad">
            {load.message}
          </EmptyState>
        ) : (
          <output className="muted">Loading {name}…</output>
        )}
      </div>
    );
  }

  // The live row wins for what changes by the second; the detail has the exact start time.
  const row: ContainerRow = liveRow ? { ...liveRow, started_at: detail.row.started_at ?? liveRow.started_at } : detail.row;
  const s = detail.series;
  const range = s.range;
  const visibleTabs = tabs(row.name, loc.query).filter((item) =>
    (item.id !== "processes" || canEdit));
  const tab = visibleTabs.find((item) => item.id !== "logs" && item.id === loc.search.get("tab"))?.id ?? "overview";
  const charts = tab === "overview" || tab === "metrics";
  const zoomed = win.kind === "zoom";
  const open = rowLink(row, host);
  const loading = load.kind === "ok" && load.key !== key;
  // `?edit=override` first, the rest of the query (the range) kept.
  const editHref = `?${new URLSearchParams([["edit", "override"], ...[...loc.search].filter(([k]) => k !== "edit")]).toString()}`;
  const editOpen = loc.search.get("edit") === "override" && canEdit;
  const note = historyNote(s.cpu[0]?.[0] ?? null, range, now);
  const health = row.health && row.health !== "none" ? row.health : null;
  const stateWord = health && row.state === "running" ? "running" : row.label;
  const stateDot = health && row.state === "running" ? "ok" : row.dot;
  const dockerError = live.data?.docker_error ?? null;
  const own = detail.labels.filter(([k]) => !isBookkeeping(k));
  const book = detail.labels.filter(([k]) => isBookkeeping(k));
  const up = row.state === "running" && row.started_at ? duration(now - row.started_at) : null;
  // Copy-paste commands for a signed-in person; Hobnail itself never runs them.
  const commands = session.session?.user ? commandsFor({ name: row.name, state: row.state, compose: detail.compose }) : [];

  const zoomLink = zoomed ? <a className="btn sm ghost" href={loc.pathname + resetSearch(loc.query, range)} data-testid="reset-zoom">Reset zoom</a> : null;
  // The range bar (the sketch's): presets as one segmented control, the
  // chart layers as chips on the right (every chart on the page follows them).
  const rangeBar = charts && <div className="rangebar cd-rangebar">
    <TabNav variant="segmented" label="Range" current={zoomed ? "" : range} testId="range"
      items={RANGES.map((r) => ({ id: r, label: r.replace(/(\d+)(\w)/, "$1 $2"), href: loc.pathname + rangeSearch(loc.query, r) }))} />
    {zoomLink}
    {loading && <output className="muted small">Loading…</output>}
    <span className="grow" />
    <LayerChips band={s.cpu_max !== null || s.mem_max !== null} />
  </div>;
  const notes = charts && <>
    {zoomed && <p className="muted small cd-hnote">{localTime(s.from)} – {localTime(s.to)}</p>}
    {note && !zoomed && (
      <p className="muted small cd-hnote">
        History for this container starts {duration(note.have)} ago.
        {note.fit && <>{" "}<a href={loc.pathname + rangeSearch(loc.query, note.fit)}>Show {note.fit}</a></>}
      </p>
    )}
  </>;

  return (
    <div className="page cd-page cd">
      <header className="cd-head" data-testid="ctr-head">
        <ServiceIcon name={row.icon} label={row.title} size="lg" />
        <div className="cd-title">
          <h1><StatusDot dot={row.dot} /> <span className="ctr-t">{row.title}</span></h1>
          <p className="cd-sub">
            {row.title !== row.name && <>{row.name} · </>}<span className="mono">{row.image}</span>
            {row.stack !== row.name && <> · <a href={`/app/containers?stack=${encodeURIComponent(row.stack)}`}>{row.stack}</a> stack</>}
            {" · "}<span className="mono" title={detail.id}>{detail.id.slice(0, 12)}</span>
          </p>
        </div>
        {(open || canEdit || commands.length > 0) && <div className="cd-acts">
          {commands.length > 0 && <Menu label="Commands to run on the host" testId="commands" triggerClassName="btn btn-ghost" wide
            trigger={<><TerminalIcon aria-hidden="true" /> Commands</>}
            header="Hobnail is read-only; run these on the host. Choose one to copy it."
            items={commands.map((c) => ({
              label: <span className="menu-cmd"><span>{c.label}</span><code>{c.text}</code></span>,
              testId: c.testId,
              onSelect: () => void copyAndTell(c.text),
            }))} />}
          {open && <a className="btn btn-outline" href={open} target="_blank" rel="noopener noreferrer" data-testid="open">
            <ExternalLinkIcon aria-hidden="true" /> Open
          </a>}
          {canEdit && <a className="btn btn-default" href={editHref} data-testid="edit" title="Display name, group, icon, link">
            <PencilIcon aria-hidden="true" /> Edit
          </a>}
        </div>}
      </header>
      <TabNav variant="segmented" layout="container" label="Container sections" items={visibleTabs} current={tab} testId="ctr-tabs" />
      {dockerError && (
        <output className="cd-note warn">
          <TriangleAlertIcon aria-hidden="true" />
          <span>Docker is not reachable ({dockerError}). Showing the last known state.</span>
        </output>
      )}
      {detail.why && <WhyNote why={detail.why} name={row.name} admin={canEdit} />}

      <TabBody tab={tab}>
      {tab === "overview" && <section className="facts" aria-label="Status" data-testid="tiles">
        <div className="fact">
          <span className="label">State</span>
          <b>{stateWord}</b>
          <small title={row.started_at ? new Date(row.started_at * 1000).toLocaleString() : undefined}>{up ? `up ${up}` : row.state === "exited" ? "stopped" : row.state}</small>
          <span className="sr">{` (${stateDot === "ok" ? "fine" : stateDot === "off" ? "not running" : "needs attention"})`}</span>
        </div>
        <StatTile key={`cpu:${row.name}`} name={row.name} kind="cpu" seed={seedCpu} />
        <StatTile key={`mem:${row.name}`} name={row.name} kind="mem" seed={seedMem} />
        <div className="fact">
          <span className="label">Restarts (1 h)</span>
          <b className="num">{row.restarts}</b>
          <small>
            {detail.restarts_7d > 0
              ? `${detail.restarts_7d} ${detail.restarts_7d === 1 ? "start" : "starts"} in 7 days`
              : row.exit_code !== null
                ? `last exit code ${row.exit_code}`
                : "exits in the last hour"}
          </small>
        </div>
        {health && (
          <div className="fact">
            <span className="label">Health check</span>
            <b className={`tone-${row.dot}`}>{health}</b>
            <small>Docker health check</small>
          </div>
        )}
      </section>}

      {charts && <section className="sec cd-usage" aria-label={tab === "metrics" ? "Metrics" : "Usage"}>
        {rangeBar}
        {notes}
        {tab === "overview" && <>
          <NearCharts series={s} onZoom={onZoom} onMarker={onMarker} legend={false} />
          <p className="muted small cd-hnote">Drag across a chart to zoom in.</p>
        </>}
      </section>}
      {tab !== "overview" && <Suspense fallback={<p role="status">Loading tab…</p>}>
        <ExtraTab key={tab} tab={tab} detail={detail} admin={canEdit} scoped={!!bootstrap?.scoped} recording={!!bootstrap?.features.history} onZoom={onZoom} onMarker={onMarker} />
      </Suspense>}
      {tab === "overview" && <>
      <section className="sec" aria-labelledby="cd-tl" data-testid="timeline">
        <div className="sec-h">
          <h2 id="cd-tl">Timeline</h2>
          <a className="btn sm ghost" href={visibleTabs.find((item) => item.id === "events")?.href}>All events</a>
        </div>
        {detail.events.length === 0 ? (
          <div className="card-list"><p className="line muted">No events recorded for this container yet.</p></div>
        ) : (
          <ul className="card-list events">
            {detail.events.map((e) => (
              <li key={e.id} id={`ev-${e.id}`} className="line ev" tabIndex={-1}>
                <span className={`dot ${e.level === "error" ? "bad" : e.level === "warn" ? "warn" : "ok"}`} aria-hidden="true" />
                <span className="grow ev-t">
                  <span className="ev-k">{eventLabel(e.kind)}</span>
                  {e.message && <span className="muted detail">{e.message}</span>}
                </span>
                <span className="when"><RelativeTime at={e.at} /></span>
                {e.kind.startsWith("container.") ? (
                  <a className="btn sm ghost" href={logsAt(row.name, e.at)} title="Logs at that moment" aria-label={`Logs of ${row.name} at that moment`}>
                    Logs
                  </a>
                ) : <span className="ev-pad" aria-hidden="true" />}
              </li>
            ))}
          </ul>
        )}
      </section>
      <div className="cols">
        <section className="sec" aria-labelledby="cd-ports">
          <div className="sec-h"><h2 id="cd-ports">Ports and links</h2></div>
          {row.ports.length === 0 ? (
            <div className="card-list"><p className="line muted">No published ports.</p></div>
          ) : (
            <div className="card-list tw">
            <table className="tbl small cd-stack">
              <thead>
                <tr>
                  <th scope="col">Host</th>
                  <th scope="col">Container</th>
                  <th scope="col">Link</th>
                </tr>
              </thead>
              <tbody>
                {row.ports.map((p) => {
                  const l = bindingLink(p, host);
                  return (
                    <tr key={`${p.host_ip}:${p.host_port}:${p.container_port}/${p.proto}`}>
                      <td className="mono" data-l="Host">
                        {p.host_ip === "" ? "*" : p.host_ip}:{p.host_port}
                      </td>
                      <td className="mono" data-l="Container">
                        {p.container_port}/{p.proto}
                      </td>
                      <td data-l="Link">
                        {"url" in l ? (
                          <a className="mono" href={l.url} target="_blank" rel="noopener noreferrer">
                            {l.url}
                          </a>
                        ) : (
                          <span className="muted">{l.none}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          )}
        </section>
        <section className="sec" aria-labelledby="cd-rules">
          <div className="sec-h">
            <h2 id="cd-rules">Alert rules</h2>
            {!bootstrap?.scoped && <a className="btn sm ghost" href="/app/alerts">All alerts</a>}
          </div>
          {detail.rules.length === 0 ? (
            <div className="card-list"><p className="line muted">No alert rule covers this container.</p></div>
          ) : (
            <ul className="card-list cd-rules">
              {detail.rules.map((r) => (
                <li key={r.name} className="line">
                  <span className={r.firing ? "dot bad" : "dot ok"} aria-hidden="true" />
                  <span className="sr">{r.firing ? "firing: " : "ok: "}</span>
                  <span className="grow ev-t"><b className="nm">{r.name}</b><span className="muted why">{r.summary}</span></span>
                  <span className="when">{r.channels.length ? r.channels.join(", ") : "page only"}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <section className="sec" aria-labelledby="cd-labels">
        <div className="sec-h"><h2 id="cd-labels">Labels</h2></div>
        {detail.labels.length === 0 ? (
          <div className="card-list"><p className="line muted">No labels.</p></div>
        ) : (
          <div className="card-list">
            {own.length > 0 && <Pairs rows={own} mono />}
            {book.length > 0 && <Fold label={`${book.length} Compose and image ${book.length === 1 ? "label" : "labels"}`} startOpen={own.length === 0 && book.length <= 3} className="cd-labels">
              <Pairs rows={book} mono />
            </Fold>}
          </div>
        )}
      </section>
      </>}
      </TabBody>
      <EditDialog
        open={editOpen}
        name={row.name}
        title={row.title}
        onClosed={() => navigate(loc.pathname + withParams(loc.query, { edit: null }), { replace: true, keepScroll: true })}
        onSaved={refetch}
      />
    </div>
  );
}

/** A tab's body rises into place when the tab changes (not on the first load, not on live updates). */
function TabBody({ tab, children }: { tab: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const shown = useRef(tab);
  useLayoutEffect(() => {
    if (shown.current === tab) return;
    shown.current = tab;
    if (ref.current) play(ref.current, RISE, false, "page");
  }, [tab]);
  return <div ref={ref} className="cd-body">{children}</div>;
}
const RISE: Entry = { frames: [{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], ms: 380, easing: "out" };

/**
 * "Why is this red?" (NAV-11): what is wrong, since when, a logs link at
 * that moment; signed in, the probe's first line and the last checks
 * (folded); signed out, no probe output.
 */
function WhyNote({ why, name, admin }: { why: Why; name: string; admin: boolean }) {
  return (
    // A status region of blocks (an <output> holds phrasing only).
    <div className={`cd-why ${why.severity}`} role={STATUS} data-testid="why">
      <span className={`dot ${why.severity}`} aria-hidden="true" />
      <div className="cd-why-b">
        <h2>Why is this red?</h2>
        <p>
          {why.title}
          {why.since !== null && <>{" since "}<RelativeTime at={why.since} /></>}
          {why.detail && <> · {why.detail}</>}
        </p>
        {why.probe && <code className="probe">probe: {why.probe}</code>}
        {admin && why.checks.length > 0 && (
          <Fold label={`Last ${why.checks.length} checks`} className="cd-probes">
            <ol className="cd-hlog">
              {why.checks.map((c) => (
                <li key={`${c.at ?? "?"}|${c.exit_code}|${c.output.length}|${c.output.slice(0, 32)}`}>
                  <span className={`pill ${c.exit_code === 0 ? "ok" : "bad"}`}>exit {c.exit_code}</span>
                  {c.at !== null && <span className="muted"> {localTime(c.at)}</span>}
                  {c.output.trim() === "" ? <span className="muted"> (no output)</span> : <pre className="cd-out">{c.output.trim()}</pre>}
                </li>
              ))}
            </ol>
          </Fold>
        )}
      </div>
      <a className="btn sm btn-default cd-why-logs" href={logsAt(name, why.logs_at)}>
        {why.logs_at !== null ? `Logs around ${localTime(why.logs_at)}` : "Logs"}
      </a>
    </div>
  );
}

/**
 * The CPU or memory fact: the live number (the stats store, so a stats
 * tick re-renders this cell only) and a sparkline seeded with the newest
 * history points, then the live readings.
 */
function StatTile({ name, kind, seed }: { name: string; kind: "cpu" | "mem"; seed: number[] }) {
  const st = useStat(name);
  const v = kind === "cpu" ? st.cpu_pct : st.mem_bytes;
  const [tail, setTail] = useState<{ last: number | null; pts: number[] }>({ last: null, pts: [] });
  if (v !== null && v !== tail.last) setTail({ last: v, pts: [...tail.pts, v].slice(-SPARK_POINTS) });
  const values = useMemo(() => [...seed, ...tail.pts].slice(-SPARK_POINTS), [seed, tail.pts]);
  return (
    <div className="fact">
      <span className="label">{kind === "cpu" ? "CPU" : "Memory"}</span>
      <b className="num">{v === null ? "—" : kind === "cpu" ? pct(v) : bytes(v)}</b>
      <small>{kind === "cpu" ? "of one core" : "resident"}</small>
      <Sparkline values={values} label="" color={kind === "cpu" ? "--ch-cpu" : "--ch-mem"} className="fact-spark" />
    </div>
  );
}
