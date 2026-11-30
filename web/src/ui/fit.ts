// Whole rows, never half a row: how many of a list's equal rows fit in the
// height its box was given. A box only fits when CSS gives it `--fit: 1`
// (a tile on the board's canvas, a gallery preview); elsewhere, such as a
// phone's one-column board where tiles grow with their content, every row
// shows. Rows are the box's `[data-row]` elements, measured whenever the box
// changes size (a row's height follows the tile's size too).
import { useLayoutEffect, useState } from "react";

/** Rows of height `row` that fit in `height`, keeping `foot` px for a
 * "+N more" line when not all `n` do. */
export function fitRows(n: number, height: number, row: number, foot: number): number {
  if (row <= 0) return n;
  if (height <= 0) return 0;
  const all = Math.floor(height / row + 0.02);
  return all >= n ? n : Math.max(0, Math.floor((height - foot) / row + 0.02));
}

interface Box { fit: boolean; height: number; row: number }
const NONE: Box = { fit: false, height: 0, row: 0 };

/** A ref callback for the box, and how many of `n` rows to draw. */
export function useFit<T extends HTMLElement>(n: number, foot = 24): [(box: T | null) => void, number] {
  const [box, setBox] = useState<T | null>(null);
  const [size, setSize] = useState(NONE);
  useLayoutEffect(() => {
    if (!box) return;
    const observer = new ResizeObserver(() => {
      const row = box.querySelector<HTMLElement>("[data-row]")?.getBoundingClientRect().height;
      const fit = getComputedStyle(box).getPropertyValue("--fit").trim() === "1";
      setSize((was) => {
        const next = { fit, height: box.clientHeight, row: row || was.row };
        return next.fit === was.fit && next.height === was.height && next.row === was.row ? was : next;
      });
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [box]);
  return [setBox, size.fit ? fitRows(n, size.height, size.row, foot) : n];
}
