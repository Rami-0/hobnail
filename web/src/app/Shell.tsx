// Application shell with navigation, status, account controls and toasts.
//
// Sidebar by width: over 1100 px it is in the page and its
// toggle collapses it to a rail (remembered, rh-side); from 700 to 1100 px
// it is a rail the toggle opens over the page; under 700 px it is a drawer
// that only the bottom bar's "More" opens. Open over the page, everything
// behind is inert, Esc and Back close it (Forward opens it again), focus
// goes into it and back to the opener; a closed drawer is out of the tab
// order. `<html data-side="rail">` and `<html class="side-open">` drive the
// CSS.
import { BoxIcon, BellIcon, EllipsisIcon, HouseIcon, Minimize2Icon, RefreshCwIcon, ScrollTextIcon, SearchIcon } from "lucide-react";
import { lazy, useCallback, useDeferredValue, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { useSession } from "../api/session.ts";
import { problemCount, useBootstrap, useContainersSelect, useHiddenProblems, useNewBuild } from "../live/index.ts";
import { Banner } from "../ui/Note.tsx";
import { refocus } from "../ui/refocus.ts";
import { Button } from "../ui/Button.tsx";
import { LoadBoundary, LoadError } from "../ui/LoadBoundary.tsx";
import { Account } from "./Account.tsx";
import { isTyping, keyAction, moveRow, wallEscape, type GoPage, type KeyState } from "./keys.ts";
import { StalePill } from "./Live.tsx";
import { interceptedPath, logsHref } from "./paths.ts";
import { settingsHref, local, readRail, readTreeOpen, readTreeQuery, session as tabStore, writeRail, writeTreeOpen } from "./prefs.ts";
import { settingsTabs } from "./settings-tabs.ts";
import { entryFor, play } from "../ui/motion.ts";
import { appHref, navigate, useRoute } from "./router.ts";
import { homeHref } from "./home.ts";
import { pageFilter } from "./page-filter.ts";
import { openDialogs, subscribeDialogs } from "../ui/layers.ts";
import { getToasts, subscribeToasts } from "../ui/toast.ts";
import { useWall } from "./useWall.ts";
import { enterWall, exitWall } from "./wall.ts";

const Palette = lazy(() => import("./Palette.tsx"));
const Shortcuts = lazy(() => import("./Shortcuts.tsx").then((m) => ({ default: m.Shortcuts })));
function hasToasts() {
  return getToasts().shown.length > 0;
}

function ShellToasts({ onError }: { onError: () => void }) {
  const visible = useSyncExternalStore(subscribeToasts, hasToasts, hasToasts);
  // Dialog saves can release a toast in the same commit that closes the modal.
  const dialogs = useSyncExternalStore(subscribeDialogs, openDialogs, openDialogs);
  return <LoadBoundary fallback={null} failed={null} onError={onError}>{visible || dialogs > 0 ? <LazyToaster /> : <output className="toasts" aria-live="polite" />}</LoadBoundary>;
}

const LazyToaster = lazy(() => import("../ui/Toaster.tsx").then((m) => ({ default: m.Toaster })));
import { Sidebar } from "./Sidebar.tsx";
import { applyDefaultTheme } from "./theme.ts";
import { ThemeButton } from "./ThemeButton.tsx";
import { useTabTitle } from "./title.ts";
import { useAlertCount } from "./useAlertCount.ts";
import type { Route } from "./router.ts";
import { DOCKER_DOCS } from "./docs.ts";

/** Which page this is, for the page transition: a tab or a query is not another page. */
function pageKey(r: Route): string {
  switch (r.name) {
    case "board": return `board:${r.id}`;
    case "container": case "container_logs": return `${r.name}:${r.ctr}`;
    case "stack_logs": return `stack:${r.stack}`;
    case "settings": return `settings:${r.tab}`;
    default: return r.name;
  }
}

const WIDE = "(min-width:1101px)";
const PHONE = "(max-width:699px)";

function useMedia(q: string): boolean {
  const [on, set] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const f = () => set(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [q]);
  return on;
}

/** Before the first render: the remembered rail. */
export function applyStoredRail(): void {
  if (readRail(local())) document.documentElement.dataset.side = "rail";
}

const GO_HREF: Record<GoPage, (owner?: boolean, scoped?: boolean) => string> = {
  overview: () => "/app/overview",
  containers: () => appHref("/containers"),
  host: () => "/app/host",
  logs: () => "/app/logs",
  history: () => "/app/history",
  alerts: () => "/app/alerts",
  settings: (owner, scoped) => `/app${settingsHref(local(), owner, scoped)}`,
};

const visible = (el: Element) => el instanceof HTMLElement && el.offsetParent !== null && !el.closest("[hidden]");

/** Rows j/k move through: the page's rows that open something (NAV-60). */
function rows(): HTMLElement[] {
  const marked = Array.from(document.querySelectorAll<HTMLElement>('main [data-testid="row"]'));
  const list = marked.length ? marked : Array.from(document.querySelectorAll<HTMLElement>("main tbody tr, main ul.rows > li"));
  return list.filter((r) => visible(r) && r.querySelector("a[href]"));
}

function moveKeyRow(dir: 1 | -1): void {
  const list = rows();
  if (!list.length) return;
  let i = list.findIndex((r) => r.classList.contains("kfocus"));
  if (i < 0) i = list.findIndex((r) => r.contains(document.activeElement));
  for (const r of list) r.classList.remove("kfocus");
  const r = list[moveRow(i, dir, list.length)];
  if (!r) return;
  r.classList.add("kfocus");
  r.querySelector<HTMLElement>("a[href]")?.focus({ preventScroll: true });
  r.scrollIntoView({ block: "nearest" });
}

/** The logs page for the focused row or open container. */
function logsTarget(current: string | null): string | null {
  const a = document.activeElement;
  const row = document.querySelector<HTMLElement>(".kfocus[data-name]") ?? (a instanceof Element ? a.closest<HTMLElement>("[data-name]") : null);
  let name = row?.dataset.name ?? null;
  if (!name && a instanceof HTMLAnchorElement) {
    const m = /^\/app\/containers\/([^/?#]+)$/.exec(new URL(a.href).pathname);
    if (m?.[1]) {
      try {
        name = decodeURIComponent(m[1]);
      } catch {
        name = null;
      }
    }
  }
  name ??= current;
  return name ? logsHref(name) : null;
}

export function Shell({ title: routeTitle, children }: { title: string; children: ReactNode }) {
  const loc = useRoute();
  const session = useSession();
  useEffect(() => {
    const sheet = document.createElement("link");
    sheet.rel = "stylesheet";
    sheet.href = "/custom.css";
    document.head.append(sheet);
    return () => sheet.remove();
  }, []);
  const b = useBootstrap();
  // Wall mode (`?wall=1` on a board): the board alone, no sidebar or bars.
  const wall = loc.route.name === "board" ? loc.route.wall : undefined;
  const boardId = loc.route.name === "board" ? loc.route.id : null;
  const inWall = !!wall;
  useWall(inWall);
  const exitRef = useRef<HTMLButtonElement>(null);
  // A board's title is its name ("Home"), not "Board".
  const title = loc.route.name === "board" ? b?.boards.find((board) => loc.route.name === "board" && board.id === loc.route.id)?.name ?? routeTitle : routeTitle;
  const containerProblems = useContainersSelect(problemCount);
  const containerDockerError = useContainersSelect((view) => view?.docker_error);
  const anyCtr = useContainersSelect((view) => !!view?.groups.some((group) => group.containers.length > 0));
  const hidden = useHiddenProblems();
  const newBuild = useNewBuild();
  const wide = useMedia(WIDE);
  const phone = useMedia(PHONE);
  const [rail, setRail] = useState(() => document.documentElement.dataset.side === "rail");
  const [open, setOpenState] = useState(false);
  // The stack tree under Containers: folded until opened (a kept filter opens it).
  const [treeOpen, setTreeOpen] = useState(() => readTreeOpen(local()) || readTreeQuery(tabStore()).trim() !== "");
  const tree = (on: boolean) => {
    writeTreeOpen(local(), on);
    setTreeOpen(on);
  };
  const [palette, setPalette] = useState(false);
  const [keys, setKeys] = useState(false);
  // A shell chunk that failed to load (palette, shortcuts, toasts): close
  // what it was for, so keys work again, and offer a reload.
  const [lost, setLost] = useState(false);
  const lose = () => { setPalette(false); setKeys(false); setLost(true); };
  const sideRef = useRef<HTMLElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const drawer = useRef({ pushed: false, popping: false, from: null as HTMLElement | null });
  // The sidebar is drawn in a second step (a transition), after the top bar
  // and the page: two smaller tasks instead of one long one on a slow phone.
  const full = useDeferredValue(true, false);
  const settled = session.status !== "loading";
  // #root[data-ready="1"]: drawn, sidebar included, with a known session.
  useEffect(() => {
    if (full && settled) document.getElementById("root")?.setAttribute("data-ready", "1");
  }, [full, settled]);

  // ---- tab title and favicon ----
  // Problems only (live/problems.ts); firing alerts have their own badge on Alerts.
  const firing = useAlertCount();
  const problems = hidden ?? containerProblems;
  useTabTitle(title, b?.title ?? null, problems);

  // ---- the owner's default theme, for a browser that has not chosen ----
  const themeDefault = b?.theme_default;
  useEffect(() => {
    if (themeDefault) applyDefaultTheme(themeDefault);
  }, [themeDefault]);

  // ---- sidebar state on <html> ----
  useEffect(() => {
    const root = document.documentElement;
    if (rail) root.dataset.side = "rail";
    else delete root.dataset.side;
  }, [rail]);
  useEffect(() => {
    document.documentElement.classList.toggle("side-open", open);
  }, [open]);

  const openRef = useRef(false);
  const setOpen = useCallback((on: boolean, opts: { from?: HTMLElement | null; entry?: boolean; viaBack?: boolean } = {}) => {
    if (openRef.current === on) return;
    openRef.current = on;
    setOpenState(on);
    const d = drawer.current;
    if (on) {
      d.from = opts.from ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      if (opts.entry) d.pushed = true;
      else {
        try {
          window.history.pushState({ rhDrawer: 1 }, "");
          d.pushed = true;
        } catch {
          d.pushed = false;
        }
      }
      window.setTimeout(() => sideRef.current?.querySelector<HTMLElement>(".nav-item")?.focus(), 0);
      return;
    }
    if (opts.viaBack) d.pushed = false;
    else if (d.pushed) {
      d.pushed = false;
      d.popping = true;
      try {
        window.history.back();
      } catch {
        d.popping = false;
      }
    }
    const from = d.from;
    window.setTimeout(() => {
      if (from?.isConnected && !window.matchMedia(WIDE).matches) from.focus({ preventScroll: true });
    }, 0);
  }, []);

  // Back closes the drawer; Forward onto its entry opens it again.
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const d = drawer.current;
      if (d.popping) {
        d.popping = false;
        return;
      }
      if (document.documentElement.classList.contains("side-open")) setOpen(false, { viaBack: true });
      else if ((e.state as { rhDrawer?: number } | null)?.rhDrawer && !window.matchMedia(WIDE).matches) setOpen(true, { entry: true });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [setOpen]);

  // Wide again: nothing is over the page.
  useEffect(() => {
    if (wide) setOpen(false);
  }, [wide, setOpen]);

  // Into wall mode with the drawer open (its "Jump to…" opens the palette,
  // whose Wall mode goes there): the drawer closes, so no scrim covers the
  // wall and Esc leaves wall mode instead of closing a drawer that is not
  // there. Its history entry stays under the wall's, so leaving wall mode
  // the way it came steps back onto it and the drawer opens again.
  useLayoutEffect(() => {
    if (inWall && openRef.current) setOpen(false, { viaBack: true });
  }, [inWall, setOpen]);

  // Leaving through a link in the open drawer replaces its history entry,
  // so Back from the next page comes straight back here. (Attached again
  // when the sidebar comes back after wall mode.)
  useEffect(() => {
    if (!full) return;
    const side = sideRef.current;
    if (!side) return;
    const onClick = (e: globalThis.MouseEvent) => {
      const d = drawer.current;
      if (!d.pushed || !(e.target instanceof Element)) return;
      const a = e.target.closest("a[href]");
      if (!(a instanceof HTMLAnchorElement) || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || a.target) return;
      e.preventDefault();
      d.pushed = false;
      openRef.current = false;
      setOpenState(false);
      const path = interceptedPath({
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        defaultPrevented: false,
        target: "",
        hasDownload: a.hasAttribute("download"),
        href: a.href,
        origin: window.location.origin,
        current: window.location.pathname + window.location.search,
      });
      if (path) navigate(path, { replace: true });
      else window.location.replace(a.href);
    };
    side.addEventListener("click", onClick);
    return () => side.removeEventListener("click", onClick);
  }, [full, inWall]);

  const toggle = () => {
    if (window.matchMedia(WIDE).matches) {
      const next = !rail;
      writeRail(local(), next);
      setRail(next);
    } else setOpen(!open);
  };

  const stacks = () => {
    tree(true);
    if (window.matchMedia(WIDE).matches) {
      if (rail) {
        writeRail(local(), false);
        setRail(false);
      }
    } else setOpen(true);
    window.setTimeout(() => filterRef.current?.focus(), 50);
  };

  // ---- the page arrives: a short rise, only when the page changes ----
  const mainRef = useRef<HTMLElement>(null);
  const key = pageKey(loc.route);
  const shownKey = useRef(key);
  useLayoutEffect(() => {
    if (shownKey.current === key) return;
    shownKey.current = key;
    // A wall's boards swap at once.
    if (inWall) return;
    const m = mainRef.current;
    if (!m) return;
    for (const el of m.children) if (!el.classList.contains("banner")) play(el, entryFor("page"), false, "page");
  }, [key, inWall]);

  // ---- wall mode: the exit control shows on pointer movement or a tap
  // (and on focus, in CSS); Esc leaves only when nothing else takes it ----
  useEffect(() => {
    if (!inWall) return;
    let timer = 0;
    const show = () => {
      const el = exitRef.current;
      if (!el) return;
      el.dataset.shown = "";
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { delete el.dataset.shown; }, 3000);
    };
    // A cycle swap runs this again with the same button: shown when the
    // pointer moved just before, it fades now rather than stay up until the
    // next move.
    const shown = exitRef.current;
    if (shown && "shown" in shown.dataset) timer = window.setTimeout(() => { delete shown.dataset.shown; }, 3000);
    const onEsc = (e: KeyboardEvent) => {
      const a = document.activeElement;
      const typing = a instanceof HTMLElement && isTyping(a.tagName, a instanceof HTMLInputElement ? a.type : "", a.isContentEditable);
      // Capture phase: the layers are read before any of them closes on this Esc.
      const layers = {
        palette: !!document.querySelector('[data-testid="palette"][data-open]'),
        dialog: openDialogs() > 0 || !!document.querySelector('[role="dialog"][data-open]'),
        menu: !!document.querySelector('[role="menu"], [role="listbox"][data-open]'),
        drawer: document.documentElement.classList.contains("side-open"),
      };
      if (!e.defaultPrevented && wallEscape(e, true, typing, layers) && boardId) {
        e.preventDefault();
        exitWall(boardId);
      }
    };
    document.addEventListener("pointermove", show, { passive: true });
    document.addEventListener("pointerdown", show, { passive: true });
    window.addEventListener("keydown", onEsc, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointermove", show);
      document.removeEventListener("pointerdown", show);
      window.removeEventListener("keydown", onEsc, true);
    };
  }, [inWall, boardId]);

  // ---- the keyboard map ----
  const keyState = useRef<KeyState>({ gAt: 0 });
  const current = loc.route.name === "container" || loc.route.name === "container_logs" ? loc.route.ctr : null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === "Escape" && document.documentElement.classList.contains("side-open")) {
        setOpen(false);
        return;
      }
      const a = document.activeElement;
      const typing =
        a instanceof HTMLElement && isTyping(a.tagName, a instanceof HTMLInputElement ? a.type : "", a.isContentEditable);
      const blocked = !!document.querySelector('[role="dialog"][data-open]:not([data-testid="palette"])') || document.documentElement.classList.contains("side-open");
      const r = keyAction(e, keyState.current, Date.now(), typing, blocked);
      if (palette && r.action?.kind !== "palette") return;
      keyState.current = r.state;
      const act = r.action;
      if (!act) return;
      switch (act.kind) {
        case "go":
          if (act.page === "settings" && b?.role === "viewer") return;
          if (b?.scoped && act.page !== "containers" && act.page !== "logs" && !(act.page === "settings" && b.role === "admin")) return;
          e.preventDefault();
          navigate(GO_HREF[act.page](b?.role === "owner", b?.scoped));
          return;
        case "palette":
          e.preventDefault();
          setPalette((shown) => !shown);
          return;
        case "help":
          e.preventDefault();
          setKeys(true);
          return;
        case "slash": {
          const f = pageFilter();
          if (f) {
            e.preventDefault();
            f.focus();
            f.select();
          } else {
            e.preventDefault();
            setPalette(true);
          }
          return;
        }
        case "row":
          e.preventDefault();
          moveKeyRow(act.dir);
          return;
        case "logs": {
          const u = logsTarget(current);
          if (u) {
            e.preventDefault();
            navigate(u);
          }
          return;
        }
        case "wall":
          // Only on a board: on, or off again.
          if (!boardId) return;
          e.preventDefault();
          if (inWall) exitWall(boardId);
          else enterWall(boardId, null);
      }
    };
    const onFocus = (e: FocusEvent) => {
      for (const r of document.querySelectorAll(".kfocus")) if (e.target instanceof Node && !r.contains(e.target)) r.classList.remove("kfocus");
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocus);
    };
  }, [b?.scoped, b?.role, current, palette, setOpen, boardId, inWall]);

  const account = <Account inDrawer={phone} onAccount={() => {
    // As with a sidebar link, replace the drawer's history entry.
    const replace = drawer.current.pushed;
    if (phone) setOpen(false, { viaBack: true });
    navigate("/app/account", { replace });
  }} />;
  const preferences = (
    <>
      <ThemeButton />
      <Button variant="ghost" type="button" className="icon-btn pwa-reload" aria-label="Reload this page" title="Reload" onClick={() => window.location.reload()}>
        <RefreshCwIcon aria-hidden="true" />
      </Button>
    </>
  );

  // ---- banners ----
  const dockerError = b?.features.docker ? (containerDockerError ?? b.docker_error) : null;
  const overPage = open && !wide && !inWall;
  const r = loc.route.name;

  return (
    <>
      {/* Focus <main> directly: after a jump to the #main fragment WebKit
          pulls focus back to <main> on Tab while the page lays out. */}
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>
        Skip to content
      </a>
      {inWall && boardId && (
        <Button ref={exitRef} variant="ghost" className="wall-exit" data-testid="wall-exit" icon={<Minimize2Icon aria-hidden="true" />}
          aria-keyshortcuts="Escape w" onClick={() => exitWall(boardId)}>
          Exit wall mode
        </Button>
      )}
      <div className="app">
        {/* A sidebar that throws leaves its empty column; the page stays. */}
        {inWall ? null : full ? (
          <LoadBoundary fallback={null} failed={<aside id="side" className="side" aria-label="Sidebar" ref={sideRef} />}><Sidebar
            route={loc.route}
            site={b?.title ?? null}
            open={open}
            phone={phone}
            drawerTools={phone && <div className="drawer-tools" key={open ? "open" : "closed"}>{account}{preferences}</div>}
            wide={wide}
            rail={rail}
            palette={palette}
            onPalette={() => setPalette(true)}
            treeOpen={treeOpen}
            onTree={() => tree(!treeOpen)}
            onToggle={toggle}
            onClose={() => setOpen(false)}
            onStacks={stacks}
            onKeys={() => setKeys(true)}
            sideRef={sideRef}
            filterRef={filterRef}
          /></LoadBoundary>
        ) : (
          <aside id="side" className="side" aria-label="Sidebar" ref={sideRef} />
        )}
        {!inWall && <div className="scrim" onClick={() => setOpen(false)} aria-hidden="true" />}
        {/* The page is a sheet on the canvas: this frame keeps its corners round while the window scrolls. */}
        <div className="frame" aria-hidden="true" />
        <div className="col" inert={overPage}>
          {inWall ? null : <header className="top">
            <div className="crumbs">
              {r === "container" || r === "container_logs" ? (
                <nav className="crumb" aria-label="Breadcrumb">
                  <a href="/app/containers">Containers</a>
                  <span className="crumb-sep" aria-hidden="true">/</span>
                  <span className="title mono">{loc.route.ctr}</span>
                </nav>
              ) : r === "stack_logs" || (r === "logs" && loc.search.has("c")) ? (
                <nav className="crumb" aria-label="Breadcrumb">
                  <a href="/app/logs">Logs</a>
                  <span className="crumb-sep" aria-hidden="true">/</span>
                  <span className="title">{loc.route.name === "stack_logs" ? `${loc.route.stack} stack` : "Viewer"}</span>
                </nav>
              ) : r === "board" || r === "settings" ? (
                <nav className="crumb" aria-label="Breadcrumb">
                  <span className="crumb-up">{r === "board" ? "Boards" : "Settings"}</span>
                  <span className="crumb-sep" aria-hidden="true">/</span>
                  <span className="title">{loc.route.name === "settings" ? settingsTabs[loc.route.tab] : title}</span>
                </nav>
              ) : <span className="title">{title}</span>}
            </div>
            <div className="top-tools" id="top-tools" />
            {phone && (
              <Button variant="ghost" className="icon-btn" data-testid="palette-open" aria-label="Search or jump to…" aria-keyshortcuts="Control+k Meta+k" aria-haspopup="dialog" aria-expanded={palette} onClick={() => setPalette(true)}>
                <SearchIcon aria-hidden="true" />
              </Button>
            )}
            {!phone && <>{preferences}{account}</>}
          </header>}
          <main id="main" tabIndex={-1} ref={mainRef}>
            {lost && <LoadError>Could not load part of Hobnail.</LoadError>}
            {newBuild && (
              <Banner
                kind="info"
                testId="new-build"
                action={
                  <Button className="sm" onClick={() => window.location.reload()}>
                    Reload
                  </Button>
                }
              >
                <strong>A new version is available</strong> — reload to use it.
              </Banner>
            )}
            {session.session?.user && b?.config_error && (
              <Banner kind="bad" testId="config-banner">
                <strong>Config error. Still using the last good config.</strong> <code className="wrap">{b.config_error}</code>
              </Banner>
            )}
            {dockerError && (
              // Never answered: a setup step still to do, not an incident.
              <Banner kind={anyCtr ? "bad" : "info"} testId="docker-banner">
                {anyCtr ? <><strong>Hobnail lost its connection to Docker.</strong> Containers show their last known state.</>
                  : <><strong>Docker isn’t connected.</strong> Hobnail shows containers, stacks and logs once it can read the Docker socket.{" "}
                    <a href={DOCKER_DOCS} target="_blank" rel="noreferrer">How to connect Docker<span className="sr"> (opens in a new tab)</span></a></>}
                <details className="dk-raw">
                  <summary>Details</summary>
                  <code className="wrap">{dockerError}</code>
                </details>
              </Banner>
            )}
            {children}
          </main>
        </div>
      </div>
      {!inWall && <nav className="bbar" aria-label="Quick navigation" inert={overPage}>
        <a className="bb-i" href={homeHref(b)} aria-current={r === "overview" || r === "home" || (loc.route.name === "board" && loc.route.id === b?.home_board) ? "page" : undefined}>
          <HouseIcon aria-hidden="true" />
          <span>Home</span>
        </a>
        <a className="bb-i" href={appHref("/containers")} aria-current={r === "containers" || r === "container" || r === "container_logs" ? "page" : undefined}>
          <BoxIcon aria-hidden="true" />
          <span>Containers</span>
        </a>
        <a className="bb-i" href="/app/logs" aria-current={["logs", "stack_logs"].includes(r) ? "page" : undefined}>
          <ScrollTextIcon aria-hidden="true" />
          <span>
            Logs
          </span>
        </a>
        {b && !b.scoped && <>
        <a className="bb-i" href="/app/alerts" aria-current={r === "alerts" ? "page" : undefined}>
          <BellIcon aria-hidden="true" />
          <span>
            Alerts
          </span>
          {firing > 0 && <b className="bb-n" title="Alerts firing">{firing}<span className="sr"> firing</span></b>}
        </a>
        </>}
        <Button variant="ghost"
          type="button"
          className="bb-i"
          data-testid="drawer-open"
          aria-controls="side"
          aria-current={r === "host" || r === "history" || r === "settings" ? "page" : undefined}
          aria-expanded={open}
          onClick={(e) => setOpen(true, { from: e.currentTarget })}
        >
          <EllipsisIcon aria-hidden="true" />
          <span>More</span>
        </Button>
      </nav>}
      {palette && <LoadBoundary fallback={null} failed={null} onError={lose}><Palette onClose={() => { setPalette(false); refocus('[data-testid="palette-open"]'); }} onHelp={() => setKeys(true)} /></LoadBoundary>}
      {keys && <LoadBoundary fallback={null} failed={null} onError={lose}><Shortcuts open={keys} onClose={() => setKeys(false)} /></LoadBoundary>}
      <StalePill />
      <ShellToasts onError={lose} />
    </>
  );
}
