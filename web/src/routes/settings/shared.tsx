import { validWidgetLink } from "../../ui/widgetLink.ts";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { ApiResult } from "../../api/client.ts";
import { api } from "../../api/session.ts";
import { watchReadTopic, type ReadTopic } from "../../live/runtime.ts";
import { onConfigChange } from "../../live/index.ts";
import { Button } from "../../ui/Button.tsx";
import { Checkbox } from "../../ui/Checkbox.tsx";
import { ChoiceCards } from "../../ui/ChoiceCards.tsx";
import { Field, Textarea, TextInput } from "../../ui/Field.tsx";
import { Note } from "../../ui/Note.tsx";
import { SegThumb } from "../../ui/SegThumb.tsx";
import { Select } from "../../ui/Select.tsx";
import { SignInPrompt } from "../../ui/SignInPrompt.tsx";
import { Switch } from "../../ui/Switch.tsx";
import { toast } from "../../ui/toast.ts";
import { settleChoices, type Values } from "./forms.ts";
import "../../styles/sheet.css";
import "./settings.css";

export const endpoint = (path: string) => "/api/settings/" + path;
export type Failure = Exclude<ApiResult<never>, { kind: "ok" }>;
export type Save = { hash: string; revision?: number | null; warnings?: string[]; unchanged?: boolean; undo_token?: string };

export function saved(result: Save) {
  toast(result.unchanged ? "Already up to date." : "Settings saved.");
}

export function useSettings<T>(path: string, topic?: ReadTopic) {
  const [data, setData] = useState<T>();
  const [failure, setFailure] = useState<Failure>();
  const started = useRef(0);
  const applied = useRef(0);
  const load = useCallback(async (signal?: AbortSignal) => {
    const request = ++started.current;
    const result = await api.get<T>(endpoint(path), { signal });
    // Apply unless a later request has already been applied. Dropping every
    // reply but the newest one lost a caller's own reload whenever a config
    // change event started another load meanwhile (Save order showed the old
    // order until that one landed).
    if (!signal?.aborted && request > applied.current) {
      applied.current = request;
      if (result.kind === "ok") {
        setData(result.data);
        setFailure(undefined);
      } else setFailure(result);
    }
    return result;
  }, [path]);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => load(controller.signal));
    const unlisten = onConfigChange(() => { void load(controller.signal); });
    let pending: ReturnType<typeof setTimeout> | undefined;
    const unwatch = topic ? watchReadTopic(topic, () => {
      if (pending !== undefined) return;
      pending = setTimeout(() => { pending = undefined; void load(controller.signal); }, 500);
    }) : undefined;
    return () => { controller.abort(); unlisten(); unwatch?.(); clearTimeout(pending); };
  }, [load, topic]);
  return { data, failure, load };
}

export function FailureNote({ failure, retry, rebase, busy }: {
  failure?: Failure;
  retry?: () => void;
  rebase?: () => void;
  busy?: boolean;
}) {
  if (!failure || (failure.kind === "invalid" && failure.field)) return null;
  return <Note kind="bad" action={failure.kind === "sign_in" ? <SignInPrompt retry={retry} busy={busy} />
    : failure.kind === "stale" && rebase ? <Button busy={busy} onClick={rebase}>Reload and keep my input</Button> : undefined}>
    {failure.kind === "forbidden" && "Locked. "}{failure.message}
  </Note>;
}

/** A choice with its own wording; a plain string is its own label. */
export type Choice = { value: string; label: string; hint?: string; icon?: ReactNode };
/** A fixed text, or one that follows the form's values (a unit, a default). */
type Dyn<T> = T | ((values: Values) => T);
const dyn = <T,>(value: Dyn<T> | undefined, values: Values): T | undefined =>
  typeof value === "function" ? (value as (values: Values) => T)(values) : value;

export type Control = {
  key: string;
  label: string;
  hint?: Dyn<string | undefined>;
  placeholder?: Dyn<string | undefined>;
  required?: Dyn<boolean>;
  default?: unknown;
  max?: number;
  /** `cards`: one of a few explained choices. `segmented`: one of a few
   * short ones. `choices`: any number of them. */
  format?: "url" | "link" | "duration" | "number" | "list" | "choices" | "cards" | "segmented" | "paths" | "rows" | "text" | "secret" | "switch" | "code";
  options?: readonly (string | Choice)[] | ((values: Values) => readonly (string | Choice)[]);
  show?: (values: Values) => boolean;
  locked?: (base: Values) => boolean;
  validate?: (value: string) => string | undefined;
  /** Shown after the input: the value's unit. */
  unit?: Dyn<string | undefined>;
  /** Half the form's width, beside its neighbour. */
  half?: boolean;
  /** Under "More options": a field with a good default. */
  more?: boolean;
  /** What a `choices` field says when there is nothing to choose from. */
  empty?: string;
};

function choicesOf(field: Control, values: Values): Choice[] | undefined {
  const options = typeof field.options === "function" ? field.options(values) : field.options;
  return options?.map((option) => typeof option === "string" ? { value: option, label: option || "Default" } : option);
}

