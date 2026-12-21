import { CardHeader } from "../../ui/Card.tsx";
import { useEffect, useRef, useState, useId, type ReactNode } from "react";
import { api, editingSessionRequired, getSession, refreshEditingSession } from "../../api/session.ts";
import { useRoute } from "../../app/router.ts";
import { Button } from "../../ui/Button.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { InboxIcon } from "lucide-react";
import { EmptyState, Note } from "../../ui/Note.tsx";
import { Switch } from "../../ui/Switch.tsx";
import { toast } from "../../ui/toast.ts";
import { changedFields, conflictingFields, dialogState, fieldErrors, rebaseFields, undoOnce, type Values } from "./forms.ts";
import { collectFields, Controls, endpoint, FailureNote, initialFields, saved, type Control, type Failure, type Save } from "./shared.tsx";

export type Entry = { id: string | number; item: Values; locked?: boolean; locked_reason?: string; enabled?: boolean; original?: Values };
type Snapshot = { hash: string; entries: Entry[] };
type Refresh = () => Promise<Snapshot | undefined>;
type Operation = { action: "add" | "edit" | "delete" | "reorder"; id?: Entry["id"]; item?: Values; order?: Entry["id"][] };

type Props = Snapshot & {
  kind: string;
  path: string;
  fields: Control[];
  refresh: Refresh;
  title: string;
  emptyHint?: string;
  reorder?: boolean;
  row?: (entry: Entry) => ReactNode;
  extra?: (entry: Entry) => ReactNode;
  validate?: (item: Values) => Record<string, string>;
  afterSave?: { label: string; run: (item: Values) => Promise<{ ok: boolean; message: string }> };
  renderDetails?: (item: Values) => ReactNode;
  preview?: (item: Values, entry?: Entry) => Promise<string>;
  body?: (changes: Values, input: Values, original?: Values) => Values;
  create?: (input: Values) => Values;
  renameKey?: string;
  renameRules?: (id: Entry["id"]) => string[];
  editorOnly?: boolean;
  secondaryAction?: boolean;
};

