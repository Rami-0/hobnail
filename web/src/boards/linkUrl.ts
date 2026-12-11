/** The address rule shared by guided setup and the Link list editor.
 * Bare host names use HTTP, keeping LAN services easy to enter. */
export const hasControl = (text: string) => Array.from(text).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) >= 127 && c.charCodeAt(0) < 160);
export function linkUrl(value: string): string | undefined {
  const text = value.trim();
  if (!text || /[\s\\"<>|]/u.test(text) || hasControl(text) || text.startsWith("/")) return undefined;
  const url = text.includes("://") || /^[a-z][a-z\d+.-]*:/i.test(text) && !/^[^/:]+:\d+(?:[/?#]|$)/.test(text) ? text : `http://${text}`;
  try {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password || parsed.host.includes("%")) return undefined;
    return url;
  } catch { return undefined; }
}
