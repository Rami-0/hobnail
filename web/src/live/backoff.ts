// Reconnect waits for the live stream: a stream the
// browser gave up on (a proxy's 502 while Hobnail restarts, a refused
// request) is opened again after 5 s, then twice as long each time up to a
// minute; one that opens resets the wait.

export const FIRST_RETRY_MS = 5000;
export const MAX_RETRY_MS = 60000;

/** The wait after `ms` failed to bring the stream back. */
export function nextRetryMs(ms: number): number {
  if (!Number.isFinite(ms) || ms < FIRST_RETRY_MS) return FIRST_RETRY_MS * 2;
  return Math.min(MAX_RETRY_MS, ms * 2);
}

/** Time a tab may stay hidden before its stream is closed (plan 4.2). */
export const HIDDEN_CLOSE_MS = 10000;

/**
 * The refetch after the stream opens again: at once, then no sooner than
 * this after the last one; each reopen within twice that wait doubles it
 * (a flapping stream), up to RESYNC_MAX_MS; a quiet spell resets it.
 */
export const RESYNC_MIN_MS = 2000;
export const RESYNC_MAX_MS = 30000;

/** A first fetch (bootstrap, containers) that got no answer is tried again after 1 s, doubling to 30 s. */
export const FIRST_FETCH_RETRY_MS = 1000;
export const FIRST_FETCH_MAX_MS = 30000;

/** The "live updates stopped" pill waits this long, so quick reconnects show nothing (ROB-13). */
export const STALE_PILL_MS = 4000;
