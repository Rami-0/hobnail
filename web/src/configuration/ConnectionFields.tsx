import { useState, type ComponentProps } from "react";
import { SchemaForm, pinField } from "./SchemaForm.tsx";
import { hasEndpoint, visibleFields } from "./schema.ts";

/** The connection editor used both by Add/Edit integration and setup. */
export function ConnectionFields(props: ComponentProps<typeof SchemaForm>) {
  const [expanded, setExpanded] = useState(false);
  const shown = visibleFields(props.schema, props.values);
  const fields = hasEndpoint(props.schema) ? [...shown, pinField] : shown;
  const advanced = (field: (typeof fields)[number]) => field.kind === "bool" || field.id === "fingerprint";
  const hasError = fields.some((field) => advanced(field) && props.errors?.[field.id]);
  return <div className="connection-fields">
    <SchemaForm {...props} schema={fields.filter((field) => !advanced(field))} />
    {fields.some(advanced) && <details className="advanced" open={expanded || hasError} onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>Advanced</summary>
      <div><SchemaForm {...props} schema={fields.filter(advanced)} /></div>
    </details>}
  </div>;
}
