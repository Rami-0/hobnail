// Wall mode's board cycle, pure (wall.test.ts): which board comes next, and
// the next board's view read ahead of the swap so it is drawn at once.

/** The board after `current` in `ids` (the viewer's boards, in their
 * order), wrapping round; null when there is nothing to move on to. A
 * board not in the list moves on to the first. */
export function nextBoard(ids: readonly string[], current: string): string | null {
  const unique = ids.filter((id, i) => ids.indexOf(id) === i);
  const i = unique.indexOf(current);
  if (i < 0) return unique[0] ?? null;
  if (unique.length < 2) return null;
  return unique[(i + 1) % unique.length] ?? null;
}

/** How long a view read ahead stays good for the swap. */
export const HELD_MS = 60_000;

const held = new Map<string, { view: unknown; at: number }>();

/** Keep a board's view, read just before the swap to it. Only the latest is kept. */
export function holdView(id: string, view: unknown, now: number = Date.now()): void {
  held.clear();
  held.set(id, { view, at: now });
}

/** The view held for `id` (once: taking it forgets it), if fresh. */
export function takeView<T>(id: string, now: number = Date.now()): T | null {
  const entry = held.get(id);
  held.delete(id);
  return entry && now - entry.at < HELD_MS ? (entry.view as T) : null;
}
