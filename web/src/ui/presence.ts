// Layers that leave the way they came, although React removes them at once.
//
// `Presence` (Presence.tsx) is a hidden marker rendered first inside a layer
// (a dialog's content, a toast). When it mounts it plays the layer's entry
// (motion.ts) and remembers it; when React deletes the layer, the marker's
// layout-effect cleanup runs while the layer is still in the document
// (React visits a deleted subtree before it detaches the host node), so a
// copy is taken then: same box, same look, inert, hidden from assistive
// technology, without ids, test ids or roles. On the next microtask, if the
// layer really left the document, the copy goes in its place and plays the
// entry backwards, then removes itself. Focus return, Escape, scroll lock
// and unsaved-input guards belong to the real layer and happen at once, as
// before; the copy is only a picture.
import { play, still, type Entry, type LayerKind } from "./motion.ts";

interface Shown {
  entry: Entry;
  kind: LayerKind;
}

const shown = new WeakMap<Element, Shown>();
/** Live copies, so a check (or a test) can wait for them. */
let ghosts = 0;

export function leavingCount(): number {
  return ghosts;
}

/** Open `el` with `entry` and remember it for the way out. */
export function enter(el: HTMLElement, kind: LayerKind, entry: Entry): void {
  shown.set(el, { entry, kind });
  play(el, entry, false, kind);
}

/** Attributes a copy must not carry: it is not the layer, only its picture. */
const STRIP = ["id", "data-testid", "role", "data-open", "aria-modal", "aria-labelledby", "aria-describedby", "data-slot", "tabindex", "autofocus", "name", "for"];

function strip(node: Element): void {
  for (const a of STRIP) node.removeAttribute(a);
}

interface Copy {
  ghost: HTMLElement;
  rect: DOMRect;
  style: { display: string; zIndex: string };
  /** Scrolled boxes, by their index in the copy (-1: the layer itself), and where they were (R-05). */
  scrolls: [number, number, number][];
}

/** Copy `el` now (it is still laid out); null when it should simply go. */
function copyOf(el: HTMLElement): Copy | null {
  if (!el.isConnected || document.hidden) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  const ghost = el.cloneNode(true) as HTMLElement;
  // Typed values are properties, not attributes: carry them over.
  const from = el.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input,textarea,select");
  const to = ghost.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input,textarea,select");
  from.forEach((f, i) => {
    const t = to[i];
    if (!t) return;
    if (f instanceof HTMLInputElement && t instanceof HTMLInputElement && (f.type === "checkbox" || f.type === "radio")) t.checked = f.checked;
    else t.value = f.value;
  });
  strip(ghost);
  for (const n of ghost.querySelectorAll("*")) strip(n);
  // A clone starts at the top of every scrolled box: remember where they were.
  const scrolls: [number, number, number][] = [];
  if (el.scrollTop || el.scrollLeft) scrolls.push([-1, el.scrollTop, el.scrollLeft]);
  el.querySelectorAll("*").forEach((n, i) => {
    if (n.scrollTop || n.scrollLeft) scrolls.push([i, n.scrollTop, n.scrollLeft]);
  });
  // Read now: a computed style is live, and empty once the layer is detached.
  const live = getComputedStyle(el);
  return { ghost, rect, style: { display: live.display, zIndex: live.zIndex }, scrolls };
}

function place(c: Copy): HTMLElement {
  const { ghost, rect, style } = c;
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  ghost.dataset.leaving = "";
  const s = ghost.style;
  s.position = "fixed";
  s.inset = "auto";
  s.left = `${rect.left}px`;
  s.top = `${rect.top}px`;
  s.width = `${rect.width}px`;
  s.height = `${rect.height}px`;
  s.margin = "0";
  s.maxWidth = "none";
  s.maxHeight = "none";
  s.display = !style.display || style.display === "none" ? "block" : style.display;
  s.opacity = "1";
  s.transform = "none";
  s.translate = "none";
  s.zIndex = !style.zIndex || style.zIndex === "auto" ? "80" : style.zIndex;
  s.pointerEvents = "none";
  s.visibility = "visible";
  document.body.append(ghost);
  if (c.scrolls.length) {
    const all = ghost.querySelectorAll("*");
    for (const [i, top, left] of c.scrolls) {
      const n = i < 0 ? ghost : all[i];
      if (!n) continue;
      n.scrollTop = top;
      n.scrollLeft = left;
    }
  }
  return ghost;
}

/**
 * The marker's cleanup: copy `el` now, and if it is gone from the document
 * by the next microtask, let the copy play the way out.
 */
export function leave(el: HTMLElement, extra: HTMLElement[] = []): void {
  const rec = shown.get(el);
  if (!rec || still()) return;
  const main = copyOf(el);
  if (!main) return;
  const others = extra.map((x) => ({ x, c: copyOf(x), rec: shown.get(x) }));
  queueMicrotask(() => {
    if (el.isConnected) return; // still there (a re-run in development, or the layer stayed)
    for (const { x, c, rec: r } of [{ x: el, c: main, rec }, ...others]) {
      if (!c || !r || x.isConnected) continue;
      const ghost = place(c);
      ghosts++;
      let done = false;
      const end = () => {
        if (done) return;
        done = true;
        ghosts--;
        ghost.remove();
      };
      const a = play(ghost, r.entry, true, r.kind);
      if (!a) end();
      else {
        a.addEventListener("finish", end);
        a.addEventListener("cancel", end);
        // A tab hidden mid-way: never leave a copy behind.
        window.setTimeout(end, 1500);
      }
    }
  });
}
