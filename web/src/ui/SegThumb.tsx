// The segmented control's thumb: one surface that slides (and resizes) from
// the chosen item to the next, as in the sketch. Rendered inside a `.seg`
// (or `.picker-tabs`); it follows `aria-pressed="true"` / `aria-current` on
// the control's own items, the control's size and its items' text. Until it
// knows where to go (and with no item chosen) it is invisible and the items
// draw their own chosen background (ui.css).
import { useLayoutEffect, useRef } from "react";

const CHOSEN = ':scope > [aria-pressed="true"], :scope > [aria-current]:not([aria-current="false"])';

export function SegThumb() {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const t = ref.current;
    const seg = t?.parentElement;
    if (!t || !seg) return;
    let first = true;
    const place = () => {
      const on = seg.querySelector<HTMLElement>(CHOSEN);
      if (!on || !on.offsetWidth) {
        t.dataset.at = "";
        delete seg.dataset.thumb;
        first = true;
        return;
      }
      const y = on.offsetTop + (on.offsetHeight - t.offsetHeight) / 2;
      // The first placement does not slide in from the corner.
      if (first) t.style.transition = "none";
      t.style.width = `${on.offsetWidth}px`;
      t.style.transform = `translate(${on.offsetLeft}px,${y}px)`;
      t.dataset.at = "1";
      seg.dataset.thumb = "";
      if (first) {
        void t.offsetWidth;
        t.style.transition = "";
        first = false;
      }
    };
    place();
    // Changes are measured once per frame, when the browser lays out
    // anyway: a live count changing in an item never forces a layout.
    let frame = 0;
    const later = () => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; place(); });
    };
    const mo = new MutationObserver(later);
    mo.observe(seg, { attributes: true, attributeFilter: ["aria-pressed", "aria-current"], subtree: true, childList: true, characterData: true });
    const ro = new ResizeObserver(later);
    ro.observe(seg);
    return () => {
      delete seg.dataset.thumb;
      cancelAnimationFrame(frame);
      mo.disconnect();
      ro.disconnect();
    };
  }, []);
  return <i ref={ref} className="seg-thumb" aria-hidden="true" data-at="" />;
}
