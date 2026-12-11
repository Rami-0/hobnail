import type { BoardPayload } from "../../api/gen/BoardPayload.ts";
import type { BoardSuggestion } from "../../api/gen/BoardSuggestion.ts";
import type { DetectedService } from "../../api/gen/DetectedService.ts";
import type { Field } from "../../api/gen/Field.ts";
import type { Provider } from "../../api/gen/Provider.ts";
import type { SetupDocument } from "../../api/gen/SetupDocument.ts";
import type { SetupItem } from "../../api/gen/SetupItem.ts";
import type { SetupStep } from "../../api/gen/SetupStep.ts";
import { visibleFields } from "../../configuration/schema.ts";
import { detectionKey, onHost, proposedUrl } from "../../integrations/detected.ts";

/** Each step's heading. `discover` is the server's step from the older
 * five-step wizard: the client never lands on it and shows a draft saved
 * there as the services step. */
export const STEPS = {
  appearance: "Pick a look",
  discover: "Choose what goes on your board",
  select: "Choose what goes on your board",
  connections: "Connect your services",
  alerts: "Tell me when something breaks",
  review: "Create your board",
} satisfies Record<SetupStep, string>;

/** The step indicator's short names. */
export const STEP_NAMES: Partial<Record<SetupStep, string>> = {
  appearance: "Look",
  select: "Services",
  connections: "Connections",
  alerts: "Alerts",
  review: "Finish",
};

/** Every step in the server's order; `stepsShown` picks the ones shown. */
export const stepOrder: readonly SetupStep[] = ["appearance", "discover", "select", "connections", "alerts", "review"];

/** The step a saved draft is shown at. */
export const shownStep = (step: SetupStep): SetupStep => step === "discover" ? "select" : step;

/** Whether the connections step has something to show for this item: a
 * service's address and sign-in, or a link's (or container's) address. */
export function hasConnection({ target }: SetupItem): boolean {
  if (target.kind === "provider") return true;
  return target.payload.kind === "link" || target.payload.kind === "container";
}

/** Whether any item going on the board has connection settings. */
export const needsConnections = (items: readonly SetupItem[]): boolean =>
  items.some((item) => item.included && hasConnection(item));

/** Stable step count, including an empty Connections step. */
export function stepsShown(): SetupStep[] {
  return ["appearance", "select", "connections", "alerts", "review"];
}

/**
 * Back and Continue move to the previous or next shown step; "finish"
 * (Skip setup) goes straight to the last one. A step that is not shown
 * (a draft saved on `discover`) moves from where it sits in the server's order.
 */
export function move(document: SetupDocument, action: "back" | "continue" | "finish"): SetupDocument {
  const shown = stepsShown();
  if (action === "finish") return document.step === "review" ? document : { ...document, step: "review" };
  const at = stepOrder.indexOf(shownStep(document.step));
  const step = action === "back"
    ? shown.findLast((candidate) => stepOrder.indexOf(candidate) < at)
    : shown.find((candidate) => stepOrder.indexOf(candidate) > at);
  return step ? { ...document, step } : document;
}

export function selectedGroups(document: SetupDocument) {
  const groups = new Map<string, typeof document.items>();
  for (const item of document.items) {
    if (!item.included) continue;
    const group = item.group.trim() || "Services";
    const items = groups.get(group);
    if (items) items.push(item);
    else groups.set(group, [item]);
  }
  return groups;
}

export function incompleteField({ name, target }: SetupItem, endpoint = true): "name" | "url" | undefined {
  if (!name.trim()) return "name";
  if (target.kind === "provider" && endpoint && !target.base_url.trim()) return "url";
  if (target.kind === "board" && target.payload.kind === "link" && !target.payload.url.trim()) return "url";
}

/** The first required sign-in field (an API key, a password) a service has
 * nothing saved for. The server refuses to connect it without one; a reused
 * connection brings its own. */
export function missingCredential(item: SetupItem, fields: readonly Field[] | undefined, saved: Record<string, string> | undefined): Field | undefined {
  if (item.target.kind !== "provider" || !fields) return;
  if (item.integration_choice && item.integration_choice !== "new") return;
  return visibleFields([...fields], { ...item.target.options, ...item.target }).find((field) => field.kind === "secret" && field.required && !saved?.[field.id]);
}

/** What an item is, in a word, for the "On your board" list. */
export function kindLabel({ target }: SetupItem): string {
  if (target.kind === "provider") return "Service";
  return { container: "Container", link: "Link", widget: "Widget", integration: "Service" }[target.payload.kind];
}

/** The section a suggestion goes under by default: its compose stack. */
export const suggestedGroup = (payload: BoardPayload): string =>
  payload.kind === "container" && payload.target.by === "compose" ? payload.target.project : "";

/** The heading a suggestion is listed under on the services step. */
export function suggestionHeading({ payload, detected }: BoardSuggestion): string {
  if (payload.kind === "container") return payload.target.by === "compose" ? payload.target.project : "Other containers";
  if (payload.kind === "link") return detected ? "Web apps" : "Bookmarks";
  return payload.kind === "widget" ? "Widgets" : "Saved connections";
}

