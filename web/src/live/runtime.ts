import type { Alarm } from "../api/gen/Alarm.ts";
// The live layer of the running app: one LiveStream (stream.ts) wired to
// the browser, the data stores the hooks read, and the fetches that fill
// them. Nothing starts at import; the first hook that mounts calls
// `start()`.
//
// - Stream: one EventSource per tab; closed after 10 s hidden and on
//   pagehide (back/forward cache), opened again on return. Whenever it opens
//   again (a drop, a server restart, a return) everything is fetched again
//   once (resync.ts: coalesced, backing off while it flaps), and
//   onReconnect listeners run (a failed page or image tries again).
// - The first bootstrap and containers fetches are tried again with
//   back-off until they get an answer.
// - Messages are applied in animation frames (store.ts), at most one render
//   per frame, held while the user touches or scrolls.
// - `containers` replaces the containers view (and seeds the stats hub),
//   `stats` goes to the stats hub only (stats.ts: the view keeps its
//   identity, so nothing structural re-renders on a stats tick),
//   `system` is the latest host sample (plus the vitals rings), `config`
//   refetches bootstrap, containers and strips and tells onConfigChange
//   listeners (pages refetch their own data; nothing reloads), `resync`
//   (the server dropped messages for this tab) does the same.
// - `hello` carries the server's build: a different sha or content hash
//   than the build this page came from shows the "new version" notice.
import type { Bootstrap } from "../api/gen/Bootstrap.ts";
import type { ContainersView } from "../api/gen/ContainersView.ts";
import type { Hello } from "../api/gen/Hello.ts";
import type { StatsEvent } from "../api/gen/StatsEvent.ts";
import type { Strips } from "../api/gen/Strips.ts";
import type { SystemView } from "../api/gen/SystemView.ts";
import { api, getSession, subscribeSession } from "../api/session.ts";
import type { ApiResult } from "../api/client.ts";
import { HIDDEN_CLOSE_MS } from "./backoff.ts";
import { EMPTY_RING, newerView, shareStrips, shareView, pushRing, seedRing, sumSeries, vitalsOf, type Ring } from "./reducer.ts";
import { Resync, retryUntil } from "./resync.ts";
import { createScheduler, createStore, type Store } from "./store.ts";
import { StatsHub } from "./stats.ts";
import { LiveStream, type SourceLike, type StreamMessage, type Topic } from "./stream.ts";

export interface Loaded<T> {
  data: T | null;
  /** Why the last fetch failed (the data, if any, is older). */
  error: string | null;
}

const empty = <T>(): Loaded<T> => ({ data: null, error: null });

export const bootstrap: Store<Loaded<Bootstrap>> = createStore(empty<Bootstrap>());
export const containers: Store<Loaded<ContainersView>> = createStore(empty<ContainersView>());
/** Live CPU and memory per container (stats.ts). */
export const stats = new StatsHub();
export const strips: Store<Loaded<Strips>> = createStore(empty<Strips>());
export const system: Store<SystemView | null> = createStore<SystemView | null>(null);
export interface VitalsRings {
  cpu: Ring;
  mem: Ring;
  disk: Ring;
  net: Ring;
  /** Swap in percent of its total, the 1-minute load, the CPU temperature (boards' host overview). */
  swap: Ring;
  load: Ring;
  temp: Ring;
}
export const rings: Store<VitalsRings> = createStore<VitalsRings>({ cpu: EMPTY_RING, mem: EMPTY_RING, disk: EMPTY_RING, net: EMPTY_RING, swap: EMPTY_RING, load: EMPTY_RING, temp: EMPTY_RING });
/** True once the server runs another build than this page. */
export const newBuild: Store<boolean> = createStore(false);
/** The problem count from /alarm.json while the stream is paused (hidden tab), else null. */
export const hiddenProblems: Store<number | null> = createStore<number | null>(null);
/** Server time minus browser time, seconds (from bootstrap.now). */
export const skew: Store<number> = createStore(0);

const boardListeners = new Set<(event: { id: string; version: number }) => void>();
export function watchBoards(cb: (event: { id: string; version: number }) => void): () => void {
  boardListeners.add(cb); const off = wantTopic("boards");
  return () => { boardListeners.delete(cb); off(); };
}

