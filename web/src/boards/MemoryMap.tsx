import { ScrollTextIcon } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { containerHref, logsHref } from "../app/paths.ts";
import { bytes } from "../format/index.ts";
import { openPeek } from "./peek.ts";
import { steady, treemap, type Steady } from "./treemap.ts";

export type MemoryRow = { name: string; title: string; stack: string; mem: number };

const at = (n: number, of: number) => n / of * 100 + "%";

/** Tiles below this can't hold a name over a size, so they fold into "others". */
const MIN: [number, number] = [72, 40];

/** A plain click opens the container's peek; a modified one follows the link. */
const peek = (name: string) => (e: MouseEvent) => {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  openPeek(name);
};

/**
 * Memory by container as a treemap that fills its box, whatever the tile
 * size. Blocks glide to their new places when the ranking or the shares
 * really change (CSS, board.css .mm-t); a few megabytes of drift between
 * samples keep the layout still (treemap.ts `steady`).
 */
export function MemoryMap({ rows }: { rows: MemoryRow[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [[W, H], setSize] = useState([0, 0]);
  const [held, setHeld] = useState<Steady | null>(null);
  // ResizeObserver reports once on observe, then on every size change.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const w = Math.round(entry.contentRect.width), h = Math.round(entry.contentRect.height);
      setSize((size) => size[0] === w && size[1] === h ? size : [w, h]);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const total = rows.reduce((n, r) => n + r.mem, 0);
  const layout = steady(held, rows.map((r) => r.name), rows.map((r) => r.mem));
  if (layout !== held) setHeld(layout);
  const order = layout.names.map((name) => rows.find((r) => r.name === name)).filter((r): r is MemoryRow => !!r);
  const map = W > 0 && H > 0 ? treemap(layout.weights, W, H, MIN) : null;
  const others = map ? order.slice(map.shown) : [];
  const rest = others.reduce((n, r) => n + r.mem, 0);
  const top = order[0]?.mem ?? 1;
  return <div className="hw-mem">
    <p className="mm-sum"><b>{bytes(total)}</b> in {rows.length} running {rows.length === 1 ? "container" : "containers"}
      {map && !map.others && others.length > 0 && <> · <a href="/app/containers?sort=mem">{others.length} more</a> hold {bytes(rest)}</>}</p>
    <div className="mm" ref={ref}>
      {map?.boxes.map(([x, y, w, h], i) => {
        const row = i < map.shown ? order[i] : null;
        const mem = row ? row.mem : rest;
        const label = row ? row.title : `+${others.length} others`;
        const share = total ? Math.round(mem / total * 100) : 0;
        const roomy = h >= 84 && w >= 120;
        // Stronger for the larger blocks (the sketch's memory map).
        const tint = `${Math.round(18 + 44 * Math.sqrt(Math.min(1, mem / top)))}%`;
        return <div key={row?.name ?? "others"} className="mm-t" style={{ "--a": tint, left: at(x, W), top: at(y, H), width: at(w, W), height: at(h, H) } as CSSProperties}>
          <a className="mm-a" href={row ? containerHref(row.name) : "/app/containers?sort=mem"} title={`${label}, ${bytes(mem)}`} onClick={row ? peek(row.name) : undefined}>
            <span className="mm-n">{label}</span>
            <span className="num">{bytes(mem)}{roomy && ` · ${share}%`}</span>
          </a>
          {row && roomy && <a className="mm-l" href={logsHref(row.name, null)} aria-label={"Logs of " + label}><ScrollTextIcon size={15} aria-hidden="true" /></a>}
        </div>;
      })}
    </div>
  </div>;
}
