// Which chart layers are switched off ("avg", "max", "cmp"), for every chart
// on every page, remembered per browser. No Recharts here: a page's own
// toolbar (the container page's range bar) reads and switches the layers
// while the charts themselves stay in their lazy chunk.
import { useSyncExternalStore } from "react";

export type Layer = "avg" | "max" | "cmp";

const OFF_KEY = "hb.chartOff";
const LAYERS = new Set(["avg", "max", "cmp"]);
const NONE: readonly string[] = [];

function read(): readonly string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(OFF_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === "string" && LAYERS.has(s)) : NONE;
  } catch {
    return NONE;
  }
}

let off: readonly string[] | null = null;
const listeners = new Set<() => void>();

function current(): readonly string[] {
  off ??= read();
  return off;
}

function emit(): void {
  for (const l of listeners) l();
}

function subscribe(fn: () => void): () => void {
  if (!listeners.size && typeof window !== "undefined") window.addEventListener("storage", onStorage);
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
    if (!listeners.size && typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

// Another tab changed the layers.
function onStorage(e: StorageEvent): void {
  if (e.key !== OFF_KEY) return;
  off = read();
  emit();
}

/** Switch one layer on or off everywhere. */
export function toggleLayer(l: Layer): void {
  const was = current();
  const next = was.includes(l) ? was.filter((x) => x !== l) : [...was, l];
  off = next;
  try {
    localStorage.setItem(OFF_KEY, JSON.stringify(next));
  } catch {
    /* not remembered */
  }
  emit();
}

/** The layers switched off now. */
export function useLayersOff(): readonly string[] {
  return useSyncExternalStore(subscribe, current, () => NONE);
}
