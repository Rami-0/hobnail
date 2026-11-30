// A feed's accent colour, from its own icon: the icon (same origin, through
// the media proxy) drawn small on a canvas, its most common saturated
// colour picked, then clamped so text in it keeps 4.5:1 on the tile in both
// themes. Without an icon, a stable hue from the feed's name.
import { useEffect, useState } from "react";

export type RGB = readonly [number, number, number];

const LIGHT_CARD: RGB = [255, 255, 255];
// A little lighter than every dark theme's card (#18181b, #211a18, #101012).
const DARK_CARD: RGB = [36, 31, 30];

const lin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };

function luminance([r, g, b]: RGB): number {
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio of two colours. */
export function contrast(a: RGB, b: RGB): number {
  const [hi, lo] = [luminance(a), luminance(b)].toSorted((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

export function toHsl([r, g, b]: RGB): [number, number, number] {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B), min = Math.min(R, G, B), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h * 60, s, l];
}

export function fromHsl(h: number, s: number, l: number): RGB {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
  return [f(0), f(8), f(4)];
}

/** The most common clearly coloured pixel group of RGBA `data`; `null`
 * when the image is only greys, black, white or transparent. */
export function dominant(data: ArrayLike<number>): RGB | null {
  const buckets = new Map<number, { w: number; r: number; g: number; b: number }>();
  for (let i = 0; i + 3 < data.length; i += 4) {
    const r = data[i] ?? 0, g = data[i + 1] ?? 0, b = data[i + 2] ?? 0, a = data[i + 3] ?? 0;
    if (a < 128) continue;
    const [, s, l] = toHsl([r, g, b]);
    if (s < 0.2 || l < 0.1 || l > 0.93) continue;
    const id = (r >> 5) << 6 | (g >> 5) << 3 | b >> 5;
    const w = 1 + 2 * s;
    const bucket = buckets.get(id) ?? { w: 0, r: 0, g: 0, b: 0 };
    bucket.w += w; bucket.r += r * w; bucket.g += g * w; bucket.b += b * w;
    buckets.set(id, bucket);
  }
  let best: { w: number; r: number; g: number; b: number } | undefined;
  for (const bucket of buckets.values()) if (!best || bucket.w > best.w) best = bucket;
  return best ? [Math.round(best.r / best.w), Math.round(best.g / best.w), Math.round(best.b / best.w)] : null;
}

/** `rgb` with its hue kept, its saturation held in a calm range and its
 * lightness moved until it reaches `min` contrast on `card`. */
export function clampAccent(rgb: RGB, card: RGB, min = 4.5): RGB {
  const [h, s0] = toHsl(rgb);
  const s = Math.min(0.85, Math.max(0.35, s0));
  const dark = luminance(card) < 0.5;
  let [lo, hi] = dark ? [0.5, 0.95] : [0.08, 0.5];
  // The lightness nearest the theme's middle that still passes.
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    const ok = contrast(fromHsl(h, s, mid), card) >= min;
    if (dark) { if (ok) hi = mid; else lo = mid; } else if (ok) lo = mid; else hi = mid;
  }
  return fromHsl(h, s, dark ? hi : lo);
}

const css = ([r, g, b]: RGB) => `rgb(${r} ${g} ${b})`;

/** The accent as a CSS value for both themes. */
export function accentValue(rgb: RGB): string {
  return `light-dark(${css(clampAccent(rgb, LIGHT_CARD))},${css(clampAccent(rgb, DARK_CARD))})`;
}

/** A stable colour for a name, for a feed without a usable icon. */
export function nameColor(label: string): RGB {
  let h = 7;
  for (const c of label.toLowerCase()) h = (Math.imul(h, 31) + (c.codePointAt(0) ?? 0)) >>> 0;
  return fromHsl(h % 360, 0.6, 0.45);
}

const seen = new Map<string, RGB | null>();

/** Read the icon's colour once per media id (cached for the page). */
function iconColor(id: string): Promise<RGB | null> {
  if (seen.has(id)) return Promise.resolve(seen.get(id) ?? null);
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.addEventListener("load", () => {
      let rgb: RGB | null = null;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 24;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (ctx) { ctx.drawImage(img, 0, 0, 24, 24); rgb = dominant(ctx.getImageData(0, 0, 24, 24).data); }
      } catch { /* a tainted or undecodable image: the name's colour */ }
      seen.set(id, rgb);
      resolve(rgb);
    });
    img.addEventListener("error", () => { seen.set(id, null); resolve(null); });
    img.src = mediaSrc(id);
  });
}

/** The same-origin address of a feed media id. */
export const mediaSrc = (id: string) => `/api/v1/feed-media/${encodeURIComponent(id)}`;

/** The feed's accent as a CSS value: its icon's colour when one is found,
 * else the name's. */
export function useFeedAccent(icon: string | null | undefined, label: string): string {
  const [rgb, setRgb] = useState<RGB | null>(() => icon ? seen.get(icon) ?? null : null);
  useEffect(() => {
    if (!icon) return;
    let live = true;
    void iconColor(icon).then((found) => { if (live) setRgb(found); });
    return () => { live = false; };
  }, [icon]);
  return accentValue(rgb ?? nameColor(label));
}
