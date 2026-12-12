// /app/logs (the picker), /app/logs?c=… (up to four panes side by side),
// /app/stacks/<stack>/logs (a stack merged by time) and
// /app/containers/<name>/logs (one container, under its page's tabs).
// The sketch's viewer: the containers list beside the panes (ticking one
// adds or removes its pane; panes glide in and out), one toolbar for every
// pane (search with .* and Aa, Show, Range, Wrap, Time, Pause, Download,
// level chips with their counts), and per pane its state, matches, Load
// older lines, a "Jump to latest" pill, line actions and level totals.
// The rows themselves belong to pane.ts (text nodes, a bounded ring, a
// visible window); nothing here animates per line.
import { ChevronDownIcon, DownloadIcon, PauseIcon, PlayIcon, SearchIcon, SlidersHorizontalIcon, XIcon, ArrowUpIcon, ArrowDownIcon, Columns2Icon } from "lucide-react";
import { useRead } from "../../live/read.ts";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import type { LogsPicker } from "../../api/gen/LogsPicker.ts";
import { api } from "../../api/session.ts";
import { logsHref } from "../../app/paths.ts";
import { navigate, setSearch, useRoute } from "../../app/router.ts";
import { useContainers } from "../../live/index.ts";
import { Button } from "../../ui/Button.tsx";
import { copyText } from "../../ui/clipboard.ts";
import { Field, TextInput } from "../../ui/Field.tsx";
import { Select } from "../../ui/Select.tsx";
import { Switch } from "../../ui/Switch.tsx";
import { Checkbox } from "../../ui/Checkbox.tsx";
import { PageHeader } from "../../ui/PageHeader.tsx";
import { EASE_OUT, flipFrom, glide, ms, play, still, type Entry } from "../../ui/motion.ts";
import { ServiceIcon } from "../containers/parts.tsx";
import { matcher, names, paneHref, permalink, searchState, type Row } from "./model.ts";
import { LogPane, type PaneStatus, type ViewOptions } from "./pane.ts";
import { ContainerContext } from "./ContainerContext.tsx";
import "../containers/containers.css";
import "../../styles/sheet.css";
import "./logs.css";

const savePref = (key: string, value: boolean) => { try { localStorage.setItem(`rh-logs-${key}`, value ? "1" : "0"); } catch { /* private browser */ } };

const initialStatus: PaneStatus = { state: "connecting", count: 0, matches: 0, current: 0, unseen: 0, following: true, waiting: 0, message: "", counts: {} };
const LEVELS = ["e", "w", "i", "d", "o"] as const;
const levelNames: Record<string, string> = { e: "Error", w: "Warning", i: "Info", d: "Debug", o: "Other" };
function stored(key: string): boolean { try { return localStorage.getItem(`rh-logs-${key}`) !== "0"; } catch { return true; } }

function tone(state: string): string {
  if (state === "live") return "ok";
  if (state === "paused" || state.includes("retrying")) return "warn";
  if (state === "error" || state === "not found" || state === "no access") return "bad";
  return "off";
}

// ---- panes moving: a new pane comes in from the side, a closed one
// fades away and the others glide to their new places (FLIP, transforms
// only). The places are taken just before this page changes the panes;
// Back and Forward simply land. ----
let before: { at: number; key: string; places: Map<string, DOMRect> } | null = null;
const shownPanes = () => [...document.querySelectorAll<HTMLElement>(".log-panes > [data-pane]")];
function takePlaces(): void {
  const els = shownPanes();
  before = { at: performance.now(), key: els.map((el) => el.dataset.pane).join(","), places: new Map(els.map((el) => [el.dataset.pane ?? "", el.getBoundingClientRect()])) };
}
const PANE_IN: Entry = { frames: [{ opacity: 0, transform: "translateX(30px) scale(.96)" }, { opacity: 1, transform: "none" }], ms: 480, easing: "spring" };

/** Change the panes (a tick in the list or a pane's close): the others glide. */
function goPanes(href: string): void {
  takePlaces();
  navigate(href);
}

