// Motion: the setting (Lively / Calm / Off, per browser like the theme), the
// timings it scales, and the keyframes every layer opens with. A layer
// closes with the same keyframes reversed (presence.ts), so it leaves the
// way it came. Pure apart from the small DOM helpers at the end; tested in
// motion.test.ts.
//
// `<html data-motion>` carries the setting for CSS (tokens.css scales
// every movement with --k); prefers-reduced-motion always wins: it counts
// as Off whatever the setting says.

export const MOTIONS = ["lively", "calm", "off"] as const;
export type Motion = (typeof MOTIONS)[number];

/** The localStorage key for the motion setting. */
export const MOTION_KEY = "rh-motion";

export const MOTION_LABEL: Record<Motion, string> = { lively: "Lively", calm: "Calm", off: "Off" };

export function isMotion(v: unknown): v is Motion {
  return typeof v === "string" && (MOTIONS as readonly string[]).includes(v);
}

export interface MotionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function readMotion(storage: MotionStorage | null): Motion {
  try {
    const v = storage?.getItem(MOTION_KEY) ?? null;
    return isMotion(v) ? v : "lively";
  } catch {
    return "lively";
  }
}

export function writeMotion(storage: MotionStorage | null, m: Motion): void {
  try {
    storage?.setItem(MOTION_KEY, m);
  } catch {
    // Private mode or blocked storage: the choice lasts for this page.
  }
}

/** How much of each movement plays: Lively all, Calm two thirds, Off and reduced motion none. */
export function motionScale(m: Motion, reduced: boolean): number {
  if (reduced || m === "off") return 0;
  return m === "calm" ? 0.65 : 1;
}

/** A duration under the setting, in whole milliseconds. */
export function scaled(base: number, m: Motion, reduced: boolean): number {
  return Math.round(base * motionScale(m, reduced));
}

export const EASE_OUT = "cubic-bezier(.22,1,.36,1)";
export const EASE_IN = "cubic-bezier(.5,0,.75,0)";
const SPRING = "cubic-bezier(.34,1.32,.5,1)";

/** Lively overshoots a little; Calm settles without it. */
export function springFor(m: Motion): string {
  return m === "calm" ? EASE_OUT : SPRING;
}

export type Frame = Record<string, string | number>;

/** The kinds of layer that open and close (DESIGN.md §12.6): an expanded
 * tile (`focus`, grows out of the tile), a side sheet (`peek`, from the
 * right edge), the Add widget tray (`tray`, from the bottom edge) and a
 * board's non-modal side panel (`panel`). */
export type LayerKind = "dialog" | "sheet" | "backdrop" | "toast" | "page" | "focus" | "peek" | "tray" | "panel";

/** Layers that slide off an edge keep their opacity on the way out. */
const SLIDES: ReadonlySet<LayerKind> = new Set(["sheet", "peek", "tray"]);

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Entry {
  frames: Frame[];
  /** Opening, before the setting scales it. */
  ms: number;
  easing: "spring" | "out";
}

/**
 * How a layer opens. A dialog opened from a control grows out of it (`from`
 * is the control's box, `to` the dialog's): it starts 55 % of the way back
 * towards the control at 40 % size; without a control it rises a little.
 * A phone sheet slides up from the bottom edge.
 */
export function entryFor(kind: LayerKind, to?: Rect, from?: Rect | null): Entry {
  switch (kind) {
    case "backdrop":
      return { frames: [{ opacity: 0 }, { opacity: 1 }], ms: 280, easing: "out" };
    case "sheet":
      return { frames: [{ transform: "translateY(100%)" }, { transform: "none" }], ms: 480, easing: "out" };
    case "toast":
      return { frames: [{ opacity: 0, transform: "translateY(40px) scale(.85)" }, { opacity: 1, transform: "none" }], ms: 460, easing: "spring" };
    case "page":
      return { frames: [{ opacity: 0, transform: "translateY(14px) scale(.992)" }, { opacity: 1, transform: "none" }], ms: 460, easing: "out" };
    case "peek":
      return { frames: [{ transform: "translateX(104%) scale(.96)" }, { transform: "none" }], ms: 480, easing: "spring" };
    case "tray":
      return { frames: [{ transform: "translateY(108%)" }, { transform: "none" }], ms: 480, easing: "out" };
    case "panel":
      return { frames: [{ opacity: 0, transform: "translateX(24px) scale(.97)" }, { opacity: 1, transform: "none" }], ms: 420, easing: "spring" };
    case "focus": {
      // The expanded tile starts as the tile: its centre and its size.
      if (to && from && from.width > 0 && to.width > 0 && to.height > 0) {
        const dx = from.left + from.width / 2 - (to.left + to.width / 2);
        const dy = from.top + from.height / 2 - (to.top + to.height / 2);
        const sx = from.width / to.width, sy = from.height / to.height;
        return { frames: [{ opacity: 0.4, transform: `translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px) scale(${sx.toFixed(3)},${sy.toFixed(3)})` }, { opacity: 1, transform: "none" }], ms: 560, easing: "out" };
      }
      return entryFor("dialog", to, from);
    }
    case "dialog": {
      if (to && from && from.width > 0 && to.width > 0) {
        const dx = (from.left + from.width / 2 - (to.left + to.width / 2)) * 0.55;
        const dy = (from.top + from.height / 2 - (to.top + to.height / 2)) * 0.55;
        return { frames: [{ opacity: 0, transform: `translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px) scale(.4)` }, { opacity: 1, transform: "none" }], ms: 480, easing: "spring" };
      }
      return { frames: [{ opacity: 0, transform: "translateY(18px) scale(.94)" }, { opacity: 1, transform: "none" }], ms: 480, easing: "spring" };
    }
  }
}

