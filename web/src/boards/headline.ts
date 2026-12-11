// The Home board's headline and container ribbon (docs/design/redesign
// sketch.html, `pulse()`), as pure functions of the container list.
//
// THE PLACE TO CHANGE THE TONE: `headline()` below holds every sentence the
// Home board says about its containers. Change the words there; the tests in
// headline.test.ts say which situations exist (loading, Docker unreachable,
// no containers, all fine, one, two, many problems).

import { isProblem } from "../live/problems.ts";

/** What the headline and ribbon read from a container row. */
export interface PulseRow {
  name: string;
  title: string;
  stack: string;
  state: string;
  attention: { severity: "bad" | "warn"; reason: string } | null;
}

/** A run of words, or a container's name (drawn as a button that opens its peek). */
export type Part = { text: string } | { name: string; title: string };

export interface Headline {
  parts: Part[];
  /** The colour of the moment: a problem, a warning, all fine, nothing known. */
  tone: "ok" | "warn" | "bad" | "off";
}

const words = (text: string): Part => ({ text });
const who = (row: PulseRow): Part => ({ name: row.name, title: row.title });

/** Containers that need someone: problems first, then warnings, by name. */
export function problems(rows: readonly PulseRow[]): PulseRow[] {
  return rows.filter(isProblem)
    .toSorted((a, b) => (a.attention?.severity === "bad" ? 0 : 1) - (b.attention?.severity === "bad" ? 0 : 1) || a.title.localeCompare(b.title));
}

/**
 * The headline over the Home board. A stopped container that stopped cleanly
 * is not a problem (it has no `attention`). At most two names; the rest are
 * counted ("and 3 others").
 */
export function headline(rows: readonly PulseRow[] | null, state: { error?: string | null; docker?: string | null } = {}): Headline {
  // Docker never answered (nothing known): a setup step, said calmly. It
  // answered before and stopped: a problem.
  if (state.docker) return rows?.length
    ? { parts: [words("Hobnail lost its connection to Docker.")], tone: "bad" }
    : { parts: [words("Docker isn’t connected.")], tone: "off" };
  if (!rows) return { parts: [words(state.error ? "Containers could not be read." : "Checking your containers…")], tone: "off" };
  if (!rows.length) return { parts: [words("No containers yet.")], tone: "off" };
  const bad = problems(rows);
  if (!bad.length) {
    const all = rows.every((row) => row.state === "running");
    return { parts: [words(all ? "Everything is running." : "Everything is fine.")], tone: "ok" };
  }
  const [a, b] = bad;
  const parts: Part[] = [];
  if (a) parts.push(who(a));
  if (bad.length === 1) parts.push(words(" needs you."));
  else if (bad.length === 2 && b) parts.push(words(" and "), who(b), words(" need you."));
  else if (b) {
    const rest = bad.length - 2;
    parts.push(words(", "), who(b), words(` and ${rest} ${rest === 1 ? "other" : "others"} need you.`));
  }
  if (rows.length > bad.length) parts.push(words(" Everything else is fine."));
  return { parts, tone: bad.some((row) => row.attention?.severity === "bad") ? "bad" : "warn" };
}

/** How long the host has been up, or null when it is not known (no /proc
 * from the host reads as zero seconds): never "up 0s". */
export function uptimeText(seconds: number | null | undefined, format: (seconds: number) => string): string | null {
  return seconds && seconds > 0 ? format(seconds) : null;
}

/** "10 of 13 containers running on homelab, up 35 days". */
export function subline(rows: readonly PulseRow[] | null, host: string, uptime: string | null): string {
  if (!rows?.length) return uptime ? `${host}, up ${uptime}` : host;
  const running = rows.filter((row) => row.state === "running").length;
  const noun = rows.length === 1 ? "container" : "containers";
  return `${running} of ${rows.length} ${noun} running${host ? ` on ${host}` : ""}${uptime ? `, up ${uptime}` : ""}`;
}

export type CellState = "ok" | "warn" | "bad" | "off";

export const cellState = (row: PulseRow): CellState => row.attention?.severity ?? (row.state === "running" ? "ok" : "off");

/** The ribbon reads left to right in three groups. */
export type Section = "attention" | "ok" | "off";
const SECTIONS: readonly Section[] = ["attention", "ok", "off"];

