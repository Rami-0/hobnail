// Reject characters that URL parsers strip or normalize before checking a scheme.
// eslint-disable-next-line no-control-regex
const UNSAFE_URL_CHARACTERS = /[\u0000-\u0020\u007f-\u009f]/u;

/** Config widgets also allow same-origin paths; mirror the server link guard. */
export function validWidgetLink(input: string): boolean {
  if (!input || UNSAFE_URL_CHARACTERS.test(input)) return false;
  return /^https?:\/\//i.test(input) || (input.startsWith("/") && !/^\/[/\\]/.test(input));
}

// Provider links allow HTTP(S) navigation. Rich text may also link to email.
export function widgetLink(input: string | null, mail = false): string | null {
  if (!input || UNSAFE_URL_CHARACTERS.test(input)) return null;
  try {
    const url = new URL(input);
    if (mail && url.protocol === "mailto:" && url.pathname) return url.href;
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}