export function Collection(props: Props) {
  const { kind, title, entries, hash, path, refresh, reorder, row, extra, editorOnly } = props;
  const { search, setSearch } = useRoute();
  const selected = dialogState(search, kind);
  const entry = !selected || selected.id === null ? undefined : entries.find((item) => String(item.id) === selected.id);
  const [opened, setOpened] = useState<{ id: string; entry: Entry }>();
  if (selected?.id && entry && opened?.id !== selected.id) setOpened({ id: selected.id, entry });
  if (!selected && opened) setOpened(undefined);
  const editEntry = selected?.id === opened?.id ? opened?.entry : entry;
  const [removing, setRemoving] = useState<{ entry: Entry; hash: string }>();
  const [failure, setFailure] = useState<Failure>();
  const [busy, setBusy] = useState(false);
  const [ordering, setOrdering] = useState<Snapshot>();
  const displayed = ordering?.entries ?? entries;
  const orderConflict = !!ordering && (ordering.hash !== hash || failure?.kind === "stale");
  const refs = useRef(new Map<Entry["id"], HTMLElement>());
  const add = useRef<HTMLButtonElement>(null);
  const close = () => setSearch({ add: null, edit: null }, { replace: true });
  function focus(id?: Entry["id"]) {
    window.setTimeout(() => (id === undefined ? add.current : refs.current.get(id) ?? add.current)?.focus(), 0);
  }
  async function run(operation: Operation) {
    if (busy) return;
    setBusy(true);
    setFailure(undefined);
    const base = operation.action === "reorder" ? ordering : removing;
    const result = await api.post<Save>(endpoint(path), { base_hash: base?.hash ?? hash, ...operation });
    if (result.kind === "ok") {
      const undo = result.data.undo_token;
      setRemoving(undefined);
      const latest = await refresh();
      if (operation.action === "reorder") {
        setOrdering(undefined);
        focus();
      }
      if (undo) {
        const owner = getSession().session?.user?.name;
        const dismiss = toast(result.data.revision ? `Deleted in revision #${result.data.revision}.` : "Deleted.", {
          action: { label: "Undo", run: undoOnce(() => {
            dismiss();
            void (async () => {
              const session = await refreshEditingSession();
              if (!owner || session?.user?.name !== owner) { toast(editingSessionRequired, { kind: "bad" }); return; }
              const restored = await api.post<Save>(endpoint("undo-delete"), { name: undo });
              if (restored.kind !== "ok") { toast(restored.message, { kind: "bad" }); return; }
              saved(restored.data);
              await refresh();
            })();
          }) },
        });
      } else saved(result.data);
      if (operation.action === "delete") focus(latest?.entries[0]?.id);
      else if (operation.action === "edit") focus(operation.id);
    } else setFailure(result);
    setBusy(false);
  }
  function move(index: number, offset: number) {
    const next = [...displayed];
    const from = next[index];
    const to = next[index + offset];
    if (!from || !to) return;
    next[index] = to;
    next[index + offset] = from;
    setOrdering({ hash: ordering?.hash ?? hash, entries: next });
    setFailure(undefined);
  }
  function cancelOrder() {
    setOrdering(undefined);
    setFailure(undefined);
    if (orderConflict) void refresh();
    focus();
  }
  function saveOrder() {
    if (ordering && !orderConflict) void run({ action: "reorder", order: ordering.entries.map((item) => item.id) });
  }
  const feedback = <FailureNote failure={failure?.kind === "invalid" ? { ...failure, field: undefined } : failure} busy={busy}
    retry={() => { void refreshEditingSession().then((session) => {
      if (!session) setFailure({ kind: "sign_in", status: 401, message: editingSessionRequired });
      else if (ordering) saveOrder();
      else { setFailure(undefined); void refresh(); }
    }); }}
    rebase={ordering ? undefined : () => { void refresh().then(() => setFailure(undefined)); }} />;
  return <section className="settings-section" data-testid={`settings-${kind}-list`}>
    {!editorOnly && <>
      <CardHeader title={title} action={<Button disabled={!!ordering} ref={add} variant={props.secondaryAction ? "outline" : "default"} onClick={() => setSearch({ add: kind, edit: null })}>Add {kind}</Button>} />
      {!removing && feedback}
      {ordering && <div className="settings-actions">
        <span role="status">{orderConflict ? "The collection changed. Cancel and reorder the latest list." : "Order changes are unsaved."}</span>
        <Button disabled={busy} data-testid="collection-order-cancel" onClick={cancelOrder}>Cancel</Button>
        <Button busy={busy} disabled={orderConflict || displayed.every((item, index) => item.id === entries[index]?.id)}
          variant="default" data-testid="collection-order-save" onClick={saveOrder}>Save order</Button>
      </div>}
      {entries.length === 0 && <EmptyState compact level={3} icon={<InboxIcon aria-hidden="true" />} title={props.emptyHint ? `No ${title.toLowerCase()} yet` : "No entries yet"}>{props.emptyHint}</EmptyState>}
      <div className="settings-list">{displayed.map((item, index) => {
        const name = String(item.item.name ?? item.item.title ?? item.item.pattern ?? item.id);
        return <div className="settings-row" key={item.id} tabIndex={-1} ref={(element) => {
          if (element) refs.current.set(item.id, element); else refs.current.delete(item.id);
        }}>
          <div><h3>{name}</h3>{row?.(item)}{item.locked && <p>{item.locked_reason ?? "Read-only"}</p>}</div>
          <div className="settings-actions">
            {!ordering && item.enabled !== undefined && <Switch label="Enabled" checked={item.enabled} busy={busy} disabled={item.locked}
              onChange={(enabled) => { void run({ action: "edit", id: item.id, item: props.body?.({ enabled }, item.item) ?? { enabled } }); }} />}
            {reorder && <>
              <Button variant="ghost" size="icon" aria-label={`Move ${name} up`} disabled={busy || orderConflict || index === 0} onClick={() => move(index, -1)}>↑</Button>
              <Button variant="ghost" size="icon" aria-label={`Move ${name} down`} disabled={busy || orderConflict || index === displayed.length - 1} onClick={() => move(index, 1)}>↓</Button>
            </>}
            {!ordering && <>{extra?.(item)}
            <Button variant="ghost" aria-label={`Edit ${name}`} disabled={item.locked || busy} onClick={() => setSearch({ add: null, edit: `${kind}:${item.id}` })}>Edit</Button>
            <Button variant="ghost" aria-label={`Delete ${name}`} disabled={item.locked || busy} onClick={() => { setFailure(undefined); setRemoving({ entry: item, hash }); }}>Delete</Button></>}
          </div>
        </div>;
      })}</div>
    </>}
    {selected && (selected.id === null || editEntry) && <Edit key={selected.id ?? "new"} props={props} entry={editEntry} close={close} focus={focus} />}
    {selected && selected.id !== null && !editEntry && <Note kind="warn" action={<Button onClick={close}>Close</Button>}>This entry no longer exists.</Note>}
    <Dialog open={!!removing} title={`Delete ${kind}?`} onClose={() => { if (!busy) setRemoving(undefined); }}
      footer={<><Button onClick={() => setRemoving(undefined)} disabled={busy}>Cancel</Button>
        <Button variant="destructive" busy={busy} onClick={() => { if (removing) void run({ action: "delete", id: removing.entry.id }); }}>Delete</Button></>}>
      <p>Delete {String(removing?.entry.item.name ?? removing?.entry.item.pattern ?? removing?.entry.id ?? "")}?</p>
      {feedback}
    </Dialog>
  </section>;
}

