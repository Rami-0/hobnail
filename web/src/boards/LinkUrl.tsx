import { linkUrl } from "./linkUrl.ts";
import { Field, TextInput } from "../ui/Field.tsx";

export function LinkUrl({ id, label = "URL", value, optional, error, onChange }: {
  id: string; label?: string; value?: string; optional?: boolean; error?: string; onChange?: (value: string) => void;
}) {
  return <Field id={id} label={label} error={error}><TextInput name="url" type="text" inputMode="url" required={!optional}
    maxLength={2048} value={value} onBlur={() => { const next = linkUrl(value ?? ""); if (next && next !== value) onChange?.(next); }} onChange={onChange && ((e) => onChange(e.target.value))} /></Field>;
}
