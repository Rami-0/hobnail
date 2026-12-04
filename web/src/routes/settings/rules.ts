// Alert rules as the form shows them, and as a sentence in the list.
//
// The config has four exclusive threshold keys (`above`, `below`, `equals`,
// `not_equals`). The form asks one question instead: "alert when it is
// [above] [90]" (`compare` + `limit`, which exist only in the form).
import type { Values } from "./forms.ts";

export type Choice = { value: string; label: string; hint?: string };

export const RULE_TYPES: readonly Choice[] = [
  { value: "container", label: "Container problem", hint: "A container stops, crashes, turns unhealthy or keeps restarting." },
  { value: "host", label: "Host resource", hint: "Disk, memory, CPU or temperature crosses a limit." },
  { value: "http", label: "Website check", hint: "A URL stops answering the way it should." },
  { value: "log_match", label: "Log line", hint: "A pattern shows up in container logs." },
  { value: "widget", label: "Widget value", hint: "A value read by a widget crosses a limit." },
];

/** `on` conditions of a container rule: the form's label and the sentence's verb. */
export const CONDITIONS: readonly (Choice & { verb: string })[] = [
  { value: "stopped", label: "Stops", verb: "stops" },
  { value: "exit_nonzero", label: "Exits with an error", verb: "exits with an error" },
  { value: "unhealthy", label: "Turns unhealthy", verb: "turns unhealthy" },
  { value: "restarting", label: "Keeps restarting", verb: "keeps restarting" },
];
/** What the server watches when `on` is not set (alerts::rules DEFAULT_ON). */
export const DEFAULT_ON = ["stopped", "unhealthy", "restarting"];

export const METRICS: readonly (Choice & { unit: string; noun: string })[] = [
  { value: "disk", label: "Disk", unit: "%", noun: "disk usage" },
  { value: "memory", label: "Memory", unit: "%", noun: "memory use" },
  { value: "cpu", label: "CPU", unit: "%", noun: "CPU use" },
  { value: "temp", label: "Temperature", unit: "°C", noun: "the temperature" },
];

export const THRESHOLDS = ["above", "below", "equals", "not_equals"] as const;
export type Threshold = (typeof THRESHOLDS)[number];
const COMPARE: Record<Threshold, { label: string; verb: string }> = {
  above: { label: "above", verb: "goes above" },
  below: { label: "below", verb: "drops below" },
  equals: { label: "equal to", verb: "is" },
  not_equals: { label: "not equal to", verb: "is not" },
};

const has = (value: unknown) => value !== undefined && value !== null && value !== "";
const isThreshold = (value: unknown): value is Threshold => THRESHOLDS.includes(value as Threshold);
export const hasThreshold = (type: unknown) => type === "host" || type === "widget";

/** The comparisons a rule type offers: a host metric is a number, a widget value may be anything. */
export function compareChoices(type: unknown): Choice[] {
  return (type === "widget" ? THRESHOLDS : THRESHOLDS.slice(0, 2)).map((value) => ({ value, label: COMPARE[value].label }));
}

export const unitOf = (metric: unknown) => METRICS.find((entry) => entry.value === metric)?.unit;

/** A saved rule with the form's `compare` and `limit` beside its own keys. */
export function ruleForm(item: Values): Values {
  const key = THRESHOLDS.find((candidate) => has(item[candidate]));
  return key ? { ...item, compare: key, limit: item[key] } : item;
}

function thresholdValue(key: Threshold, limit: unknown): unknown {
  if (key === "above" || key === "below") return Number(limit);
  if (typeof limit !== "string") return limit;
  try { return JSON.parse(limit) as unknown; } catch { return limit; }
}

/**
 * The request for a rule: `changes` (what the form changed, or every field
 * of a new rule) with `compare` and `limit` turned back into the one
 * threshold key, and every key the rule's type no longer shows removed.
 * `hidden` are the form's keys not shown for `input`.
 */
