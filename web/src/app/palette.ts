import { restartCommand } from "../routes/container/commands.ts";
import { DISK_HREF } from "../routes/host/disk.ts";
import { boardHref } from "./paths.ts";

export type PaletteKind = "Page" | "Settings" | "Board" | "Bookmark" | "Container" | "Action" | "Logs" | "Open" | "Search";

export interface PaletteItem {
  kind: PaletteKind;
  name: string;
  detail?: string;
  keywords?: string;
  href?: string;
  run?: () => void;
  children?: PaletteItem[];
}

const ORDER: Partial<Record<PaletteKind, number>> = { Page: 0, Board: 1, Bookmark: 2, Action: 3, Container: 4 };

export function score(item: PaletteItem, query: string): number {
  const name = item.name.toLowerCase();
  if (name === query) return 100;
  if (name.startsWith(query)) return 50;
  const i = name.indexOf(query);
  if (i > 0 && /[\s\-_./:]/.test(name.charAt(i - 1))) return 30;
  if (i >= 0) return 20;
  return `${item.keywords ?? ""} ${item.detail ?? ""}`.toLowerCase().includes(query) ? 8 : 0;
}

export function rankPalette(base: PaletteItem[], text: string): PaletteItem[] {
  const q = text.trim().toLowerCase();
  if (!q) return base.filter((item) => ORDER[item.kind] !== undefined)
    .toSorted((a, b) => (ORDER[a.kind] ?? 0) - (ORDER[b.kind] ?? 0)).slice(0, 60);
  const rank = (items: PaletteItem[], min: number) => items.map((item) => ({ item, points: score(item, q) }))
    .filter(({ points }) => points >= min).toSorted((a, b) => b.points - a.points).map(({ item }) => item);
  const seen = new Set<string>();
  return [
    ...rank(base, 1).flatMap((item) => [item].concat(item.children ?? [])),
    ...rank(base.flatMap((item) => item.children ?? []), 20),
  ].filter((item) => {
    const id = JSON.stringify([item.kind, item.name, item.href, item.detail]);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  }).slice(0, 59);
}

export function paletteIndex(key: string, current: number, count: number): number | undefined {
  if (!count) return undefined;
  switch (key) {
    case "ArrowDown": return (current + 1) % count;
    case "ArrowUp": return current <= 0 ? count - 1 : current - 1;
    case "Home": return 0;
    case "End": return count - 1;
    case "PageDown": return Math.min(count - 1, current + 8);
    case "PageUp": return Math.max(0, current - 8);
  }
}

/** The palette's add actions. Each opens the one place that does it: the
 * board's Add picker (on `board`, the current board or Home), Settings ›
 * Boards' create dialog, the Alerts page's dialogs. */
export function addActions(board: string | null): { name: string; href: string }[] {
  return [
    ...(board ? [{ name: "Add widget", href: `${board}?add=widget` }, { name: "Add link", href: `${board}?add=link` }] : []),
    { name: "New board", href: "/app/settings/boards?add=board" },
    { name: "Add channel", href: "/app/alerts?add=channel" },
    { name: "Add alert rule", href: "/app/alerts?add=rule" },
  ];
}

/** "Docker disk": the Host page's "What can I reclaim?" section. Not for
 * scoped accounts (no Host page). */
export function dockerDiskItem(scoped: boolean): PaletteItem[] {
  return scoped ? [] : [{ kind: "Page", name: "Docker disk", detail: "What can I reclaim?", keywords: "reclaim prune space images volumes build cache df", href: DISK_HREF }];
}

/** A container's "Copy restart command" child: copies `docker restart <name>`
 * (Hobnail never runs it). Null when the name cannot be quoted for a shell. */
export function copyRestartItem(name: string, title: string, copy: (text: string) => void): PaletteItem | null {
  const text = restartCommand(name);
  return text ? { kind: "Action", name: `Copy restart command: ${title}`, detail: text, keywords: "docker restart shell", run: () => copy(text) } : null;
}

/** The board cycle the palette offers, in seconds. */
export const WALL_CYCLE = 60;

/** Wall mode's two palette actions, on `board` (the current board, else
 * Home): this board full screen, and (with more than one board) the boards
 * in turn every minute. In wall mode, the way out instead. */
export function wallActions(board: string | null, boards: number, inWall: boolean): PaletteItem[] {
  if (!board) return [];
  const keywords = "wall tv kiosk full screen display";
  if (inWall) return [{ kind: "Action", name: "Exit wall mode", keywords, href: boardHref(board) }];
  return [
    { kind: "Action", name: "Wall mode", detail: "This board, full screen", keywords, href: boardHref(board, { cycle: null }) },
    ...(boards > 1 ? [{ kind: "Action" as const, name: "Wall mode, cycling boards", detail: "Next board every minute", keywords: `${keywords} rotate cycle`, href: boardHref(board, { cycle: WALL_CYCLE }) }] : []),
  ];
}
