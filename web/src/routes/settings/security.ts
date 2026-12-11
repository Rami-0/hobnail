/** Public target identifiers are stored separately from the event's actor. */
export function administrationDetail(detail: string): string {
  try {
    const value: unknown = JSON.parse(detail);
    if (value && typeof value === "object" && "target" in value && typeof value.target === "string") {
      return `Target: ${value.target}`;
    }
  } catch { /* Older authentication events use plain text. */ }
  return detail;
}