export function ruleRequest(changes: Values, input: Values, hidden: string[], original?: Values): Values {
  const { compare, limit, ...rest } = changes;
  const result: Values = { name: input.name, type: input.type, ...rest };
  if (original) for (const key of hidden) if (has(original[key])) result[key] = null;
  delete result.compare;
  delete result.limit;
  const chosen = hasThreshold(input.type) && isThreshold(input.compare) && has(input.limit) ? input.compare : undefined;
  // Only a change of the comparison, the limit or the type rewrites the
  // threshold: the row's on/off switch sends `enabled` and nothing else.
  const touched = compare !== undefined || limit !== undefined || (original !== undefined && input.type !== original.type);
  if (touched) {
    for (const key of THRESHOLDS) if (original && has(original[key]) && key !== chosen) result[key] = null;
    if (chosen) result[chosen] = thresholdValue(chosen, input.limit);
  }
  return result;
}

/** What the form itself can tell is wrong, by field. */
export function ruleErrors(input: Values): Record<string, string> {
  const errors: Record<string, string> = {};
  if (hasThreshold(input.type)) {
    const numeric = input.compare === "above" || input.compare === "below";
    if (!has(input.limit)) errors.limit = "Enter a value.";
    else if (numeric && !Number.isFinite(Number(input.limit))) errors.limit = "Enter a number.";
    if (!compareChoices(input.type).some((choice) => choice.value === input.compare)) errors.compare = "Pick a comparison.";
  }
  if (input.type === "container" && !has(input.on)) errors.on = "Pick at least one.";
  if (input.type === "log_match" && !has(input.containers) && !has(input.stack)) errors.containers = "Set Containers, Compose stack, or both.";
  return errors;
}

const list = (value: unknown): string[] => Array.isArray(value) ? value.map(String) : has(value) ? [String(value)] : [];
const orList = (items: string[]) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
const duration = (value: unknown) => typeof value === "number" ? `${value}s` : String(value);
const show = (value: unknown) => typeof value === "string" ? value : JSON.stringify(value);

/** A saved rule in one sentence: "When disk usage goes above 90% for 5m". */
export function ruleSummary(item: Values): string {
  const key = THRESHOLDS.find((candidate) => has(item[candidate]));
  const crossing = key ? `${COMPARE[key].verb} ${show(item[key])}` : "crosses its limit";
  const scope = list(item.containers);
  const containers = scope.length && !scope.includes("*") ? `a container matching ${scope.join(", ")}` : "any container";
  let text: string;
  switch (item.type) {
    case "container": {
      const on = has(item.on) ? list(item.on) : DEFAULT_ON;
      text = `When ${containers} ${orList(CONDITIONS.filter((entry) => on.includes(entry.value)).map((entry) => entry.verb)) || "has a problem"}`;
      break;
    }
    case "host": {
      const metric = METRICS.find((entry) => entry.value === item.metric);
      const disk = item.metric === "disk" && has(item.disk) ? ` on ${String(item.disk)}` : "";
      text = `When ${metric?.noun ?? "a host metric"}${disk} ${crossing}${key && metric ? metric.unit : ""}`;
      break;
    }
    case "http":
      text = `When ${has(item.url) ? String(item.url).replace(/^https?:\/\//, "").replace(/\/$/, "") : "the URL"} stops answering as expected`;
      break;
    case "log_match": {
      const where = has(item.stack) ? `the ${String(item.stack)} stack` : containers;
      text = `When ${where} logs ${has(item.pattern) ? `“${String(item.pattern)}”` : "a matching line"}`;
      break;
    }
    case "widget":
      text = `When ${[item.widget, item.field].filter(has).map(String).join(" › ") || "a widget value"} ${crossing}`;
      break;
    default:
      text = String(item.type ?? "Rule");
  }
  return has(item.for) && duration(item.for) !== "0s" ? `${text} for ${duration(item.for)}` : text;
}

/** Where a rule's alerts go, for the list. */
export function ruleDelivery(item: Values): string {
  const channels = list(item.channels);
  return channels.length ? `Sent to ${channels.join(", ")}` : "Shown on this page only";
}
