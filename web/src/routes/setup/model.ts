import type { BoardPayload } from "../../api/gen/BoardPayload.ts";
import type { BoardSuggestion } from "../../api/gen/BoardSuggestion.ts";
import type { SetupDocument } from "../../api/gen/SetupDocument.ts";
import type { SetupItem } from "../../api/gen/SetupItem.ts";
import type { SetupStep } from "../../api/gen/SetupStep.ts";

/** Each step's heading. `discover` is the server's step from the older
 * five-step wizard: the client never lands on it and shows a draft saved
 * there as the services step. */
export const STEPS = {
  appearance: "Pick a look",
  discover: "Choose what goes on your board",
  select: "Choose what goes on your board",
  connections: "Connect your services",
  review: "Create your board",
} satisfies Record<SetupStep, string>;

/** The step indicator's short names. */
export const STEP_NAMES: Partial<Record<SetupStep, string>> = {
  appearance: "Look",
  select: "Services",
  connections: "Connections",
  review: "Finish",
};

/** Every step in the server's order; `stepsShown` picks the ones shown. */
export const stepOrder: readonly SetupStep[] = ["appearance", "discover", "select", "connections", "review"];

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

/** The steps shown, in order: connections only when something needs it. */
export function stepsShown(items: readonly SetupItem[]): SetupStep[] {
  return needsConnections(items) ? ["appearance", "select", "connections", "review"] : ["appearance", "select", "review"];
}

/**
 * Back and Continue move to the previous or next shown step; "finish"
 * (Skip setup) goes straight to the last one. A step that is not shown
 * (a draft saved on `discover`, or on `connections` after its last service
 * was removed) moves from where it sits in the server's order.
 */
export function move(document: SetupDocument, action: "back" | "continue" | "finish"): SetupDocument {
  const shown = stepsShown(document.items);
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