function JumpPill({ show, unseen, onJump }: { show: boolean; unseen: number; onJump: () => void }) {
  // The pill rises in when the reader leaves the newest line and sinks
  // back out when they return; the copy on the way out is inert and
  // carries no test id. A new line only changes its count.
  const [shown, setShown] = useState(show);
  const [leaving, setLeaving] = useState(false);
  if (shown !== show) {
    setShown(show);
    setLeaving(!show && !still());
  }
  useEffect(() => {
    if (!leaving) return;
    const t = window.setTimeout(() => setLeaving(false), ms(220) + 40);
    return () => window.clearTimeout(t);
  }, [leaving]);
  if (show) return <Button size="sm" variant="primary" className="log-jump" data-testid="log-latest" onClick={onJump}>Jump to latest{unseen > 0 && ` · ${unseen} new`}</Button>;
  if (leaving) return <span className="btn btn-default btn-sm log-jump leaving" aria-hidden="true" inert>Jump to latest{unseen > 0 && ` · ${unseen} new`}</span>;
  return null;
}

const Pane = memo(function Pane({ title, query, picker, options, range, target, close, stack, icon }: {
  title: string; query: string; picker: LogsPicker; options: ViewOptions; range: string; target: number | null; close?: string | undefined; stack?: boolean; icon?: string | null | undefined;
}) {
  const box = useRef<HTMLDivElement>(null), controller = useRef<LogPane | null>(null), copy = useRef<HTMLButtonElement>(null), self = useRef<HTMLElement>(null);
  const [status, setStatus] = useState(initialStatus), [selected, setSelected] = useState<Row | null>(null), [copied, setCopied] = useState("");
  const [closing, setClosing] = useState(false);
  const project = picker.groups.find((g) => g.project && g.containers.some((c) => c.name === title));
  const opts = useRef(options);
  useEffect(() => { opts.current = options; }, [options]);
  useEffect(() => {
    if (!box.current) return;
    const pane = new LogPane(box.current, query, picker.ring, picker.tail, opts.current, range, target, setStatus, (r, focus) => {
      setSelected(r); if (focus) requestAnimationFrame(() => copy.current?.focus());
    });
    controller.current = pane;
    return () => { pane.close(); controller.current = null; };
  }, [query, picker.ring, picker.tail, range, target]);
  useEffect(() => controller.current?.update(options), [options]);
  useEffect(() => {
    const latest = () => controller.current?.latest();
    const step = (e: Event) => controller.current?.step((e as CustomEvent<number>).detail, e);
    window.addEventListener("rh:logs-latest", latest); window.addEventListener("rh:logs-step", step);
    return () => { window.removeEventListener("rh:logs-latest", latest); window.removeEventListener("rh:logs-step", step); };
  }, []);
  const copySelected = async (link: boolean) => {
    if (!selected) return;
    const text = link ? `${location.origin}${location.pathname}${location.search}#t=${selected.t}` : selected.plain;
    try { await copyText(text); setCopied(link ? "Link copied" : "Line copied"); } catch { setCopied("Copy unavailable; select the line text to copy."); }
  };
  // Close: the pane fades and shrinks away, then the URL loses it.
  const onClose = (e: ReactMouseEvent<HTMLAnchorElement>) => {
    if (!close || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (closing) return;
    const el = self.current;
    const dur = ms(220);
    if (!el || !dur || typeof el.animate !== "function") { goPanes(close); return; }
    setClosing(true);
    const a = el.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.9)" }], { duration: dur, easing: EASE_OUT, fill: "forwards" });
    let done = false;
    const finish = () => { if (done) return; done = true; goPanes(close); };
    a.addEventListener("finish", finish);
    window.setTimeout(finish, dur + 200);
  };
  const levelTotals = LEVELS.filter((l) => (status.counts[l] ?? 0) > 0);
  const members = stack ? picker.groups.find((g) => g.project && g.name === title)?.containers.toSorted((a, b) => a.name.localeCompare(b.name)).slice(0, 24) : undefined;
  return <section ref={self} className={selected ? "log-pane acting" : "log-pane"} data-testid="log-pane" data-state={status.state} data-pane={stack ? `stack:${title}` : title} inert={closing}>
    <header className="log-pane-head">
      {stack ? <span className="lp-t"><strong title={title}>{title} stack</strong><span className="muted">Containers merged by time (up to 24)</span></span>
        : <><ServiceIcon name={icon ?? null} label={title} size="xs" /><strong><a href={logsHref(title)} title={title}>{title}</a></strong>{project && <a className="linkb" href={`/app/stacks/${encodeURIComponent(project.name)}/logs`}>Stack</a>}</>}
      <span className="lstate"><span className={`dot ${tone(status.state)}`} aria-hidden="true" /><span role="status">{status.state}</span></span>
      <span className="grow" />
      {options.search && <span className="lmatch"><span className="muted">match</span> <output data-testid="log-matches">{status.current}/{status.matches}</output>
        <Button size="icon" variant="ghost" onClick={() => controller.current?.step(-1)} aria-label="Older match" icon={<ArrowUpIcon aria-hidden="true" />} />
        <Button size="icon" variant="ghost" onClick={() => controller.current?.step(1)} aria-label="Newer match" icon={<ArrowDownIcon aria-hidden="true" />} /></span>}
      <Button size="sm" variant="ghost" onClick={() => controller.current?.loadOlder()} data-testid="log-older">Load older lines</Button>
      {close && <a className="ia" href={close} onClick={onClose} aria-label={`Close ${title}`} title="Close pane"><XIcon aria-hidden="true" /></a>}
    </header>
    {members && <details className="log-members"><summary>{members.length} containers</summary>{members.map((container) => <a key={container.name} href={logsHref(container.name)}>{container.name}</a>)}</details>}
    {status.message && <p className="log-note" role="status">{status.message}</p>}
    {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- The log region handles line selection and End. */}
    <div ref={box} className="log-body" data-testid="log-body" tabIndex={0} role="region" aria-label={`Logs of ${title}`} />
    <JumpPill show={!status.following} unseen={status.unseen} onJump={() => controller.current?.latest()} />
    {!status.count && status.state !== "connecting" && <p className="log-note">No lines in this range.</p>}
    {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Keyboard navigation is delegated from the line action buttons. */}
    {selected && <div className="log-actions" role="group" aria-label="Line actions" onKeyDown={(e) => {
      if (e.key === "Escape") { e.stopPropagation(); controller.current?.clearSelection(); box.current?.focus(); }
      if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); controller.current?.moveSelected(e.key === "ArrowUp" ? -1 : 1); }
    }}><Button size="sm" ref={copy} onClick={() => void copySelected(false)}>Copy line</Button><Button size="sm" variant="ghost" onClick={() => void copySelected(true)}>Copy link</Button><output>{copied}</output></div>}
    <footer className="log-pane-foot">
      <span>{status.count.toLocaleString()} / {picker.ring.toLocaleString()} lines{options.paused && status.waiting > 0 ? `, ${status.waiting} waiting` : ""}</span>
      <span className="grow" />
      {levelTotals.map((l) => <span key={l} className={`lv lv-${l}`}><i aria-hidden="true" />{status.counts[l]} {(levelNames[l] ?? "").toLowerCase()}</span>)}
    </footer>
  </section>;
});

