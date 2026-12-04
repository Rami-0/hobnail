export type Values = Record<string, unknown>;

export function changedFields(base: Values, input: Values): Values {
  return Object.fromEntries(Object.entries(input).filter(([key, value]) => JSON.stringify(base[key]) !== JSON.stringify(value)));
}

type Option = string | { value: string };
type Choosing = {
  key: string;
  format?: string;
  default?: unknown;
  options?: readonly Option[] | ((values: Values) => readonly Option[]);
  show?: (values: Values) => boolean;
};

/**
 * A single choice must be one of its options. When another field's change
 * takes the chosen one off the list (a host rule cannot compare "equal
 * to"; Slack has no plain URL), it moves to the field's default if that is
 * offered, else to the first option. Hidden fields are left alone.
 */
export function settleChoices(fields: readonly Choosing[], values: Values): Values {
  // Copied on the first change only: an unchanged form keeps its object.
  let changed: Values | undefined;
  for (const field of fields) {
    const now = changed ?? values;
    if (!field.options || field.format === "choices" || (field.show && !field.show(now))) continue;
    const offered = (typeof field.options === "function" ? field.options(now) : field.options)
      .map((option) => typeof option === "string" ? option : option.value);
    if (!offered.length || offered.includes(String(now[field.key] ?? ""))) continue;
    changed ??= { ...values };
    changed[field.key] = typeof field.default === "string" && offered.includes(field.default) ? field.default : offered[0];
  }
  return changed ?? values;
}

export function rebaseFields(base: Values, input: Values, latest: Values): Values {
  return { ...latest, ...changedFields(base, input) };
}

export function dialogState(search: URLSearchParams, kind: string): { id: string | null } | null {
  if (search.get("add") === kind) return { id: null };
  const edit = search.get("edit");
  const prefix = kind + ":";
  return edit?.startsWith(prefix) && edit.length > prefix.length ? { id: edit.slice(prefix.length) } : null;
}

type Problem = { message: string; field?: string; line?: number; col?: number };

export function fieldErrors(input: Problem | Problem[]): Record<string, string> {
  return Object.fromEntries((Array.isArray(input) ? input : [input]).map((error) => [
    error.field ?? "form",
    error.line === undefined ? error.message : `${error.message} (line ${error.line}, column ${error.col ?? 1})`,
  ]));
}

/** A rebase must not silently overwrite another save to the same field. */
export function conflictingFields(base: Values, input: Values, latest: Values): string[] {
  const edited = changedFields(base, input);
  const unresolved = changedFields(input, latest);
  return Object.keys(changedFields(base, latest)).filter((key) => Object.hasOwn(unresolved, key) && Object.hasOwn(edited, key));
}

export function undoOnce(run: () => void): () => void {
  let pending = true;
  return () => {
    if (!pending) return;
    pending = false;
    run();
  };
}
