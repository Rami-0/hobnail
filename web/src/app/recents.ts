// The palette's recent picks: kept in this browser only, newest first, at
// most CAP, never sent to the server. Storage can be missing or throw (a
// private window, blocked site data); the list then lives in memory for the
// page's lifetime and nothing breaks. An id names an item, not what it does,
// so a stored id the current account is no longer offered is simply not
// shown (see `recentItems` in palette.ts).

export const CAP = 20;
export const KEY = "rh-palette-recent";

export type Store = Pick<Storage, "getItem" | "setItem">;

let memory: string[] | null = null;

export function store(): Store | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

function clean(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const v of value) {
    if (out.length === CAP) break;
    if (typeof v === "string" && v.length > 0 && v.length <= 2048 && !out.includes(v)) out.push(v);
  }
  return out;
}

/** The ids picked most recently, newest first. */
export function readRecents(storage: Store | null = store()): string[] {
  if (memory) return memory;
  let list: string[] = [];
  try {
    const raw = storage?.getItem(KEY);
    list = clean(raw ? JSON.parse(raw) : []);
  } catch { /* unreadable: start empty */ }
  memory = list;
  return list;
}

/** Puts `id` first (once), keeps CAP, and stores the list where it can. */
export function remember(id: string, storage: Store | null = store()): string[] {
  const list = clean([id, ...readRecents(storage)]);
  memory = list;
  try { storage?.setItem(KEY, JSON.stringify(list)); } catch { /* full or blocked: memory only */ }
  return list;
}

/** Forgets the in-memory copy (tests). */
export function resetRecents(): void {
  memory = null;
}
