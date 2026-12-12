import { restartCommand } from "../routes/container/commands.ts";
import { DISK_HREF } from "../routes/host/disk.ts";
import { availableTabs, settingsTabs } from "./settings-tabs.ts";
import type { Role } from "../api/gen/Role.ts";
import { boardHref, logsHref } from "./paths.ts";

export type PaletteKind = "Page" | "Settings" | "Board" | "Bookmark" | "Container" | "Action" | "Logs" | "Open" | "Search";

export interface PaletteItem {
  kind: PaletteKind;
  name: string;
  detail?: string;
  keywords?: string;
  href?: string;
  run?: () => void;
  children?: PaletteItem[];
  /** What a recent pick is remembered by when `href` does not tell items
   * apart (an action on one container: two stacks' "db" share a title). */
  key?: string;
  /** An action on its parent that is listed only when the query names the
   * action: one query word starts one of these words, and any other words
   * are in the item ("restart", "restart db"). Not every container's
   * second path for its Commands menu. */
  quiet?: string;
}

const ORDER: Partial<Record<PaletteKind, number>> = { Page: 0, Board: 1, Bookmark: 2, Action: 3, Container: 4 };

const WORD_START = /[\s\-_./:]/;

export function score(item: PaletteItem, query: string): number {
  const name = item.name.toLowerCase();
  if (item.kind === "Logs" && /^logs?\s/.test(query) &&
    query.split(/\s+/).every((word) => `${name} ${item.keywords ?? ""}`.toLowerCase().includes(word))) return 30;
  if (name === query) return 100;
  if (name.startsWith(query)) return 50;
  const i = name.indexOf(query);
  if (i > 0 && WORD_START.test(name.charAt(i - 1))) return 30;
  if (i >= 0) return 20;
  if (`${item.keywords ?? ""} ${item.detail ?? ""}`.toLowerCase().includes(query)) return 8;
  return query.length >= 2 ? subsequence(name, query) : 0;
}

/** The last tier: every character of `query` in `name`, in order ("nxc" in
 * "nextcloud"). 4 to 7 points, more when the letters fall on word starts, so
 * it ranks below every other tier and never above a word start (30). 0 when
 * the letters are not all there. */
export function subsequence(name: string, query: string): number {
  let at = 0;
  let starts = 0;
  for (const c of query) {
    if (c === " ") continue;
    const i = name.indexOf(c, at);
    if (i < 0) return 0;
    if (i === 0 || WORD_START.test(name.charAt(i - 1))) starts++;
    at = i + 1;
  }
  return 4 + Math.min(3, starts);
}

/** What a recent pick is remembered by. Web searches (free text) are not
 * remembered. */
export function itemId(item: PaletteItem): string | null {
  return item.kind === "Search" ? null : JSON.stringify([item.kind, item.name, item.key ?? item.href ?? null]);
}

/** A quiet item's points for `query` (see `PaletteItem.quiet`): 20 when it
 * names the action, else 0. */