export type ReadTopic = "widget" | "alerts" | "host";
const reads = new Map<ReadTopic, Set<(data: unknown) => void>>();
export function watchReadTopic(topic: ReadTopic, cb: (data: unknown) => void, board?: string): () => void {
  const listeners = reads.get(topic) ?? new Set();
  reads.set(topic, listeners);
  listeners.add(cb);
  const release = wantTopic(topic, board);
  return () => { listeners.delete(cb); release(); };
}

const configListeners = new Set<() => void>();

/** Called after the server's config changed (and after a resync): refetch what depends on it. */
export function onConfigChange(cb: () => void): () => void {
  configListeners.add(cb);
  return () => {
    configListeners.delete(cb);
  };
}

const reconnectListeners = new Set<() => void>();

/** Called after the live stream opened again (the server answers again): retry what failed meanwhile. */
export function onReconnect(cb: () => void): () => void {
  reconnectListeners.add(cb);
  return () => {
    reconnectListeners.delete(cb);
  };
}

// ---- fetches ----

/** No answer, or one that may differ on a later try (a proxy's 502 while the server restarts). */
const settled = (r: ApiResult<unknown>): boolean => r.kind !== "network" && r.kind !== "error" && r.kind !== "rate_limited";

function message(r: { kind: string; message?: string; status?: number }): string {
  return r.kind === "network" ? (r.message ?? "network error") : `${r.message ?? "error"} (HTTP ${r.status ?? "?"})`;
}

let bootSeq = 0;
/** Resolves false when trying again may help (no answer); a superseded fetch retries unless data already arrived. */
export async function fetchBootstrap(): Promise<boolean> {
  const seq = ++bootSeq;
  const r = await api.get<Bootstrap>("/api/v1/bootstrap");
  if (seq !== bootSeq) return bootstrap.get().data !== null;
  if (r.kind === "ok") {
    bootstrap.set({ data: r.data, error: null });
    skew.set(r.data.now - Date.now() / 1000);
  } else bootstrap.update((c) => ({ data: c.data, error: message(r) }));
  return settled(r);
}

/** A view from a fetch or an event: the newer Docker read wins; its numbers seed the stats hub. */
function setView(v: ContainersView): void {
  const cur = containers.get().data;
  const newer = newerView(cur, v);
  if (newer === cur) return;
  // The numbers go to the stats store; the view keeps every row (and itself) that shows the same.
  stats.seed(newer);
  const next = shareView(cur, newer);
  if (next !== cur || containers.get().error !== null) containers.set({ data: next, error: null });
}

let ctrSeq = 0;
/** Resolves false when trying again may help (no answer); a superseded fetch retries unless data already arrived. */
export async function fetchContainers(): Promise<boolean> {
  const seq = ++ctrSeq;
  const r = await api.get<ContainersView>("/api/v1/containers");
  if (seq !== ctrSeq) return containers.get().data !== null;
  if (r.kind === "ok") setView(r.data);
  else containers.update((c) => ({ data: c.data, error: message(r) }));
  return settled(r);
}

let stripSeq = 0;
export async function fetchStrips(): Promise<void> {
  const seq = ++stripSeq;
  const r = await api.get<Strips>("/api/v1/strips");
  if (seq !== stripSeq) return;
  if (r.kind === "ok") {
    const cur = strips.get();
    const next = shareStrips(cur.data, r.data);
    if (next !== cur.data || cur.error !== null) strips.set({ data: next, error: null });
  }
  else strips.update((c) => ({ data: c.data, error: message(r) }));
}

interface HistorySeries {
  range: string;
  step: number;
  points: [number, number][];
}

async function lastHour(metric: string): Promise<[number, number][]> {
  const r = await api.get<HistorySeries>(`/api/history/system?metric=${metric}&range=1h`);
  return r.kind === "ok" && Array.isArray(r.data.points) ? r.data.points : [];
}

/** A ring from history; a live value that came first stays the newest point. */
const fromHistory = (ring: Ring, points: [number, number][] | undefined) => ring.v.length > 1 ? ring : merge(seedRing(points ?? []), ring);

