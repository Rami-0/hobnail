// The feed tile's layout, from the size its body is drawn at (the tile's
// own size, never the viewport's), so one feed works in a narrow rail and
// on a wide board. Board cells are about 96 px wide and 80 px tall; the
// body is the tile less its padding and one-line head:
//   2×2 ≈ 150×90   3×3 ≈ 250×170   4×4 ≈ 340×250   6×4 ≈ 530×250
//   4×6 ≈ 340×410  8×4 ≈ 720×250
import type { FeedItem } from "../api/gen/FeedItem.ts";

/** xs: the latest headline. s: compact rows. m: rows with a square
 * thumbnail. l: rows with a wide thumbnail and the summary. tall: a lead
 * story over its image, then m rows. wide: two columns of l rows, or a
 * card grid. */
export type FeedTier = "xs" | "s" | "m" | "l" | "tall" | "wide";

export function feedTier(width: number, height: number): FeedTier {
  // Not measured yet, or a phone's one-column board where the tile grows
  // with its content: rows that fit the width.
  if (!(width > 0)) return "m";
  if (!(height > 0)) return width >= 480 ? "l" : width >= 300 ? "m" : "s";
  if (width < 220 || height < 130) return "xs";
  if (width >= 680) return "wide";
  if (width >= 300 && height >= 380) return "tall";
  if (width >= 480) return "l";
  if (width >= 300 && height >= 200) return "m";
  return "s";
}

/** Thumbnails only when at least half the entries have one, so a feed with
 * a few images still lines its rows up. */
export function showImages(items: readonly Pick<FeedItem, "image">[]): boolean {
  const withImage = items.filter((item) => item.image).length;
  return withImage > 0 && withImage * 2 >= items.length;
}

/** A wide tile tall enough for cards, with images to put on them. */
export const cards = (tier: FeedTier, images: boolean, height: number) => tier === "wide" && images && height >= 280;

/** How many of the measured rows fit whole in `height`, keeping `foot` px
 * for a "+N more" line when not all do. `bottoms` are each row's bottom
 * edge from the top of the list, in order (two rows side by side share a
 * line). */
export function fitted(bottoms: readonly number[], height: number, foot: number): number {
  if (!bottoms.length) return 0;
  const last = bottoms[bottoms.length - 1] ?? 0;
  if (last <= height + 0.5) return bottoms.length;
  const room = height - foot + 0.5;
  let n = 0;
  while (n < bottoms.length && (bottoms[n] ?? Infinity) <= room) n++;
  return n;
}

/** "now", "12m", "5h", "3d", then the date: a row's age at a glance. */
export function age(at: number, now: number): string {
  const s = Math.max(0, Math.floor(now - at));
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)}d`;
  return new Date(at * 1000).toLocaleDateString([], { day: "numeric", month: "short" });
}

/** "example.com" from a link, for a feed with no title. */
export function host(link: string | null | undefined): string {
  if (!link) return "";
  try { return new URL(link).hostname.replace(/^www\./, ""); } catch { return ""; }
}

export type Thumb = "none" | "square" | "wide";

/** How one row draws in a tier. A row without an image takes the tier's
 * no-image layout (its headline gets the room); summaries are open in the
 * large tiers, behind a chevron in the compact ones. */
export interface RowLook {
  thumb: Thumb;
  summary: "none" | "toggle" | "shown";
  /** What follows the headline: the time; category or author and the time; all of it. */
  meta: "time" | "source" | "full";
}

export function rowLook(tier: FeedTier, images: boolean, item: Pick<FeedItem, "image" | "summary">): RowLook {
  const large = tier === "l" || tier === "wide";
  const thumb: Thumb = !images || !item.image ? "none" : large ? "wide" : tier === "m" || tier === "tall" ? "square" : "none";
  // A tall text-only feed has the room to show its summaries.
  const open = large || (tier === "tall" && !images);
  return {
    thumb,
    summary: !item.summary || tier === "xs" ? "none" : open ? "shown" : "toggle",
    meta: tier === "xs" || tier === "s" ? "time" : large ? "full" : "source",
  };
}

/** The lead story of a tall tile: the first of the first three entries with
 * an image, or none (-1) when thumbnails are off. */
export function heroIndex(tier: FeedTier, images: boolean, items: readonly Pick<FeedItem, "image">[]): number {
  if (tier !== "tall" || !images) return -1;
  return items.slice(0, 3).findIndex((item) => item.image);
}

/** The list's keyboard model (a roving tabindex): Up and Down move, Home
 * and End jump, Right and Left open and close a summary, `r` refreshes.
 * Enter opens the focused entry natively (it is a link). */
export type Move = { focus: number } | { action: "expand" | "collapse" | "refresh" } | null;

export function keyMove(key: string, index: number, count: number): Move {
  switch (key) {
    case "ArrowDown": return { focus: Math.min(count - 1, index + 1) };
    case "ArrowUp": return { focus: Math.max(0, index - 1) };
    case "Home": return { focus: 0 };
    case "End": return { focus: Math.max(0, count - 1) };
    case "ArrowRight": return { action: "expand" };
    case "ArrowLeft": return { action: "collapse" };
    case "r": case "R": return { action: "refresh" };
    default: return null;
  }
}
