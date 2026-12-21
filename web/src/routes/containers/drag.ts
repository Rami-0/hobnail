import { flushSync } from "react-dom";
import { EASE_OUT, ms } from "../../ui/motion.ts";
import { dropSlot } from "./order.ts";

/** A stack moves as one tbody, a container as one tr. Restrict both to
 * contiguous siblings in the same pin group. */
function itemsFor(grip: HTMLElement, stack: boolean, peers: string[]) {
  const parent = grip.closest(stack ? "table" : "tbody");
  const items = new Map<string, HTMLElement>();
  for (const item of parent?.querySelectorAll<HTMLElement>(stack ? ":scope > tbody.grp" : ":scope > tr.row") ?? []) {
    const name = stack ? item.querySelector<HTMLElement>(".grp-h")?.dataset.stack : item.dataset.name;
    if (name !== undefined) items.set(name, item);
  }
  return peers.map((name) => items.get(name)).filter((el): el is HTMLElement => !!el);
}

export function startDrag(event: PointerEvent, grip: HTMLElement, stack: boolean, peers: string[],
  from: number, move: (target: string) => void) {
  if (!event.isPrimary || event.button !== 0 || peers.length < 2) return;
  const table = grip.closest("table");
  if (!table || table.hasAttribute("data-dragging")) return;
  const items = itemsFor(grip, stack, peers);
  const source = items[from];
  if (!source || items.length !== peers.length) return;
  const { pointerId, clientY: startY } = event;
  // A quick second drag may interrupt the landing animation.
  for (const item of items) for (const animation of item.getAnimations()) animation.cancel();
  const startScroll = window.scrollY;
  const bounds = table.getBoundingClientRect();
  const boxes = items.map((item) => item.getBoundingClientRect());
  const heights = boxes.map((box) => box.height);
  const first = boxes[0];
  const last = boxes.at(-1);
  const origin = boxes[from];
  if (!first || !last || !origin) return;

  const listeners = new AbortController();
  const { signal } = listeners;
  let x = event.clientX, y = startY, frame = 0, lastTime = 0;
  let active = false, target = -1;
  const draw = () => {
    const scroll = window.scrollY - startScroll;
    const delta = y - startY + scroll;
    if (!active) {
      if (Math.abs(delta) < 4) return;
      active = true;
      table.dataset.dragging = stack ? "stack" : "row";
      source.dataset.lifted = "";
      table.style.setProperty("--slot-height", origin.height + "px");
    }
    // A little slack at each edge lets a finger overshoot the grip.
    const valid = x >= bounds.left - 16 && x <= bounds.right + 16 &&
      y + scroll >= first.top - 12 && y + scroll <= last.bottom + 12;
    const dy = Math.max(first.top - origin.top, Math.min(last.bottom - origin.bottom, delta));
    source.style.transform = `translateY(${dy}px)`;
    const slot = dropSlot(heights, from, dy);
    const next = valid ? slot.index : -1;
    if (target === next && source.dataset.position) return;
    target = next;
    source.dataset.position = valid ? `${target + 1} / ${items.length}` : "Cancel";
    table.style.setProperty("--slot-y", origin.top - bounds.top + (valid ? slot.offset : 0) + "px");
    items.forEach((item, i) => {
      if (i === from) return;
      const shift = target >= 0 && i >= target && i < from ? 1 : i > from && i <= target ? -1 : 0;
      item.style.transform = shift ? `translateY(${shift * origin.height}px)` : "";
    });
  };

  // One write per animation frame. Ease into scrolling near the viewport
  // edges, accounting for the sticky header and the phone's bottom bar.
  const tick = (time: number) => {
    frame = 0;
    draw();
    if (!active) return;
    const edge = Math.min(112, window.innerHeight / 4);
    const distance = y < edge ? y - edge : Math.max(0, y - (window.innerHeight - edge));
    const speed = Math.max(-1, Math.min(1, distance / 64));
    const scroll = window.scrollY - startScroll;
    if (speed < 0 && first.top - scroll >= 64) return;
    if (speed > 0 && last.bottom - scroll <= window.innerHeight - 64) return;
    const elapsed = lastTime ? Math.min(32, time - lastTime) : 16;
    lastTime = time;
    const before = window.scrollY;
    if (speed) window.scrollBy(0, speed * elapsed * 0.8);
    if (window.scrollY !== before) frame = requestAnimationFrame(tick);
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(tick); };

  const finish = (drop: boolean) => {
    listeners.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
    if (grip.hasPointerCapture(pointerId)) grip.releasePointerCapture(pointerId);
    if (!active) return;
    const duration = ms(190);
    const before = duration ? items.map((item) => item.getBoundingClientRect().top) : [];
    delete table.dataset.dragging;
    delete source.dataset.lifted;
    delete source.dataset.position;
    table.style.removeProperty("--slot-y");
    table.style.removeProperty("--slot-height");
    for (const item of items) item.style.transform = "";
    const name = peers[target];
    if (drop && target !== from && name !== undefined) flushSync(() => move(name));
    // Continue from the exact frame at release, even mid-glide or on Escape.
    before.forEach((top, i) => {
      const item = items[i];
      if (!item?.isConnected) return;
      const dy = top - item.getBoundingClientRect().top;
      if (Math.abs(dy) > 0.5) item.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration, easing: EASE_OUT });
    });
  };
  const cancel = () => finish(false);
  // A live insertion/removal can invalidate the cached geometry.
  const observer = new MutationObserver(cancel);
  observer.observe(table, { childList: true });
  for (const body of table.tBodies) observer.observe(body, { childList: true });
  grip.setPointerCapture(pointerId);
  grip.addEventListener("pointermove", (e) => {
    if (e.pointerId !== pointerId) return;
    x = e.clientX; y = e.clientY;
    schedule();
  }, { signal });
  grip.addEventListener("pointerup", (e) => {
    if (e.pointerId !== pointerId) return;
    x = e.clientX; y = e.clientY;
    draw();
    finish(true);
  }, { signal });
  grip.addEventListener("lostpointercapture", cancel, { signal });
  grip.addEventListener("pointercancel", cancel, { signal });
  window.addEventListener("scroll", schedule, { signal });
  window.addEventListener("resize", cancel, { signal });
  window.addEventListener("blur", cancel, { signal });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  }, { signal, capture: true });
}