function Picker({ data }: { data: LogsPicker }) {
  const live = useContainers();
  const route = useRoute(), q = route.search.get("q") ?? "", selected = names(route.search, "sel").slice(0, 4);
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = data.groups.map((g) => ({ ...g, containers: g.containers.filter((c) => terms.every((t) => `${g.title} ${c.title} ${c.name} ${c.search}`.toLowerCase().includes(t))) })).filter((g) => g.containers.length);
  const total = data.groups.reduce((n, g) => n + g.containers.length, 0), shown = groups.reduce((n, g) => n + g.containers.length, 0);
  return <div className="page logs-page lpick" data-testid="logs-picker">
    <PageHeader title="Logs" description="Choose a container, a whole stack, or up to four containers to read side by side." />
    <div className="logs-picker-toolbar">
      <div className="lpick-f" role="search">
        <div className="search-in">
          <SearchIcon aria-hidden="true" />
          <TextInput type="search" data-testid="filter" aria-label="Filter containers" placeholder="Filter by name, stack or image" value={q}
            onChange={(e) => setSearch({ q: e.target.value }, { replace: true })}
            onKeyDown={(e) => { if (e.key === "Enter" && groups[0]?.containers[0]) { e.preventDefault(); navigate(logsHref(groups[0].containers[0].name)); } }} />
        </div>
      </div>
      <output className="lpick-n muted">{shown === total ? total : shown + " of " + total} containers</output>
      <Button aria-describedby={selected.length < 2 ? "logs-selection-hint" : undefined} variant="default" leadingIcon={<Columns2Icon aria-hidden="true" />} disabled={selected.length < 2}
        onClick={() => setSearch({ c: selected.join(","), sel: null, q: null })}>
        Side by side{selected.length > 0 ? ", " + selected.length : ""}
      </Button>
    </div>
    {selected.length < 2 && <p id="logs-selection-hint" className="muted lpick-hint">Select at least two containers using their checkboxes to read side by side.</p>}
    {selected.length === 4 && <p className="muted lpick-hint">Four selected. Untick a container to choose another.</p>}
    {!shown && <p className="muted">{live.data?.docker_error ? "Docker is unreachable. Containers will appear here when the connection recovers." : total === 0 ? "No containers are available. Check the Docker connection and your account access." : "No containers match. Try a different filter."}</p>}
    <div className="lpick-cards">
    {groups.map((g) => <section className="lpick-g" key={g.name}>
      <h2 className="lpick-h">
        <span className="lpick-t" title={g.title}>{g.title}</span>
        <span className="cnt num">{g.containers.filter((c) => c.state === "running").length}/{g.containers.length}</span>
        {g.project && <a className="linkb" href={"/app/stacks/" + encodeURIComponent(g.name) + "/logs"}>Whole stack</a>}
      </h2>
      <ul className="lpick-list">{g.containers.map((c) => {
        const running = c.state === "running";
        const on = selected.includes(c.name);
        return <li className={`rl${running ? "" : " stopped"}${on ? " on" : ""}`} data-testid="logs-picker-row" key={c.name}>
          <Checkbox className="lpick-cb" checked={on} disabled={selected.length >= 4 && !on}
            label={"Select " + c.title} onChange={(next) => setSearch({ sel: (next ? [...selected, c.name] : selected.filter((n) => n !== c.name)).join(",") }, { replace: true })} />
          <a className="log-picker-link" href={logsHref(c.name)} title={"Logs of " + c.name}>
            <span className="lpick-nm">{c.title}</span>{c.title !== c.name && <> <span className="sub mono">{c.name}</span></>}
          </a>
          {!running && <span className="muted lpick-st">{c.state}</span>}
          <span className={running ? "dot ok" : "dot off"} aria-hidden="true" />
        </li>;
      })}</ul>
    </section>)}
    </div>
  </div>;
}

