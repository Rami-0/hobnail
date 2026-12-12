import { Link2Icon, PlugIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { BoardSuggestion } from "../../api/gen/BoardSuggestion.ts";
import type { ApiResult } from "../../api/client.ts";
import type { DetectedService } from "../../api/gen/DetectedService.ts";
import { api } from "../../api/session.ts";
import type { IntegrationView } from "../../api/gen/IntegrationView.ts";
import type { IntegrationVerdict } from "../../api/gen/IntegrationVerdict.ts";
import type { SetupCredentialChange } from "../../api/gen/SetupCredentialChange.ts";
import type { SetupDiscovery } from "../../api/gen/SetupDiscovery.ts";
import type { SetupDocument } from "../../api/gen/SetupDocument.ts";
import type { SetupDraft } from "../../api/gen/SetupDraft.ts";
import type { SetupItem } from "../../api/gen/SetupItem.ts";
import type { SetupResult } from "../../api/gen/SetupResult.ts";
import type { SetupTarget } from "../../api/gen/SetupTarget.ts";
import type { SetupUpdate } from "../../api/gen/SetupUpdate.ts";
import { DOCKER_DOCS } from "../../app/docs.ts";
import { navigate } from "../../app/router.ts";
import { applyTheme, currentTheme, isTheme, THEME_LABEL } from "../../app/theme.ts";
import { origin, payloadIdentity } from "../../boards/document.ts";
import { LinkUrl } from "../../boards/LinkUrl.tsx";
import { Button } from "../../ui/Button.tsx";
import { Card, CardContent } from "../../ui/Card.tsx";
import { CardButton } from "../../ui/CardButton.tsx";
import { Checkbox } from "../../ui/Checkbox.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Field, TextInput } from "../../ui/Field.tsx";
import { Note } from "../../ui/Note.tsx";
import { Select } from "../../ui/Select.tsx";
import { PageHeader } from "../../ui/PageHeader.tsx";
import { ServiceIcon } from "../../ui/ServiceIcon.tsx";
import { Steps } from "../../ui/Steps.tsx";
import { SchemaForm, pinField } from "../../configuration/SchemaForm.tsx";
import { ConnectionFields } from "../../configuration/ConnectionFields.tsx";
import { connectionValues, hasEndpoint, schemaValues, initial as defaults } from "../../configuration/schema.ts";
import type { Provider } from "../../api/gen/Provider.ts";
import { ThemeCards } from "../../app/ThemeCards.tsx";
import { chooseFound, foundLine, foundNote, foundServices, groupSuggestions, hasConnection, incompleteField, kindLabel, matchFound, missingCredential, move, onlyPick,
  selectedGroups, shownStep, STEP_NAMES, stepsShown, STEPS, suggestedGroup, tickedSources, type Found } from "./model.ts";
import "../../styles/sheet.css";
import { STARTER_RULES, starterRules } from "./starter-rules.ts";
import type { Save } from "../settings/shared.tsx";
import "./setup.css";

const PATH = "/api/v1/onboarding";

function openBoard(id: string) {
  window.location.replace(`/app/boards/${id}`);
}

// The draft load runs once per page: Retry loads the page again, and with
// an expired session the reload goes to sign-in and back here.
const retry = () => window.location.reload();

export default function SetupPage() {
  const [draft, setDraft] = useState<SetupDraft>();
  const [error, setError] = useState<Failed>();
  useEffect(() => {
    const controller = new AbortController();
    void api.get<SetupDraft>(`${PATH}/draft`, { signal: controller.signal }).then((response) => {
      if (controller.signal.aborted) return;
      if (response.kind === "ok") {
        if (response.data.board_id) openBoard(response.data.board_id);
        else setDraft(response.data);
      } else setError(response);
    });
    return () => controller.abort();
  }, []);
  if (draft) return <Wizard initial={draft} />;
  return <main id="main" className="page narrow">
    <PageHeader title="Set up Hobnail" />
    {error ? <Note kind="bad" action={<><Button onClick={retry}>{error.kind === "sign_in" ? "Sign in" : "Retry"}</Button>
      <a className="btn btn-link" href="/app">Go to Home</a></>}>
      {error.kind === "error" && error.status === 404 ? "There is no guided setup draft for this account." : error.message}</Note> : <p role="status">Loading setup draft…</p>}
  </main>;
}

/** Items Hobnail keeps in one setup (the server's limit). */
const ITEM_LIMIT = 512;

const identityOf = (item: SetupItem) => item.target.kind === "board" ? payloadIdentity(item.target.payload) : null;

function newItem(target: SetupTarget, name: string, group = ""): SetupItem {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("");
  return { id, name, group, target, included: true };
}

/** A detected app as a service item: its proposed address (maybe none yet),
 * the provider's defaults, and where it was found. */
function foundItem({ provider, url, label, source }: Found): SetupItem {
  const { enabled, options } = connectionValues(provider.fields, defaults(provider.fields));
  return { ...newItem({ kind: "provider", provider: provider.id, base_url: url, enabled, options }, label), source };
}

// `draft`: a failed draft save, holding the step it was saving, which
// "Retry save" saves again (`signIn`: with the typed sign-in details).
type Failure = { rules?: boolean; message: string; stale?: boolean; draft?: SetupDocument["step"]; signIn?: boolean; item?: string; field?: string };
type Failed = Exclude<ApiResult<unknown>, { kind: "ok" }>;

function setupFailure(result: Failed, draft?: SetupDocument["step"]): Failure {
  const [, item, ...parts] = result.kind === "invalid" ? result.field?.split(".") ?? [] : [];
  const field = parts.join(".") || undefined;
  return { message: result.message, stale: result.kind === "stale", draft, item, field };
}

function Wizard({ initial }: { initial: SetupDraft }) {
  const [integrations, setIntegrations] = useState<IntegrationView[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [catalogError, setCatalogError] = useState("");
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void api.get<Provider[]>("/api/v1/providers", { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (result.kind === "ok") {
        setProviders(result.data);
        setCatalogError("");
      } else setCatalogError(result.message);
    });
    void api.get<IntegrationView[]>("/api/v1/integrations", { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (result.kind === "ok") setIntegrations(result.data);
      else setCatalogError(result.message);
    });
    return () => controller.abort();
  }, [catalogAttempt]);
  const [draft, setDraft] = useState(initial);
  const [doc, setDoc] = useState(initial.document);
  const [credentials, setCredentials] = useState<Record<string, SetupCredentialChange>>({});
  const [discovery, setDiscovery] = useState<SetupDiscovery>();
  const [discoveryError, setDiscoveryError] = useState("");
  const [detections, setDetections] = useState<DetectedService[]>([]);
  const [scan, setScan] = useState(0);
  const [checking, setChecking] = useState(false);
  const [selectedRules, setSelectedRules] = useState<string[]>([]);
  const [addedRules, setAddedRules] = useState<string[]>([]);
  const [bulk, setBulk] = useState<{ suggestions: BoardSuggestion[]; apps: Found[] }>();
  const [query, setQuery] = useState("");
  const [connectOpen, setConnectOpen] = useState(false);
  const [providerQuery, setProviderQuery] = useState("");
  const [focusItem, setFocusItem] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure>();
  const [verdicts, setVerdicts] = useState<Record<string, IntegrationVerdict | string>>({});
  const [departure, setDeparture] = useState<{ to?: string }>();
  const leaving = useRef(false);
  const savingRef = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const step = shownStep(doc.step);
  const dirty = doc !== draft.document;
  const credentialPending = Object.keys(credentials).length > 0;
  const shownSteps = stepsShown();
  const stepIndex = shownSteps.indexOf(step);
  const chosenTheme = doc.theme ?? draft.theme_default;

  useEffect(() => {
    if (!credentialPending) return;
    const navigation = (event: Event) => {
      if (leaving.current) return;
      event.preventDefault();
      setDeparture({ to: (event as CustomEvent<string>).detail });
    };
    const unload = (event: BeforeUnloadEvent) => {
      if (leaving.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("rh:navigate", navigation);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("rh:navigate", navigation);
      window.removeEventListener("beforeunload", unload);
    };
  }, [credentialPending]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
    heading.current?.focus({ preventScroll: true });
  }, [step]);

  useEffect(() => {
    if (failure?.item) document.querySelector<HTMLElement>('.setup-fields [aria-invalid="true"]')?.focus();
  }, [failure, step]);

  useEffect(() => {
    if (!isTheme(chosenTheme)) return;
    const previous = currentTheme();
    applyTheme(chosenTheme);
    return () => applyTheme(previous);
  }, [chosenTheme]);

  const showDiscovery = step === "select";
  useEffect(() => {
    if (!showDiscovery) return;
    const controller = new AbortController();
    setChecking(true);
    void api.get<SetupDiscovery>(`${PATH}/discovery`, { signal: controller.signal }).then((response) => {
      if (controller.signal.aborted) return;
      setChecking(false);
      if (response.kind === "ok") {
        setDiscovery(response.data);
        setDiscoveryError("");
      } else setDiscoveryError(response.message);
    });
    // Apps Hobnail can read among the containers (unscoped admins only); a
    // failed or refused answer just means none to offer.
    void api.get<DetectedService[]>("/api/v1/providers/detected", { signal: controller.signal }).then((response) => {
      if (!controller.signal.aborted) setDetections(response.kind === "ok" ? response.data : []);
    });
    return () => controller.abort();
  }, [showDiscovery, scan]);

  // A row just added by hand: its name field takes focus.
  useEffect(() => {
    if (!focusItem) return;
    const field = document.getElementById(`${focusItem}-name`);
    if (field instanceof HTMLInputElement) {
      field.focus();
      field.select();
    }
    setFocusItem(undefined);
  }, [focusItem]);

  async function persist(next: SetupDocument, changes: SetupCredentialChange[] = []) {
    if (savingRef.current) return null;
    if (next === draft.document && !changes.length) return draft;
    savingRef.current = true;
    setSaving(true);
    const body: SetupUpdate = { revision: draft.revision, document: {
      ...next, items: next.items.map((item) => {
        const target = item.target;
        const provider = providerFor(item);
        const widget = provider?.widgets.find((entry) => entry.recommended);
        const widget_options = widget ? schemaValues(widget.fields, { ...defaults(widget.fields), ...item.widget_options }).values : item.widget_options;
        if (target.kind === "board") return { ...item, widget_options };
        const { options } = connectionValues(provider?.fields ?? [], { ...target.options, ...target });
        return { ...item, widget_options, target: { ...target, options: { ...target.options, ...options } } };
      }),
    }, credentials: changes };
    const response = await api.request<SetupDraft>("PUT", `${PATH}/draft`, { body });
    savingRef.current = false;
    setSaving(false);
    if (response.kind !== "ok") {
      setFailure({ ...setupFailure(response, next.step), signIn: changes.length > 0 });
      return null;
    }
    setDraft(response.data);
    // Edits made while an autosave was in flight still need saving.
    setDoc((latest) => latest === doc ? response.data.document : latest);
    if (changes.length) setCredentials((latest) => Object.fromEntries(
      Object.entries(latest).filter(([, entry]) => !changes.includes(entry)),
    ));
    setFailure((current) => current?.item && !current.draft ? current : undefined);
    return response.data;
  }

  useEffect(() => {
    if (!dirty || saving || busy || failure?.draft) return;
    const timer = window.setTimeout(() => { void persist(doc); }, 500);
    return () => window.clearTimeout(timer);
    // The current document and revision are the inputs to the autosave.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, draft, dirty, saving, busy, failure]);

  function clearItemFailure(id: string) {
    setFailure((current) => current?.item === id ? undefined : current);
  }

  // Whether this render shows the item failure next to its item; when it
  // does not (another step, a field not on screen), the general note does.
  let shown = false;
  function shownError(message?: string) {
    shown ||= !!message;
    return message;
  }

  function fieldError(id: string, field: string) {
    return shownError(failure?.item === id && failure.field === field ? failure.message : undefined);
  }

  function update(id: string, replacement: Partial<SetupItem>) {
    clearItemFailure(id);
    setDoc((previous) => ({ ...previous, items: previous.items.map((item) => item.id === id ? { ...item, ...replacement } : item) }));
  }

  function add(item: SetupItem, focus = false) {
    setDoc((previous) => ({ ...previous, items: [...previous.items, item] }));
    if (focus) setFocusItem(item.id);
  }

  function remove(id: string) {
    clearItemFailure(id);
    setDoc((previous) => ({ ...previous, items: previous.items.filter((item) => item.id !== id) }));
    setCredentials((latest) => Object.fromEntries(Object.entries(latest).filter(([, entry]) => entry.item_id !== id)));
    setVerdicts(({ [id]: _previous, ...others }) => others);
  }

  /** Ticks or unticks suggestions: ticked ones are on the board, unticked
   * ones leave the draft (an older draft's excluded copy is ticked again). */
  function choose(suggestions: readonly BoardSuggestion[], on: boolean) {
    setDoc((previous) => {
      const ids = new Set(suggestions.map(({ payload }) => payloadIdentity(payload)));
      if (!on) return { ...previous, items: previous.items.filter((item) => !ids.has(identityOf(item) ?? "")) };
      const present = new Set(previous.items.map(identityOf));
      const items = previous.items.map((item) => ids.has(identityOf(item) ?? "") ? { ...item, included: true } : item);
      for (const { title, payload } of suggestions) {
        if (items.length >= ITEM_LIMIT) break;
        const id = payloadIdentity(payload);
        if (present.has(id)) continue;
        present.add(id);
        items.push(newItem({ kind: "board", payload }, title, suggestedGroup(payload)));
      }
      return { ...previous, items };
    });
  }

  function closeConnect() {
    setConnectOpen(false);
    setProviderQuery("");
  }

  function addProvider(provider: Provider) {
    const { base_url, enabled, options } = connectionValues(provider.fields, defaults(provider.fields));
    add(newItem({ kind: "provider", provider: provider.id, base_url, enabled, options }, provider.name), true);
    closeConnect();
  }

  /** Ticks or unticks detected apps; an unticked one's unsaved credentials go with it. */
  function chooseDetected(list: readonly Found[], on: boolean) {
    const gone = new Set(on ? [] : doc.items.flatMap((item) => list.some(({ source }) => source === item.source) ? [item.id] : []));
    setDoc((previous) => ({ ...previous, items: chooseFound(previous.items, list, on, foundItem, ITEM_LIMIT) }));
    if (gone.size) setCredentials((latest) => Object.fromEntries(Object.entries(latest).filter(([, entry]) => !gone.has(entry.item_id))));
  }

  function pickFound(entry: Found) {
    chooseDetected([entry], true);
    closeConnect();
  }

  function changeTarget(item: SetupItem, target: SetupTarget) {
    const changedEndpoint = item.target.kind === "provider" && target.kind === "provider" && item.target.base_url !== target.base_url;
    update(item.id, changedEndpoint ? { target, integration_choice: undefined } : { target });
    setVerdicts(({ [item.id]: _previous, ...others }) => others);
  }

  function itemChanges(id: string) {
    return Object.values(credentials).filter((change) => change.item_id === id);
  }

  function changeSecret(item: SetupItem, field: string, base_url: string, secret: string | null) {
    clearItemFailure(item.id);
    setCredentials(({ [`${item.id}:${field}`]: _previous, ...others }) =>
      secret === "" ? others : { ...others, [`${item.id}:${field}`]: { item_id: item.id, field, base_url, secret } });
    setVerdicts(({ [item.id]: _previous, ...others }) => others);
  }

  async function go(action: "back" | "continue" | "finish") {
    if (action === "continue" && step === "alerts" && selectedRules.length) {
      setBusy(true);
      setFailure(undefined);
      const current = await api.get<{ hash: string; rules: { id: string }[] }>("/api/settings/notifications");
      if (current.kind !== "ok") { setFailure({ message: current.message, rules: true }); setBusy(false); return; }
      let hash = current.data.hash;
      for (const item of starterRules(selectedRules, current.data.rules.map(({ id }) => id))) {
        const result = await api.post<Save>("/api/settings/alerts", { base_hash: hash, action: "add", item });
        if (result.kind !== "ok") { setFailure({ message: result.message, rules: true }); setBusy(false); return; }
        hash = result.data.hash;
        setAddedRules((previous) => [...previous, String(item.name)]);
      }
      setSelectedRules([]);
      setBusy(false);
    }
    // Continue saves the sign-in details typed on the connections step with
    // it; Back and Skip leave them as typed.
    await goTo(move(doc, action), action === "continue" && step === "connections");
  }

  async function goTo(next: SetupDocument, signIn = false) {
    setBusy(true);
    await persist(next, signIn ? Object.values(credentials) : []);
    setBusy(false);
  }

  async function test(item: SetupItem) {
    setBusy(true);
    const current = await persist(doc, itemChanges(item.id));
    if (current) {
      const response = await api.post<IntegrationVerdict>(`${PATH}/test`, { revision: current.revision, item_id: item.id });
      if (response.kind === "invalid" && response.field?.startsWith(`items.${item.id}.`)) {
        setFailure(setupFailure(response));
      } else {
        clearItemFailure(item.id);
        setVerdicts((values) => ({ ...values, [item.id]: response.kind === "ok" ? response.data : response.message }));
      }
    }
    setBusy(false);
  }

  /** The required sign-in field a chosen service still has nothing saved for. */
  function lacks(item: SetupItem) {
    if (item.target.kind !== "provider") return;
    const { provider } = item.target;
    const fields = providers.find((entry) => entry.id === provider)?.fields;
    if (incompleteField(item, !fields || hasEndpoint(fields))) return;
    return missingCredential(item, fields, draft.credential_bindings[item.id]);
  }

  function providerFor(item: SetupItem) {
    const target = item.target;
    const integration = target.kind === "board" && target.payload.kind === "integration" ? target.payload.integration_id : undefined;
    const kind = target.kind === "provider" ? target.provider : integrations.find((entry) => entry.id === integration)?.kind;
    return providers.find((provider) => provider.id === kind);
  }

  function widgetProblem(item: SetupItem) {
    const widget = providerFor(item)?.widgets.find((entry) => entry.recommended);
    if (!widget) return;
    return Object.keys(schemaValues(widget.fields, { ...defaults(widget.fields), ...item.widget_options }).errors)[0];
  }

  async function create() {
    setBusy(true);
    setFailure(undefined);
    // The finish step said these would not be added: they leave the draft,
    // since the server refuses a service without its sign-in.
    const kept = doc.items.filter((item) => !item.included || !lacks(item));
    const current = kept.length === doc.items.length ? draft : await persist({ ...doc, items: kept });
    if (!current) {
      setBusy(false);
      return;
    }
    const result = await api.post<SetupResult>(`${PATH}/commit`, { revision: current.revision });
    if (result.kind === "ok") {
      leaving.current = true;
      openBoard(result.data.board_id);
    } else {
      const problem = setupFailure(result);
      if (result.kind === "error" && result.status >= 500) {
        problem.message = "Hobnail could not create the board. Your setup is saved; try again.";
      }
      if (problem.field === "integration_choice") {
        const latest = await api.get<SetupDraft>(`${PATH}/draft`);
        if (latest.kind === "ok" && latest.data.revision === current.revision) {
          setDraft({ ...latest.data, document: current.document });
        }
      }
      setFailure(problem);
      setBusy(false);
    }
  }

  const controlsDisabled = busy || saving || !!failure?.stale;
  const itemLimit = doc.items.length >= ITEM_LIMIT;
  const onBoard = new Set(doc.items.flatMap((item) => item.included ? [identityOf(item)] : []));
  const groups = selectedGroups(doc);
  const chosen = doc.items.filter((item) => item.included);
  const connectionFields = ["url", "base_url", "fingerprint", ...providers.flatMap((p) => p.fields.map((f) => f.id))];
  const retryStep = failure?.draft;
  const connectable = providers.filter((p) => !p.widget_only && p.fields.some((f) => f.id === "base_url"));
  const providerNeedle = providerQuery.trim().toLowerCase();
  const providerMatches = connectable.filter((p) => !providerNeedle || `${p.name} ${p.category}`.toLowerCase().includes(providerNeedle));
  const found = foundServices(detections, connectable);
  const foundOn = tickedSources(doc.items);
  const offered = found.filter(({ source }) => !foundOn.has(source));
  const offeredMatches = matchFound(offered, providerQuery);
  /** A service's own kind ("Pi-hole") when its name does not already say it. */
  const serviceKind = (item: SetupItem) => {
    const { target } = item;
    const name = target.kind === "provider" ? providers.find((entry) => entry.id === target.provider)?.name : undefined;
    return name && name !== item.name.trim() ? name : kindLabel(item);
  };

  function connection(item: SetupItem) {
    const { target, id } = item;
    const changes = itemChanges(id);
    const result = verdicts[id];
    let content: ReactNode;
    let canTest = true;
    if (target.kind === "provider") {
      const provider = providers.find((entry) => entry.id === target.provider);
      const schema = provider?.fields;
      if (!schema) return null;
      const bound = draft.credential_bindings[id];
      const values = { ...target.options, ...target, ...Object.fromEntries(changes.map((entry) => [entry.field ?? "", entry.secret])) };
      const endpoint = hasEndpoint(schema);
      const fields = endpoint ? [...schema, pinField] : schema;
      canTest = (!endpoint || !!target.base_url) && target.enabled;
      content = <>
        <ConnectionFields id={id} schema={schema} values={values} bound={bound}
          cleared={Object.fromEntries(changes.map((entry) => [entry.field ?? "", entry.secret === null]))}
          errors={Object.fromEntries(fields.map(({ id: key }) => [key, fieldError(id, key) ?? ""]))}
          onChange={(key, value) => {
            if (schema.some((field) => field.id === key && field.kind === "secret")) {
              changeSecret(item, key, target.base_url, String(value));
              return;
            }
            if (key === "fingerprint") {
              changeTarget(item, { ...target, fingerprint: String(value) || null });
              return;
            }
            const base_url = key === "base_url" ? String(value) : target.base_url;
            const enabled = key === "enabled" ? value === true : target.enabled;
            const options = key === "base_url" || key === "enabled" ? target.options : { ...target.options, [key]: value };
            const changedOrigin = origin(base_url) !== origin(target.base_url);
            if (changedOrigin) setCredentials((latest) => Object.fromEntries(Object.entries(latest).filter(([, entry]) => entry.item_id !== id)));
            changeTarget(item, { ...target, base_url, enabled, options,
              fingerprint: changedOrigin ? null : target.fingerprint });
          }} onClear={(key) => changeSecret(item, key, target.base_url, changes.some((entry) => entry.field === key && entry.secret === null) ? "" : null)} />
        {changes.length > 0 && <Button disabled={controlsDisabled} onClick={() => void persist(doc, changes)}>
          {changes.every((entry) => entry.secret === null) ? "Confirm credential removal" : "Save credential"}
        </Button>}
      </>;
    } else {
      const { payload } = target;
      if (payload.kind === "link" || payload.kind === "container") {
        const url = (payload.kind === "link" ? payload.url : payload.link) ?? "";
        canTest = !!url;
        content = <LinkUrl id={id} label={payload.kind === "container" ? "Address the tile opens (optional)" : "Address"} error={fieldError(id, "url")} value={url} optional={payload.kind === "container"}
          onChange={(value) => changeTarget(item, { kind: "board", payload: payload.kind === "link"
            ? { ...payload, url: value } : { ...payload, link: value || null } })} />;
      } else if (payload.kind === "integration") {
        content = <p className="muted">This service uses a saved integration. You can edit it in Settings.</p>;
      } else return null;
    }
    const where = foundNote(item.source, detections);
    return <section className={target.kind === "board" ? "setup-item setup-item-inline" : "setup-item"} key={id} aria-labelledby={`${id}-title`}>
      <header className="setup-item-h"><h3 id={`${id}-title`}>{item.name || "Unnamed service"}</h3>
        <span className="setup-kind">{serviceKind(item)}</span></header>
      {where && <p className="muted setup-help">{where}</p>}
      {content}
        {providerFor(item)?.widgets.filter((widget) => widget.recommended && widget.fields.some((field) => field.id !== "refresh")).map((widget) => <div className="connection-fields" key={widget.id}>
          <h4>{widget.name} widget</h4>
          <SchemaForm id={`${id}-widget`} schema={widget.fields.filter((field) => field.id !== "refresh")} values={{ ...defaults(widget.fields), ...item.widget_options }}
            errors={Object.fromEntries(widget.fields.map(({ id: key }) => [key, fieldError(id, `widget_options.${key}`) ?? ""]))}
            onChange={(key, value) => update(id, { widget_options: { ...defaults(widget.fields), ...item.widget_options, [key]: value } })} />
        </div>)}
      <div className="setup-item-acts"><Button data-testid="setup-test" disabled={controlsDisabled || !canTest} onClick={() => void test(item)}>{changes.length ? "Save and test connection" : "Test connection"}</Button></div>
      {result && <Note kind={typeof result !== "string" && result.ok ? "ok" : "warn"} testId="setup-verdict">
        {typeof result === "string" ? result : result.message}
        {typeof result !== "string" && result.fingerprint && target.kind !== "board" && <>
          <p className="wrap">Compare the service certificate with <code>{result.fingerprint}</code>.</p>
          <Button onClick={() => changeTarget(item, { ...target, fingerprint: result.fingerprint })}>Confirm and pin fingerprint</Button>
        </>}
      </Note>}
    </section>;
  }

  const connections = step === "connections" ? [...groups.values()].flat().map(connection).filter(Boolean) : [];
  const check = () => setScan((value) => value + 1);
  const checkAgain = <Button size="sm" variant="ghost" busy={checking} icon={<RefreshCwIcon aria-hidden="true" />} onClick={check}>Check again</Button>;

  function discoveryStatus() {
    if (discoveryError) return <Note kind="info" action={checkAgain}>Hobnail couldn’t look for services just now ({discoveryError}). You can add them by hand below.</Note>;
    if (!discovery) return <p className="muted setup-help" role="status">Looking for services on this server…</p>;
    const some = discovery.suggestions.length > 0 || found.length > 0;
    if (discovery.docker === "unavailable") return <Note kind="info" action={<>
      <a className="btn btn-link btn-sm" href={DOCKER_DOCS} target="_blank" rel="noreferrer">How to connect Docker<span className="sr"> (opens in a new tab)</span></a>{checkAgain}</>}>
      Hobnail can’t see Docker here, so it has {some ? "no containers" : "nothing"} to suggest. You can add links and services by hand now and connect Docker later.
    </Note>;
    if (discovery.docker === "disabled") return <Note kind="info">Docker is turned off in Hobnail’s settings, so there are no containers to suggest. You can add links and services by hand below.</Note>;
    if (discovery.docker === "waiting") return <Note kind="info" action={checkAgain}>Hobnail is still waiting for Docker’s first answer.</Note>;
    if (!some) return <p className="muted setup-help">Hobnail found nothing to suggest on this server yet. {checkAgain}</p>;
    return null;
  }

  function suggestionList(suggestions: BoardSuggestion[]) {
    const needle = query.trim().toLowerCase();
    const matching = needle ? suggestions.filter(({ title }) => title.toLowerCase().includes(needle)) : suggestions;
    const apps = matchFound(found, query);
    const total = suggestions.length + found.length;
    const ticked = matching.filter(({ payload }) => onBoard.has(payloadIdentity(payload))).length + apps.filter(({ source }) => foundOn.has(source)).length;
    return <section className="setup-sec" aria-labelledby="setup-found">
      <div className="setup-sec-h">
        <h3 id="setup-found">Found on this server <span className="setup-count">{total}</span></h3>
        {total > 6 && <span className="setup-bulk">
          <Button size="sm" variant="ghost" disabled={itemLimit || ticked === matching.length + apps.length} onClick={() => {
            setBulk({ suggestions: matching.filter(({ payload }) => !onBoard.has(payloadIdentity(payload))), apps: apps.filter(({ source }) => !foundOn.has(source)) });
          }}>Select all ({Math.min(ITEM_LIMIT - doc.items.length, matching.length + apps.length - ticked)})</Button>
          <Button size="sm" variant="ghost" disabled={ticked === 0} onClick={() => {
            chooseDetected(apps, false);
            choose(matching, false);
          }}>Clear</Button>
        </span>}
      </div>
      {total > 12 && <Field id="setup-search" label={<span className="sr">Search what Hobnail found</span>}>
        <TextInput type="search" value={query} placeholder="Search" onChange={(e) => setQuery(e.target.value)} /></Field>}
      {apps.length > 0 && <div className="setup-group" data-testid="setup-detected">
        <h4>Apps Hobnail can read</h4>
        <p className="muted setup-help">Hobnail shows these apps’ own data. You’ll check the address and sign in on the next step.</p>
        <div className="suggestions">{apps.map((entry) => {
          const on = foundOn.has(entry.source);
          return <Checkbox key={entry.source} checked={on} disabled={!on && itemLimit} label={entry.label}
            onChange={(checked) => chooseDetected([entry], checked)} />;
        })}</div>
      </div>}
      {groupSuggestions(matching).map(([title, list]) => <div className="setup-group" key={title}>
        <h4>{title}</h4>
        <div className="suggestions">{list.map((suggestion) => {
          const on = onBoard.has(payloadIdentity(suggestion.payload));
          return <Checkbox key={payloadIdentity(suggestion.payload)} checked={on} disabled={!on && itemLimit} label={suggestion.title}
            onChange={(checked) => choose([suggestion], checked)} />;
        })}</div>
      </div>)}
      {needle && !matching.length && !apps.length && <p className="muted setup-help">Nothing found matches “{query.trim()}”.</p>}
    </section>;
  }

  function chosenList() {
    return <section className="setup-sec" aria-labelledby="setup-chosen">
      <div className="setup-sec-h"><h3 id="setup-chosen">On your board <span className="setup-count">{chosen.length}</span></h3></div>
      {chosen.length === 0 ? <p className="muted setup-help">Nothing chosen yet. Hobnail’s own widgets are added either way.</p> : <>
        <p className="setup-help">Sections are the headings tiles sit under. Leave it empty to use “Services”.</p>
        <div className="setup-row setup-row-h" aria-hidden="true"><span>Type</span><span>Name</span><span>Section</span><span /></div>
        <div className="setup-rows">
          {chosen.map((item) => {
            const other = failure?.item === item.id && !["name", "group", ...connectionFields].includes(failure.field ?? "") ? shownError(failure.message) : undefined;
            return <div className="setup-row" key={item.id} data-testid="setup-selection">
              <span className="setup-kind">{kindLabel(item)}</span>
              <Field id={`${item.id}-name`} label={<span className="setup-cell-l">Name</span>} error={fieldError(item.id, "name")}>
                <TextInput value={item.name} maxLength={80} onChange={(e) => update(item.id, { name: e.target.value })} /></Field>
              <Field id={`${item.id}-group`} label={<span className="setup-cell-l">Section</span>} error={fieldError(item.id, "group")}>
                <TextInput value={item.group} maxLength={80} placeholder="Services" onChange={(e) => update(item.id, { group: e.target.value })} /></Field>
              <Button size="icon" variant="ghost" className="setup-remove" aria-label={`Remove ${item.name || "this item"}`} title="Remove"
                icon={<XIcon aria-hidden="true" />} onClick={() => remove(item.id)} />
              {other && <p className="bad-fg setup-row-err" role="alert">{other}</p>}
            </div>;
          })}
        </div>
        {chosen.some(hasConnection) && <p className="muted setup-help">You’ll tell Hobnail where these live on the next step.</p>}
      </>}
    </section>;
  }

  return <main id="main" className="page setup" data-testid="guided-setup">
    <h1 className="sr">Set up Hobnail</h1>
    <Card className="setup-card">
      <div className="setup-top">
        <span className="setup-brand"><img src="/icon.svg" alt="" width="28" height="28" /><b>Set up Hobnail</b></span>
        <Steps steps={shownSteps.map((entry) => STEP_NAMES[entry] ?? entry)} current={Math.max(0, stepIndex)} />
      </div>
      <CardContent className="setup-body" key={step}>
        <h2 ref={heading} tabIndex={-1} data-testid="setup-step">{STEPS[step]}</h2>
        <fieldset className="setup-fields" disabled={busy || failure?.stale}>
          {step === "appearance" && <>
            <p>Choose how Hobnail looks. You can change it any time in Settings.</p>
            <ThemeCards label="Default theme" value={isTheme(chosenTheme) ? chosenTheme : "auto"} onPick={(theme) => setDoc((previous) => ({ ...previous, theme }))} />
            {doc.theme !== null && <Button size="sm" variant="ghost" data-testid="setup-theme-default" onClick={() => setDoc((previous) => ({ ...previous, theme: null }))}>
              Use the current default ({THEME_LABEL[isTheme(draft.theme_default) ? draft.theme_default : "auto"]})</Button>}
          </>}
          {(step === "select" || step === "connections") && catalogError && <Note kind="bad"
            testId="setup-catalog-error" action={<Button onClick={() => setCatalogAttempt((attempt) => attempt + 1)}>Retry</Button>}>
            The list of services could not load. {catalogError}
          </Note>}
          {step === "select" && <>
            <p>Pick what you want on your Home board. You can change all of it later on the board itself.</p>
            {discoveryStatus()}
            {discovery?.config_stale && <p className="muted setup-help">Bookmarks and widgets come from the last configuration that worked.</p>}
            {(!!discovery?.suggestions.length || found.length > 0) && suggestionList(discovery?.suggestions ?? [])}
            <section className="setup-sec" aria-labelledby="setup-add">
              <div className="setup-sec-h"><h3 id="setup-add">{discovery?.suggestions.length || found.length ? "Add something else" : "Add your own"}</h3></div>
              <div className="setup-add">
                <Button disabled={itemLimit} icon={<Link2Icon aria-hidden="true" />}
                  onClick={() => add(newItem({ kind: "board", payload: { kind: "link", title: "", url: "" } }, "New link"), true)}>Add a link</Button>
                <Button disabled={itemLimit || !connectable.length} icon={<PlugIcon aria-hidden="true" />} data-testid="setup-connect"
                  onClick={() => setConnectOpen(true)}>Connect a service</Button>
              </div>
              <p className="muted setup-help">A link is a tile that opens a web address. A service, like Jellyfin, Pi-hole or Sonarr, also shows its own data.</p>
            </section>
            {chosenList()}
            {itemLimit && <Note kind="info">That’s the most one setup can hold ({ITEM_LIMIT}). You can add more on the board later.</Note>}
          </>}
          {step === "connections" && <>
            <p>Tell Hobnail where each service lives. Testing a connection is optional, and you can finish even if a test fails.</p>
            {connections}
            {!connections.length && !catalogError && <p className="muted">{!providers.length && chosen.some((item) => item.target.kind === "provider")
              ? "Loading connection fields…" : "Nothing you chose needs an address."}</p>}
          </>}
          {step === "alerts" && <>
            <p>Choose starter rules to turn on now, or continue without them. Nothing is selected by default.</p>
            <Note kind="info">These rules show alerts in Hobnail’s own alert log only. They notify nobody until you add a channel and assign it to a rule on <a href="/app/alerts?add=channel" target="_blank" rel="noreferrer">Alerts (opens in a new tab)</a>.</Note>
            <p className="setup-help">Disk and memory rules need host metrics enabled in Settings › Data collection. A container rule watches all containers, including ones you leave off the board.</p>
            <div className="setup-starter-rules">{STARTER_RULES.map(({ name, label, description }) => <div key={name}>
              <Checkbox checked={selectedRules.includes(name)} disabled={addedRules.includes(name)} label={label}
                onChange={(on) => setSelectedRules((previous) => on ? [...previous, name] : previous.filter((entry) => entry !== name))} />
              <p className="muted setup-help">{addedRules.includes(name) ? "Added. Manage this rule on Alerts." : description}</p>
            </div>)}</div>
            <p className="muted setup-help">Adding rules saves them immediately, before creating your board. Existing rules are kept.</p>
          </>}
          {step === "review" && <>
            <p>Hobnail will create a board named <strong>Home</strong>. It’s the first page you see after signing in.</p>
            {addedRules.length > 0 && <Note kind="ok">Starter alert rules are on. Alerts appear in Hobnail; assign a channel on Alerts to receive notifications.</Note>}
            <p>It starts with Hobnail’s own widgets: containers at a glance, needs attention, host and recent activity.
              {groups.size === 0 ? " Your services can be added any time with Add widget on the board." : " Then what you chose:"}</p>
            {credentialPending && <Note kind="warn">Only saved credentials are included. Go back to save or clear any remaining credential entries.</Note>}
            {[...groups].map(([group, items]) => <section className="setup-review" key={group}>
              <h3>{group}</h3>
              <ul>{items.map((item) => {
                const provider = item.target.kind === "provider" ? item.target.provider : "";
                const fields = providers.find((entry) => entry.id === provider)?.fields;
                const incomplete = incompleteField(item, !fields || hasEndpoint(fields));
                const error = failure?.item === item.id ? failure : undefined;
                shown ||= !!error;
                const matchId = draft.integration_matches[item.id];
                const matches = matchId ? draft.matching_integrations[matchId] : undefined;
                const matchError = error?.field === "integration_choice";
                const needs = lacks(item);
                const widgetField = widgetProblem(item);
                const fix = matchError ? (!matches ? "base_url" : undefined) : error?.field ?? incomplete ?? needs?.id ?? (widgetField ? `widget_options.${widgetField}` : undefined);
                return <li key={item.id}><span className="setup-review-name">{item.name || "Unnamed service"}</span>
                  <span className="setup-kind">{kindLabel(item)}</span>
                  {incomplete && <span className="setup-review-note">{incomplete === "name" ? "Needs a name" : "Needs an address"}: it will not be added</span>}
                  {widgetField && <span className="setup-review-note">Needs widget options before it can be added</span>}
                  {needs && <span className="setup-review-note">Needs its {needs.label}: it will not be added</span>}
                  {matches && <Field id={`${item.id}-match`} label={`Connection for ${item.name}`}
                    hint={`Matches existing ${matches.map(({ name }) => name).join(", ")}. Reuse keeps the saved connection and its credential.`}
                    error={matchError ? error.message : undefined}>
                    <Select label={`Connection for ${item.name}`} value={item.integration_choice ?? ""} placeholder="Choose a connection"
                      disabled={controlsDisabled} onChange={(integration_choice) => update(item.id, { integration_choice })}
                      options={[...matches.map(({ id, name }) => ({ value: id, label: `Reuse ${name}` })), { value: "new", label: "Add anyway" }]} />
                  </Field>}
                  {error && (!matchError || !matches) && <p className="bad-fg" role="alert">{error.message}</p>}
                  {fix && <Button variant="link" disabled={controlsDisabled} onClick={() => void goTo({
                    ...doc, step: (connectionFields.includes(fix) || fix.startsWith("widget_options.")) ? "connections" : "select",
                  })}>Fix {item.name || "unnamed service"}</Button>}
                </li>;
              })}</ul>
            </section>)}
          </>}
        </fieldset>
        {failure && (!failure.item || !shown) && <Note kind="bad" action={failure.stale ? <Button onClick={() => window.location.reload()}>Reload saved draft</Button>
          : failure.rules ? <Button disabled={controlsDisabled} onClick={() => void go("continue")}>Retry adding rules</Button>
          : retryStep ? <Button disabled={controlsDisabled} onClick={() => void goTo({ ...doc, step: retryStep }, failure.signIn)}>Retry save</Button>
          // Otherwise board creation failed (the commit is safe to repeat).
          : <Button disabled={controlsDisabled || dirty} onClick={() => void create()}>Retry</Button>}>{failure.message}</Note>}
        <div className="setup-actions">
          {stepIndex > 0 && <Button data-testid="setup-back" disabled={controlsDisabled} onClick={() => void go("back")}>Back</Button>}
          {step === "review"
            ? <Button data-testid="setup-create" variant="default" busy={busy} disabled={controlsDisabled || dirty} onClick={() => credentialPending ? setDeparture({}) : void create()}>Create board</Button>
            : <Button data-testid="setup-continue" variant="default" busy={busy} disabled={controlsDisabled} onClick={() => void go("continue")}>{step === "alerts" ? selectedRules.length ? "Add selected rules and continue" : "Continue without rules" : "Continue"}</Button>}
          {step !== "review" && <Button data-testid="setup-skip" variant="link" className="setup-skip" disabled={controlsDisabled} onClick={() => void go("finish")}>Skip setup</Button>}
          <span className="setup-status" role="status">
            {saving || (dirty && !failure?.draft) ? "Saving…" : failure?.draft ? "Not saved" : credentialPending ? "" : "Draft saved"}
            {credentialPending && `${saving || dirty ? " · " : ""}Credential not saved`}
          </span>
        </div>
      </CardContent>
    </Card>
    <Dialog open={!!bulk} title="Add all matching services?" onClose={() => setBulk(undefined)}
      cancelLabel="Keep choosing" footer={<Button variant="default" onClick={() => {
        if (bulk) { chooseDetected(bulk.apps, true); choose(bulk.suggestions, true); }
        setBulk(undefined);
      }}>Add {Math.min(ITEM_LIMIT - doc.items.length, (bulk?.apps.length ?? 0) + (bulk?.suggestions.length ?? 0))} items</Button>}>
      <p>This will add {Math.min(ITEM_LIMIT - doc.items.length, (bulk?.apps.length ?? 0) + (bulk?.suggestions.length ?? 0))} items to your board. You can rename or remove them before continuing.</p>
    </Dialog>
    <Dialog open={connectOpen} testId="setup-providers" title="Connect a service" onClose={closeConnect}
      description="Pick the app. You’ll enter its address on the next step.">
      <form className="setup-pick" onSubmit={(e) => {
        e.preventDefault();
        const only = onlyPick(offeredMatches, providerMatches);
        if (only && "found" in only) pickFound(only.found);
        else if (only) addProvider(only.provider);
      }}>
        <Field id="setup-provider-search" label={<span className="sr">Search services</span>}>
          <TextInput type="search" value={providerQuery} placeholder="Search services" onChange={(e) => setProviderQuery(e.target.value)} /></Field>
        <div className="setup-pick-list" data-found={offered.length ? "" : undefined}>
          {offeredMatches.length > 0 && <>
            <h3 className="setup-pick-h" id="setup-pick-found">Found on this server</h3>
            <ul className="setup-providers" aria-labelledby="setup-pick-found">{offeredMatches.map((entry) => <li key={entry.source}>
              <CardButton className="setup-provider" data-testid="setup-provider-found" data-provider={entry.provider.id}
                data-container={entry.service.container} onClick={() => pickFound(entry)}>
                <ServiceIcon tint name={entry.provider.icon} title={entry.provider.name} enabled={false} />
                <span><strong>{entry.provider.name}</strong>
                  <small title={foundLine(entry)}>{foundLine(entry)}</small></span>
              </CardButton>
            </li>)}</ul>
          </>}
          {offered.length > 0 && providerMatches.length > 0 && <h3 className="setup-pick-h" id="setup-pick-all">All services</h3>}
          <ul className="setup-providers" aria-label={offered.length ? undefined : "Services"} aria-labelledby={offered.length ? "setup-pick-all" : undefined}>
            {providerMatches.map((provider) => <li key={provider.id}>
              <CardButton className="setup-provider" data-testid="setup-provider" data-provider={provider.id} onClick={() => addProvider(provider)}>
                <ServiceIcon tint name={provider.icon} title={provider.name} enabled={false} />
                <span><strong>{provider.name}</strong><small>{provider.category}</small></span>
              </CardButton>
            </li>)}</ul>
        </div>
        {!providerMatches.length && !offeredMatches.length && <p className="muted setup-help">No service matches “{providerQuery.trim()}”. Generic HTTP reads most JSON APIs.</p>}
      </form>
    </Dialog>
    <Dialog open={departure !== undefined} testId="setup-leave" title="Discard unsaved credential changes?"
      onClose={() => setDeparture(undefined)}
      footer={<><Button onClick={() => setDeparture(undefined)}>Keep editing</Button>
        <Button variant="destructive" disabled={controlsDisabled && !failure?.stale} onClick={() => {
          const to = departure?.to;
          setDeparture(undefined);
          if (to) {
            leaving.current = true;
            setCredentials({});
            navigate(to);
            if (new URL(to).origin === window.location.origin) leaving.current = false;
          } else void create();
        }}>{departure?.to ? "Discard and leave" : "Discard and create board"}</Button></>}>
      <p>Credential changes in this tab will be lost.</p>
    </Dialog>
  </main>;
}