let seeded = false;
/** The vitals sparklines start with the last hour from the history database (ui::shell vitals). */
export async function seedVitals(b: Bootstrap): Promise<void> {
  if (seeded || !b.features.history || !b.features.system) return;
  seeded = true;
  const [cpu, mem, disk, rx, tx, swap, load, temp] = await Promise.all(["cpu", "mem", "disk", "net_rx", "net_tx", "swap", "load1", "temp"].map(lastHour));
  memSeed = mem ?? [];
  swapSeed = swap ?? [];
  rings.update((cur) => ({
    ...cur,
    cpu: fromHistory(cur.cpu, cpu),
    disk: fromHistory(cur.disk, disk),
    net: fromHistory(cur.net, sumSeries(rx ?? [], tx ?? [])),
    load: fromHistory(cur.load, load),
    temp: fromHistory(cur.temp, temp),
  }));
  seedMem();
}

/** Memory and swap history are in bytes and the rings in percent of the total: seeded once a sample says the totals. */
let memSeed: [number, number][] | null = null;
/** Seed a percent ring from byte points; the points are kept until a total is known. */
function percent(key: "mem" | "swap", pts: [number, number][] | null, total: number): [number, number][] | null {
  if (!pts || total <= 0) return pts;
  rings.update((cur) => (cur[key].v.length > 1 ? cur : { ...cur, [key]: merge(seedRing(pts, (v) => (v * 100) / total), cur[key]) }));
  return null;
}
let swapSeed: [number, number][] | null = null;
function seedMem(): void {
  const s = system.get();
  if (!s) return;
  memSeed = percent("mem", memSeed, s.mem_total);
  swapSeed = percent("swap", swapSeed, s.swap_total);
}

function merge(seed: Ring, live: Ring): Ring {
  if (!live.v.length) return seed;
  return { v: [...seed.v, ...live.v].slice(-40), t: live.t };
}

// ---- the stream ----

const scheduler = createScheduler({
  frame: (fn) => window.requestAnimationFrame(fn),
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  busyFor: () => Math.max(0, busyUntil - Date.now()),
});

let pageBuild: { sha: string; content: string } | null = null;

function checkBuild(h: Hello): void {
  if (!pageBuild) {
    const s = getSession().session;
    pageBuild = s ? { sha: s.build.sha, content: s.build.content } : { sha: h.sha, content: h.content };
  }
  if (h.sha !== pageBuild.sha || h.content !== pageBuild.content) newBuild.set(true);
}

function refetchAll(): void {
  void fetchBootstrap();
  void fetchContainers();
  if (stripsWanted > 0) void fetchStrips();
  for (const l of configListeners) l();
}

const timers = {
  setTimeout: (fn: () => void, ms: number) => window.setTimeout(fn, ms),
  clearTimeout: (id: unknown) => window.clearTimeout(id as number),
  now: () => Date.now(),
};

/** After the stream opened again: what it patches may have changed meanwhile. */
const resync = new Resync(timers, () => {
  refetchAll();
  for (const l of reconnectListeners) l();
});

function onMessage(m: StreamMessage): void {
  switch (m.type) {
    case "host":
    case "alerts":
    case "widget": {
      const listeners = reads.get(m.type);
      scheduler.queue(() => { for (const cb of listeners ?? []) cb(m.data); });
      return;
    }
    case "boards":
      void fetchBootstrap();
      if (stripsWanted > 0) void fetchStrips();
      for (const cb of boardListeners) cb(m.data as { id: string; version: number });
      return;
    case "hello":
      checkBuild(m.data as Hello);
      return;
    case "config":
    case "resync":
      refetchAll();
      return;
    case "containers":
      scheduler.queue(() => setView(m.data as ContainersView));
      return;
    case "stats":
      scheduler.queue(() => {
        stats.applyEvent(m.data as StatsEvent);
      });
      return;
    case "system":
      scheduler.queue(() => {
        const s = m.data as SystemView;
        system.set(s);
        const v = vitalsOf(s);
        const now = Date.now();
        rings.update((r) => ({
          cpu: pushRing(r.cpu, v.cpu, now),
          mem: pushRing(r.mem, v.mem, now),
          disk: pushRing(r.disk, v.disk, now),
          net: pushRing(r.net, v.net, now),
          swap: pushRing(r.swap, s.swap_total > 0 ? (s.swap_used * 100) / s.swap_total : null, now),
          load: pushRing(r.load, s.load[0], now),
          temp: pushRing(r.temp, s.temp_c, now),
        }));
        seedMem();
      });
  }
}