/** The sketch's list beside the viewer: tick to add or remove a pane, a name opens it alone. */
const SidePicker = memo(function SidePicker({ data, list, stack }: { data: LogsPicker; list: string; stack: string | null }) {
  const route = useRoute();
  const panes = list ? list.split(",") : [];
  const [q, setQ] = useState("");
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = data.groups.map((g) => ({ ...g, containers: g.containers.filter((c) => terms.every((t) => `${g.title} ${c.title} ${c.name} ${c.search}`.toLowerCase().includes(t))) })).filter((g) => g.containers.length);
  // The ticked containers may sit far down a long list: the first one is
  // brought into the list's view when the viewer opens (R-17).
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = scroller.current;
    const on = box?.querySelector<HTMLElement>(".lpick-i.on");
    if (!box || !on) return;
    const r = on.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - b.height / 3;
  }, []);
  const toggle = (name: string, on: boolean) => {
    if (stack !== null) { goPanes(paneHref("", [name])); return; }
    const next = on ? [...panes, name] : panes.filter((n) => n !== name);
    goPanes(paneHref(route.query, next, route.hash));
  };
  return <aside className="lpick-side" aria-label="Containers">
    <TextInput type="search" aria-label="Filter containers" placeholder="Filter containers" value={q} onChange={(e) => setQ(e.target.value)} />
    <p className="lpick-n muted">{stack !== null ? "Whole stack" : `${panes.length} of 4 selected`}{stack === null && panes.length === 4 ? ". Close a pane to add another." : ""}</p>
    <div className="lpick-scroll" ref={scroller}>
      {groups.map((g) => <div key={g.name} className="lpick-grp">
        <div className="lpick-gh"><span title={g.title}>{g.title}</span>{g.project && <a className={`linkb${stack === g.name ? " on" : ""}`} href={"/app/stacks/" + encodeURIComponent(g.name) + "/logs"} aria-current={stack === g.name ? "page" : undefined}>Whole stack</a>}</div>
        {g.containers.map((c) => {
          const on = stack === null && panes.includes(c.name);
          const running = c.state === "running";
          return <div key={c.name} className={on ? "lpick-i on" : "lpick-i"}>
            <Checkbox className="lpick-cb" checked={on} disabled={(on && panes.length === 1) || (!on && stack === null && panes.length >= 4)}
              label={(on ? "Hide " : "Show ") + c.title} onChange={(next) => toggle(c.name, next)} />
            <a className="lpick-nm" href={logsHref(c.name)} title={`Logs of ${c.name}`}>{c.title}</a>
            <span className={running ? "dot ok" : "dot off"} title={c.state} aria-hidden="true" />
          </div>;
        })}
      </div>)}
      {!groups.length && <p className="muted lpick-none">No containers match.</p>}
    </div>
  </aside>;
});

