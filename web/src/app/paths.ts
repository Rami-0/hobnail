import { isSettingsTab, MOVED_TABS, type SettingsTab } from "./settings-tabs.ts";

// Pure path logic of the client router: no DOM, no React, so Node's test
// runner can load it (paths.test.ts). router.ts wires it to the History API.

/** Every client route lives under this path; the server sends index.html for it. */
export const BASE = "/app";

export type Route =
  | { name: "home" }
  | { name: "login" }
  | { name: "setup" }
  | { name: "account" }
  | { name: "invite"; token: string }
  | { name: "containers" }
  | { name: "history" }
  | { name: "logs" }
  | { name: "container_logs"; ctr: string }
  | { name: "stack_logs"; stack: string }
  | { name: "overview" }
  | { name: "host" }
  | { name: "alerts" }
  /** `wall`: wall mode (`?wall=1`), present only when on. */
  | { name: "board"; id: string; wall?: Wall }
  | { name: "settings"; tab: SettingsTab }
  /** One container's page; `ctr` is the decoded container name. */
  | { name: "container"; ctr: string }
  | { name: "not_found"; path: string };

/** Wall mode: a board full screen with no shell; `cycle` moves on to the
 * next board every that many seconds (null: stay on this one). */
export interface Wall { cycle: number | null }

/** The shortest and longest board cycle in wall mode, in seconds. */
export const WALL_CYCLE_MIN = 30;
export const WALL_CYCLE_MAX = 3600;

