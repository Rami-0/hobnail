// Which feed entries this viewer opened: kept in this browser only, per
// feed, at most CAP entries, never sent to the server. Storage can be
// missing or throw (a private window, blocked site data); the set then
// lives in memory for the page's lifetime and nothing breaks.

const CAP = 200;
const PREFIX = "rh-feed-read:";
const memory = new Map<string, string[]>();

type Store = Pick<Storage, "getItem" | "setItem">;

function store(): Store | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/** A short, stable key for a feed or an entry (FNV-1a, base 36). */
export function key(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36);
}

function load(feed: string, storage: Store | null): string[] {
  const kept = memory.get(feed);
  if (kept) return kept;
  let list: string[] = [];
  try {
    const raw = storage?.getItem(PREFIX + feed);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) list = parsed.filter((v): v is string => typeof v === "string").slice(-CAP);
  } catch { /* unreadable: start empty */ }
  memory.set(feed, list);
  return list;
}

/** The entries of `feed` read so far. */
export function readSet(feed: string, storage: Store | null = store()): Set<string> {
  return new Set(load(feed, storage));
}

/** Mark one entry read; the oldest fall off past CAP. Returns the new set. */
export function markRead(feed: string, entry: string, storage: Store | null = store()): Set<string> {
  const list = load(feed, storage).filter((e) => e !== entry);
  list.push(entry);
  const next = list.slice(-CAP);
  memory.set(feed, next);
  try { storage?.setItem(PREFIX + feed, JSON.stringify(next)); } catch { /* memory only */ }
  return new Set(next);
}

/** Forget the in-memory copies (tests). */
export function resetRead() { memory.clear(); }