/**
 * The way out is the way in, backwards, and quicker: the end becomes the
 * start, and the element is fully transparent by the time it is back where
 * it came from (a sheet keeps its opacity: it slides off the edge).
 */
export function exitFrames(entry: Entry, kind: LayerKind): Frame[] {
  const back = entry.frames.toReversed().map((f) => Object.assign({}, f));
  const last = back.at(-1);
  if (last && !SLIDES.has(kind)) last.opacity = 0;
  return back;
}

/** Closing takes about two thirds of opening, never under 160 ms. */
export function exitMs(entry: Entry): number {
  return Math.max(160, Math.round(entry.ms * 0.62));
}

// ---- the DOM side ----

function reducedNow(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/** The setting on the page now. */
export function currentMotion(): Motion {
  const v = typeof document === "undefined" ? null : document.documentElement.dataset.motion;
  return isMotion(v) ? v : "lively";
}

/** True when nothing should move (Off, or the system asks for reduced motion). */
export function still(): boolean {
  return motionScale(currentMotion(), reducedNow()) === 0;
}

/** A duration for the page now. */
export function ms(base: number): number {
  return scaled(base, currentMotion(), reducedNow());
}

const motionListeners = new Set<() => void>();

export function subscribeMotion(fn: () => void): () => void {
  motionListeners.add(fn);
  return () => {
    motionListeners.delete(fn);
  };
}

function browserStorage(): MotionStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function applyMotion(m: Motion): void {
  document.documentElement.dataset.motion = m;
  for (const l of motionListeners) l();
}

/** Entry module, before the first render. */
export function applyStoredMotion(): Motion {
  const m = readMotion(browserStorage());
  applyMotion(m);
  return m;
}

/** Settings › Appearance: apply and remember. */
export function setMotion(m: Motion): void {
  applyMotion(m);
  writeMotion(browserStorage(), m);
}

/** Play an entry on `el`; null when nothing should move. */
export function play(el: Element, entry: Entry, reverse = false, kind: LayerKind = "dialog"): Animation | null {
  const level = currentMotion();
  const dur = scaled(reverse ? exitMs(entry) : entry.ms, level, reducedNow());
  if (!dur || typeof el.animate !== "function") return null;
  const frames = reverse ? exitFrames(entry, kind) : entry.frames;
  const easing = reverse ? EASE_IN : entry.easing === "spring" ? springFor(level) : EASE_OUT;
  return el.animate(frames as Keyframe[], { duration: dur, easing, fill: reverse ? "forwards" : "none" });
}

/** One FLIP step: where an element was and is, as offsets (no layout read). */
export interface Move { dx: number; dy: number; sx: number; sy: number }

/** The transform that puts an element back where it was, or null when it
 * has not moved enough to show. */
export function flipFrom(was: Rect, now: Rect): Move | null {
  if (!(now.width > 0) || !(now.height > 0)) return null;
  const m = { dx: was.left - now.left, dy: was.top - now.top, sx: was.width / now.width, sy: was.height / now.height };
  return Math.abs(m.dx) + Math.abs(m.dy) < 1 && Math.abs(m.sx - 1) < 0.01 && Math.abs(m.sy - 1) < 0.01 ? null : m;
}

/** Glide an element from its old place to its new one (transform only, from its top-left corner). */
export function glide(el: Element, m: Move, base = 520): Animation | null {
  const dur = ms(base);
  if (!dur || typeof el.animate !== "function") return null;
  const from = `translate(${m.dx.toFixed(1)}px,${m.dy.toFixed(1)}px) scale(${m.sx.toFixed(3)},${m.sy.toFixed(3)})`;
  return el.animate([{ transformOrigin: "0 0", transform: from }, { transformOrigin: "0 0", transform: "none" }], { duration: dur, easing: springFor(currentMotion()) });
}

/** A new element pops in (the sketch's tile entrance). */
export function popIn(el: Element, base = 460): Animation | null {
  const dur = ms(base);
  if (!dur || typeof el.animate !== "function") return null;
  return el.animate([{ opacity: 0, transform: "scale(.82)" }, { opacity: 1, transform: "none" }], { duration: dur, easing: springFor(currentMotion()) });
}

/** A removed element shrinks away; `done` runs when it is gone (at once when nothing moves). */
export function shrinkOut(el: Element | null, done: () => void, base = 240): void {
  const dur = ms(base);
  if (!el || !dur || typeof el.animate !== "function") { done(); return; }
  const a = el.animate([{ opacity: 1, transform: "scale(.97)" }, { opacity: 0, transform: "scale(.6)" }], { duration: dur, easing: EASE_OUT, fill: "forwards" });
  let fired = false;
  const end = () => { if (fired) return; fired = true; done(); a.cancel(); };
  a.addEventListener("finish", end);
  a.addEventListener("cancel", end);
  window.setTimeout(end, dur + 200);
}