/** Whether the saved entry sets this field itself (then "More options" starts open). */
function isSet(field: Control, base: Values) {
  const value = base[field.key];
  if (field.format === "switch") return value !== undefined && Boolean(value) !== Boolean(field.default ?? false);
  return value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && !value.length);
}

type Pair = { key: string; label: string; value: string };

function pairs(input: unknown): Pair[] {
  try { return JSON.parse(String(input || "[]")) as Pair[]; } catch { return []; }
}

function displayValue(field: Control, value: unknown): string {
  if (value === null || value === undefined) return "";
  if ((field.format === "list" || field.format === "choices") && Array.isArray(value)) return value.join(", ");
  if (field.format === "paths" || field.format === "rows") {
    const entries = Array.isArray(value) ? value : Object.entries(value).map(([label, path]) => ({ label, value: path }));
    return JSON.stringify(entries.map(({ label, value: entry }, index) => ({ key: String(index), label, value: entry })));
  }
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function PairFields({ id, field, value, error, change }: {
  id: string; field: Control; value: string; error?: string; change: (value: string) => void;
}) {
  const entries = pairs(value);
  const update = (next: Pair[]) => change(next.length ? JSON.stringify(next) : "");
  const what = field.format === "paths" ? "field" : "row";
  const names = what === "field" ? ["Field name", "Path in the response"] : ["Label", "Value template"];
  return <fieldset className="settings-form">
    <legend>{field.label}</legend>
    {typeof field.hint === "string" && <p className="muted">{field.hint}</p>}
    {entries.map((pair) => <div key={pair.key} className="settings-pair">
      {(["label", "value"] as const).map((key, index) => <Field key={key} id={`${id}-${pair.key}-${key}`} label={names[index]}>
        <TextInput value={pair[key]} onChange={(event) => {
          update(entries.map((entry) => entry.key === pair.key ? { ...entry, [key]: event.target.value } : entry));
        }} />
      </Field>)}
      <Button aria-label={`Remove ${what}${pair.label ? ` ${pair.label}` : ""}`}
        onClick={() => update(entries.filter((entry) => entry.key !== pair.key))}>Remove</Button>
    </div>)}
    {error && <Note kind="bad">{error}</Note>}
    <div><Button onClick={() => update([...entries, { key: String(Math.max(-1, ...entries.map((entry) => Number(entry.key))) + 1), label: "", value: "" }])}>Add {what}</Button></div>
  </fieldset>;
}

export function initialFields(fields: Control[], item: Values): Values {
  return Object.fromEntries(fields.map((field) => {
    const value = item[field.key] ?? field.default;
    return [field.key, field.format === "switch" ? Boolean(value) : displayValue(field, value)];
  }));
}

export function collectFields(fields: Control[], input: Values) {
  const errors: Record<string, string> = {};
  const values: Values = {};
  for (const field of fields) {
    const { key, format } = field;
    const entered = input[key];
    // A field the form does not show is never the reason a save fails.
    const hidden = !!field.show && !field.show(input);
    if (hidden && entered === "") { values[key] = null; continue; }
    if (typeof entered === "boolean") { values[key] = entered; continue; }
    const raw = String(entered ?? "");
    const text = format === "code" ? raw : raw.trim();
    if (!text) {
      if (dyn(field.required, input) && !hidden) errors[key] = "This field is required.";
      values[key] = null;
      continue;
    }
    if (field.max && [...text].length > field.max) errors[key] = `Use at most ${field.max} characters.`;
    if (format === "link" && !validWidgetLink(text)) {
      errors[key] = "Enter a local path or an HTTP or HTTPS URL.";
    }
    if (format === "url" || (format === "link" && !text.startsWith("/"))) {
      try {
        const url = new URL(text);
        if (!["http:", "https:"].includes(url.protocol)) errors[key] = "Enter an HTTP or HTTPS URL.";
      } catch { errors[key] = "Enter an HTTP or HTTPS URL."; }
    }
    const custom = field.validate?.(text);
    if (custom) errors[key] = custom;
    values[key] = text;
    if (format === "list" || format === "choices") values[key] = text.split(",").map((entry) => entry.trim()).filter(Boolean);
    if (format === "duration") {
      if (/^\d+$/.test(text)) values[key] = Number(text);
      else if (!/^(?:(?:\d+(?:\.\d*)?|\.\d+)(?:ms|[smhd]))+$/.test(text)) errors[key] = "Enter a duration such as 30s or 5m.";
    }
    if (format === "number") {
      if (!Number.isFinite(Number(text))) errors[key] = "Enter a number.";
      else values[key] = Number(text);
    }
    if (format === "paths" || format === "rows") {
      const entries = pairs(text).filter((pair) => pair.label.trim() || pair.value.trim());
      if (entries.some((pair) => !pair.label.trim() || !pair.value.trim())) errors[key] = "Complete both values in each row.";
      else values[key] = !entries.length ? null : format === "rows"
        ? entries.map(({ label, value }) => ({ label: label.trim(), value: value.trim() }))
        : Object.fromEntries(entries.map(({ label, value }) => [label.trim(), value.trim()]));
      if (format === "paths" && new Set(entries.map((pair) => pair.label.trim())).size !== entries.length) {
        errors[key] = "Use each field name once.";
      }
    }
    if (hidden) delete errors[key];
  }
  return { values, errors };
}

export function Controls({ fields, input, base, errors, onChange, children, disabled: pending = false }: {
  fields: Control[];
  disabled?: boolean;
  input: Values;
  base: Values;
  errors: Record<string, string>;
  onChange: (next: Values) => void;
  /** Shown after the fields, above "More options". */
  children?: ReactNode;
}) {
  const id = useId();
  const visible = fields.filter((field) => !field.show || field.show(input));
  const more = visible.filter((field) => field.more);
  const [open, setOpen] = useState(() => more.some((field) => isSet(field, base)));
  const control = (field: Control) => {
    const { key, format, label } = field;
    const disabled = pending || field.locked?.(base);
    const options = choicesOf(field, input);
    // A choice that left the list with this change (a host rule has no
    // "equal to") moves to one that is offered.
    const change = (value: string | boolean) => onChange(settleChoices(fields, { ...input, [key]: value }));
    const value = String(input[key] ?? "");
    const hint = dyn(field.hint, { ...base, ...input });
    if (format === "choices") {
      const selected = value.split(",").map((entry) => entry.trim()).filter(Boolean);
      return <fieldset className="choices" key={key}>
        <legend>{label}</legend>
        {!!options?.length && <div className="choices-row">{options.map((option) => <Checkbox className="choice" label={option.label}
          key={option.value} disabled={disabled} checked={selected.includes(option.value)} onChange={(checked) =>
            change((checked ? [...selected, option.value] : selected.filter((entry) => entry !== option.value)).join(", "))} />)}</div>}
        {!options?.length && <p className="hint">{field.empty ?? "No choices available."}</p>}
        {hint && !!options?.length && <p className="hint">{hint}</p>}
        {errors[key] && <p className="fld-err">{errors[key]}</p>}
      </fieldset>;
    }
    if (format === "cards") return <ChoiceCards key={key} label={label} name={key} value={value} options={options ?? []}
      disabled={disabled} error={errors[key]} onChange={change} />;
    if (format === "segmented") return <div className="fld" role="group" aria-label={label} key={key}>
      <span className="fld-l">{label}</span>
      <div className="seg"><SegThumb />{(options ?? []).map((option) => <Button key={option.value} variant="ghost" size="sm"
        data-value={option.value} aria-pressed={value === option.value} disabled={disabled} onClick={() => change(option.value)}>{option.label}</Button>)}</div>
      {errors[key] && <p className="fld-err">{errors[key]}</p>}
    </div>;
    if (format === "paths" || format === "rows") return <PairFields key={key} id={`${id}-${key}`} field={field} value={value} error={errors[key]} change={change} />;
    if (format === "switch") return <div key={key}>
      <Switch label={label} checked={input[key] === true} onChange={change} disabled={disabled} />
      {errors[key] && <Note kind="bad">{errors[key]}</Note>}
    </div>;
    const unit = dyn(field.unit, input);
    const text = <TextInput name={key} value={value} type={format === "secret" ? "password" : "text"} autoComplete={format === "secret" ? "new-password" : undefined} placeholder={dyn(field.placeholder, input)} required={dyn(field.required, input)}
      inputMode={format === "number" ? "decimal" : format === "url" ? "url" : undefined}
      onChange={(event) => change(event.target.value)} disabled={disabled} />;
    const body = <Field key={key} id={`${id}-${key}`} label={label} error={errors[key]} hint={hint}>
      {options ? <Select label={label} value={value} onChange={change} disabled={disabled}
        options={options.map((option) => ({ value: option.value, label: option.label }))} />
        : format === "code"
          ? <Textarea name={key} className="settings-code mono" rows={14}
              wrap="soft" spellCheck={false} value={value} onChange={(event) => change(event.target.value)} disabled={disabled}
              onFocus={(event) => { event.currentTarget.dataset.indent = "1"; }}
              onKeyDown={(event) => {
                const editor = event.currentTarget;
                if (event.key === "Escape") editor.dataset.indent = "0";
                if (event.key === "Tab" && editor.dataset.indent === "1" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
                  event.preventDefault(); editor.setRangeText("  ", editor.selectionStart, editor.selectionEnd, "end"); change(editor.value);
                }
                if (key === "text" && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
                  event.preventDefault(); editor.form?.requestSubmit();
                }
              }} />
          : unit ? <span className="in-unit">{text}<span aria-hidden="true">{unit}</span></span> : text}
    </Field>;
    return field.half ? <div className="form-half" key={key}>{body}</div> : body;
  };
  return <>
    {visible.filter((field) => !field.more).map(control)}
    {children}
    {more.length > 0 && <details className="form-more" open={open || more.some((field) => errors[field.key])}
      onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>More options</summary>
      <div className="form-more-b">{more.map(control)}</div>
    </details>}
  </>;
}
