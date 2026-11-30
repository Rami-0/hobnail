// The letters of a letter plate (ServiceIcon, link tiles).
import { avatar } from "../boards/document.ts";

const LETTER = /[\p{L}\p{N}]/u;

/**
 * Two letters for several words, else one: "Home Assistant" → "HA",
 * "qBittorrent" → "Q". Each word gives its first letter or digit, never
 * punctuation: "Example <b>link</b>" → "EB", not "E<" (R-16).
 */
export function initials(title: string): string {
  const firsts = title.trim().split(/\s+/).map((w) => Array.from(w).find((c) => LETTER.test(c))).filter((c): c is string => !!c);
  if (firsts.length > 1) return firsts.slice(0, 2).map((c) => avatar(c)).join("");
  return avatar(firsts[0] ?? title);
}

/** One letter: the first letter or digit of the name (else its first character). */
export function letter(title: string): string {
  return avatar(Array.from(title).find((c) => LETTER.test(c)) ?? title);
}
