// Tiles glide to their new places in the editor (the sketch's `moving()` /
// `flip()`): after each commit, every `.canvas-item[data-key]` under `root`
// that landed somewhere else animates from where it was seen to where it is,
// with a transform only (no layout property animates). Positions are read
// without transforms (offsetLeft/Top inside the canvas plus the canvas's
// box), once per canvas, so a commit costs one layout, which the next paint
// needs anyway. A move that interrupts a glide starts from where the tile is
// on screen at that moment. A tile that appears pops in; the first commit
// (opening the editor) only records.
import { useLayoutEffect, useRef, type RefObject } from "react";
import { flipFrom, glide, popIn, still, type Move, type Rect } from "../ui/motion.ts";

interface Running { a: Animation; m: Move }

/** The tile being dragged follows the pointer: skip it, and when it is
 * dropped glide it from where the pointer left it. `offset` is updated in
 * place while the pointer moves, so it is read at the drop. */
export interface Dragged { key: string; offset: { dx: number; dy: number } }

export function useFlip(root: RefObject<HTMLElement | null>, dragged: Dragged | null): void {
  const seen = useRef(new Map<string, Rect>());
  const running = useRef(new Map<string, Running>());
  const first = useRef(true);
  const lastDrag = useRef<Dragged | null>(null);
  // A resized window moves every tile without a commit: the next commit only records.
  useLayoutEffect(() => {
    const stale = () => { first.current = true; };
    window.addEventListener("resize", stale);
    return () => window.removeEventListener("resize", stale);
  }, []);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const sx = window.scrollX, sy = window.scrollY;
    const boxes = new Map<Element, DOMRect>();
    const now = new Map<string, { item: HTMLElement; at: Rect }>();
    for (const item of el.querySelectorAll<HTMLElement>(".canvas-item[data-key]")) {
      const canvas = item.offsetParent;
      const key = item.dataset.key;
      if (!canvas || !key) continue;
      let box = boxes.get(canvas);
      if (!box) { box = canvas.getBoundingClientRect(); boxes.set(canvas, box); }
      now.set(key, { item, at: { left: box.left + sx + item.offsetLeft, top: box.top + sy + item.offsetTop, width: item.offsetWidth, height: item.offsetHeight } });
    }
    const drop = !dragged && lastDrag.current ? lastDrag.current : null;
    if (!first.current && !still()) {
      for (const [key, { item, at }] of now) {
        if (dragged?.key === key) continue;
        const was = seen.current.get(key);
        if (!was) { popIn(item); continue; }
        // Where it is on screen now: its last place, plus what is left of a glide.
        let from = was;
        const run = running.current.get(key);
        if (run && run.a.playState === "running") {
          const q = 1 - Number(run.a.effect?.getComputedTiming().progress ?? 1);
          from = { left: was.left + run.m.dx * q, top: was.top + run.m.dy * q, width: was.width * (1 + (run.m.sx - 1) * q), height: was.height * (1 + (run.m.sy - 1) * q) };
        }
        if (drop?.key === key) from = { ...from, left: from.left + drop.offset.dx, top: from.top + drop.offset.dy };
        const m = flipFrom(from, at);
        if (!m) continue;
        run?.a.cancel();
        const a = glide(item, m);
        if (a) running.current.set(key, { a, m });
      }
    }
    first.current = false;
    lastDrag.current = dragged;
    seen.current = new Map([...now].map(([key, { at }]) => [key, at]));
    for (const [key, run] of running.current) if (!now.has(key) || run.a.playState !== "running") running.current.delete(key);
  });
}