/** The level chips with the retained totals of every pane (their own state: a count never re-renders the page). */
function LevelChips({ levels }: { levels: string }) {
  const [paneCounts, setPaneCounts] = useState<Record<string, Record<string, number>>>({});
  useEffect(() => {
    const count = (e: Event) => { const detail = (e as CustomEvent<{ query: string; counts: Record<string, number> | null }>).detail; setPaneCounts((previous) => { const next = { ...previous }; if (detail.counts) next[detail.query] = detail.counts; else delete next[detail.query]; return next; }); };
    window.addEventListener("rh:log-counts", count); return () => window.removeEventListener("rh:log-counts", count);
  }, []);
  const totals = (l: string) => Object.values(paneCounts).reduce((total, counts) => total + (counts[l] ?? 0), 0);
  return <div className="log-levels chips" role="group" aria-label="Log levels">{LEVELS.map((l) => <Button key={l} className="chip" aria-pressed={levels.includes(l)} onClick={() => setSearch({ levels: levels.includes(l) ? levels.replace(l, "") || "-" : levels.replace("-", "") + l }, { replace: true })}>
    <i className={`lvdot lv-${l}`} aria-hidden="true" />{levelNames[l]} <span className="log-level-count n">{totals(l)}</span></Button>)}</div>;
}