export function quietScore(item: PaletteItem, query: string): number {
  const words = query.split(/\s+/).filter(Boolean);
  const verbs = (item.quiet ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const at = words.findIndex((w) => w.length >= 3 && verbs.some((v) => v.startsWith(w)));
  if (at < 0) return 0;
  const text = `${item.name} ${item.keywords ?? ""} ${item.detail ?? ""}`.toLowerCase();
  return words.every((w, i) => i === at || text.includes(w)) ? 20 : 0;
}

/** How many recent picks the empty palette shows. */
export const RECENT_SHOWN = 5;

/** The recent picks among what the palette offers now (children included),
 * in `ids` order. An id no longer offered (a removed container, another
 * account's page) is skipped. */
export function recentItems(base: PaletteItem[], ids: readonly string[], limit = RECENT_SHOWN): PaletteItem[] {
  const byId = new Map<string, PaletteItem>();
  for (const item of base.flatMap((b) => [b, ...(b.children ?? [])])) {
    const id = itemId(item);
    if (id && !byId.has(id)) byId.set(id, item);
  }
  return ids.flatMap((id) => byId.get(id) ?? []).slice(0, limit);
}

export function rankPalette(base: PaletteItem[], text: string): PaletteItem[] {
  const q = text.trim().toLowerCase();
  if (!q) return base.filter((item) => ORDER[item.kind] !== undefined)
    .toSorted((a, b) => (ORDER[a.kind] ?? 0) - (ORDER[b.kind] ?? 0)).slice(0, 60);
  const pointsOf = (item: PaletteItem) => item.quiet ? quietScore(item, q) : score(item, q);
  const rank = (items: PaletteItem[], min: number) => items.map((item) => ({ item, points: pointsOf(item) }))
    .filter(({ points }) => points >= min).toSorted((a, b) => b.points - a.points).map(({ item }) => item);
  const seen = new Set<string>();
  return [
    ...rank(base, 1).flatMap((item) => [item].concat((item.children ?? []).filter((child) => !child.quiet || pointsOf(child) > 0))),
    ...rank(base.flatMap((item) => item.children ?? []), 20),
  ].filter((item) => {
    const id = JSON.stringify([item.kind, item.name, item.href, item.detail]);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  }).slice(0, 59);
}

/** The palette's rows: with a query, the ranked matches; without one, the
 * recent picks first (`recent` of them), then the usual list without them. */
export function paletteRows(base: PaletteItem[], text: string, recentIds: readonly string[]): { rows: PaletteItem[]; recent: number } {
  if (text.trim()) return { rows: rankPalette(base, text), recent: 0 };
  const recent = recentItems(base, recentIds);
  const shown = new Set(recent.map(itemId));
  return { rows: [...recent, ...rankPalette(base, "").filter((item) => !shown.has(itemId(item)))], recent: recent.length };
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

/** "Docker disk": the Host page's "What can I reclaim?" section, when
 * `available` (`diskAvailable`: not scoped, Docker discovery on). */
export function dockerDiskItem(available: boolean): PaletteItem[] {
  return !available ? [] : [{ kind: "Page", name: "Docker disk", detail: "What can I reclaim?", keywords: "reclaim prune space images volumes build cache df", href: DISK_HREF }];
}

/** A container's "Copy restart command" child: copies `docker restart <name>`
 * (Hobnail never runs it). Quiet: listed when the query says "restart" or
 * "copy", not under every container. Its key is the container's name, not
 * its title, so a recent pick copies for the same container. Null when the
 * name cannot be quoted for a shell. */
export function copyRestartItem(name: string, title: string, copy: (text: string) => void): PaletteItem | null {
  const text = restartCommand(name);
  return text ? {
    kind: "Action", name: `Copy restart command: ${title}`, detail: text, keywords: `docker restart shell ${name}`,
    key: `restart:${name}`, quiet: "copy restart command", run: () => copy(text),
  } : null;
}

/** The board cycle the palette offers, in seconds. */
export const WALL_CYCLE = 60;

/** What the wall actions do (`app/wall.ts`), passed in so this stays pure. */
export interface WallGo { enter: (board: string, cycle: number | null) => void; exit: (board: string) => void }

/** Wall mode's two palette actions, on `board` (the current board, else
 * Home): this board full screen, and (with more than one board) the boards
 * in turn every minute. In wall mode, the way out instead. Each runs `go`,
 * the one path the keys and the Exit button take too; `href` names where
 * it lands (and the recent pick). */
export function wallActions(board: string | null, boards: number, inWall: boolean, go: WallGo): PaletteItem[] {
  if (!board) return [];
  const keywords = "wall tv kiosk full screen display";
  if (inWall) return [{ kind: "Action", name: "Exit wall mode", keywords, href: boardHref(board), run: () => go.exit(board) }];
  return [
    { kind: "Action", name: "Wall mode", detail: "This board, full screen", keywords, href: boardHref(board, { cycle: null }), run: () => go.enter(board, null) },
    ...(boards > 1 ? [{ kind: "Action" as const, name: "Wall mode, cycling boards", detail: "Every minute", keywords: `${keywords} rotate cycle`, href: boardHref(board, { cycle: WALL_CYCLE }), run: () => go.enter(board, WALL_CYCLE) }] : []),
  ];
}

/** Settings are searchable by their controls as well as the tab title. */
const SETTINGS_WORDS = {
  general: "title greeting search url stopped stats cpu memory footprint updates upgrade version",
  containers: "docker groups exclude hide rename icon override stack",
  appearance: "theme dark light ember contrast auto motion animation css custom colors colours",
  history: "backup backups restore snapshot retention recording sample interval database collect data",
  config: "raw toml file revision diff restore configuration",
  security: "login sign in audit activity",
  boards: "home default board create rename order delete",
  integrations: "provider connection credential service internet widget",
  users: "invite invitation account role permission scope access password reset",
};

export function settingsItems(role: Role | undefined, scoped: boolean): PaletteItem[] {
  return [
    ...(role && role !== "viewer" ? availableTabs(role, scoped) : []).map((tab): PaletteItem => ({
      kind: "Settings", name: settingsTabs[tab], keywords: SETTINGS_WORDS[tab], href: `/app/settings/${tab}`,
    })),
    { kind: "Settings", name: "Password and sessions", keywords: "account change password sign out devices", href: "/app/account" },
  ];
}

/** Logs plus a container name match even when its display title differs. */
export function containerLogsItem(name: string, title: string): PaletteItem {
  return { kind: "Logs", name: `Logs: ${title}`, keywords: name, href: logsHref(name) };
}

/** The home board keeps its real name and occurs only once. */
export function boardItems(boards: readonly { id: string; name: string }[], home: string | null): PaletteItem[] {
  return boards.map((board) => ({ kind: board.id === home ? "Page" : "Board", name: board.name,
    keywords: board.id === home ? "home" : undefined, href: boardHref(board.id) }));
}
