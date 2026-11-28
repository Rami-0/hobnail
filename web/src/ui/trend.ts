// The data signature of boards (docs/features/boards.md, "One look for
// data"): a value over time is a Trend, a sparkline with a soft area and a
// dot on "now"; a share of a fixed total is a Meter (Sparkline.tsx); N of M
// things is Pips, one segment per thing coloured by its state. Plain
// createElement so the structured renderer (a .ts module) shares them.
import { createElement as h, type CSSProperties } from "react";
import { sparkPaths } from "./svg.ts";

export interface TrendProps {
  values: readonly (number | null)[];
  /** Top of the scale (100 for a percentage); default: the highest value. */
  max?: number;
  /** Bottom of the scale; default 0 (or the lowest value below it). */
  min?: number;
  /** What it shows, for screen readers; "" hides it (the value is said in words beside it). */
  label: string;
  /** A series colour token, e.g. "--ch-cpu" (default: the tile's accent). */
  color?: string;
  className?: string;
  /** The index of "now" when it is not the newest point (a forecast starts now). */
  now?: number;
}

/** A sparkline stretched to its box, its newest point marked. Nothing for fewer than two numbers. */
export function Trend({ values, max, min, label, color, className, now }: TrendProps) {
  const p = sparkPaths(values, max, 100, 24, min);
  if (!p) return null;
  const dot = now === undefined ? p.end : p.at(now);
  return h("span", { className: ["trend", className].filter(Boolean).join(" "), style: color ? { "--s": `var(${color})` } as CSSProperties : undefined },
    h("svg", { className: "spark", viewBox: "0 0 100 24", preserveAspectRatio: "none", focusable: "false",
      role: label ? "img" : undefined, "aria-label": label || undefined, "aria-hidden": label ? undefined : true },
    h("path", { className: "area", d: p.area }), h("path", { className: "line", d: p.line })),
    h("i", { className: "trend-now", style: { left: `${dot.x}%`, top: `${dot.y}%` }, "aria-hidden": true }));
}

export type PipState = "ok" | "warn" | "bad" | "off";

/** One segment per member, coloured by its state; `label` says the count in words. */
export function Pips({ states, label, className }: { states: readonly PipState[]; label: string; className?: string }) {
  return h("span", { className: ["pips", className].filter(Boolean).join(" "), role: "img", "aria-label": label },
    states.map((state, key) => h("i", { key, className: state })));
}
