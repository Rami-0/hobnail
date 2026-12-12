// A code chunk that did not load: the server was down, or it runs a newer
// build whose hashed files replaced the ones this page knows (src/http/assets.rs
// serves only the embedded build). A fresh document loads the right ones, so
// the page reloads, once: a second miss within RELOAD_GUARD_MS shows the
// error with its Reload button instead of looping. Pure but for the storage,
// clock and reload it is handed (chunk.test.ts).

/** Messages of a failed `import()` in Chromium, WebKit and Firefox, and Vite's preload. */
const CHUNK_MESSAGES = ["dynamically imported module", "Importing a module script failed", "Unable to preload CSS"];

export function isChunkError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  return e.name === "ChunkLoadError" || CHUNK_MESSAGES.some((m) => e.message.includes(m));
}

export const RELOAD_KEY = "rh-chunk-reload";
export const RELOAD_GUARD_MS = 60000;

type Store = Pick<Storage, "getItem" | "setItem">;

/** Reload unless this tab did so for a missing chunk within RELOAD_GUARD_MS; true when it reloads. */
export function reloadOnce(store: Store | null, now: number, reload: () => void): boolean {
  let last = NaN;
  try {
    const stamp = store?.getItem(RELOAD_KEY) ?? null;
    if (stamp !== null) last = Number(stamp);
  } catch {
    // No storage: no guard either, so do not reload on our own.
    return false;
  }
  if (!store || (Number.isFinite(last) && now - last >= 0 && now - last < RELOAD_GUARD_MS)) return false;
  try {
    store.setItem(RELOAD_KEY, String(now));
  } catch {
    return false;
  }
  reload();
  return true;
}