/** `?cycle=` as whole seconds in 30..3600, else null (no cycling). */
export function parseCycle(raw: string | null): number | null {
  if (raw === null || !/^[0-9]{1,4}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= WALL_CYCLE_MIN && n <= WALL_CYCLE_MAX ? n : null;
}

/** Wall mode from a query string (`?wall=1&cycle=60`), or undefined when off. */
export function parseWall(query: string): Wall | undefined {
  const q = new URLSearchParams(query);
  return q.get("wall") === "1" ? { cycle: parseCycle(q.get("cycle")) } : undefined;
}

/** A board's path, in wall mode when `wall` is given (a cycle outside 30..3600 s is left out). */
export function boardHref(id: string, wall?: Wall): string {
  const path = `${BASE}/boards/${id}`;
  if (!wall) return path;
  const cycle = wall.cycle === null ? null : parseCycle(String(wall.cycle));
  return cycle === null ? `${path}?wall=1` : `${path}?wall=1&cycle=${cycle}`;
}

/** The route's parameters by name (`{ name: "web-1" }` on /app/containers/web-1). */
export function routeParams(r: Route): Record<string, string> {
  return r.name === "container" ? { name: r.ctr } : r.name === "board" ? { id: r.id } : {};
}

/** `/app/login` -> `/login`, `/app` and `/app/` -> `/`; null outside the base. */
export function stripBase(pathname: string): string | null {
  if (pathname === BASE) return "/";
  if (!pathname.startsWith(BASE + "/")) return null;
  return pathname.slice(BASE.length) || "/";
}

/** A client path (`/login`) as a document path (`/app/login`). */
export function appHref(path: string): string {
  if (path === "/" || path === "") return BASE;
  return BASE + (path.startsWith("/") ? path : "/" + path);
}

/** Which page a document path shows. Trailing slashes do not matter.
 * `query` only matters to a board (wall mode). */
export function matchRoute(pathname: string, query = ""): Route {
  const p = stripBase(pathname);
  if (p === null) return { name: "not_found", path: pathname };
  const clean = p.length > 1 ? p.replace(/\/+$/, "") : p;
  switch (clean) {
    case "/":
      return { name: "home" };
    case "/setup": return { name: "setup" };
    case "/account": return { name: "account" };
    case "/login":
      return { name: "login" };
    case "/alerts":
      return { name: "alerts" };
    case "/host":
      return { name: "host" };
    case "/overview":
      return { name: "overview" };
    case "/logs": return { name: "logs" };
    case "/history":
      return { name: "history" };
    case "/containers":
      return { name: "containers" };
  }
  const log = /^\/(containers|stacks)\/([^/]+)\/logs$/.exec(clean);
  if (log) {
    try {
      const name = decodeURIComponent(log[2] ?? "");
      // eslint-disable-next-line no-control-regex
      if (name && !name.includes("/") && !name.includes("\\") && !/[\u0000-\u001f\u007f]/.test(name)) return log[1] === "containers" ? { name: "container_logs", ctr: name } : { name: "stack_logs", stack: name };
    } catch { /* Invalid encoded segment. */ }
    return { name: "not_found", path: pathname };
  }
  const board = /^\/boards\/([a-f0-9]{32})$/.exec(clean);
  if (board?.[1]) {
    const wall = parseWall(query);
    return wall ? { name: "board", id: board[1], wall } : { name: "board", id: board[1] };
  }
  const tab = clean.startsWith("/settings/") ? clean.slice(10) : "";
  if (clean === "/settings") return { name: "settings", tab: "general" };
  if (isSettingsTab(tab)) return { name: "settings", tab };
  const invite = /^\/invite\/([a-f0-9]{64})$/.exec(clean);
  if (invite?.[1]) return { name: "invite", token: invite[1] };
  const m = /^\/containers\/([^/]+)$/.exec(clean);
  if (m?.[1]) {
    let ctr: string;
    try {
      ctr = decodeURIComponent(m[1]);
    } catch {
      return { name: "not_found", path: pathname };
    }
    // eslint-disable-next-line no-control-regex
    if (ctr !== "" && !ctr.includes("/") && !/[\u0000-\u001f\u007f]/.test(ctr)) return { name: "container", ctr };
  }
  return { name: "not_found", path: pathname };
}

/** Where an old Settings tab link goes now (`/app/settings/notifications?add=rule`
 * → `/app/alerts?add=rule`), or null. The query is kept where the new home
 * reads the same one (alerts, the config-file widgets). */
export function movedSettings(pathname: string, query: string): string | null {
  const p = stripBase(pathname)?.replace(/\/+$/, "") ?? "";
  const tab = p.startsWith("/settings/") ? p.slice(10) : "";
  const to = Object.hasOwn(MOVED_TABS, tab) ? MOVED_TABS[tab] : undefined;
  if (!to) return null;
  return tab === "bookmarks" ? to : to + query;
}

/** The client path of a container's page (`/app/containers/<name>`). */
export function containerHref(name: string): string {
  return `${BASE}/containers/${encodeURIComponent(name)}`;
}

/** Log links use millisecond timeline fragments. */
export function logsHref(name: string, at: number | null = null): string {
  const root = `${containerHref(name)}/logs`;
  return at === null ? root : `${root}#t=${Math.max(0, at) * 1000}`;
}

/** Search parameters as a patch: a value sets the key, null or "" removes it, other keys stay. */
export type SearchPatch = Record<string, string | null>;

/**
 * The query string (`?a=1`, or "" for none) after applying `next` to
 * `current`: a URLSearchParams replaces the whole query, a record patches it.
 */
export function nextSearch(current: string, next: URLSearchParams | SearchPatch): string {
  let p: URLSearchParams;
  if (next instanceof URLSearchParams) p = new URLSearchParams(next);
  else {
    p = new URLSearchParams(current);
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === "") p.delete(k);
      else p.set(k, v);
    }
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Maximum length of a post-login return target. */
const MAX_NEXT = 2048;

// Rust's `char::is_control` (Unicode Cc): C0, DEL and C1.
// eslint-disable-next-line no-control-regex
const CONTROL_OR_SPACE = /[\u0000-\u001f\u007f-\u009f ]/;

/** A single root slash, with no backslash, space or control characters. */
function localPathOk(s: string): boolean {
  return !CONTROL_OR_SPACE.test(s) && s.startsWith("/") && !s.startsWith("//") && !s.includes("\\");
}

/**
 * After sign-in, stay under /app. Validate both forms of the path before
 * navigating so encoded separators and control characters cannot escape it.
 */
export function safeNext(next: string | null | undefined): string {
  if (!next || next.length > MAX_NEXT || !/^\p{ASCII}*$/u.test(next) || !localPathOk(next)) {
    return BASE;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(next);
  } catch {
    return BASE;
  }
  if (!localPathOk(decoded)) return BASE;
  const inApp = (s: string) =>
    s === BASE || s.startsWith(BASE + "/") || s.startsWith(BASE + "?") || s.startsWith(BASE + "#");
  if (!inApp(next) || !inApp(decoded)) return BASE;
  // Dot segments: `/app/../settings` would resolve outside the client.
  if (new URL(next, "http://h.invalid").pathname.split("/")[1] !== BASE.slice(1)) return BASE;
  return next;
}

/** What a click handler knows about a click on a link. */
export interface LinkClick {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  /** The anchor's `target` attribute ("" when absent). */
  target: string;
  hasDownload: boolean;
  /** The anchor's resolved `href`. */
  href: string;
  /** `location.origin`. */
  origin: string;
  /** `location.pathname + location.search`: a link that only changes the hash stays the browser's (skip links, in-page anchors). */
  current: string;
}

/**
 * The client path + query + hash to navigate to when the router should take
 * over a link click, else null (the browser handles it: modifier keys, other
 * buttons, new windows, downloads, other origins, paths outside /app,
 * in-page anchors).
 */
export function interceptedPath(c: LinkClick): string | null {
  if (c.defaultPrevented || c.button !== 0) return null;
  if (c.metaKey || c.ctrlKey || c.shiftKey || c.altKey) return null;
  if (c.hasDownload || (c.target !== "" && c.target !== "_self")) return null;
  let u: URL;
  try {
    u = new URL(c.href);
  } catch {
    return null;
  }
  if (u.origin !== c.origin) return null;
  if (stripBase(u.pathname) === null) return null;
  if (u.hash !== "" && u.pathname + u.search === c.current) return null;
  return u.pathname + u.search + u.hash;
}
