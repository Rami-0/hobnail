// The "Containers at a glance" widget (the sketch's `pulse()`):
// what needs you, in words, over every container this account can see, each
// a cell sized by the memory it uses, grouped (needs you, running fine,
// stopped) with a key that says so. Names and cells open the container's
// peek. The words are in headline.ts.
import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react";
import { navigate } from "../app/router.ts";
import type { ContainerRow } from "../api/gen/ContainerRow.ts";
import { bytes, duration } from "../format/index.ts";
import { useBootstrap, useContainers, useStatsMap, useSystem } from "../live/index.ts";
import { cellLabel, headline, ribbonCells, ribbonKey, ribbonOrder, subline, uptimeText, type Cell } from "./headline.ts";
import { openPeek } from "./peek.ts";
import { WidgetSkeleton } from "./WidgetSkeleton.tsx";
import { CardButton } from "../ui/CardButton.tsx";

/** The narrowest cell, and the gap between cells (board.css .rb). */
const MIN_CELL = { wide: 12, narrow: 6 };
const GAP = { wide: 3, narrow: 2 };
/** The extra space before the second and third group (.rb-c[data-first]). */
const BREAK = { wide: 12, narrow: 6 };

const sectionOfCell = (cell: Cell) => cell.state === "bad" || cell.state === "warn" ? "attention" : cell.state;

function groupHref(cell: Cell & { kind: "group" }): string {
  if (cell.stack !== null) return `/app/containers?stack=${encodeURIComponent(cell.stack)}`;
  return cell.state === "off" ? "/app/containers?state=stopped" : "/app/containers?state=running";
}

/** Put the one hover label over `cell` (or hide it), by hand: no re-render. */
function label(tip: HTMLElement | null, box: HTMLElement | null, cell: Element | null) {
  if (!tip || !box) return;
  if (!(cell instanceof HTMLElement)) { tip.removeAttribute("data-on"); return; }
  const r = cell.getBoundingClientRect(), o = box.getBoundingClientRect();
  tip.textContent = cell.dataset.label ?? "";
  tip.style.left = `${Math.max(60, Math.min(o.width - 60, r.left - o.left + r.width / 2))}px`;
  tip.setAttribute("data-on", "");
}

/** A container cell opens its peek; a merged cell its list. */
function open(cell: Cell | undefined) {
  if (!cell) return;
  if (cell.kind === "one") openPeek(cell.row.name);
  else navigate(groupHref(cell));
}

/** The ribbon: one target and one tab stop (a listbox); arrows, Home and
 * End move between its cells, Enter opens the cell, a click opens the cell
 * under the pointer. A container opens its peek; a merged cell its list. */
