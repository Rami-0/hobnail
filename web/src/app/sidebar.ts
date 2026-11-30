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

/** "12 running, 1 needs attention, 2 stopped" for the strip's label. */
export function stripLabel(c: StripCounts): string {
  const parts = [`${c.ok} running`];
  if (c.warn) parts.push(`${c.warn} starting or restarting`);
  if (c.bad) parts.push(`${c.bad} with a problem`);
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