function Edit({ props, entry, close, focus }: { props: Props; entry?: Entry; close: () => void; focus: (id?: Entry["id"]) => void }) {
  const { fields, hash, kind, path, refresh } = props;
  const formId = useId();
  const [base, setBase] = useState(() => ({ entry, hash, values: initialFields(fields, entry?.item ?? {}) }));
  const [input, setInput] = useState(base.values);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<Failure>();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState("");
  const [delivery, setDelivery] = useState<{ ok: boolean; message: string }>();
  const [rename, setRename] = useState(false);
  const dirty = Object.keys(changedFields(base.values, input)).length > 0;
  useEffect(() => {
    if (!dirty) return;
    const before = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", before);
    return () => window.removeEventListener("beforeunload", before);
  }, [dirty]);
  function check() {
    const result = collectFields(fields, input);
    Object.assign(result.errors, props.validate?.(result.values));
    setErrors(result.errors);
    setFailure(undefined);
    if (Object.keys(result.errors).length) {
      // After the render: the field may sit in "More options", which the error opens.
      const first = Object.keys(result.errors)[0] ?? "";
      window.setTimeout(() => document.getElementsByName(first)[0]?.focus(), 0);
      return undefined;
    }
    return result.values;
  }
  async function save(andRun = false) {
    if (busy || base.entry?.locked) return;
    const values = check();
    if (!values) return;
    const changed = changedFields(base.values, input);
    const patch = Object.fromEntries(Object.keys(changed).map((key) => [key, values[key]]));
    const item = base.entry ? props.body?.(patch, values, base.entry.item) ?? patch : props.create?.(values) ?? values;
    if (base.entry && !dirty) {
      if (andRun && props.afterSave) {
        setBusy(true);
        const tested = await props.afterSave.run(values);
        setDelivery(tested);
        await refresh();
        setBusy(false);
        if (!tested.ok) return;
        toast(tested.message, { kind: "ok" });
      }
      close();
      return;
    }
    const renamed = props.renameKey && patch[props.renameKey];
    if (base.entry && renamed && props.renameRules?.(base.entry.id).length && !rename) {
      setRename(true);
      return;
    }
    setBusy(true);
    const result = await api.post<Save>(endpoint(path), {
      base_hash: base.hash, action: base.entry ? "edit" : "add", id: base.entry?.id, item,
    });
    if (result.kind === "ok") {
      saved(result.data);
      const latest = await refresh();
      if (andRun && props.afterSave) {
        const tested = await props.afterSave.run(values);
        setDelivery(tested);
        await refresh();
        if (!tested.ok) {
          // Keep only this dialog's freshly entered values in memory. Later
          // opens use the server's redacted entry as usual.
          setBase({ hash: result.data.hash, values: input, entry: {
            id: String(values[props.renameKey ?? "name"] ?? base.entry?.id),
            item: { ...base.entry?.item, ...values },
          } });
          setRename(false);
          setBusy(false);
          return;
        }
        toast(tested.message, { kind: "ok" });
      }
      close();
      focus(renamed && typeof renamed === "string" ? renamed : base.entry?.id ?? latest?.entries.at(-1)?.id);
    } else {
      setFailure(result);
      if (result.kind === "invalid") {
        const field = fields.some((control) => control.key === result.field) ? result.field : undefined;
        setErrors(fieldErrors({ ...result, field }));
        if (!field) setFailure({ ...result, field });
      }
    }
    setBusy(false);
  }
  async function rebase() {
    const snapshot = await refresh();
    if (!snapshot) return;
    const previous = base.entry;
    const matches = previous && snapshot.entries.filter((item) => typeof previous.id === "number"
      ? JSON.stringify(item.item) === JSON.stringify(previous.item) : item.id === previous.id);
    const latest = matches && matches.length === 1 ? matches[0] : undefined;
    if (previous && (!latest || latest.locked)) {
      setErrors({ form: "This entry changed or disappeared. Copy your input before closing." });
      return;
    }
    const values = initialFields(fields, latest?.item ?? {});
    if (conflictingFields(base.values, input, values).length) {
      setFailure({ kind: "error", status: 409, message: "A field you edited also changed on disk. Copy your input before closing." });
      return;
    }
    setInput(rebaseFields(base.values, input, values));
    setBase({ entry: latest, hash: snapshot.hash, values });
    setErrors({});
    setFailure(undefined);
    setRename(false);
  }
  return <Dialog open wide title={`${base.entry ? "Edit" : "Add"} ${kind}`} onClose={() => { if (!busy) close(); }} guard={() => dirty}
    testId="settings-edit" cancelLabel="Cancel" footer={<>
      {props.preview && !base.entry?.locked && <Button busy={busy} onClick={async () => {
        if (busy) return;
        const item = check();
        if (item && props.preview) {
          setBusy(true);
          setPreview(await props.preview(props.create?.(item) ?? item, base.entry));
          setBusy(false);
        }
      }}>Fetch now</Button>}
      {props.afterSave && <Button busy={busy} onClick={() => { void save(true); }}>{props.afterSave.label}</Button>}
      <Button type="submit" variant="default" form={formId} busy={busy} disabled={base.entry?.locked}>{rename ? "Rename and update rules" : delivery?.ok === false ? "Save anyway" : "Save"}</Button>
    </>}>
    <form id={formId} className="settings-form form-cols" noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Controls fields={fields} disabled={busy} input={input} base={base.entry?.item ?? {}} errors={errors} onChange={(values) => { setInput(values); setRename(false); }}>
        {props.renderDetails?.(input)}
      </Controls>
      {rename && base.entry && <Note kind="warn">The rename also updates these rules: {props.renameRules?.(base.entry.id).join(", ")}</Note>}
      {errors.form && failure?.kind !== "invalid" && <Note kind="bad">{errors.form}</Note>}
      <FailureNote failure={failure} busy={busy} retry={() => { void refreshEditingSession().then((session) => { if (session?.user) void save(); else setFailure({ kind: "sign_in", status: 401, message: editingSessionRequired }); }); }} rebase={() => { void rebase(); }} />
      {delivery && <Note kind={delivery.ok ? "ok" : "bad"}>{delivery.ok ? delivery.message : `Channel saved, but the test failed. ${delivery.message} Fix the fields and retry, or choose Save anyway.`}</Note>}
      {preview && <Note kind="info">{preview}</Note>}
    </form>
  </Dialog>;
}
