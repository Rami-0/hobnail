// Small pieces both container pages use: the service icon (src/ui/icons.rs
// `render`) and the status dot (never colour alone: the dot has a name).
import type { CSSProperties } from "react";

const SAFE = /^[A-Za-z0-9._-]+$/;

/** ui::is_safe_name: a file or dashboard-icons name the server serves. */
export function isSafeIconName(n: string): boolean {
  return n.length > 0 && n.length < 100 && !n.startsWith(".") && SAFE.test(n);
}

function avatarLetter(label: string): string {
  const c = [...label].find((x) => /[A-Za-z0-9]/.test(x));
  return c ? c.toUpperCase() : "?";
}

/** A stable avatar hue for each name. */
export function avatarHue(label: string): number {
  let h = 7;
  for (const b of new TextEncoder().encode(label)) h = (Math.imul(h, 31) + b) >>> 0;
  return h % 360;
}

/** One or two letters for a name: "media-server" → "MS", "proxy" → "P". */
export function avatarInitials(label: string): string {
  const words = label.split(/[\s._-]+/).map((w) => [...w].find((x) => /\p{L}|\p{N}/u.test(x))).filter((x): x is string => !!x);
  return (words.length ? words.slice(0, 2).join("") : "?").toUpperCase();
}

/** The icon of a container or stack (the sketch's plate): a served file, a dashboard icon, or a letter plate. */
export function ServiceIcon({ name, label, size = "sm" }: { name: string | null; label: string; size?: "xs" | "sm" | "lg" }) {
  const n = name?.trim() ?? "";
  if (n && !n.startsWith("builtin:") && isSafeIconName(n)) {
    const src = /\.(svg|png)$/.test(n) ? `/icons/${n}` : `/icons/di/${n}.svg?l=${avatarLetter(label)}`;
    return <span className={`icon plate ${size}`} aria-hidden="true"><img src={src} alt="" loading="lazy" width={20} height={20} /></span>;
  }
  return (
    <span className={`icon avatar ${size}`} style={{ "--h": avatarHue(label) } as CSSProperties} aria-hidden="true">
      {avatarInitials(label)}
    </span>
  );
}

const DOT_WORD: Record<string, string> = { ok: "ok", warn: "warning", bad: "problem", off: "not running" };

export function StatusDot({ dot }: { dot: string }) {
  const d = dot in DOT_WORD ? dot : "off";
  return (
    <>
      <span className={`dot ${d}`} aria-hidden="true" />
      <span className="sr">{DOT_WORD[d]}: </span>
    </>
  );
}

export { containerHref, logsHref } from "../../app/paths.ts";
