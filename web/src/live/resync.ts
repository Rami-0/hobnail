// Timing for the refetches that repair what the stream only patches. Pure:
// the timers and clock are injected, so resync.test.ts runs them.
//
// - `Resync`: after the stream opens again (a drop, a restart, a tab that
//   comes back), the stores are read again once. Reopens close together are
//   coalesced into one pending refetch, and a stream that keeps flapping
//   backs off (RESYNC_MIN_MS doubling to RESYNC_MAX_MS) instead of
//   refetching on every open.
// - `retryUntil`: a first fetch that got no answer (a 502 while the server
//   restarts) is tried again with back-off until it is settled.
import { FIRST_FETCH_MAX_MS, FIRST_FETCH_RETRY_MS, RESYNC_MAX_MS, RESYNC_MIN_MS } from "./backoff.ts";

export interface TimerDeps {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
  /** Milliseconds (Date.now). */
  now: () => number;
}

export class Resync {
  private deps: TimerDeps;
  private run: () => void;
  private last = -Infinity;
  private gap = RESYNC_MIN_MS;
  private timer: unknown = null;

  constructor(deps: TimerDeps, run: () => void) {
    this.deps = deps;
    this.run = run;
  }

  /** Ask for a refetch: now, or once when the wait since the last one is over. */
  request(): void {
    if (this.timer !== null) return;
    const now = this.deps.now();
    this.gap = now - this.last < this.gap * 2 ? Math.min(RESYNC_MAX_MS, this.gap * 2) : RESYNC_MIN_MS;
    const wait = this.last + this.gap - now;
    if (wait <= 0) {
      this.fire();
      return;
    }
    this.timer = this.deps.setTimeout(() => {
      this.timer = null;
      this.fire();
    }, wait);
  }

  /** A refetch is waiting (tests). */
  pending(): boolean {
    return this.timer !== null;
  }

  private fire(): void {
    this.last = this.deps.now();
    this.run();
  }
}

/**
 * Run `load` until it resolves true (settled: an answer, or one that trying
 * again will not change), waiting FIRST_FETCH_RETRY_MS, doubling to
 * FIRST_FETCH_MAX_MS, between tries.
 */
export function retryUntil(load: () => Promise<boolean>, deps: Pick<TimerDeps, "setTimeout">, wait = FIRST_FETCH_RETRY_MS): void {
  void load().then((settled) => {
    if (settled) return;
    deps.setTimeout(() => retryUntil(load, deps, Math.min(FIRST_FETCH_MAX_MS, wait * 2)), wait);
  });
}
