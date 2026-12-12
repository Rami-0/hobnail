// The sidebar, on the canvas beside the page's sheet (docs/design/redesign):
// brand, Jump to…, then two panes that slide: the main one (boards with
// their miniatures; Containers with its strip and the stack tree folded
// under it; Host with its CPU line; Logs, History, Alerts with its count;
// Settings) and Settings' own pages, which slide in when a Settings page is
// open, with a back row. The current item sits on a surface that glides
// from item to item, and a lighter pill follows the pointer. At the bottom:
// the host's usage rings, then the foot (live state, Hobnail's own memory,
// shortcuts, version).
//
// Stack tree: every stack with its running/total count, a problem dot, its
// 24 h strip and (compose projects only) its merged logs; under it each
// container with its status dot and logs. Folded under Containers until
// opened (remembered per browser, rh-tree-open; a kept filter text opens
// it). A stack's name opens it in the Containers table; the chevron folds
// it, remembered per browser (rh-tree); the stack of the open container
// stays open. The filter text is kept while moving between pages until
// cleared (rh-tree-q); Enter opens the first match, Down moves into the
// list.
//
// One Settings menu at a time: the sidebar's, while it is wide enough to
// show it; in the rail (and on phones, until the drawer opens) the Settings
// page shows its own page picker instead (routes/settings, shell.css).
//
// The parts drawn from live data (the tree, the usage rings, the footprint)
// each sit in a LoadBoundary: one that throws vanishes and the sidebar
// stays; it is drawn again when the live stream comes back.
import {
  BellIcon,
  BoxIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleArrowUpIcon,
  FunnelIcon,
  HistoryIcon,
  HouseIcon,
  KeyboardIcon,
  PanelLeftIcon,
  PlusIcon,
  ScrollTextIcon,
  SearchIcon,
  ServerIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";
import { memo, startTransition, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from "react";

import { useSession } from "../api/session.ts";
import type { BoardNavigation } from "../api/gen/BoardNavigation.ts";
import { modName } from "./keys.ts";
import { homeHref } from "./home.ts";
import { onReconnect, useBootstrap, useContainers, useStrips, useSystem, useVitalsRings, vitalsOf, watchBoards } from "../live/index.ts";
import { seedVitals } from "../live/runtime.ts";
import { Button } from "../ui/Button.tsx";
import { LoadBoundary } from "../ui/LoadBoundary.tsx";
import { TextInput } from "../ui/Field.tsx";
import { HealthStrip, Sparkline } from "../ui/Sparkline.tsx";
import { level } from "../ui/svg.ts";
import { CHEVRON_DOWN_ICON, CHEVRON_RIGHT_ICON, LOGS_ICON } from "./glyphs.tsx";
import { LiveIndicator } from "./Live.tsx";
import { bytes, pct0 } from "./fmt.ts";
import { local, readFolded, readTreeQuery, session, settingsHref, writeFolded, writeTreeQuery } from "./prefs.ts";
import { appHref, containerHref, navigate, type Route } from "./router.ts";
import { logsHref } from "./paths.ts";
import { availableTabs, settingsTabs } from "./settings-tabs.ts";
import { backTarget, holdFootprint, ringDash, stripCounts, stripLabel, type Footprint } from "./sidebar.ts";
import { filterTree, treeOf, treeRows, treeTotals, type TreeCtr, type TreeStack } from "./tree.ts";
import { useAlertCount } from "./useAlertCount.ts";

const stackLogsUrl = (name: string) => `/app/stacks/${encodeURIComponent(name)}/logs`;

/** The last page outside Settings: where Settings' back row returns. */
let lastOutside: string | null = null;

export function Brand({ site }: { site: string | null }) {
  // A logo that failed while the server was down loads again when it is back.
  const [tries, setTries] = useState(0);
  const broken = useRef(false);
  useEffect(() => onReconnect(() => {
    if (!broken.current) return;
    broken.current = false;
    setTries((n) => n + 1);
  }), []);
  return (
    <a className="brand" href={appHref("/")} title={site ? `Hobnail · ${site}` : "Hobnail"}>
      <img key={tries} className="logo" src="/icon.svg" alt="" width="32" height="32" onError={() => { broken.current = true; }} />
      <span className="brand-name">
        Hobnail
        {site && <span className="brand-site">{site}</span>}
      </span>
    </a>
  );
}

function NavLink({ href, label, icon, current, extra, className, onClick }: {
  href: string;
  label: string;
  icon: ReactNode;
  current?: boolean;
  extra?: ReactNode;
  className?: string;
  onClick?: () => void;
}) {
  return (
    <a className={className ? `nav-item ${className}` : "nav-item"} href={href} data-rtip={label} aria-current={current ? "page" : undefined} onClick={onClick}>
      {icon}
      <span className="nav-label">{label}</span>
      {extra}
    </a>
  );
}

/** A board in miniature: its first tiles at their widths on a 12-column grid. */
function Mini({ board }: { board: BoardNavigation | undefined }) {
  return (
    <span className="mini" aria-hidden="true">
      {board?.tiles.map((w, i) => (
        // The tiles are a fixed list for a given board version.
        // eslint-disable-next-line react/no-array-index-key
        <i key={i} style={{ gridColumn: `span ${w}` } as CSSProperties} />
      ))}
    </span>
  );
}

/** The containers in four segments at most (running, starting, problem, stopped). */
function CtrStrip() {
  const b = useBootstrap();
  const { data } = useContainers();
  const c = useMemo(() => stripCounts(data), [data]);
  const total = c.ok + c.warn + c.bad + c.off;
  if (!b?.features.docker || !data || data.docker_error || total === 0) return null;
  const seg = (k: keyof typeof c) => c[k] > 0 && <i className={k} style={{ flexGrow: c[k] } as CSSProperties} />;
  return (
    <span className="meta">
      <span className="cstrip" role="img" aria-label={stripLabel(c)} title={stripLabel(c)}>
        {seg("bad")}{seg("warn")}{seg("ok")}{seg("off")}
      </span>
    </span>
  );
}

/** The host's CPU over the last points, beside Host (not for board-scoped accounts). */
function HostSpark() {
  const r = useVitalsRings();
  if (r.cpu.v.length < 2) return null;
  return (
    <span className="meta" title="CPU">
      <Sparkline className="tiny" values={r.cpu.v} max={100} label="" color="--ch-cpu" />
    </span>
  );
}

function Dot({ c }: { c: TreeCtr }) {
  const pulse = c.label === "starting" || c.label === "restarting";
  return <span className={`dot ${c.dot}${pulse ? " pulse" : ""}`} role="img" aria-label={c.label} title={c.label} />;
}

/**
 * How many of `total` items to render: a few at once, then a slice per
 * task in a transition (React yields between them), so a long tree never
 * makes one long task at load.
 */
function useProgressive(total: number, first: number, slice: number): number {
  const [limit, setLimit] = useState(first);
  useEffect(() => {
    if (limit >= total) return;
    const t = window.setTimeout(() => startTransition(() => setLimit((l) => l + slice)), 0);
    return () => window.clearTimeout(t);
  }, [limit, total, slice]);
  return limit;
}

interface StackItemProps {
  stack: TreeStack;
  ctrs: TreeCtr[];
  active: string | null;
  folded: boolean;
  filtering: boolean;
  scoped: boolean;
  strip: number[] | undefined;
  onFold: (stack: string, folded: boolean) => void;
}

/** Tree objects retain their source identities; filtering keeps row identities too. */
function sameStack(a: StackItemProps, b: StackItemProps): boolean {
  return (
    a.active === b.active &&
    a.folded === b.folded &&
    a.filtering === b.filtering &&
    a.scoped === b.scoped &&
    a.strip === b.strip &&
    a.onFold === b.onFold &&
    a.stack === b.stack &&
    a.ctrs.length === b.ctrs.length && a.ctrs.every((row, i) => row === b.ctrs[i])
  );
}

const StackItem = memo(function StackItem({ stack, ctrs, active, folded, filtering, strip, onFold }: StackItemProps) {
  const hasActive = active !== null && ctrs.some((c) => c.name === active);
  const open = filtering || hasActive || !folded;
  return (
    // Not <details>: its <summary> may not hold the stack's links (nested
    // controls). The chevron folds the stack; the name links to its
    // containers. Each shows its own hover.
    <div className="stack" data-testid="tree-stack" data-stack={stack.name}>
      <div className={hasActive ? "sh cur" : "sh"}>
        {/* A filter or the open container's stack keeps the stack open:
            the toggle has nothing to do then. */}
        <Button variant="ghost" className="tg" aria-expanded={open} aria-label={`${open ? "Fold" : "Show"} ${stack.title}`} disabled={filtering || hasActive} onClick={() => onFold(stack.name, open)}>{CHEVRON_RIGHT_ICON}</Button>
        <a className="stack-name" href={`${appHref("/containers")}?stack=${encodeURIComponent(stack.name)}`} title={stack.title}>
          {stack.title}
        </a>
        {stack.trouble && <span className={`dot ${stack.trouble}`} role="img" aria-label="problem in this stack" />}
        <span className={stack.running === stack.total ? "cnt num all-up" : "cnt num"} data-testid="tree-count" title={`${stack.running} of ${stack.total} running`}>
          {stack.running}/{stack.total}
        </span>
        {stack.project && (
          <a className="ia logs" href={stackLogsUrl(stack.name)} title="Logs of the whole stack" aria-label={`Logs of the stack ${stack.title}`}>
            {LOGS_ICON}
          </a>
        )}
        {strip && strip.length > 0 && <HealthStrip codes={strip} label={stack.title} />}
      </div>
      {/* A folded stack's items are drawn when it opens (fewer nodes at load). */}
      {open && (
        <ul>
          {ctrs.map((c) => (
            <li key={c.name} className={c.running ? "ctr" : "ctr stopped"}>
              <a href={containerHref(c.name)} title={c.name} aria-current={active === c.name ? "page" : undefined}>
                <Dot c={c} />
                <span className="nm">{c.title}</span>
                {!c.running && <span className="sr"> ({c.label})</span>}
              </a>
              <a className="ia logs" href={logsHref(c.name)} title="Logs" aria-label={`Logs of ${c.title}`}>
                {LOGS_ICON}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}, sameStack);

/** The container links the filter leaves on screen, in order. */
function treeHits(t: HTMLElement): HTMLAnchorElement[] {
  return Array.from(t.querySelectorAll<HTMLAnchorElement>("li.ctr > a:first-child")).filter((a) => a.offsetParent !== null);
}

/** Scroll `box` (when it scrolls) so that `el` sits a third of the way down it. */
function bringInto(box: HTMLElement | null, el: HTMLElement) {
  if (!box || !box.clientHeight || box.scrollHeight <= box.clientHeight) return;
  const r = el.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - b.height / 3;
}

function Tree({ active, filterRef, open, onToggle }: { active: string | null; filterRef: Ref<HTMLInputElement>; open: boolean; onToggle: () => void }) {
  const b = useBootstrap();
  // Deferred: the tree renders in a transition (sliced), after the page.
  const { data: liveData, error } = useContainers();
  const data = useDeferredValue(liveData, null);
  const strips = useStrips();
  const [q, setQ] = useState(() => readTreeQuery(session()));
  const [folded, setFolded] = useState(() => readFolded(local()));
  const listRef = useRef<HTMLDivElement>(null);
  const stacks = useMemo(() => treeOf(data), [data]);
  const shown = useMemo(() => filterTree(stacks, q), [stacks, q]);
  const filtering = q.trim() !== "";
  const unfolded = open;
  // Drawn once first opened, then kept (folding is a transition).
  const [seen, setSeen] = useState(unfolded);
  if (unfolded && !seen) setSeen(true);
  // The page's content comes first: the tree follows a few stacks per task.
  const limit = useProgressive(seen ? shown.length : 0, 0, 3);
  const onFold = useCallback((name: string, f: boolean) => setFolded(writeFolded(local(), name, f)), []);
  const totals = treeTotals(stacks);
  // The open container's item is looked for once the whole tree is drawn.
  const loaded = data !== null && seen && limit >= shown.length;

  // The open container's item in view (NAV-24), once per page: the tree
  // scrolls in its own area (R-01), and the pane too when even that area
  // does not fit a short window.
  useEffect(() => {
    const t = listRef.current;
    if (!t || !loaded || active === null || !unfolded) return;
    const a = t.querySelector<HTMLElement>(`li.ctr > a[href="${CSS.escape(containerHref(active))}"]`);
    if (!a) return;
    const reveal = () => {
      bringInto(t, a);
      bringInto(a.closest<HTMLElement>(".pane"), a);
    };
    reveal();
    // The tree may still be unfolding (or the drawer sliding in): it is
    // revealed again as its area grows, for as long as that lasts.
    const ro = new ResizeObserver(reveal);
    ro.observe(t);
    const stop = window.setTimeout(() => ro.disconnect(), 1000);
    return () => {
      window.clearTimeout(stop);
      ro.disconnect();
    };
  }, [active, loaded, unfolded]);

  const onFilterKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      const a = listRef.current && treeHits(listRef.current)[0];
      if (a) {
        e.preventDefault();
        a.click();
      }
    } else if (e.key === "ArrowDown") {
      const a = listRef.current && treeHits(listRef.current)[0];
      if (a) {
        e.preventDefault();
        a.focus();
      }
    }
  };
  // Up and Down move through the containers; Up from the first goes back
  // to the filter. (The list exists once the tree was first opened.)
  useEffect(() => {
    const t = listRef.current;
    if (!seen || !t) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const a = e.target;
      if (!(a instanceof HTMLAnchorElement) || !a.matches("li.ctr > a:first-child")) return;
      const list = treeHits(t);
      const i = list.indexOf(a);
      e.preventDefault();
      if (e.key === "ArrowUp" && i === 0) document.getElementById("tree-filter")?.focus();
      else list[i + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
    };
    t.addEventListener("keydown", onKey);
    return () => t.removeEventListener("keydown", onKey);
  }, [seen]);

  if (b && !b.features.docker) return null;
  const dockerError = data?.docker_error ?? b?.docker_error ?? null;
  // A tree of more than a few rows keeps a minimum height on short windows.
  const long = treeRows(shown, folded, filtering, active) > 4;
  return (
    <div className={unfolded ? "tree-wrap open" : "tree-wrap"} data-long={long ? "" : undefined}>
      <Button variant="ghost" className="tree-t" aria-expanded={unfolded} aria-controls="tree-box" onClick={onToggle}>
        <span className="tree-t-l">Stacks</span>
        <span className="tree-cnt num" title={`${totals.running} of ${totals.total} containers running`}>
          <b>{totals.running}</b>/{totals.total}
        </span>
        {CHEVRON_DOWN_ICON}
      </Button>
      <div className="fold" id="tree-box">
        <div>
          {seen && <div className="tree-box">
            <div className="tree-filter">
              <FunnelIcon aria-hidden="true" />
              <TextInput
                ref={filterRef}
                id="tree-filter"
                type="search"
                placeholder="Filter containers"
                aria-label="Filter stacks and containers"
                autoComplete="off"
                spellCheck={false}
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  writeTreeQuery(session(), e.target.value);
                }}
                onKeyDown={onFilterKey}
              />
            </div>
            <div className="tree" id="tree" ref={listRef}>
              {dockerError ? (
                <p className="tree-note bad" title={dockerError}>
                  <CircleAlertIcon aria-hidden="true" />
                  Docker unreachable
                </p>
              ) : !data ? (
                <p className="tree-note">{error ? `Could not load the containers: ${error}` : "Connecting to Docker…"}</p>
              ) : null}
              {(limit >= shown.length ? shown : shown.slice(0, limit)).map(({ stack, ctrs }) => (
                <StackItem
                  key={stack.name}
                  stack={stack}
                  ctrs={ctrs}
                  active={active}
                  folded={!!folded[stack.name]}
                  filtering={filtering}
                  scoped={!!b?.scoped}
                  strip={strips?.stacks[stack.name]}
                  onFold={onFold}
                />
              ))}
              {data && !dockerError && stacks.length === 0 && <p className="tree-note">No containers.</p>}
              {filtering && stacks.length > 0 && shown.length === 0 && <p className="tree-note">No match.</p>}
            </div>
          </div>}
        </div>
      </div>
    </div>
  );
}

/**
 * The surface under the current item glides to the next one, and a lighter
 * pill follows the pointer over the items (fine pointers only, ui.css). Both
 * are measured, never animated in a loop: they move when the current item,
 * the pane's size or the pointer's item changes.
 */
function useGlide(pane: RefObject<HTMLDivElement | null>, shown: boolean) {
  useLayoutEffect(() => {
    // A closed phone drawer is not measured: nothing there is seen, and a
    // route change would otherwise lay out and animate it (R-03). It is
    // placed at once when the drawer opens.
    if (!shown) return;
    const p = pane.current;
    const g = p?.querySelector<HTMLElement>(":scope > .glide");
    const h = p?.querySelector<HTMLElement>(":scope > .hov");
    const inner = p?.querySelector<HTMLElement>(":scope > .pane-in");
    if (!p || !g || !h || !inner) return;
    let first = true;
    const at = (el: HTMLElement, mark: HTMLElement, jump: boolean) => {
      const pr = p.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      if (jump) mark.style.transition = "none";
      mark.style.transform = `translate(${r.left - pr.left}px,${r.top - pr.top + p.scrollTop}px)`;
      mark.style.width = `${r.width}px`;
      mark.style.height = `${r.height}px`;
      mark.dataset.on = "1";
      // A jump is not animated: the transition comes back next frame
      // (forcing a layout here to restart it cost a full-page reflow).
      if (jump) requestAnimationFrame(() => { mark.style.transition = ""; });
    };
    const place = () => {
      const on = inner.querySelector<HTMLElement>('.nav-item[aria-current="page"]');
      if (!on || !on.offsetParent) {
        g.dataset.on = "";
        p.removeAttribute("data-glide");
        first = true;
        return;
      }
      at(on, g, first);
      p.setAttribute("data-glide", "");
      first = false;
    };
    let hovering: HTMLElement | null = null;
    const over = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const it = e.target instanceof Element ? e.target.closest<HTMLElement>(".nav-item") : null;
      if (!it || !inner.contains(it) || it.getAttribute("aria-current") === "page") {
        h.dataset.on = "";
        hovering = null;
        return;
      }
      if (it === hovering) return;
      at(it, h, !hovering);
      hovering = it;
    };
    const out = () => {
      h.dataset.on = "";
      hovering = null;
    };
    // Measured once per frame, never from inside a commit: not even the
    // first placement, which used to lay the page out during the first render.
    let frame = 0;
    const later = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        place();
        if (hovering) at(hovering, h, false);
      });
    };
    later();
    const ro = new ResizeObserver(later);
    ro.observe(inner);
    ro.observe(p);
    // The stack tree folds and unfolds inside a pane that may already be at
    // its full height (R-01): the items under it move without the pane
    // changing size, so it is watched too (and again when it is drawn).
    let tree: Element | null = null;
    const watchTree = () => {
      const t = inner.querySelector(".tree-wrap");
      if (t === tree) return;
      if (tree) ro.unobserve(tree);
      tree = t;
      if (t) ro.observe(t);
    };
    watchTree();
    const mo = new MutationObserver(() => {
      watchTree();
      later();
    });
    mo.observe(inner, { attributes: true, attributeFilter: ["aria-current"], subtree: true, childList: true });
    p.addEventListener("pointerover", over);
    p.addEventListener("pointerleave", out);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      mo.disconnect();
      p.removeEventListener("pointerover", over);
      p.removeEventListener("pointerleave", out);
    };
  }, [pane, shown]);
}

