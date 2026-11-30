// Which live marks glide on this render (stepGlide in svg.ts): one decision
// per key, carried from the previous render as state (set during render
// only when a value moved, so it settles at once).
import { useState } from "react";

import { stepGlide, type StepGlide } from "./svg.ts";

export function useGlides(values: Record<string, number | null>, step = 5): Record<string, boolean> {
  const [last, setLast] = useState<ReadonlyMap<string, StepGlide>>(() => new Map());
  const keys = Object.keys(values);
  let changed = keys.length !== last.size;
  const next = new Map<string, StepGlide>();
  const out: Record<string, boolean> = {};
  for (const k of keys) {
    const before = last.get(k);
    const s = stepGlide(before, values[k] ?? null, step);
    if (s !== before) changed = true;
    next.set(k, s);
    out[k] = s.glide;
  }
  if (changed) setLast(next);
  return out;
}
