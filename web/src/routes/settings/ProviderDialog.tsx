import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { IntegrationInput } from "../../api/gen/IntegrationInput.ts";
import type { IntegrationVerdict } from "../../api/gen/IntegrationVerdict.ts";
import type { IntegrationView } from "../../api/gen/IntegrationView.ts";
import type { Provider } from "../../api/gen/Provider.ts";
import { api } from "../../api/session.ts";
import { origin } from "../../boards/document.ts";
import { SchemaForm, pinField } from "../../configuration/SchemaForm.tsx";
import { connectionValues, hasEndpoint, initial, schemaValues, visibleFields, type Values } from "../../configuration/schema.ts";
import { Button } from "../../ui/Button.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Field, TextInput } from "../../ui/Field.tsx";
import { Note } from "../../ui/Note.tsx";
import { ServiceIcon } from "../../ui/ServiceIcon.tsx";
import { Switch } from "../../ui/Switch.tsx";
import { Steps } from "../../ui/Steps.tsx";
import { brandColor } from "../../ui/brand.ts";
import { WidgetPreview } from "../../ui/WidgetPreview.tsx";
import { ArrowRightIcon, BookOpenIcon, PlusIcon, ZapIcon } from "lucide-react";
import type { CSSProperties } from "react";
import { matchesConnectionTest, type ConnectionTest } from "./connection-test.ts";
import type { Prefill } from "../../integrations/detected.ts";

const brand = (color: string) => ({ "--brand": brandColor(color) }) as CSSProperties;
const advanced = (field: { id: string; kind: string }) => field.kind === "bool" || field.id === "fingerprint";

/** A feed's name is optional: it goes by its own title until named. */
const optionalName = (entry: Provider | undefined) => entry?.id === "feed";
/** The name field's starting text: empty for a feed that kept the provider's name. */
const startName = (entry: Provider | undefined, name: string) => optionalName(entry) && name === entry?.name ? "" : name;

/** The connect step for a provider with these values, as a detected
 * service or the board picker's catalog starts it. */
function startValues(entry: Provider, prefill?: Prefill): Values {
  return { ...initial(entry.fields), ...(prefill?.url ? { base_url: prefill.url } : {}) };
}

/** The one connection form. From Settings › Integrations it edits, tests
 * and saves a saved connection (`item`). From a board's Add picker it
 * connects a new service (`prefill`), then chooses its widgets and adds
 * them to the picker's board and section (`board`): a connection is made
 * here only because a widget needs it. */
