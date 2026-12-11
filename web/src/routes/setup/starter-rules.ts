import type { Values } from "../settings/forms.ts";

/** Nothing is enabled until the owner explicitly selects and adds it. */
export const STARTER_RULES = [
  { name: "starter-container-down", label: "Container down", description: "Any container stopped for 1 minute.",
    item: { type: "container", containers: ["*"], on: ["stopped"], for: "1m" } },
  { name: "starter-disk-full", label: "Disk almost full", description: "Any disk above 90% used for 5 minutes.",
    item: { type: "host", metric: "disk", above: 90, for: "5m" } },
  { name: "starter-memory-full", label: "Memory almost full", description: "Host memory above 90% used for 5 minutes.",
    item: { type: "host", metric: "memory", above: 90, for: "5m" } },
] as const;

/** Existing names are preserved, including on retries after a partial save. */
export function starterRules(selected: readonly string[], existing: readonly string[]): Values[] {
  return STARTER_RULES.filter(({ name }) => selected.includes(name) && !existing.includes(name))
    .map(({ name, item }) => Object.assign({}, item, { name, enabled: true, channels: [], cooldown: "15m" }));
}