export const sectionOf = (row: PulseRow): Section => isProblem(row) ? "attention" : row.state === "running" ? "ok" : "off";

/** The ribbon's order: who needs you, then who runs fine, then the stopped;
 * the list's order within each. */
export function ribbonOrder<T extends PulseRow>(rows: readonly T[]): T[] {
  return rows.toSorted((a, b) => SECTIONS.indexOf(sectionOf(a)) - SECTIONS.indexOf(sectionOf(b)));
}

export interface KeyEntry {
  section: Section;
  label: string;
  /** For "need you": red when any of them is a problem, not only a warning. */
  tone?: "warn" | "bad";
}

/** The key under the ribbon: how many are in each group it shows. */
export function ribbonKey(rows: readonly PulseRow[]): KeyEntry[] {
  const count = (section: Section) => rows.filter((row) => sectionOf(row) === section).length;
  const attention = count("attention"), ok = count("ok"), off = count("off");
  const out: KeyEntry[] = [];
  const bad = rows.filter((row) => sectionOf(row) === "attention" && row.attention?.severity === "bad").length;
  const warn = attention - bad;
  if (bad) out.push({ section: "attention", label: `${bad} ${bad === 1 ? "needs" : "need"} you`, tone: "bad" });
  if (warn) out.push({ section: "attention", label: `${warn} ${warn === 1 ? "warning" : "warnings"}`, tone: "warn" });
  if (ok) out.push({ section: "ok", label: `${ok} running fine` });
  if (off) out.push({ section: "off", label: `${off} stopped` });
  return out;
}

/** One ribbon cell: a container, or (when there are too many to draw one
 * each) the healthy or cleanly stopped containers of a stack, or of all. */
export type Cell =
  | { key: string; kind: "one"; row: PulseRow; state: CellState; weight: number }
  | { key: string; kind: "group"; stack: string | null; title: string; state: "ok" | "off"; count: number; weight: number };

const MIB = 1024 * 1024;

/** A cell's width share: by memory, softened (a square root) so one large
 * container does not crowd the rest out, and in whole steps so a few
 * changed megabytes do not move the ribbon. */
export function weight(mem: number | null | undefined): number {
  return Math.max(4, Math.round(Math.sqrt(Math.max(0, mem ?? 0) / MIB)));
}

/**
 * The ribbon's cells, in the list's order, at most `max` when that can be
 * done without hiding a problem: every container that needs someone keeps
 * its own cell; healthy and cleanly stopped ones merge by stack, then (if
 * that is still too many) into one cell each.
 */
export function ribbonCells(rows: readonly PulseRow[], mem: (row: PulseRow) => number | null, max: number): Cell[] {
  const one = (row: PulseRow): Cell => ({ key: `c:${row.name}`, kind: "one", row, state: cellState(row), weight: weight(mem(row)) });
  if (rows.length <= max) return rows.map(one);
  const group = (by: (row: PulseRow) => string | null): Cell[] => {
    const out: Cell[] = [];
    const at = new Map<string, Cell & { kind: "group" }>();
    for (const row of rows) {
      const state = cellState(row);
      if (state === "bad" || state === "warn") { out.push(one(row)); continue; }
      const stack = by(row);
      const key = `g:${stack ?? "*"}:${state}`;
      let cell = at.get(key);
      if (!cell) {
        cell = { key, kind: "group", stack, title: stack ?? "", state, count: 0, weight: 0 };
        at.set(key, cell);
        out.push(cell);
      }
      cell.count++;
      cell.weight += weight(mem(row));
    }
    return out;
  };
  const byStack = group((row) => row.stack);
  return byStack.length <= max ? byStack : group(() => null);
}

/** The words a cell says to a screen reader and in its hover label. */
export function cellLabel(cell: Cell, memText: (row: PulseRow) => string | null): string {
  if (cell.kind === "one") {
    const why = cell.row.attention?.reason;
    const mem = memText(cell.row);
    return [cell.row.title, why ?? (cell.state === "ok" ? "running" : "stopped"), mem].filter(Boolean).join(", ");
  }
  const what = cell.state === "ok" ? "running" : "stopped";
  const n = `${cell.count} ${cell.count === 1 ? "container" : "containers"} ${what}`;
  return cell.stack === null ? `${n}, all fine` : `${cell.title}: ${n}`;
}