export default function ProviderDialog({ providers, item, icons, onClose, onSaved, prefill, board, onSaving, onSaveFailed }: {
  onSaving?: () => void; onSaveFailed?: () => void;
  providers: Provider[]; item: IntegrationView | null;
  icons: boolean; onClose: () => void; onSaved: () => void;
  /** The new connection's provider and any detected URL. */
  prefill?: Prefill;
  /** Where the new connection's widgets go. */
  board?: { id: string; section: number };
}) {
  const preset = prefill ? providers.find((p) => p.id === prefill.provider) : undefined;
  const provider = providers.find((p) => p.id === item?.kind) ?? preset;
  const [showAdvanced, setShowAdvanced] = useState(false);
  const verdictRef = useRef<HTMLDivElement>(null);
  const [name, setName] = useState(startName(provider, item?.name ?? (preset && prefill ? prefill.name || preset.name : "")));
  const [icon, setIcon] = useState(item?.admin?.icon ?? "");
  const [config, setConfig] = useState<Values>(() => item ? {
    ...item.admin?.options, base_url: item.admin?.base_url,
    enabled: item.enabled, fingerprint: item.admin?.fingerprint,
  } : preset ? startValues(preset, prefill) : {});
  const bound = item?.admin?.credentials;
  const [cleared, setCleared] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const revision = useRef(0);
  const [tested, setTested] = useState<{ key: ConnectionTest; result: IntegrationVerdict }>();
  const connectionKey = () => ({ url: String(config.base_url ?? ""), pin: String(config.fingerprint ?? "").trim(), revision: revision.current });
  const verdict = tested?.result;
  useEffect(() => { if (verdict) verdictRef.current?.scrollIntoView({ block: "nearest", behavior: "instant" }); }, [verdict]);
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [selected, setSelected] = useState<Record<string, Values | undefined>>(() => preset
    ? Object.fromEntries(preset.widgets.filter((w) => w.recommended).map((w) => [w.id, initial(w.fields)])) : {});
  const [widgetErrors, setWidgetErrors] = useState<Record<string, Record<string, string>>>({});
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      const fields = form.current?.querySelectorAll<HTMLInputElement>(".provider-settings input:not([type=checkbox])");
      const target = [...fields ?? []].find((input) => input.required && !input.value) ?? fields?.[0];
      target?.focus();
    }, 60);
    return () => clearTimeout(timer);
  }, []);

  useLayoutEffect(() => {
    if (Object.keys(choosing ? widgetErrors : errors).length) {
      form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
  }, [errors, widgetErrors, choosing]);

  const rows = provider?.widgets.map((widget) => ({ widget, id: widget.id, options: initial(widget.fields), label: widget.name })) ?? [];

  function change(key: string, value: string | boolean) {
    revision.current++;
    setTested(undefined);
    if (value && cleared[key]) setCleared({ ...cleared, [key]: false });
    setConfig((previous) => {
      if (key === "base_url" && origin(String(previous.base_url ?? "")) !== origin(String(value))) {
        return { ...previous, ...Object.fromEntries(provider?.fields.filter((f) => f.kind === "secret").map((f) => [f.id, ""]) ?? []), base_url: value, fingerprint: "" };
      }
      return { ...previous, [key]: value };
    });
  }

  async function submit(test: boolean) {
    if (!provider || busy) return;
    // From the picker, Enter on the connect step tests, then moves on.
    if (!test && board && !item && !choosing) {
      if (next) setChoosing(true);
      else await submit(true);
      return;
    }
    const { errors: connectionErrors, ...connection } = connectionValues(visibleFields(provider.fields, config), config, bound, cleared);
    const fingerprint = String(config.fingerprint ?? "").trim();
    if (fingerprint && (!/^[0-9a-f]{64}$/i.test(fingerprint) || !connection.base_url.startsWith("https://"))) {
      connectionErrors.fingerprint = "Use HTTPS and enter 64 hexadecimal digits.";
    }
    if (!name.trim() && !optionalName(provider)) connectionErrors.name = "Enter an instance name.";
    setErrors(connectionErrors);
    if (Object.keys(connectionErrors).length) {
      setChoosing(false);
      return;
    }

    const widgetFields: Record<string, Record<string, string>> = {};
    const widgets = choosing && board ? rows.flatMap(({ widget, id }) => {
      if (!selected[id]) return [];
      const fields = schemaValues(widget.fields, selected[id] ?? {});
      if (Object.keys(fields.errors).length) widgetFields[id] = fields.errors;
      return [{ id: widget.id, options: fields.values }];
    }) : [];
    setWidgetErrors(widgetFields);
    if (Object.keys(widgetFields).length) return;

    const integration: IntegrationInput = {
      kind: provider.id, name: name.trim() || provider.name, ...connection, icon: icon || null, fingerprint: fingerprint || null,
    };
    setBusy(true);
    if (test) {
      const key = connectionKey();
      const result = await api.post<IntegrationVerdict>("/api/v1/providers/test", { integration, integration_id: item?.id });
      if (matchesConnectionTest(key, connectionKey())) {
        if (result.kind === "ok") setTested({ key, result: result.data });
        else setErrors({ [result.kind === "invalid" ? result.field ?? "form" : "form"]: result.message });
      }
    } else {
      onSaving?.();
      const result = item || !board
        ? await api.request(item ? "PUT" : "POST", item ? `/api/v1/integrations/${item.id}` : "/api/v1/integrations", { body: integration })
        : await api.post("/api/v1/providers/install", { integration, board_id: board.id, section: board.section, add: true, widgets });
      if (result.kind === "ok") onSaved();
      else {
        onSaveFailed?.();
        const field = result.kind === "invalid" ? result.field : undefined;
        const [, index, option] = /^widgets\.(\d+)\.(.+)$/.exec(field ?? "") ?? [];
        const widget = widgets[Number(index)];
        if (widget && option) {
          setWidgetErrors({ [widget.id]: { [option]: result.message } });
        } else if (field && (provider.fields.some((entry) => entry.id === field) || ["fingerprint", "name", "icon"].includes(field))) {
          setErrors({ [field]: result.message });
          setChoosing(false);
        } else {
          setErrors({ form: result.message });
        }
      }
    }
    setBusy(false);
  }

  const step = choosing ? 1 : 0;
  // Next after a test, passing or not: a service that is down still gets
  // its tiles (they show its state), as setup allows.
  const next = !item && !!board && !!verdict;
  const shown = provider ? visibleFields(provider.fields, config) : [];
  const schema = provider && hasEndpoint(provider.fields) ? [...shown, pinField] : shown;
  const formProps = { values: config, errors, onChange: change, bound, cleared, onClear: item ? (key: string) => {
    change(key, "");
    setCleared({ ...cleared, [key]: !cleared[key] });
  } : undefined };
  if (!provider) return null;
  return <Dialog open wide className="integration-dialog" title={choosing ? `Add ${provider.name} to the board` : item ? "Edit integration" : `Connect ${provider.name}`}
    onClose={() => { if (!busy) onClose(); }} testId="integration-form" cancelLabel={choosing ? undefined : "Cancel"} footer={<>
      {choosing && <Button onClick={() => setChoosing(false)} disabled={busy}>Back</Button>}
      {!choosing && <Button busy={busy} disabled={config.enabled === false} data-testid="provider-draft-test" icon={<ZapIcon aria-hidden="true" />} onClick={() => void submit(true)}>Test connection</Button>}
      {!choosing && (item || !board) && <Button type="submit" form="integration-form" variant="default" busy={busy}>{item ? "Save" : "Save connection"}</Button>}
      {!choosing && board && !item && <Button variant="default" data-testid="provider-next" disabled={busy || !next} trailingIcon={<ArrowRightIcon aria-hidden="true" />}
        title={next ? undefined : "Test the connection first"} onClick={() => setChoosing(true)}>Next</Button>}
      {choosing && <Button type="submit" form="integration-form" variant="default" busy={busy} data-testid="provider-add" icon={<PlusIcon aria-hidden="true" />}>Add to board</Button>}
    </>}>
    {!item && board && <Steps steps={["Connect", "Choose widgets"]} current={step} />}
    <form ref={form} id="integration-form" noValidate onSubmit={(e) => { e.preventDefault(); void submit(false); }}>
      {/* Implicit Enter needs a submit control even before Next is enabled. */}
      <Button type="submit" hidden tabIndex={-1} disabled={busy}>Continue</Button>
      {choosing ? <>
        <p className="muted">The connection is saved to Settings › Integrations; these tiles go on the board.</p>
        <div className="widget-gallery" data-testid="widget-gallery">{rows.map(({ widget, id, label, options }) =>
          <WidgetPreview key={id} widget={widget} icon={provider.icon} color={provider.color} title={provider.name}>
            <div className="widget-choice" data-on={selected[id] ? "" : undefined}>
              <Switch checked={!!selected[id]} label={`Add ${label}`} onChange={(checked) => setSelected({
                ...selected, [id]: checked ? options : undefined,
              })} />
              {selected[id] && <SchemaForm id={id} schema={widget.fields} values={selected[id] ?? {}} errors={widgetErrors[id]}
                onChange={(key, value) => setSelected({ ...selected, [id]: { ...selected[id], [key]: value } })} />}
            </div>
          </WidgetPreview>)}</div>
      </> : <>
        <div className="provider-head" style={brand(provider.color)}><ServiceIcon tint name={provider.icon} title={provider.name} enabled={icons} />
          <div><small>{provider.category}</small><strong>{provider.name}</strong><p>{provider.description}</p></div>
          <a href={provider.docs} target="_blank" rel="noreferrer"><BookOpenIcon aria-hidden="true" />Setup guide<span className="sr"> (opens in a new tab)</span></a></div>
        <div className="provider-connect" data-aside={item ? undefined : ""}><div className="provider-settings">
        <Field label={optionalName(provider) ? "Name (optional)" : "Name"} id="integration-name" error={errors.name} hint={optionalName(provider) ? "Leave empty to use the feed's own title, or its host." : "How it is labelled on boards."}>
          <TextInput name="name" required={!optionalName(provider)} maxLength={80} value={name} placeholder={optionalName(provider) ? item?.display_name ?? "The feed's title" : undefined} onChange={(e) => setName(e.target.value)} /></Field>
        {item && <Field label="Icon name" id="integration-icon" error={errors.icon}><TextInput name="icon" value={icon} onChange={(e) => setIcon(e.target.value)} /></Field>}
        <SchemaForm id="integration" schema={schema.filter((field) => !advanced(field))} {...formProps} />
        {schema.some(advanced) && <details className="advanced" open={showAdvanced || schema.some((field) => advanced(field) && !!errors[field.id])} onToggle={(e) => setShowAdvanced(e.currentTarget.open)}>
          <summary>Advanced</summary>
          <div><SchemaForm id="integration" schema={schema.filter(advanced)} {...formProps} /></div>
        </details>}
        {!verdict && config.enabled !== false && <Note kind="info">This connection has not been tested with these settings. Test it before saving to check that its widgets can load.</Note>}
        {verdict && <div ref={verdictRef}><Note testId="provider-draft-verdict" kind={verdict.ok ? "ok" : "warn"}>
          <strong>{verdict.ok ? `Connected in ${verdict.latency_ms} ms.` : "Hobnail could not connect."}</strong>{!verdict.ok && ` ${verdict.message}`}
          {!verdict.ok && <p>Saving keeps this unavailable connection. Its widgets will show an error until the connection works.</p>}
          {verdict.ok && next && <p>Next, choose which widgets to add.</p>}
          {verdict.fingerprint && <><p>Compare this fingerprint with the certificate on your service.</p><p className="wrap"><code>{verdict.fingerprint}</code></p>
            <Button onClick={() => {
              if (tested && matchesConnectionTest(tested.key, connectionKey())) change("fingerprint", verdict.fingerprint ?? "");
            }}>Confirm and pin fingerprint</Button></>}
        </Note></div>}
        </div>
        {!item && <aside className="provider-widgets" aria-labelledby="provider-widgets-title">
          <h3 id="provider-widgets-title">Widgets you can add</h3>
          <p className="muted">Previews use example data. You choose widgets after connecting.</p>
          {provider.widgets.map((widget) => <WidgetPreview compact key={widget.id} widget={widget} icon={provider.icon} color={provider.color} title={provider.name} />)}
        </aside>}
        </div>
      </>}
      {errors.form && <Note kind="bad">{errors.form}</Note>}
    </form>
  </Dialog>;
}