/** Errors and warnings over the range, as bars (fetched when first unfolded). */
function LevelCounts({ name, range }: { name: string; range: string }) {
  const [open, setOpen] = useState(false), [asked, setAsked] = useState(false);
  const { data, error } = useRead<{ points: Array<[number, number[]]> }>(asked
    ? `/api/logs/levels?c=${encodeURIComponent(name)}&range=${encodeURIComponent(range)}` : null);
  const points = data?.points;
  const counts = points?.reduce((sum, p) => sum.map((n, i) => n + (p[1][i] ?? 0)), [0, 0, 0, 0, 0]);
  // At most 60 bars: neighbouring points are added together.
  const bars = useMemo(() => {
    if (!points?.length) return [];
    const per = Math.max(1, Math.ceil(points.length / 60));
    const out: { t: number; e: number; w: number }[] = [];
    for (let i = 0; i < points.length; i += per) {
      const slice = points.slice(i, i + per);
      out.push({ t: slice[0]?.[0] ?? 0, e: slice.reduce((n, p) => n + (p[1][0] ?? 0), 0), w: slice.reduce((n, p) => n + (p[1][1] ?? 0), 0) });
    }
    return out;
  }, [points]);
  const maximum = Math.max(1, ...bars.map((b) => b.e + b.w));
  return <div className={`fold-row log-level-history${open ? " open" : ""}`}>
    <Button variant="ghost" size="sm" className="lhist-h" aria-expanded={open} onClick={() => { setOpen(!open); setAsked(true); }}>
      <ChevronDownIcon className="chev" aria-hidden="true" />Errors and warnings, last {range}
    </Button>
    <div className="fold" inert={!open}><div>
      <div className="lhist">
        {error ? <p role="alert">{error}</p> : bars.length ? <figure aria-label={`${counts?.[0]} error and ${counts?.[1]} warning lines`}>
          <div className="bars" aria-hidden="true">{bars.map((b) => <span key={b.t} title={`${new Date(b.t * 1000).toLocaleString()}: ${b.e} errors, ${b.w} warnings`}
            style={{ height: `${Math.max(2, (b.e + b.w) / maximum * 100)}%` } as CSSProperties}>
            <i style={{ height: `${b.e + b.w ? b.e / (b.e + b.w) * 100 : 0}%` } as CSSProperties} />
          </span>)}</div>
          <figcaption>{counts?.[0]} errors, {counts?.[1]} warnings</figcaption>
        </figure> : <p className="muted">{points ? <>No log lines counted in this range yet. Counts are recorded for containers watched by a log alert. <a href="/app/alerts">Add a log alert</a></> : asked ? "Loading counts…" : ""}</p>}
      </div>
    </div></div>
  </div>;
}

