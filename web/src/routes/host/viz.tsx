// The Host page's small marks: a ring gauge, a segmented bar with its
// legend, a stat tile that opens a detail sheet, and a short live trail per
// key for sparklines of things the vitals rings do not keep (each disk,
// each interface). Plain SVG, no motion beyond the shared glide.
import { ChevronRightIcon } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";
import { CardButton } from "../../ui/CardButton.tsx";
import { Sparkline } from "../../ui/Sparkline.tsx";

/** A ring gauge: `value` of `max`, the tone colouring the arc. */
export function Ring({ value, max = 100, label, tone, color = "--ch-cpu", children, size = "md" }: {
  value: number | null; max?: number; label: string; tone?: "" | "good" | "warn" | "bad"; color?: string; children?: ReactNode; size?: "sm" | "md" | "lg";
}) {
  const share = value === null || max <= 0 ? 0 : Math.max(0, Math.min(1, value / max));
  const c = 2 * Math.PI * 15.5;
  const stroke = tone === "bad" ? "var(--bad)" : tone === "warn" ? "var(--warn)" : tone === "good" ? "var(--success)" : `var(${color})`;
  return <span className={`hx-ring ${size}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value ?? undefined}
    aria-valuetext={value === null ? "unknown" : `${Math.round(share * 100)}%`}>
    <svg viewBox="0 0 36 36" aria-hidden="true" focusable="false">
      <circle className="track" cx="18" cy="18" r="15.5" />
      {value !== null && <circle className="arc" cx="18" cy="18" r="15.5" style={{ stroke, strokeDasharray: `${share * c} ${c}` } as CSSProperties} />}
    </svg>
    {children && <span className="hx-ring-in">{children}</span>}
  </span>;
}

export interface Part { key: string; label: string; value: number; color: string; text?: string }

/** A used-of-total bar split into parts (2 px gaps), with a legend that
 * names each part and its figure, so colour is never the only key. */
export function Stack({ parts, total, label, legend = true }: { parts: Part[]; total: number; label: string; legend?: boolean }) {
  const shown = parts.filter((p) => p.value > 0);
  return <div className="hx-stack">
    <div className="hx-stack-bar" role="img" aria-label={`${label}: ${parts.map((p) => `${p.label} ${p.text ?? p.value}`).join(", ")}`}>
      {shown.map((p) => <i key={p.key} title={`${p.label}: ${p.text ?? p.value}`} style={{ width: `${total > 0 ? Math.min(100, (p.value / total) * 100) : 0}%`, background: `var(${p.color})` }} />)}
      <span className="rest" />
    </div>
    {legend && <ul className="hx-legend">{parts.map((p) => <li key={p.key}>
      <i style={{ background: `var(${p.color})` }} aria-hidden="true" />{p.label}<b>{p.text ?? p.value}</b>
    </li>)}</ul>}
  </div>;
}

/** A stat tile: what, the figure, a line under it, a sparkline, and the
 * sheet it opens. The whole tile is the button; it does not react to hover
 * (cards never do), the chevron says it opens. */
export function Tile({ label, value, sub, trail, max, color, tone, onOpen, testId, aside }: {
  label: string; value: ReactNode; sub?: ReactNode; trail?: readonly (number | null)[]; max?: number; color?: string;
  tone?: "" | "warn" | "bad"; onOpen?: () => void; testId?: string; aside?: ReactNode;
}) {
  const body = <>
    <span className="hx-tile-h"><span className="label">{label}</span>{onOpen && <ChevronRightIcon className="hx-tile-go" aria-hidden="true" />}</span>
    <span className="hx-tile-v">
      <b className={tone ? `tone-${tone}` : undefined}>{value}</b>
      {aside}
    </span>
    {sub !== undefined && <small>{sub}</small>}
    {trail && trail.length > 1 && <Sparkline className="hx-tile-spark" values={trail} max={max} label="" color={color} />}
  </>;
  return onOpen
    ? <CardButton className="hx-tile" onClick={onOpen} data-testid={testId} aria-haspopup="dialog">{body}</CardButton>
    : <div className="hx-tile" data-testid={testId}>{body}</div>;
}

const TRAIL = 40;

/**
 * The last few live values per key, newest last, for sparklines of things
 * the vitals rings do not keep. Grows only when `at` (the sample's time)
 * moves on, so a re-render does not add a point.
 */
export function useTrails(at: number | undefined, values: Record<string, number | null>): Record<string, (number | null)[]> {
  const [state, setState] = useState<{ at: number | undefined; trails: Record<string, (number | null)[]> }>({ at: undefined, trails: {} });
  if (at !== undefined && at !== state.at) {
    const next: Record<string, (number | null)[]> = {};
    for (const [k, v] of Object.entries(values)) next[k] = [...(state.trails[k] ?? []), v].slice(-TRAIL);
    setState({ at, trails: next });
    return next;
  }
  return state.trails;
}
