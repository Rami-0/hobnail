import { api } from "../../api/session.ts";
import { EASE_IN, EASE_OUT, ms } from "../../ui/motion.ts";
import { chipName, fgProperty, filterRows, matcher, matchRanges, nextMatch, Ring, streamParams, type LogLine, type MatchPosition, type Row } from "./model.ts";

/** A row's height on one line, and a wrapped line's (logs.css .log-row). */
const ROW = 24, LINE = 21;
const clockFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const dayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

export interface ViewOptions {
  search: string; regex: boolean; sensitive: boolean; only: boolean; context: number;
  levels: string; wrap: boolean; time: boolean; paused: boolean;
}
export interface PaneStatus { state: string; count: number; matches: number; current: number; unseen: number; following: boolean; waiting: number; message: string; counts: Record<string, number> }
// This class owns only the ref's descendants. Text is always a text node.
// One animation-frame flush and a visible window bound work independently of tail size.
export class LogPane {
  private static panes = new Set<LogPane>();
  // rAF callbacks share a browser task. A separate callback per pane adds
  // four complete DOM/layout passes to that task on a split viewer.
  private static queue = new Set<LogPane>();
  private static renderFrame = 0;
  private static drain(): void {
    if (LogPane.renderFrame || !LogPane.queue.size) return;
    LogPane.renderFrame = requestAnimationFrame(() => {
      LogPane.renderFrame = 0;
      const pane = LogPane.queue.values().next().value;
      if (pane) {
        LogPane.queue.delete(pane);
        if (!pane.closed) pane.flush();
      }
      LogPane.drain();
    });
  }
  private static highlights = new Map<LogPane, Range[]>();
  private static paintHighlights(): void {
    const browser = globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown; CSS?: { highlights?: Map<string, unknown> } };
    if (!browser.Highlight || !browser.CSS?.highlights) return;
    const ranges = [...LogPane.highlights.values()].flat();
    if (ranges.length) browser.CSS.highlights.set("rh-log-search", new browser.Highlight(...ranges));
    else browser.CSS.highlights.delete("rh-log-search");
  }
  private static stepped = new WeakSet<Event>();
  private static match: MatchPosition | null = null;
  private static searchIdentity = "";
  private static initialMatchPending = false;
  private static searchFrame = 0;
  private static selectMatch(next: MatchPosition): void {
    LogPane.match = next;
    for (const pane of LogPane.panes) {
      pane.current = pane.query === next.pane ? next.id : null;
      if (pane.current !== null) pane.seek(pane.current);
      pane.schedule();
    }
  }
  private static initialMatch(): void {
    if (!LogPane.initialMatchPending || LogPane.searchFrame) return;
    LogPane.searchFrame = requestAnimationFrame(() => {
      LogPane.searchFrame = 0;
      if ([...LogPane.panes].some((pane) => pane.searchKey !== LogPane.searchIdentity || pane.regexWorker !== null)) return;
      const hits = [...LogPane.panes].flatMap((pane) => pane.hits.map((row) => ({ pane: pane.query, id: row.id, t: row.t })));
      const newest = nextMatch(hits, null, -1);
      if (newest) { LogPane.initialMatchPending = false; LogPane.selectMatch(newest); }
    });
  }
  readonly ring: Ring;
  private source: EventSource | null = null;
  private older: EventSource | null = null;
  private regexWorker: Worker | null = null;
  private regexTimer = 0;
  private searchedRows: readonly Row[] | null = null;
  private regexHits = new Map<number, [number, number][]>();
  private pending: LogLine[] = [];
  private pendingOlder: LogLine[] = [];
  private retry = 0;
  private hiddenTimer = 0;
  private delay = 2000;
  private closed = false;
  private restoring = false;
  private openedJson = new Set<number>();
  private suspended = false;
  private heights = new Map<number, number>();
  private visible: Row[] = [];
  private hits: Row[] = [];
  private offsets: number[] = [];
  private following = true;
  private unseen = 0;
  private lastTop = 0;
  private anchor: { id: number; offset: number } | null = null;
  private current: number | null = null;
  private selected: Row | null = null;
  private pinned = false;
  private starts = new Map<string, { t: number; count: number }>();
  private state = "connecting";
  private message = "";
  private counts: Record<string, number> = {};
  private top = document.createElement("div");
  private content = document.createElement("div");
  private observer: ResizeObserver;
  private needsFit = true;
  private width = 0;
  private done = false;
  private last = new Map<string, number>();
  private names = new Map<number, string>();
  private pickedTarget = false;
  readonly box: HTMLElement;
  readonly query: string;
  private stack: string | null;
  readonly cap: number;
  readonly tail: number;
  private options: ViewOptions;
  private range: string;
  private target: number | null;
  private report: (s: PaneStatus) => void;
  private select: (row: Row | null, focus: boolean) => void;
  constructor(box: HTMLElement, query: string, cap: number, tail: number,
    options: ViewOptions, range: string, target: number | null,
    report: (s: PaneStatus) => void, select: (row: Row | null, focus: boolean) => void) {
    this.box = box; this.query = query; this.cap = cap; this.tail = tail;
    this.options = options; this.range = range; this.target = target; this.report = report; this.select = select;
    this.ring = new Ring(cap);
    this.stack = new URLSearchParams(query).get("stack");
    this.top.setAttribute("aria-hidden", "true");
    this.content.className = "log-window";
    box.replaceChildren(this.top, this.content);
    box.addEventListener("scroll", this.scroll, { passive: true });
    box.addEventListener("wheel", this.wheel, { passive: true });
    box.addEventListener("keydown", this.key);
    box.addEventListener("click", this.click);
    box.addEventListener("mouseover", this.hover);
    this.observer = new ResizeObserver((entries) => {
      // A replacement log window needs a row measurement, not a pane resize.
      if (entries.some((entry) => entry.target !== this.content)) this.needsFit = true;
      this.schedule();
    });
    this.observer.observe(box); this.observer.observe(this.content);
    if (box.closest(".logs-page")) this.observer.observe(box.closest(".logs-page") as Element);
    window.addEventListener("resize", this.resize);
    box.addEventListener("touchstart", this.touch, { passive: true });
    box.addEventListener("touchmove", this.touch, { passive: true });
    window.addEventListener("pagehide", this.pagehide);
    window.addEventListener("pageshow", this.pageshow);
    document.addEventListener("visibilitychange", this.visibility);
    LogPane.panes.add(this);
    this.connect();
  }
  update(options: ViewOptions): void {
    const changed = options.wrap !== this.options.wrap || options.time !== this.options.time;
    if (!this.following && !this.anchor) this.mark();
    this.restoring = true;
    this.options = options;
    if (changed) this.heights.clear();
    this.schedule();
  }
  private pagehide = () => { this.suspended = true; this.disconnect(); };
  private pageshow = () => { if (this.suspended && !document.hidden) { this.suspended = false; this.connect(); } };
  private visibility = () => {
    clearTimeout(this.hiddenTimer);
    if (document.hidden) this.hiddenTimer = window.setTimeout(() => { this.suspended = true; this.disconnect(); }, 10000);
    else this.pageshow();
  };
  private disconnect(): void { this.source?.close(); this.older?.close(); clearTimeout(this.retry); this.source = this.older = null; }
  close(): void {
    LogPane.panes.delete(this); LogPane.highlights.delete(this); LogPane.paintHighlights();
    this.cancelRegex();
    if (!LogPane.panes.size) { LogPane.match = null; LogPane.searchIdentity = ""; LogPane.initialMatchPending = false; cancelAnimationFrame(LogPane.searchFrame); LogPane.searchFrame = 0; }
    window.dispatchEvent(new CustomEvent("rh:log-counts", { detail: { query: this.query, counts: null } }));
    this.closed = true; this.disconnect(); clearTimeout(this.hiddenTimer); LogPane.queue.delete(this);
    this.observer.disconnect();
    window.removeEventListener("resize", this.resize);
    this.box.removeEventListener("touchstart", this.touch);
    this.box.removeEventListener("touchmove", this.touch);
    this.box.removeEventListener("scroll", this.scroll); this.box.removeEventListener("wheel", this.wheel);
    this.box.removeEventListener("keydown", this.key); this.box.removeEventListener("click", this.click); this.box.removeEventListener("mouseover", this.hover);
    window.removeEventListener("pagehide", this.pagehide); window.removeEventListener("pageshow", this.pageshow);
    document.removeEventListener("visibilitychange", this.visibility);
  }
  private connect(): void {
    if (this.closed || this.suspended || this.done) return;
    const latest = Math.min(...this.last.values()), now = Date.now();
    const params = streamParams(this.query, this.range, this.tail, this.cap, Number.isFinite(latest) ? latest : null, this.target, now);
    if (this.target !== null && this.target > now + 5000) this.message = "That moment is still to come. Showing the live tail.";
    this.state = "connecting"; this.schedule();
    const reconnectFloor = new Map(this.last);
    const es = this.source = new EventSource(`/api/logs/stream?${params}`);
    es.addEventListener("hello", () => { this.state = "live"; this.delay = 2000; this.schedule(); });
    es.addEventListener("meta", (e) => {
      const m = JSON.parse((e as MessageEvent<string>).data) as { c: number; name: string; running: boolean; status: string };
      this.names.set(m.c, m.name);
      if (!m.running) this.message = this.stack !== null ? `${m.name} is stopped. Showing its last lines. ${m.status}` : `This container is stopped. ${m.status}`;
      this.schedule();
    });
    es.addEventListener("l", (e) => {
      const lines = this.decode((e as MessageEvent<string>).data);
      for (const line of lines) {
        const previous = reconnectFloor.get(line.c);
        if (previous !== undefined && line.t <= previous) continue;
        this.pending.push(line);
        this.last.set(line.c, Math.max(this.last.get(line.c) ?? 0, line.t));
      }
      // Paused input stays bounded too; reconnect resumes after the last received line.
      if (this.pending.length > this.cap) { this.pending.sort((a, b) => a.t - b.t); this.pending.splice(0, this.pending.length - this.cap); }
      this.schedule();
    });
    es.addEventListener("err", (e) => {
      const err = JSON.parse((e as MessageEvent<string>).data) as { kind: string; msg: string };
      this.state = err.kind === "notfound" ? "not found" : "error"; this.message = err.msg; this.schedule();
    });
    es.addEventListener("end", (e) => {
      const end = JSON.parse((e as MessageEvent<string>).data) as { cut?: boolean };
      if (end.cut) this.message = "Showing the first lines up to the server limit.";
    });
    es.addEventListener("done", () => { this.done = true; es.close(); if (this.state !== "error" && this.state !== "not found") this.state = "ended"; this.schedule(); });
    es.addEventListener("error", () => {
      es.close(); this.source = null;
      if (this.closed || this.suspended || this.done) return;
      this.state = "disconnected, retrying"; this.schedule();
      void api.get<{ groups: Array<{ name: string; project: boolean; containers: Array<{ name: string }> }> }>("/api/v1/logs/picker").then((result) => {
        if (this.closed || this.suspended) return;
        if (result.kind === "sign_in" || result.kind === "forbidden") { this.state = "no access"; this.message = "Sign in to read these logs."; this.done = true; this.schedule(); return; }
        const name = new URLSearchParams(this.query).get("c");
        if (result.kind === "ok" && !result.data.groups.some((g) => this.stack === null
          ? g.containers.some((c) => c.name === name) : g.project && g.name === this.stack)) {
          this.state = "not found"; this.message = "Container no longer available."; this.done = true; this.schedule(); return;
        }
        this.retry = window.setTimeout(() => this.connect(), this.delay);
        this.delay = Math.min(30000, this.delay * 2);
      });
    });
  }
  private decode(data: string): LogLine[] {
    const lines = JSON.parse(data) as Array<Omit<LogLine, "c"> & { c: number }>;
    return lines.map((line) => ({ c: this.names.get(line.c) ?? String(line.c), t: line.t, m: line.m, s: line.s, l: line.l, x: line.x }));
  }
  loadOlder(): void {
    if (this.older || this.pendingOlder.length) this.message = "Older lines are already loading.";
    else if (!this.ring.rows.length) this.message = "No loaded lines yet.";
    else if (this.ring.rows.length >= this.cap) this.message = "The ring is full. Choose an earlier range.";
    else this.message = "";
    if (this.message) { this.schedule(); return; }
    this.message = "Loading older lines…";
    this.schedule();
    const oldest = (this.ring.rows[0]?.t ?? 0);
    const newest = (this.ring.rows.at(-1)?.t ?? 0);
    const span = Math.max(60000, (newest - oldest) * this.tail / this.ring.rows.length);
    const p = new URLSearchParams(this.query);
    p.set("since", String(Math.max(0, oldest - span) / 1000)); p.set("until", String((oldest - 1) / 1000)); p.set("tail", String(Math.min(this.tail, this.cap - this.ring.rows.length)));
    const older: LogLine[] = [];
    const es = this.older = new EventSource(`/api/logs/stream?${p}`);
    es.addEventListener("l", (e) => older.push(...this.decode((e as MessageEvent<string>).data)));
    const finish = () => { es.close(); this.older = null; this.pendingOlder = older.toSorted((a, b) => a.t - b.t); this.message = older.length ? "" : "No older lines in this window."; this.schedule(); };
    es.addEventListener("done", finish); es.addEventListener("error", finish);
  }
  latest(): void { this.following = true; this.unseen = 0; this.anchor = null; this.schedule(); }
  step(direction: number, event?: Event): void {
    if (event && LogPane.stepped.has(event)) return;
    if (event) LogPane.stepped.add(event);
    const hits = [...LogPane.panes].flatMap((pane) => pane.hits.map((row) => ({ pane: pane.query, id: row.id, t: row.t })));
    const current = LogPane.match ?? hits.filter((hit) => [...LogPane.panes].some((pane) => pane.query === hit.pane && pane.current === hit.id)).toSorted((a, b) => a.t - b.t).at(-1) ?? null;
    const next = nextMatch(hits, current, direction);
    if (!next) return;
    LogPane.selectMatch(next);
  }

  private seek(id: number): void {
    const i = this.visible.findIndex((r) => r.id === id);
    if (i < 0) return;
    this.following = false; this.anchor = { id, offset: 0 };
    this.box.scrollTop = this.offsets[i] ?? 0; this.lastTop = this.box.scrollTop;
  }
  private resize = () => { this.needsFit = this.restoring = true; this.schedule(); };
  private touch = () => { this.restoring = false; };
  private wheel = (e: WheelEvent) => { this.restoring = false; if (e.deltaY < 0) { this.following = false; this.mark(); this.schedule(); } };
  private scroll = () => {
    if (this.width !== this.box.clientWidth) { this.restoring = true; this.schedule(); return; }
    if (this.restoring) return;
    const top = this.box.scrollTop;
    if (top < this.lastTop - 0.1) this.following = false;
    else if (top > this.lastTop && this.box.scrollHeight - top - this.box.clientHeight <= 24) { this.following = true; this.unseen = 0; }
    this.lastTop = top; this.mark(); this.schedule();
  };
  private mark(): void {
    if (this.following) { this.anchor = null; return; }
    const edge = this.box.getBoundingClientRect().top;
    let clipped: HTMLElement | null = null;
    for (const child of this.content.children) {
      const element = child as HTMLElement;
      const bounds = element.getBoundingClientRect();
      if (bounds.top >= edge - 0.5 && bounds.top < edge + this.box.clientHeight) {
        this.anchor = { id: Number(element.dataset.logId), offset: edge - bounds.top };
        return;
      }
      if (bounds.bottom > edge && !clipped) clipped = element;
    }
    if (clipped) { this.anchor = { id: Number(clipped.dataset.logId), offset: edge - clipped.getBoundingClientRect().top }; return; }
    let i = this.indexAt(this.box.scrollTop);
    i = Math.min(i, this.visible.length - 1);
    const row = this.visible[i];
    if (row) this.anchor = { id: row.id, offset: this.box.scrollTop - (this.offsets[i] ?? 0) };
  }
  private key = (e: KeyboardEvent) => {
    if (e.key === "End") { e.preventDefault(); this.latest(); }
    if (e.key === "Enter" && e.target === this.box) {
      e.preventDefault();
      const row = this.visible.find((r) => r.id === this.current) ?? this.visible[this.indexAt(this.box.scrollTop)];
      if (row) { this.pinned = true; this.selected = row; this.select(row, true); this.schedule(); }
    }
  };
  private click = (e: MouseEvent) => {
    const summary = (e.target as Element).closest("summary");
    if (summary) {
      const details = summary.closest("details"), row = summary.closest<HTMLElement>("[data-log-id]");
      if (details && row) {
        const id = Number(row.dataset.logId);
        if (details.open) {
          this.openedJson.delete(id);
          // The way out is the way in: the expanded JSON lifts away, then folds.
          const pre = details.querySelector("pre"), dur = ms(200);
          if (pre && dur && typeof pre.animate === "function") {
            e.preventDefault();
            const a = pre.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-10px)" }], { duration: dur, easing: EASE_IN, fill: "forwards" });
            let done = false;
            const fold = () => { if (done) return; done = true; details.open = false; a.cancel(); };
            a.addEventListener("finish", fold); window.setTimeout(fold, dur + 150);
          }
        } else { this.openedJson.add(id); details.dataset.opening = ""; }
      }
      requestAnimationFrame(() => { this.measure(); this.schedule(); });
      return;
    }
    if ((e.target as Element).closest("a,button,pre")) return;
    const el = (e.target as Element).closest<HTMLElement>("[data-log-id]");
    const row = el && this.visible.find((r) => r.id === Number(el.dataset.logId));
    if (row) { this.pinned = true; this.selected = row; this.select(row, false); this.schedule(); }
  };
  private hover = (e: MouseEvent) => {
    if (this.pinned) return;
    const element = (e.target as Element).closest<HTMLElement>("[data-log-id]");
    const row = element && this.visible.find((line) => line.id === Number(element.dataset.logId));
    if (row && row.id !== this.selected?.id) { this.selected = row; this.select(row, false); this.schedule(); }
  };
  clearSelection(): void { this.pinned = false; this.selected = null; this.select(null, false); this.schedule(); }
  moveSelected(direction: number): void {
    const i = this.visible.findIndex((r) => r.id === this.selected?.id);
    const next = this.visible[i + direction];
    if (next) { this.selected = next; this.select(next, true); this.seek(next.id); this.schedule(); }
  }
  private schedule(): void {
    if (this.closed) return;
    LogPane.queue.add(this);
    LogPane.drain();
  }
  private indexAt(y: number): number {
    let lo = 0, hi = this.offsets.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if ((this.offsets[mid] ?? 0) <= y) lo = mid + 1; else hi = mid; }
    return Math.max(0, lo - 1);
  }
  private estimate(row: Row): number {
    if (!this.options.wrap) return ROW;
    const reserved = (this.options.time ? 116 : 0) + (this.stack !== null ? 100 : 0) + 24;
    const columns = Math.max(15, (this.width - reserved) / 7.5);
    return ROW - LINE + LINE * Math.max(1, Math.ceil((row.fold?.summary.length ?? row.plain.length) / columns));
  }
  private layout(): number {
    let height = 0; this.offsets.length = 0;
    for (const row of this.visible) { this.offsets.push(height); height += this.heights.get(row.id) ?? this.estimate(row); }
    return height;
  }
  private measure(): void {
    for (const child of this.content.children) {
      const el = child as HTMLElement; this.heights.set(Number(el.dataset.logId), el.offsetHeight);
    }
  }
  private restore(): void {
    if (this.following) this.box.scrollTop = this.box.scrollHeight;
    else if (this.anchor) {
      const index = this.visible.findIndex((r) => r.id === this.anchor?.id);
      if (index >= 0) this.box.scrollTop = (this.offsets[index] ?? 0) + this.anchor.offset;
      else if (this.visible.length) {
        const removed = this.ring.rows.find((row) => row.id === this.anchor?.id);
        const next = this.visible.find((row) => row.t >= (removed?.t ?? 0)) ?? this.visible[0];
        const at = this.visible.findIndex((row) => row.id === next?.id);
        if (next && at >= 0) { this.anchor = { id: next.id, offset: this.anchor.offset }; this.box.scrollTop = (this.offsets[at] ?? 0) + this.anchor.offset; }
      }
    }
    this.lastTop = this.box.scrollTop;

  }
  private fit(): void {
    const panes = this.box.closest(".log-panes");
    const n = panes?.children.length ?? 1;
    // Side by side below 1100 px the panes stack: each keeps a fixed height.
    if (n > 1 && innerWidth < 1100) { this.box.style.height = innerWidth < 700 ? "340px" : "420px"; return; }
    const bar = document.querySelector<HTMLElement>(".bbar");
    const bottom = innerWidth < 700 ? bar?.offsetHeight ?? 56 : 0;
    let after = 0;
    if (panes) for (let sibling = panes.nextElementSibling; sibling; sibling = sibling.nextElementSibling) after += (sibling as HTMLElement).offsetHeight + 8;
    if (panes && n >= 3) {
      // Two rows (2 × 2, or one wide pane over two): each row gets half.
      const pane = this.box.closest<HTMLElement>(".log-pane");
      const chrome = pane ? pane.offsetHeight - this.box.offsetHeight : 0;
      const room = innerHeight - (panes.getBoundingClientRect().top + scrollY) - after - bottom - 32;
      const row = (room - 12) / 2;
      this.box.style.height = `${Math.floor(Math.max(200, row - chrome))}px`;
      return;
    }
    let below = 0;
    for (let sibling = this.box.nextElementSibling; sibling; sibling = sibling.nextElementSibling) {
      if (getComputedStyle(sibling).position !== "absolute") below += (sibling as HTMLElement).offsetHeight;
    }
    // A phone (upright or on its side) cannot fit the header, the tabs and a
    // useful window on one screen: the window takes the screen between the
    // top and bottom bars (with its pane's head and foot) and the header
    // scrolls away above it.
    if (innerWidth < 700 || innerHeight < 520) {
      const pane = this.box.closest<HTMLElement>(".log-pane");
      const chrome = pane ? pane.offsetHeight - this.box.offsetHeight : 0;
      const top = document.querySelector<HTMLElement>(".top")?.offsetHeight ?? 52;
      this.box.style.height = `${Math.floor(Math.max(240, innerHeight - top - bottom - chrome - 16))}px`;
      return;
    }
    const height = Math.max(240, innerHeight - (this.box.getBoundingClientRect().top + scrollY) - below - after - bottom - 32);
    this.box.style.height = `${Math.floor(height)}px`;
  }
  private flush(): void {
    this.restoring = true;
    if (this.needsFit) { this.needsFit = false; this.fit(); }
    const width = this.box.clientWidth;
    const resizedChips = (width < 700) !== (this.width < 700);
    if (width !== this.width) { this.width = width; this.heights.clear(); }
    this.content.classList.toggle("log-nowrap", !this.options.wrap);
    this.content.classList.toggle("log-no-time", !this.options.time);
    let accepted = 0;
    if (!this.options.paused && this.pending.length) {
      const batch = this.pending.splice(0, 128); accepted = batch.length;
      if (!this.following) this.unseen += batch.length;
      this.ring.append(batch);
      for (const line of batch) {
        const start = this.starts.get(line.c);
        this.starts.set(line.c, { t: start?.t ?? line.t, count: (start?.count ?? 0) + 1 });
      }
      const retained = new Set(this.ring.rows.map((r) => r.id));
      for (const id of this.heights.keys()) if (!retained.has(id)) this.heights.delete(id);
      for (const id of this.openedJson) if (!retained.has(id)) this.openedJson.delete(id);
    }
    if (!this.options.paused && !this.pending.length && this.pendingOlder.length && accepted < 128) {
      const batch = this.pendingOlder.splice(-(128 - accepted));
      const room = this.cap - this.ring.rows.length;
      if (batch.length > room) {
        const dropped = batch.length - room + this.pendingOlder.length;
        this.pendingOlder = [];
        this.message = `Dropped ${dropped} older lines because the ring is full.`;
      }
      this.ring.append(batch, true);
    }
    if (this.stack !== null) {
      const stack = this.stack;
      const length = Math.max(1, ...Array.from(this.names.values(), (name) => chipName(name, stack, width < 700 ? 12 : 20).length));
      this.box.style.setProperty("--log-name-width", `${length}ch`);
    }
    const changedSearch = `${this.options.search}\n${this.options.regex}\n${this.options.sensitive}`;
    if (this.searchKey !== changedSearch) this.resetRegex();
    const { search: query, regex, sensitive } = this.options;
    const search = matcher(query, regex, sensitive);
    const searchStarted = performance.now();
    if (query && regex && !search.error) this.searchRegex(query, sensitive);
    const only = this.options.only && !search.error && !this.searchPaused && (!regex || this.searchedRows !== null);
    const filtered = filterRows(this.ring.rows, !query ? null : regex ? (_, id) => this.regexHits.has(id) : search.test, only, this.options.context, this.options.levels);
    this.box.dataset.searchMs = (performance.now() - searchStarted).toFixed(3);
    this.box.dataset.searchLines = String(this.ring.rows.length);
    this.visible = filtered.rows; this.hits = filtered.hits; this.counts = filtered.counts;
    const countKey = Object.values(this.counts).join(",");
    if (countKey !== this.countsKey) { this.countsKey = countKey; window.dispatchEvent(new CustomEvent("rh:log-counts", { detail: { query: this.query, counts: this.counts } })); }

    let total = this.layout();
    if (this.searchKey !== changedSearch) {
      this.searchKey = changedSearch;
      this.current = null;
      if (LogPane.searchIdentity !== changedSearch) {
        LogPane.searchIdentity = changedSearch; LogPane.match = null;
        LogPane.initialMatchPending = !!this.options.search;
      }
    }
    LogPane.initialMatch();
    if (this.target && !this.pickedTarget && this.visible.length) {
      const next = this.visible.find((r) => r.t >= (this.target ?? 0));
      if (next) { this.pickedTarget = true; this.current = next.id; this.seek(next.id); if (next.t > this.target + 1000) this.message = `No line at that moment. Next line: ${new Date(next.t).toLocaleString()}`; }
    }
    if (!this.following) this.restore();
    for (let pass = 0; pass < (this.following ? 1 : 2); pass++) {
      const position = this.following ? Math.max(0, total - this.box.clientHeight) : this.box.scrollTop;
      const start = Math.max(0, this.indexAt(position) - 8);
      const end = this.following ? this.visible.length : Math.min(this.visible.length, this.indexAt(this.box.scrollTop + this.box.clientHeight) + 10);
      const slice = this.visible.slice(start, end);
      // A row keeps its place relative to other retained rows, even if late
      // arrivals are inserted between them. Remove only rows outside this window.
      const ids = new Set(slice.map((row) => String(row.id)));
      const focused = document.activeElement?.closest("[data-log-id]");
      if (focused && this.content.contains(focused) && !ids.has(focused.getAttribute("data-log-id") ?? "")) {
        this.box.focus({ preventScroll: true });
      }
      for (const el of Array.from(this.content.children) as HTMLElement[]) {
        if (!ids.has(el.dataset.logId ?? "")) el.remove();
      }
      let cursor = this.content.firstElementChild as HTMLElement | null;
      const today = new Date().toDateString();
      for (const row of slice) {
        const retained = cursor?.dataset.logId === String(row.id);
        const el = retained && cursor ? cursor : this.row(row, today);
        if (retained) cursor = el.nextElementSibling as HTMLElement | null;
        else this.content.insertBefore(el, cursor);
        el.classList.toggle("log-current", row.id === this.current);
        el.classList.toggle("log-selected", row.id === this.selected?.id);
        if (resizedChips && this.stack !== null && retained) {
          const chip = el.querySelector(".log-name");
          if (chip) chip.textContent = chipName(row.c, this.stack, width < 700 ? 12 : 20);
        }
        const first = this.starts.get(row.c);
        if (this.stack !== null && first && first.count >= this.tail && row.t === first.t && !el.querySelector(".log-history-start")) {
          const marker = document.createElement("span");
          marker.className = "log-history-start";
          marker.textContent = `Loaded history starts here for ${row.c}`;
          el.lastElementChild?.prepend(marker);
        }
      }
      this.content.style.transform = `translateY(${this.offsets[start] ?? 0}px)`;
      this.measure(); total = this.layout();
      this.top.style.height = `${total}px`;
      this.restore();
    }
    if (!this.following && this.anchor) {
      const element = this.content.querySelector<HTMLElement>(`[data-log-id="${this.anchor.id}"]`);
      if (element) this.box.scrollTop += element.getBoundingClientRect().top - this.box.getBoundingClientRect().top + this.anchor.offset;
      this.lastTop = this.box.scrollTop;
    }
    // A keyboard or scrollbar scroll whose event arrived while this flush held
    // the position is still the reader's: apply it rather than adopt it.
    requestAnimationFrame(() => { this.restoring = false; if (Math.abs(this.box.scrollTop - this.lastTop) > 0.1) this.scroll(); });
    if ((this.pending.length || this.pendingOlder.length) && !this.options.paused) this.schedule();
    this.highlight();
    this.report({ state: this.options.paused && this.state === "live" ? "paused" : this.state, count: this.ring.rows.length, matches: this.hits.length,
      current: this.hits.findIndex((r) => r.id === this.current) + 1, unseen: this.unseen, following: this.following, waiting: this.pending.length,
      message: (this.searchPaused ? "Search too slow, paused. Narrow the expression to resume." : search.error) ?? (this.ring.rows.length && !this.visible.length ? "No matches. Clear search or level filters." : this.message), counts: this.counts });
  }
  private searchPaused = false;
  private cancelRegex(): void {
    this.regexWorker?.terminate();
    this.regexWorker = null;
    clearTimeout(this.regexTimer);
  }
  private resetRegex(): void {
    this.cancelRegex();
    this.searchedRows = null;
    this.regexHits.clear();
    this.searchPaused = false;
  }
  private searchRegex(query: string, sensitive: boolean): void {
    const rows = this.ring.rows;
    if (this.searchPaused || this.regexWorker || this.searchedRows === rows) return;
    const seen = new Set(this.searchedRows?.map((row) => row.id));
    const pending = rows.filter((row) => !seen.has(row.id)).map((row) => [row.id, row.plain]);
    const finish = (error: boolean) => {
      this.cancelRegex();
      this.searchedRows = rows;
      if (error) this.regexHits.clear();
      if (error) this.searchPaused = true;
      this.schedule();
    };
    const worker = new Worker(new URL("./search-worker.ts", import.meta.url), { type: "module" });
    this.regexWorker = worker;
    this.regexTimer = window.setTimeout(() => finish(true), 500);
    worker.addEventListener("error", () => finish(true), { once: true });
    worker.addEventListener("message", (event: MessageEvent<{ hits: [number, [number, number][]][]; error?: boolean }>) => {
      if (event.data.error) { finish(true); return; }
      const retained = new Set(rows.map((row) => row.id));
      for (const id of this.regexHits.keys()) if (!retained.has(id)) this.regexHits.delete(id);
      for (const [id, ranges] of event.data.hits) this.regexHits.set(id, ranges);
      finish(false);
    }, { once: true });
    worker.postMessage({ query, sensitive, rows: pending }, []);
  }
  private highlight(): void {
    const ranges: Range[] = [];
    if (!this.searchPaused && this.options.search) for (const element of this.content.querySelectorAll(".log-text")) {
      const nodes: Array<{ node: Text; start: number; end: number }> = [];
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let node: Node | null, text = "";
      while ((node = walker.nextNode())) { const start = text.length; text += node.textContent ?? ""; nodes.push({ node: node as Text, start, end: text.length }); }
      const matches = this.options.regex
        ? element.querySelector("details") ? [] : this.regexHits.get(Number(element.closest<HTMLElement>("[data-log-id]")?.dataset.logId)) ?? []
        : matchRanges(text, this.options.search, false, this.options.sensitive);
      for (const [start, end] of matches) {
        const first = nodes.find((n) => start >= n.start && start < n.end), last = nodes.find((n) => end > n.start && end <= n.end);
        if (first && last) { const range = document.createRange(); range.setStart(first.node, start-first.start); range.setEnd(last.node, end-last.start); ranges.push(range); }
      }
    }
    if (ranges.length) LogPane.highlights.set(this, ranges); else LogPane.highlights.delete(this);
    LogPane.paintHighlights();
  }
  private searchKey = "";
  private countsKey = "";
  private row(row: Row, today: string): HTMLElement {
    const el = document.createElement("div");
    el.className = "log-row";
    el.dataset.logId = String(row.id); el.dataset.level = row.l ?? "o"; el.dataset.timestamp = String(row.t);
    const time = document.createElement("time");
    const date = new Date(row.t); time.dateTime = date.toISOString();
    time.textContent = (date.toDateString() === today ? "" : dayFormat.format(date) + " ") + clockFormat.format(date);
    el.append(time);
    if (this.stack !== null) { const chip = document.createElement("span"); chip.className = "log-name"; chip.textContent = chipName(row.c, this.stack, this.width < 700 ? 12 : 20); chip.title = row.c;
      const hash = [...new TextEncoder().encode(row.c)].reduce((h, b) => Math.imul(h ^ b, 16777619) >>> 0, 2166136261);
      chip.style.color = `hsl(${hash % 360} 55% var(--log-chip-lightness,68%))`; el.append(chip); }
    const text = document.createElement("span"); text.className = "log-text";
    const fold = row.fold;
    if (fold) {
      const details = document.createElement("details"), summary = document.createElement("summary"), pre = document.createElement("pre");
      summary.textContent = fold.summary; pre.textContent = fold.pretty;
      details.open = this.openedJson.has(row.id);
      details.addEventListener("toggle", () => {
        if (!details.isConnected) return;
        // Opened by the reader (not a row drawn again with its JSON open): it drops into place.
        if (details.open && details.dataset.opening !== undefined) {
          delete details.dataset.opening;
          const dur = ms(350);
          if (dur && typeof pre.animate === "function") pre.animate([{ opacity: 0, transform: "translateY(-14px)" }, { opacity: 1, transform: "none" }], { duration: dur, easing: EASE_OUT });
        }
        if (details.open) this.openedJson.add(row.id); else this.openedJson.delete(row.id);
        this.measure(); this.schedule();
      });
      details.append(summary, pre); text.append(details);
    } else {
      for (const segment of row.segments) {
        const span = segment.classes || segment.fg || segment.bg ? document.createElement("span") : text;
        if (segment.classes) span.className = segment.classes;
        // On the pane's background the ANSI colour's lightness is clamped per
        // theme (logs.css), so dark red stays readable on a light pane and
        // black on a dark one; on its own ANSI background it is left as is.
        if (segment.fg) span.style.setProperty(fgProperty(segment), segment.fg); if (segment.bg) span.style.backgroundColor = segment.bg;
        // Link only explicit http(s) URLs, with no interpretation of other text.
        const urls = /https?:\/\/[^\s<>"']+/g; let end = 0;
        for (const url of segment.text.matchAll(urls)) {
          span.append(segment.text.slice(end, url.index));
          const a = document.createElement("a"); a.href = url[0]; a.rel = "noreferrer noopener"; a.target = "_blank"; a.textContent = url[0]; span.append(a); end = url.index + url[0].length;
        }
        span.append(segment.text.slice(end));
        if (span !== text) text.append(span);
      }
    }
    el.append(text); return el;
  }
}

/** Clipboard support also works on an authenticated plain-HTTP LAN page. */
export async function copyLogText(text: string): Promise<void> {
  if (navigator.clipboard && isSecureContext) {
    try { await navigator.clipboard.writeText(text); return; } catch { /* Try the browser's selection command. */ }
  }
  const field = document.createElement("textarea"); field.className = "log-copy";
  field.value = text;
  const focused = document.activeElement;
  document.body.append(field); field.select();
  const copied = document.execCommand("copy"); field.remove();
  if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  if (!copied) throw new Error("Copy is unavailable");
}
