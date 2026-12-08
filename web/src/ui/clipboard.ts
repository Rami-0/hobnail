// The app's one way to put text on the clipboard. The Clipboard API needs a
// secure context, and Hobnail is often opened over plain HTTP on the LAN, so
// a selected off-screen field and the browser's copy command back it up.
// Every copy goes through here (scripts/guard.mjs keeps it that way).
import { toast } from "./toast.ts";

/** What a copy needs from the browser (the tests pass their own). */
export interface ClipboardEnv {
  /** `navigator.clipboard.writeText`, when the browser offers it. */
  write?: (text: string) => Promise<void>;
  /** `isSecureContext`: the Clipboard API works only then. */
  secure: boolean;
  /** The selection copy; false when the browser refused it. */
  fallback: (text: string) => boolean;
}

/** Copy `text`: the Clipboard API first, then the selection copy. Throws when both fail. */
export async function copyWith(env: ClipboardEnv, text: string): Promise<void> {
  if (env.write && env.secure) {
    try { await env.write(text); return; } catch { /* Try the browser's selection command. */ }
  }
  if (!env.fallback(text)) throw new Error("Copy is unavailable");
}

function selectionCopy(text: string): boolean {
  const field = document.createElement("textarea");
  field.className = "clip-field";
  field.readOnly = true;
  field.setAttribute("aria-hidden", "true");
  field.tabIndex = -1;
  field.value = text;
  const focused = document.activeElement;
  document.body.append(field);
  field.select();
  let copied = false;
  try { copied = document.execCommand("copy"); } catch { copied = false; }
  field.remove();
  if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  return copied;
}

function browser(): ClipboardEnv {
  const clip = typeof navigator === "undefined" ? undefined : navigator.clipboard;
  return {
    write: clip ? (text) => clip.writeText(text) : undefined,
    secure: typeof isSecureContext !== "undefined" && isSecureContext,
    fallback: selectionCopy,
  };
}

/** Copy `text` to the clipboard. Throws when the browser allows neither way. */
export function copyText(text: string): Promise<void> {
  return copyWith(browser(), text);
}

/** The toast after a copy: what was copied, or how to copy it by hand. */
export function copyNotice(ok: boolean, what: string): { text: string; kind: "ok" | "warn" } {
  return ok
    ? { text: `Copied ${what}`, kind: "ok" }
    : { text: `Could not copy: select the ${what} and copy it by hand.`, kind: "warn" };
}

/** Copy `text` and confirm it with a toast. Resolves to whether it was copied. */
export async function copyAndTell(text: string, what = "command", copy: (text: string) => Promise<void> = copyText): Promise<boolean> {
  let ok = true;
  try { await copy(text); } catch { ok = false; }
  const n = copyNotice(ok, what);
  toast(n.text, { kind: n.kind });
  return ok;
}