function Ribbon({ rows }: { rows: ContainerRow[] }) {
  const map = useStatsMap(true);
  const box = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const uid = useId();
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => { if (entry) setWidth(Math.round(entry.contentRect.width)); });
    observer.observe(el);
    const over = (e: PointerEvent) => { if (e.pointerType !== "touch") label(tip.current, el, (e.target as Element).closest(".rb-c")); };
    const out = () => label(tip.current, el, null);
    el.addEventListener("pointerover", over);
    el.addEventListener("pointerleave", out);
    el.addEventListener("focusout", out);
    return () => { observer.disconnect(); el.removeEventListener("pointerover", over); el.removeEventListener("pointerleave", out); el.removeEventListener("focusout", out); };
  }, []);
  const narrow = width > 0 && width < 600;
  const min = narrow ? MIN_CELL.narrow : MIN_CELL.wide, gap = narrow ? GAP.narrow : GAP.wide;
  const breaks = 2 * (narrow ? BREAK.narrow : BREAK.wide);
  const max = width > 0 ? Math.max(2, Math.floor((width - breaks + gap) / (min + gap))) : rows.length;
  // One pass per update: the ribbon redraws with every stats sample.
  const { cells, labels } = useMemo(() => {
    const listed = new Map(rows.map((r) => [r.name, r.mem_bytes]));
    const memOf = (row: { name: string }) => map.get(row.name)?.mem_bytes ?? listed.get(row.name) ?? null;
    const memText = (row: { name: string }) => { const m = memOf(row); return m ? bytes(m) : null; };
    const list = ribbonCells(ribbonOrder(rows), memOf, max);
    return { cells: list, labels: list.map((cell) => cellLabel(cell, memText)) };
  }, [rows, map, max]);
  const index = Math.max(0, Math.min(at, cells.length - 1));
  const move = (i: number) => {
    const next = Math.max(0, Math.min(cells.length - 1, i));
    setAt(next);
    label(tip.current, box.current, box.current?.querySelectorAll(".rb-c")[next] ?? null);
  };
  const key = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (step) { e.preventDefault(); move(index + step); }
    else if (e.key === "Home") { e.preventDefault(); move(0); }
    else if (e.key === "End") { e.preventDefault(); move(cells.length - 1); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(cells[index]); }
  };
  const click = (e: MouseEvent) => {
    const el = (e.target as Element).closest<HTMLElement>(".rb-c");
    const i = el ? Number(el.dataset.i) : -1;
    if (i >= 0) { setAt(i); open(cells[i]); }
  };
  const grouped = cells.some((cell) => cell.kind === "group");
  return <div className="rb-wrap">
    <div className="rb" ref={box} role="listbox" tabIndex={0} aria-label="Containers: those that need you, then those running fine, then the stopped. Arrow keys move, Enter opens."
      aria-activedescendant={cells.length ? `${uid}-${index}` : undefined} data-narrow={narrow ? "" : undefined}
      onKeyDown={key} onClick={click} onFocus={() => label(tip.current, box.current, box.current?.querySelectorAll(".rb-c")[index] ?? null)}>
      {cells.map((cell, i) => <span key={cell.key} id={`${uid}-${i}`} role="option" aria-selected={i === index} className="rb-c" data-i={i} data-state={cell.state}
        data-first={i > 0 && sectionOfCell(cell) !== sectionOfCell(cells[i - 1] ?? cell) ? "" : undefined}
        data-label={labels[i]} aria-label={labels[i]} data-name={cell.kind === "one" ? cell.row.name : undefined}
        style={{ flexGrow: cell.weight } as CSSProperties} />)}
      <span className="rb-tip" ref={tip} aria-hidden="true" />
    </div>
    <div className="rb-key" data-testid="ribbon-key">
      <ul>{ribbonKey(rows).map((entry) => <li key={`${entry.section}:${entry.tone ?? ""}`} data-section={entry.section} data-tone={entry.tone}>
        {entry.section === "attention" ? <a href="/app/containers?state=problem">{entry.label}</a> : entry.label}</li>)}</ul>
      <p>{grouped ? "A block is a container, or a group of healthy or stopped ones." : "Each block is a container."} Wider means more memory. Select one for details.</p>
    </div>
  </div>;
}

/** The headline and ribbon, as a board tile. */
export function PulseWidget() {
  const b = useBootstrap();
  const { data, error } = useContainers();
  const system = useSystem();
  const rows = data ? data.groups.flatMap((g) => g.containers) : null;
  const scoped = !!b?.scoped;
  if (scoped && rows && rows.length === 0) return <p className="hw-empty">No containers are shared with this account.</p>;
  const h = headline(rows, { error, docker: data?.docker_error ?? null });
  const uptime = !scoped ? uptimeText(system?.uptime_secs, duration) : null;
  return <div className="pulse hw-pulse" data-testid="pulse" data-tone={h.tone}>
    <div className="pulse-copy">
      <p className="pulse-h" data-testid="headline">{h.parts.map((part) => "text" in part ? <span key={`t:${part.text}`}>{part.text}</span>
        : <CardButton key={`n:${part.name}`} type="button" className="pulse-name" onClick={() => openPeek(part.name)}>{part.title}</CardButton>)}</p>
      {rows && <p className="pulse-sub">{subline(rows, b?.hostname ?? "", uptime)}</p>}
      {data?.docker_error && rows?.length === 0 && <p className="pulse-note">Containers appear here once Hobnail can read the Docker socket.</p>}
    </div>
    {rows && rows.length > 0 ? <Ribbon rows={rows} /> : !rows && !error && <WidgetSkeleton view="pulse" />}
  </div>;
}
