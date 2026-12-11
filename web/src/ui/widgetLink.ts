// Provider links allow HTTP(S) navigation. Rich text may also link to email.
export function widgetLink(input: string | null, mail = false): string | null {
  // eslint-disable-next-line no-control-regex
  if (!input || /[\u0000-\u0020\u007f-\u009f]/u.test(input)) return null;
  try {
    const url = new URL(input);
    if (mail && url.protocol === "mailto:" && url.pathname) return url.href;
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}
