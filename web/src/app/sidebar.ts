// Pure parts of the sidebar (Sidebar.tsx): the containers strip, the usage
// rings and the way back out of Settings. Tested in sidebar.test.ts.
import type { ContainersView } from "../api/gen/ContainersView.ts";

export interface StripCounts {
  ok: number;
  warn: number;
  bad: number;
  off: number;
}

/**
 * The containers strip: how many containers are in each state. One
 * aggregate (four segments at most), so 150 containers draw four nodes,
 * not 150.
 */
export function stripCounts(view: ContainersView | null): StripCounts {
  const c: StripCounts = { ok: 0, warn: 0, bad: 0, off: 0 };
  for (const g of view?.groups ?? []) for (const r of g.containers) c[r.dot]++;
  return c;
}

/**
 * "12 running, 1 unhealthy, 2 stopped" for the strip's label. The strip
 * counts status dots, not problems (live/problems.ts): a container stopped
 * with an error is a problem but draws a grey dot, so the label names the
 * states and never says "problem".
 */
export function stripLabel(c: StripCounts): string {
  const parts = [`${c.ok} running`];
  if (c.warn) parts.push(`${c.warn} starting, paused or restarting`);
  if (c.bad) parts.push(`${c.bad} unhealthy`);
  if (c.off) parts.push(`${c.off} stopped`);
  return parts.join(", ");
}

/** A ring's dash: its circumference and how much of it stays empty for `pct`. */
export function ringDash(r: number, pct: number | null): { length: number; offset: number } {
  const length = 2 * Math.PI * r;
  const p = pct === null || !Number.isFinite(pct) ? 0 : Math.min(100, Math.max(0, pct));
  return { length: Math.round(length * 100) / 100, offset: Math.round(length * (1 - p / 100) * 100) / 100 };
}

/** Settings opens from somewhere: its back row returns there (a page outside Settings), else Home. */
export function backTarget(last: string | null, home: string): string {
  if (!last) return home;
  const path = last.split(/[?#]/)[0] ?? "";
  return path === "/app/settings" || path.startsWith("/app/settings/") ? home : last;
}

/** Hobnail's own memory as shown in the sidebar foot: the bytes on screen and when they were taken. */
export interface Footprint {
  bytes: number;
  at: number;
}

/** The foot's figure moves only for a change of at least 0.1 MiB, or once a minute. */
export const FOOTPRINT_STEP = 0.1 * 1024 * 1024;
export const FOOTPRINT_HOLD_MS = 60_000;

/**
 * The footprint to show after a new reading: the held one while the
 * reading is within 0.1 MiB of it and less than a minute has passed (so
 * the foot stays still), else the new reading. Null hides it (no reading).
 */
export function holdFootprint(held: Footprint | null, next: number | null | undefined, now: number): Footprint | null {
  if (next === null || next === undefined || !Number.isFinite(next) || next <= 0) return null;
  if (held && Math.abs(next - held.bytes) < FOOTPRINT_STEP && now - held.at < FOOTPRINT_HOLD_MS) return held;
  return { bytes: next, at: now };
}

/** Settings › General: "4.1 MiB (1.8 MiB private)", or null without a reading. */
export function footprintDetail(rss: number | null | undefined, anon: number | null | undefined, fmt: (n: number) => string): string | null {
  if (rss === null || rss === undefined || !(rss > 0)) return null;
  return anon !== null && anon !== undefined && anon > 0 ? `${fmt(rss)} (${fmt(anon)} private)` : fmt(rss);
}