function Pane({ children, hidden, shown, className }: { children: ReactNode; hidden: boolean; shown: boolean; className: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useGlide(ref, shown);
  return (
    <div className={`pane ${className}`} ref={ref} inert={hidden}>
      <i className="hov" aria-hidden="true" />
      <i className="glide" aria-hidden="true" />
      <div className="pane-in">{children}</div>
    </div>
  );
}

/** The host's usage: CPU, memory and the first disk as rings, with the numbers beside them. */
function Usage() {
  const b = useBootstrap();
  const s = useSystem();
  useEffect(() => {
    if (b) void seedVitals(b);
  }, [b]);
  const v = vitalsOf(s);
  const disk = s?.disks[0];
  const all = [
    { k: "cpu", name: "CPU", pct: v.cpu, r: 23, tip: s ? `CPU · load ${s.load.map((x) => x.toFixed(2)).join(" ")}` : "CPU" },
    { k: "mem", name: "Memory", pct: v.mem, r: 17, tip: s && s.mem_total > 0 ? `Memory: ${bytes(s.mem_used)} of ${bytes(s.mem_total)}` : "Memory" },
    { k: "disk", name: "Disk", pct: v.disk, r: 11, tip: disk && disk.total > 0 ? `Disk ${disk.label}: ${bytes(disk.used)} of ${bytes(disk.total)}` : "Disk" },
  ] as const;
  // Once the host has answered, a reading it cannot give (no /proc from the
  // host) is left out rather than shown as a dash.
  const rows = s ? all.filter((x) => x.pct !== null) : all;
  if (!rows.length) return null;
  const label = `Host usage: ${rows.map((x) => `${x.name} ${pct0(x.pct)}${level(x.pct) ? " (high)" : ""}`).join(", ")}`;
  return (
    <a className="machine" href="/app/host" data-testid="vitals" aria-label={label} title={rows.map((x) => x.tip).join("\n")}>
      <svg className="rings" viewBox="0 0 52 52" aria-hidden="true">
        {rows.map((x) => {
          const d = ringDash(x.r, x.pct);
          return (
            <g key={x.k} className={`ring r-${x.k} ${level(x.pct)}`}>
              <circle className="track" cx="26" cy="26" r={x.r} />
              <circle className="fill" cx="26" cy="26" r={x.r} strokeDasharray={d.length} strokeDashoffset={d.offset} />
            </g>
          );
        })}
      </svg>
      <span className="legend">
        {rows.map((x) => (
          <span key={x.k} className={`r-${x.k} ${level(x.pct)}`}>
            <i aria-hidden="true" />
            {x.name}
            <b className="num">{pct0(x.pct)}</b>
          </span>
        ))}
      </span>
    </a>
  );
}

/**
 * Hobnail's own memory (VmRSS of its process) in the foot. It holds still:
 * it moves only for a change of 0.1 MiB or more, or once a minute
 * (sidebar.ts holdFootprint), with no transition.
 */
function SelfRss() {
  const s = useSystem();
  const [held, setHeld] = useState<Footprint | null>(null);
  const rss = s?.self_rss;
  useEffect(() => {
    setHeld((h) => holdFootprint(h, rss, Date.now()));
  }, [rss]);
  if (!held) return null;
  const anon = s?.self_rss_anon;
  return (
    <span className="self-rss num" data-testid="self-rss"
      title={`Hobnail's own memory: ${bytes(held.bytes)} resident${anon ? `, ${bytes(anon)} private` : ""}`}>
      Hobnail · {bytes(held.bytes)}
    </span>
  );
}

export interface SidebarProps {
  route: Route;
  site: string | null;
  /** Over the page (rail opened at 700–1100 px, or the phone drawer). */
  open: boolean;
  /** Under 700 px: a drawer, out of the tab order while closed. */
  phone: boolean;
  drawerTools: ReactNode;
  wide: boolean;
  rail: boolean;
  /** The palette is open (the Jump to… button says so). */
  palette: boolean;
  onPalette: () => void;
  onToggle: () => void;
  onClose: () => void;
  /** The rail's "Stacks" item: expand, unfold the tree, focus the filter (NAV-27). */
  onStacks: () => void;
  onKeys: () => void;
  sideRef: Ref<HTMLElement>;
  filterRef: Ref<HTMLInputElement>;
  treeOpen: boolean;
  onTree: () => void;
}

export function Sidebar({
  route: r,
  site,
  open,
  phone,
  drawerTools,
  wide,
  rail,
  palette,
  onPalette,
  onToggle,
  onClose,
  onStacks,
  onKeys,
  sideRef,
  filterRef,
  treeOpen,
  onTree,
}: SidebarProps) {
  const b = useBootstrap();
  const s = useSession();
  // Home has its own entry; the list holds the other boards.
  const boards = b?.boards.filter((board) => board.id !== b.home_board);
  const homeBoard = b?.boards.find((board) => board.id === b.home_board);
  const active = r.name === "container" || r.name === "container_logs" ? r.ctr : null;
  const firing = useAlertCount();
  const build = s.session?.build;
  const railLabel = wide ? (rail ? "Expand sidebar" : "Collapse sidebar") : open ? "Close sidebar" : "Open sidebar";
  // The sidebar is narrow (the rail) when collapsed on a wide screen, and
  // between 700 and 1100 px unless it is open over the page.
  const railed = (wide && rail) || (!wide && !phone && !open);
  const inSettings = r.name === "settings";
  const deep = inSettings && !railed;
  const manage = !!b && (b.role === "owner" || b.role === "admin") && !b.scoped;
  const tabs = b ? availableTabs(b.role, b.scoped) : [];
  const home = homeHref(b);

  // A board's miniature changes when it is saved, here or elsewhere: the
  // boards topic refetches the bootstrap (live/runtime.ts).
  const signedIn = !!b;
  useEffect(() => (signedIn ? watchBoards(() => {}) : undefined), [signedIn]);

  // Remember where Settings was opened from, for its back row.
  useEffect(() => {
    if (!inSettings && r.name !== "not_found") lastOutside = window.location.pathname + window.location.search;
  }, [inSettings, r]);

  // Sliding in or out moves focus along when it was on the pane that leaves.
  const focusNext = useRef(false);
  const deckRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    const deck = deckRef.current;
    const target = deck?.querySelector<HTMLElement>(deep ? ".set-pane .nav-item[aria-current=page], .set-pane .back" : '.main-pane .nav-item[aria-current=page], .main-pane a[href*="/settings"]');
    target?.focus({ preventScroll: true });
  }, [deep]);

  return (
    <aside id="side" className={treeOpen && !railed ? "side tree-on" : "side"} aria-label="Sidebar" ref={sideRef} inert={phone && !open}>
      <div className="side-head">
        <Brand site={site} />
        <Button variant="ghost" type="button" className="icon-btn rail-toggle" aria-label={railLabel} title={railLabel} aria-pressed={wide ? rail : open} onClick={onToggle}>
          <PanelLeftIcon aria-hidden="true" />
        </Button>
        <Button variant="ghost" type="button" className="icon-btn side-close" aria-label="Close menu" title="Close" onClick={onClose}>
          <XIcon aria-hidden="true" />
        </Button>
      </div>
      {!phone && (
        <Button variant="ghost" className="finder" data-testid="palette-open" data-rtip="Jump to…" aria-label="Search or jump to…" aria-keyshortcuts="Control+k Meta+k" aria-haspopup="dialog" aria-expanded={palette} onClick={onPalette}>
          <SearchIcon aria-hidden="true" />
          <span className="finder-t">Jump to…</span>
          <kbd className="cmd-k">{modName(navigator.platform || navigator.userAgent)} K</kbd>
        </Button>
      )}
      <div className="deck" ref={deckRef}>
        <div className={deep ? "track deep" : "track"}>
          <Pane className="main-pane" hidden={deep} shown={!phone || open}>
            <nav className="nav" aria-label="Main" data-testid="sidebar">
              {b && (!b.scoped || b.home_board || (boards?.length ?? 0) > 0) && (
                <div className="group">
                  <span className="nav-sep">Boards</span>
                  {manage && (
                    <a className="ia group-add" href="/app/settings/boards?add=board" aria-label="New board" title="New board">
                      <PlusIcon aria-hidden="true" />
                    </a>
                  )}
                </div>
              )}
              {b && (!b.scoped || b.home_board) && (
                <NavLink href={home} label={homeBoard?.name ?? "Home"} className="board-nav" current={r.name === "overview" || (r.name === "board" && r.id === b.home_board)}
                  icon={homeBoard ? <Mini board={homeBoard} /> : <HouseIcon aria-hidden="true" />} />
              )}
              {boards?.map((board) => (
                <NavLink key={board.id} href={`/app/boards/${board.id}`} label={board.name} className="board-nav" icon={<Mini board={board} />} current={r.name === "board" && r.id === board.id} />
              ))}
              <div className="group"><span className="nav-sep">Monitor</span></div>
              <NavLink href={appHref("/containers")} label="Containers" icon={<BoxIcon aria-hidden="true" />} current={r.name === "containers" || r.name === "container" || r.name === "container_logs"} extra={<CtrStrip />} />
              {(!phone || open) && !railed && <LoadBoundary fallback={null} failed={null}><Tree active={active} filterRef={filterRef} open={treeOpen} onToggle={onTree} /></LoadBoundary>}
              <Button variant="ghost" type="button" className="nav-item rail-only" data-rtip="Stacks" onClick={onStacks}>
                <FunnelIcon aria-hidden="true" />
                <span className="nav-label">Stacks and containers</span>
              </Button>
              {b && !b.scoped && <NavLink href="/app/host" label="Host" current={r.name === "host"} icon={<ServerIcon aria-hidden="true" />} extra={b.features.system && (!phone || open) ? <HostSpark /> : null} />}
              <NavLink href="/app/logs" label="Logs" current={["logs", "stack_logs"].includes(r.name)} icon={<ScrollTextIcon aria-hidden="true" />} />
              {b && !b.scoped && (
                <>
                  <NavLink href="/app/history" label="History" current={r.name === "history"} icon={<HistoryIcon aria-hidden="true" />} />
                  <NavLink href="/app/alerts" label="Alerts" current={r.name === "alerts"} icon={<BellIcon aria-hidden="true" />}
                    extra={firing > 0 ? <span className="nav-badge" title="Alerts firing">{firing}<span className="sr"> firing</span></span> : null} />
                </>
              )}
              {b && b.role !== "viewer" && (
                <>
                  <div className="group" />
                  <NavLink href={`/app${settingsHref(local(), b.role === "owner", b.scoped)}`} label="Settings" icon={<SlidersHorizontalIcon aria-hidden="true" />} current={inSettings}
                    extra={<span className="meta go">{<ChevronRightIcon aria-hidden="true" />}</span>} onClick={() => { focusNext.current = true; }} />
                </>
              )}
            </nav>
          </Pane>
          <Pane className="set-pane" hidden={!deep} shown={!phone || open}>
            <Button variant="ghost" className="nav-item back" onClick={() => { focusNext.current = true; navigate(backTarget(lastOutside, home)); }}>
              <ChevronLeftIcon aria-hidden="true" />
              <span className="nav-label">Settings</span>
            </Button>
            {tabs.length > 0 && (
              <nav className="nav" aria-label="Settings sections" data-testid={deep ? "settings-tabs" : undefined}>
                {tabs.map((id) => (
                  <a key={id} className="nav-item" href={`/app/settings/${id}`} aria-current={inSettings && r.tab === id ? "page" : undefined}>
                    <span className="nav-label">{settingsTabs[id]}</span>
                  </a>
                ))}
              </nav>
            )}
          </Pane>
        </div>
      </div>
      {b && !b.scoped && b.features.system && (!phone || open) && <LoadBoundary fallback={null} failed={null}><Usage /></LoadBoundary>}
      {drawerTools}
      <div className="side-foot">
        <LiveIndicator />
        {/* The footer wraps so the footprint and release link remain readable. */}
        <span className="grow foot-fill">{b && !b.scoped && b.features.system && (!phone || open) && <LoadBoundary fallback={null} failed={null}><SelfRss /></LoadBoundary>}</span>
        <Button variant="ghost" type="button" className="linklike keys-btn" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" onClick={onKeys}>
          <KeyboardIcon aria-hidden="true" />
        </Button>
        {build && (b?.update
          // A newer release (Owner and Admins; src/updates.rs): its notes, which say how to upgrade.
          ? <a className="ver ver-new" href={b.update.url} target="_blank" rel="noreferrer" data-testid="update-available"
            title={`v${b.update.version} is available (you have v${build.version}). Release notes; upgrade with: sh install.sh upgrade`}>
            <CircleArrowUpIcon aria-hidden="true" />v{b.update.version}<span className="sr"> is available, release notes (opens in a new tab)</span>
          </a>
          : <span className="ver" title={`v${build.version} · ${build.sha}, built ${build.time}`}>
            v{build.version}
          </span>
        )}
      </div>
    </aside>
  );
}