export const stream = new LiveStream(
  {
    open: (url) =>
      typeof window.EventSource === "function" ? (new window.EventSource(url) as unknown as SourceLike) : null,
    ...timers,
  },
  onMessage,
  () => resync.request(),
);

// ---- the page: visibility, pagehide, the user's scrolling ----

let busyUntil = 0;
function busy(): void {
  busyUntil = Date.now() + 1500;
}
let started = false;
let hideT: number | null = null;
let alarmT: number | null = null;

async function pollAlarm(): Promise<void> {
  const r = await api.get<Alarm>("/api/v1/alarm");
  if (r.kind === "ok" && typeof r.data.problems === "number") hiddenProblems.set(r.data.problems);
}

function stopAlarm(): void {
  if (alarmT !== null) window.clearInterval(alarmT);
  alarmT = null;
  hiddenProblems.set(null);
}

/** Back from hidden or the cache: the stream opens again, and its reopen refetches. */
function back(): void {
  if (hideT !== null) window.clearTimeout(hideT);
  hideT = null;
  stopAlarm();
  if (stream.isPaused()) stream.resume();
}

/** Idempotent: wire the page events once. Called by the hooks. */
export function start(): void {
  if (started) return;
  started = true;
  for (const ev of ["touchstart", "touchmove", "wheel"] as const) window.addEventListener(ev, busy, { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if (hideT !== null) window.clearTimeout(hideT);
      hideT = window.setTimeout(() => {
        hideT = null;
        stream.pause();
        // A pinned tab still shows its problem count: one tiny poll a minute.
        alarmT = window.setInterval(() => void pollAlarm(), 60000);
      }, HIDDEN_CLOSE_MS);
    } else back();
  });
  window.addEventListener("pagehide", () => {
    if (hideT !== null) window.clearTimeout(hideT);
    hideT = null;
    stream.pause();
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) back();
  });
  // The page build is the session's; it may arrive after the first hello.
  const s = getSession().session;
  if (s) pageBuild = { sha: s.build.sha, content: s.build.content };
  else {
    const off = subscribeSession(() => {
      const ss = getSession().session;
      if (!ss) return;
      off();
      pageBuild ??= { sha: ss.build.sha, content: ss.build.content };
    });
  }
}

// ---- what is wanted ----

let bootWanted = false;
export function wantBootstrap(): void {
  start();
  if (bootWanted) return;
  bootWanted = true;
  retryUntil(fetchBootstrap, timers);
}

let ctrWanted = false;
function wantContainersData(): void {
  if (ctrWanted) return;
  ctrWanted = true;
  retryUntil(fetchContainers, timers);
}

export function wantContainers(): () => void {
  start();
  const a = stream.want("containers");
  const b = stream.want("stats");
  wantContainersData();
  return () => {
    a();
    b();
  };
}

export function wantTopic(t: Topic, board?: string): () => void {
  start();
  return stream.want(t, board);
}

let stripsWanted = 0;
let stripsT: number | null = null;
/** Strips are buckets of 15 min; the current one is refetched every minute while shown and live. */
export function wantStrips(): () => void {
  start();
  stripsWanted++;
  if (stripsWanted === 1) {
    if (!strips.get().data) void fetchStrips();
    stripsT = window.setInterval(() => {
      if (!stream.isPaused()) void fetchStrips();
    }, 60000);
  }
  let done = false;
  return () => {
    if (done) return;
    done = true;
    stripsWanted--;
    if (stripsWanted === 0 && stripsT !== null) {
      window.clearInterval(stripsT);
      stripsT = null;
    }
  };
}