export default function LogsPage() {
  const route = useRoute();
  const live = useContainers();
  const [picker, setPicker] = useState<LogsPicker | null>(null), [error, setError] = useState(""), [errorState, setErrorState] = useState("error");
  useEffect(() => { const ac = new AbortController(); void api.get<LogsPicker>("/api/v1/logs/picker", { signal: ac.signal }).then((r) => { if (ac.signal.aborted) return; if (r.kind === "ok") setPicker(r.data); else { setError(r.message); setErrorState(r.kind === "sign_in" || r.kind === "forbidden" ? "no access" : "error"); } }); return () => ac.abort(); }, []);
  const [linked] = useState(() => searchState(route.search));
  const [regex, setRegex] = useState(false), [wrap, setWrap] = useState(() => stored("wrap")), [time, setTime] = useState(() => stored("time")), [paused, setPaused] = useState(false), [expanded, setExpanded] = useState(false);
  const search = route.search.get("search") ?? "", sensitive = route.search.get("case") === "1", show = route.search.get("show") ?? "all", levels = route.search.get("levels") ?? "ewido";
  const range = route.search.get("range") ?? (route.search.has("from") || route.search.has("to") ? "custom" : "");
  const [from, setFrom] = useState(""), [to, setTo] = useState(""), [previousRange, setPreviousRange] = useState(""), [rangeError, setRangeError] = useState(""), [rangeErrorField, setRangeErrorField] = useState("from");
  const since = route.search.get("since") ?? route.search.get("from"), until = route.search.get("until") ?? route.search.get("to");
  const closedRange = (since && Number.isFinite(Number(since)) ? `&since=${Number(since)}` : "") + (until && Number.isFinite(Number(until)) ? `&until=${Number(until)}` : "");
  const rangeQuery = range === "custom" ? closedRange || previousRange : range ? `&since=${encodeURIComponent(range)}` : "";
  const options = useMemo<ViewOptions>(() => ({ search, regex, sensitive, only: show !== "all", context: Number(show) || 0, levels, wrap, time, paused }), [search, regex, sensitive, show, levels, wrap, time, paused]);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.matches("input,textarea,select") || el.isContentEditable;
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('[role="dialog"][data-open], [role="menu"][data-open], [role="listbox"][data-open]')) return;
      if (e.key === "/" && !typing && input.current) { e.preventDefault(); e.stopImmediatePropagation(); input.current?.focus(); }
      if (e.key === "End" && !typing && input.current) { e.preventDefault(); window.dispatchEvent(new Event("rh:logs-latest")); }
    };
    document.addEventListener("keydown", key, true); return () => document.removeEventListener("keydown", key, true);
  }, []);
  const asked = route.route.name === "container_logs" ? [route.route.ctr] : names(route.search, "c");
  const stack = route.route.name === "stack_logs" ? route.route.stack : null;
  const available = picker ? new Set(picker.groups.flatMap((g) => g.containers.map((c) => c.name))) : null;
  const panes = available ? asked.slice(0, 4).filter((n) => available.has(n)) : [];
  // After this page changed the panes (goPanes took their places): the
  // panes that stayed glide from where they were, a new one comes in from
  // the side. Any other render finds no places and does nothing.
  useLayoutEffect(() => {
    if (!before) return;
    const els = shownPanes();
    if (els.map((el) => el.dataset.pane).join(",") === before.key && performance.now() - before.at < 2000) return; // not changed yet
    const was = before.places;
    before = null;
    for (const el of els) {
      const at = was.get(el.dataset.pane ?? "");
      if (!at) { play(el, PANE_IN); continue; }
      const m = flipFrom(at, el.getBoundingClientRect());
      if (m) glide(el, m);
    }
  });
  if (error) return <div className="page" data-testid="log-pane" data-state={errorState} role="alert">{error}</div>;
  if (!picker || !available) return <div className="page" aria-busy="true">Loading logs…</div>;
  if (!asked.length && stack === null) return <Picker data={picker} />;
  const missing = asked.filter((n, i) => i >= 4 || !available.has(n));
  const stackExists = picker.groups.some((g) => g.name === stack && g.project);
  const download = new URLSearchParams(stack ? { stack } : { c: panes.join(",") });
  if (!range) download.set("tail", String(picker.ring));
  const filters = [..."ewido"].filter((l) => !levels.includes(l)).length + Number(show !== "all") + Number(!!range);
  const ctr = route.route.name === "container_logs" ? route.route.ctr : null;
  const single = ctr !== null;
  const icons = new Map((live.data?.groups ?? []).flatMap((g) => g.containers.map((c) => [c.name, c.icon] as const)));
  const invalid = matcher(search, regex, sensitive).error;
  const count = stack !== null ? 1 : Math.max(1, panes.length);
  const toolbar = <div className="log-toolbar">
    <div className="ltool-row">
      <div className={`log-search searchbox${invalid ? " bad" : ""}`}>
        <SearchIcon aria-hidden="true" />
        <TextInput ref={input} type="search" data-testid="filter" aria-label="Search logs" aria-invalid={!!invalid} title={invalid ?? undefined} placeholder="Search logs" value={search} onChange={(e) => setSearch({ search: e.target.value }, { replace: true })} onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); window.dispatchEvent(new CustomEvent("rh:logs-step", { detail: e.shiftKey ? 1 : -1 })); }
          if (e.key === "Escape") { e.stopPropagation(); setSearch({ search: null }, { replace: true }); }
        }} />
        <Button className="chip code" aria-label="Regular expression" aria-pressed={regex} onClick={() => { setRegex(!regex); setSearch({ re: !regex ? "1" : null }, { replace: true }); }}>.*</Button>
        <Button className="chip code" aria-label="Match case" aria-pressed={sensitive} onClick={() => setSearch({ case: sensitive ? null : "1" }, { replace: true })}>Aa</Button>
      </div>
      <Button className="log-filters" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} leadingIcon={<SlidersHorizontalIcon aria-hidden="true" />}>
        {single ? "Filters" : "Containers and filters"}{filters ? <span className="n">{filters}</span> : null}
      </Button>
      <div className="log-filter-controls">
        <Select label="Show" value={show} onChange={(v) => setSearch({ show: v === "all" ? null : v }, { replace: true })} options={[{ value: "all", label: "All lines" }, { value: "0", label: "Only matching" }, ...[1, 3, 10].map((n) => ({ value: String(n), label: `Matching ±${n} lines` }))]} />
        <Select label="Range" value={range} onChange={(v) => { if (v === "custom") setPreviousRange(rangeQuery); setSearch({ range: v, since: null, until: null, from: null, to: null }, { replace: true }); }} options={[{ value: "", label: "Live" }, { value: "15m", label: "15 min" }, { value: "1h", label: "1 h" }, { value: "6h", label: "6 h" }, { value: "24h", label: "24 h" }, { value: "start", label: "Since start" }, { value: "custom", label: "Custom" }]} />
        <span className="grow" />
        <div className="log-view-options">
          <Switch label="Wrap" checked={wrap} onChange={(v) => { setWrap(v); savePref("wrap", v); }} />
          <Switch label="Time" checked={time} onChange={(v) => { setTime(v); savePref("time", v); }} />
          <Button variant={paused ? "primary" : "outline"} aria-pressed={paused} onClick={() => setPaused(!paused)} leadingIcon={paused ? <PlayIcon aria-hidden="true" /> : <PauseIcon aria-hidden="true" />}>{paused ? "Resume" : "Pause"}</Button>
          <a className="btn btn-outline btn-icon" href={`/api/logs/download?${download}${rangeQuery}`} download aria-label="Download" title="Download the whole selected range (search and level filters do not change the file)"><DownloadIcon aria-hidden="true" /></a>
        </div>
      </div>
    </div>
    {invalid && <p className="log-err">{invalid}</p>}
    <LevelChips levels={levels} />
  </div>;
  return <div className={`page logs-page${expanded ? " show-filters" : ""}`} data-testid="logs-viewer">
    {single ? <ContainerContext name={ctr ?? ""} query={route.query} /> :
      <PageHeader title="Logs" description={stack !== null ? `The ${stack} stack, merged` : panes.length > 1 ? `${panes.length} containers side by side` : panes[0] ?? ""} />}
    {(missing.length > 0 || (stack !== null && !stackExists)) && <p className="banner warn" role="alert">Not found: {missing.join(", ") || stack}</p>}
    <div className={single ? "loglayout single" : "loglayout"}>
      {!single && <SidePicker data={picker} list={panes.join(",")} stack={stack} />}
      <div className="lmain">
        {toolbar}
        {linked.regexFromLink && !regex && <p className="log-note">Search from the link is plain text. Turn on .* to use it as a regular expression.</p>}
        {range === "custom" && <form className="log-custom" onSubmit={(e) => { e.preventDefault(); const f = from ? new Date(from).getTime() / 1000 : null, t = to ? new Date(to).getTime() / 1000 : null;
          if (!f && !t) { setRangeError("Choose a From or To time."); setRangeErrorField("from"); document.getElementById("logs-from")?.focus(); return; }
          if (f && f > Date.now() / 1000) { setRangeError("From is in the future."); setRangeErrorField("from"); document.getElementById("logs-from")?.focus(); return; }
          if (f && t && t <= f) { setRangeError("To must be later than From."); setRangeErrorField("to"); document.getElementById("logs-to")?.focus(); return; }
          setRangeError(""); setSearch({ since: f ? String(f) : null, until: t ? String(t) : null }, { replace: true });
        }}><Field id="logs-from" label="From" error={rangeErrorField === "from" ? rangeError : ""}><TextInput type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field id="logs-to" label="To" error={rangeErrorField === "to" ? rangeError : ""}><TextInput type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} /></Field><Button type="submit" variant="primary" size="sm">Apply</Button></form>}
        <div className={`log-panes n${count}`}>
          {stack !== null && stackExists ? <Pane key={`stack:${stack}`} title={stack} stack query={`stack=${encodeURIComponent(stack)}`} picker={picker} options={options} range={rangeQuery} target={permalink(route.hash)} />
            : panes.map((name) => <Pane key={name} title={name} icon={icons.get(name)} query={`c=${encodeURIComponent(name)}`} picker={picker} options={options} range={rangeQuery} target={permalink(route.hash)}
              close={route.route.name === "logs" && panes.length > 1 ? paneHref(route.query, panes.filter((n) => n !== name), route.hash) : undefined} />)}
        </div>
        {ctr !== null && <>
          <LevelCounts name={ctr} range={route.search.get("range") || "6h"} />
          <div><a className="btn btn-sm btn-outline" href={paneHref(route.query, [ctr], route.hash, true)}><Columns2Icon aria-hidden="true" /> Side by side</a></div>
        </>}
      </div>
    </div>
  </div>;
}
