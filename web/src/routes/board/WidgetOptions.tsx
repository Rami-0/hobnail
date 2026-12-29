// A board widget's own options in its Customize panel: the provider's
// fields, read from and saved to its placement on the board. Saved as they
// change (not with the board's Save), so the tile redraws with them.
import { useEffect, useRef, useState } from "react";
import type { Provider } from "../../api/gen/Provider.ts";
import type { Widget } from "../../api/gen/Widget.ts";
import { api } from "../../api/session.ts";
import { SchemaForm } from "../../configuration/SchemaForm.tsx";
import { savedValues, schemaValues, type Values } from "../../configuration/schema.ts";
import { useContainers } from "../../live/index.ts";
import { Field } from "../../ui/Field.tsx";
import { Select } from "../../ui/Select.tsx";

type Placement = { id: string; integration: string; provider: string; widget: string; options: Values };

let catalog: Promise<Provider[] | null> | null = null;
/** The provider catalog, read once per page. */
function providers() {
  catalog ??= api.get<Provider[]>("/api/v1/providers").then((result) => {
    if (result.kind === "ok") return result.data;
    catalog = null;
    return null;
  });
  return catalog;
}

/** The log tail's container is a choice of the containers that exist. */
const BUSIEST = "__busiest";
const SAVE_AFTER = 500;
/** Words for the choice keys of Hobnail's widgets. */
const CHOICE: Record<string, string> = {
  cpu: "CPU", memory: "Memory", mem: "Memory", disk: "Disk", load1: "Load", net_rx: "Network in", net_tx: "Network out",
  temp: "Temperature", swap: "Swap", "1h": "Last hour", "6h": "Last 6 hours", "24h": "Last 24 hours",
};

export function WidgetOptions({ board, placement, onSaved }: { board: string; placement: string; onSaved: () => void }) {
  const [spec, setSpec] = useState<Widget | null>(null);
  const [values, setValues] = useState<Values>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState("");
  const [failed, setFailed] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useContainers();
  useEffect(() => {
    const controller = new AbortController();
    const query = `board=${encodeURIComponent(board)}&placement=${encodeURIComponent(placement)}`;
    void Promise.all([api.get<Placement>(`/api/v1/providers/placement?${query}`, { signal: controller.signal }), providers()]).then(([result, list]) => {
      if (controller.signal.aborted) return;
      if (result.kind !== "ok") { setFailed(result.message); return; }
      const widget = list?.find((entry) => entry.id === result.data.provider)?.widgets.find((entry) => entry.id === result.data.widget);
      if (!widget) { setFailed("This widget's options are not available."); return; }
      setSpec(widget); setValues(savedValues(widget.fields, result.data.options));
    });
    return () => { controller.abort(); if (timer.current) clearTimeout(timer.current); };
  }, [board, placement]);
  if (failed) return <p className="inspector-hint" role="status">{failed}</p>;
  if (!spec?.fields.length) return null;

  const save = async (next: Values) => {
    const checked = schemaValues(spec.fields, next);
    setErrors(checked.errors);
    if (Object.keys(checked.errors).length) { setStatus("Not saved"); return; }
    setStatus("Saving…");
    const result = await api.request("PUT", "/api/v1/providers/placement", { body: { board, placement, options: checked.values } });
    if (result.kind === "ok") { setStatus("Saved"); onSaved(); }
    else {
      setStatus("Not saved");
      setErrors(result.kind === "invalid" && result.field ? { [result.field]: result.message } : { form: result.message });
    }
  };
  const change = (id: string, value: string | boolean) => {
    const next = { ...values, [id]: value };
    setValues(next); setStatus("Saving…");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; void save(next); }, SAVE_AFTER);
  };
  // Hobnail's log tail picks from the running containers by name.
  const picksContainer = spec.fields.some((field) => field.id === "container");
  const names = live.data?.groups.flatMap((group) => group.containers.map((row) => row.name)).toSorted() ?? [];
  const current = String(values.container ?? "");
  return <div className="inspector-group widget-options" role="group" aria-label="Widget options" data-testid="widget-options">
    <span className="inspector-label">Widget options <span className="muted" role="status" data-testid="widget-options-status">{status}</span></span>
    <p className="inspector-hint">{spec.fields.some((field) => field.id === "links") ? "Apply links to save; board Cancel does not undo applied links." : "Saved as you change them; Cancel does not undo them."}</p>
    {picksContainer && <Field id="widget-opt-container" label="Container" error={errors.container} hint="Leave on Busiest to follow whichever runs hardest.">
      <Select label="Container" value={current || BUSIEST} onChange={(value) => change("container", value === BUSIEST ? "" : value)}
        options={[{ value: BUSIEST, label: "Busiest running container" }, ...(current && !names.includes(current) ? [current] : []).concat(names).map((name) => ({ value: name, label: name }))]} />
    </Field>}
    <SchemaForm id="widget-opt" schema={spec.fields.filter((field) => field.id !== "container")} values={values} errors={errors} onChange={change} choiceLabel={(choice) => CHOICE[choice]} />
    {errors.form && <p className="field-error" role="alert">{errors.form}</p>}
  </div>;
}