/** Suggestions under their headings: compose stacks by name first, then
 * the other kinds, each in the order they came. */
export function groupSuggestions<T extends BoardSuggestion>(suggestions: readonly T[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  const stacks = new Set<string>();
  for (const suggestion of suggestions) {
    const heading = suggestionHeading(suggestion);
    if (suggestion.payload.kind === "container" && suggestion.payload.target.by === "compose") stacks.add(heading);
    const list = groups.get(heading);
    if (list) list.push(suggestion);
    else groups.set(heading, [suggestion]);
  }
  const rest = ["Other containers", "Web apps", "Bookmarks", "Widgets", "Saved connections"];
  const rank = (heading: string) => stacks.has(heading) ? -1 : rest.indexOf(heading);
  return [...groups].toSorted(([a], [b]) => rank(a) - rank(b) || (stacks.has(a) && stacks.has(b) ? a.localeCompare(b) : 0));
}

/** An item's `source` when it came from a detected app. */
const DETECTED = "detected:";

export const detectedSource = (service: Pick<DetectedService, "provider" | "container">): string =>
  DETECTED + detectionKey(service);

/** A detected app the services step offers: the provider it runs, its
 * checkbox label, the source its item carries and the address it starts with. */
export interface Found {
  service: DetectedService;
  provider: Provider;
  label: string;
  source: string;
  url: string;
}

/** The detected apps setup can connect (provider in `connectable`), in the
 * order the server sent them. The label is the provider's name, with the
 * container's when two or more share a provider ("Sonarr (sonarr-4k)"). */
export function foundServices(services: readonly DetectedService[], connectable: readonly Provider[]): Found[] {
  const known = services.flatMap((service) => {
    const provider = connectable.find((entry) => entry.id === service.provider);
    return provider ? [{ service, provider }] : [];
  });
  const shared = (id: string) => known.filter(({ service }) => service.provider === id).length > 1;
  return known.map(({ service, provider }) => ({
    service, provider, source: detectedSource(service), url: proposedUrl(service),
    label: !onHost(service) && shared(provider.id) ? `${provider.name} (${service.container})` : provider.name,
  }));
}

/** A found app's small line in "Connect a service": where it runs and the
 * address it starts with. */
export const foundLine = ({ service, url }: Pick<Found, "service" | "url">): string =>
  `${onHost(service) ? "This host" : service.container} · ${url || "Address needed"}`;

/** Found apps whose provider name, category or container matches the search. */
export function matchFound<T extends Pick<Found, "provider" | "service">>(found: readonly T[], query: string): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...found];
  return found.filter(({ provider, service }) =>
    `${provider.name} ${provider.category} ${service.container}`.toLowerCase().includes(needle));
}

/** The sources of the detected apps going on the board: an app stays ticked
 * however its item is edited later. */
export const tickedSources = (items: readonly SetupItem[]): Set<string> =>
  new Set(items.flatMap((item) => item.included && item.source?.startsWith(DETECTED) ? [item.source] : []));

/** Ticks or unticks found apps: ticking adds one service item each (made by
 * `make`, at most `limit` items in all; an excluded copy is ticked again),
 * unticking removes the items with that source. */
export function chooseFound<F extends Pick<Found, "source">>(items: readonly SetupItem[], found: readonly F[], on: boolean,
  make: (entry: F) => SetupItem, limit: number): SetupItem[] {
  const sources = new Set(found.map(({ source }) => source));
  const ours = (item: SetupItem) => !!item.source && sources.has(item.source);
  if (!on) return items.filter((item) => !ours(item));
  const present = new Set(items.flatMap((item) => item.source ? [item.source] : []));
  const next = items.map((item) => ours(item) ? { ...item, included: true } : item);
  for (const entry of found) {
    if (next.length >= limit) break;
    if (present.has(entry.source)) continue;
    present.add(entry.source);
    next.push(make(entry));
  }
  return next;
}

/** What Enter picks in "Connect a service": the one found app when the
 * catalogue matches only its provider (or nothing), else the one catalogue
 * match when no found app matches; otherwise nothing. */
export function onlyPick<F extends { provider: { id: string } }, P extends { id: string }>(found: readonly F[], catalogue: readonly P[]):
  { found: F } | { provider: P } | undefined {
  const [first] = found;
  if (first && found.length === 1 && catalogue.every(({ id }) => id === first.provider.id)) return { found: first };
  const [only] = catalogue;
  if (!found.length && only && catalogue.length === 1) return { provider: only };
}

/** The connections step's line under a detected app's name. Without the
 * detections at hand (a reload on that step) the source still names the
 * container; the host itself is detected as the container "tailnet". */
export function foundNote(source: string | undefined, services: readonly DetectedService[]): string | undefined {
  if (!source?.startsWith(DETECTED)) return;
  const key = source.slice(DETECTED.length);
  const service = services.find((entry) => detectionKey(entry) === key);
  const container = service?.container ?? key.slice(key.indexOf(":") + 1);
  if (service ? onHost(service) : container === "tailnet") return "Found on this host.";
  return `Found in the container ${container}. Check the address, then test.`;
}
