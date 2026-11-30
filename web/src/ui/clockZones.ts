// Time zone words for the clock widget (pure): the browser's own zone for
// `local`, a label from a zone's city, and offsets between zones.

/** The browser's own IANA zone (UTC when it cannot say). */
export function localZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** `local` is the viewer's zone; anything else is an IANA zone or UTC. */
export const resolveZone = (zone: string) => zone === "local" ? localZone() : zone;

/** "America/New_York" → "New York", "Etc/GMT+1" → "GMT+1", "UTC" → "UTC". */
export function zoneCity(zone: string): string {
  return (zone.split("/").pop() || zone).replace(/_/g, " ");
}

/** The label a zone shows: the one given, else its city (for `local`, the
 * city of the browser's zone). The server sends the zone itself as the
 * label when none was given. */
export function zoneLabel(zone: string, label: string): string {
  return label && label !== zone ? label : zoneCity(resolveZone(zone));
}

/** Minutes east of UTC in `zone` at `at` (milliseconds); null for a zone
 * the browser does not know. */
export function zoneOffset(zone: string, at: number): number | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: resolveZone(zone), hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric",
    }).formatToParts(at);
    const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    const wall = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"));
    return Math.round((wall - Math.floor(at / 60_000) * 60_000) / 60_000);
  } catch {
    return null;
  }
}

/** A zone's difference from the first one: "+3 h", "−5 h 30 m", "same time". */
export function offsetLabel(minutes: number): string {
  if (minutes === 0) return "same time";
  const m = Math.abs(minutes);
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return `${minutes > 0 ? "+" : "−"}${[h && `${h} h`, rest && `${rest} m`].filter(Boolean).join(" ")}`;
}
