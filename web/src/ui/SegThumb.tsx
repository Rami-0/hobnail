// The segmented control's thumb: one surface that slides (and resizes) from
// the chosen item to the next, as in the sketch. Rendered inside a `.seg`
// (or `.picker-tabs`); it follows `aria-pressed="true"` / `aria-current` on
// the control's own items, the control's size and its items' text. Until it
// knows where to go (and with no item chosen) it is invisible and the items
// draw their own chosen background (ui.css).
//
// Every thumb on the page is measured in one animation frame: all reads,
// then all writes. Placing each thumb as it mounted (read, write, read...)
// made the browser lay the whole page out twice per control during the
// first render, a 325 ms task on a 4x-throttled phone.
import { useLayoutEffect, useRef } from "react";

const CHOSEN = ':scope > [aria-pressed="true"], :scope > [aria-current]:not([aria-current="false"])';

/** A measurement that returns the write it decided on (or nothing). */
type Measure = () => (() => void) | void;
const queue = new Set<Measure>();
let frame = 0;
function flush() {
  frame = 0;
  const jobs = [...queue];
  queue.clear();
  const writes = jobs.map((measure) => measure());
  for (const write of writes) write?.();
}
function schedule(measure: Measure) {
  queue.add(measure);
  if (!frame) frame = requestAnimationFrame(flush);
}

export function SegThumb() {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const t = ref.current;
    const seg = t?.parentElement;
    if (!t || !seg) return;
    let first = true;
    let settle = 0;
    const measure: Measure = () => {
      const on = seg.querySelector<HTMLElement>(CHOSEN);
      if (!on || !on.offsetWidth) {
        return () => {
          t.dataset.at = "";
          delete seg.dataset.thumb;
          first = true;
        };
      }
      const width = on.offsetWidth, x = on.offsetLeft, y = on.offsetTop + (on.offsetHeight - t.offsetHeight) / 2;
      return () => {
        // The first placement does not slide in from the corner: no
        // transition for this frame, back on from the next one.
        if (first) {
          t.style.transition = "none";
          cancelAnimationFrame(settle);
          settle = requestAnimationFrame(() => { t.style.transition = ""; });
          first = false;
        }
        t.style.width = `${width}px`;
        t.style.transform = `translate(${x}px,${y}px)`;
        t.dataset.at = "1";
        seg.dataset.thumb = "";
      };
    };
    // Changes are measured once per frame, when the browser lays out
    // anyway: a live count changing in an item never forces a layout.
    const later = () => schedule(measure);
    later();
    const mo = new MutationObserver(later);
    mo.observe(seg, { attributes: true, attributeFilter: ["aria-pressed", "aria-current"], subtree: true, childList: true, characterData: true });
    const ro = new ResizeObserver(later);
    ro.observe(seg);
    return () => {
      delete seg.dataset.thumb;
      queue.delete(measure);
      cancelAnimationFrame(settle);
      mo.disconnect();
      ro.disconnect();
    };
  }, []);
  return <i ref={ref} className="seg-thumb" aria-hidden="true" data-at="" />;
}
