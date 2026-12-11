import { toast } from "../../ui/toast.ts";
import { PageHeader } from "../../ui/PageHeader.tsx";
import { LayoutGridIcon, PlugIcon, PlusIcon, ZapIcon } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { api } from "../../api/session.ts";
import type { BoardSummary } from "../../api/gen/BoardSummary.ts";
import type { DashboardSettings } from "../../api/gen/DashboardSettings.ts";
import type { IntegrationView } from "../../api/gen/IntegrationView.ts";
import { IntegrationStatus } from "../../ui/IntegrationStatus.tsx";
import { ServiceIcon } from "../../ui/ServiceIcon.tsx";
import { FeedAvatar } from "../../ui/FeedAvatar.tsx";
import { StatusPill, type StatusTone } from "../../ui/StatusPill.tsx";
import { brandColor } from "../../ui/brand.ts";
import { useDetected } from "../../integrations/Detected.tsx";
import { visibleDetected } from "../../integrations/detected.ts";
import { homeHref } from "../../app/home.ts";
import { local, rememberSettingsTab } from "../../app/prefs.ts";
import { availableTabs, settingsDescriptions, settingsShort, settingsTabs } from "../../app/settings-tabs.ts";
import { TabNav } from "../../ui/TabNav.tsx";
import { navigate, useRoute } from "../../app/router.ts";
import { fetchBootstrap, onConfigChange, useBootstrap } from "../../live/index.ts";
import type { Provider } from "../../api/gen/Provider.ts";
import { Switch } from "../../ui/Switch.tsx";
import { Button } from "../../ui/Button.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Field, TextInput } from "../../ui/Field.tsx";
import { Select } from "../../ui/Select.tsx";
import { Note, EmptyState } from "../../ui/Note.tsx";
import { toast } from "../../ui/toast.ts";
import "./settings.css";

import Users from "./Users.tsx";
import Config from "./Config.tsx";
import Security from "./Security.tsx";
import History from "./History.tsx";
import Appearance from "./Appearance.tsx";
import Containers from "./Containers.tsx";
import Widgets from "./Widgets.tsx";
import General from "./General.tsx";

const ProviderDialog = lazy(() => import("./ProviderDialog.tsx"));

const panels = {
  users: Users,
  config: Config,
  security: Security,
  history: History,
  appearance: Appearance,
  containers: Containers,
  general: General,
};

export default function SettingsPage() {
  const { route } = useRoute();
  const boot = useBootstrap();
  const tab = route.name === "settings" ? route.tab : "general";
  const owner = boot?.role === "owner";
  const admin = owner || boot?.role === "admin";
  const manage = admin && !boot?.scoped;
  const available = availableTabs(boot?.role, !!boot?.scoped);
  const allowed = available.includes(tab);
  const Panel = tab !== "boards" && tab !== "integrations" ? panels[tab] : null;
  useEffect(() => { if (allowed) rememberSettingsTab(local(), tab); }, [allowed, tab]);
  // The sidebar is the Settings menu; where it cannot show it (the rail, a
  // phone with its drawer closed) this strip of tabs takes its place (settings.css).
  return <div className={available.length > 0 ? "page set" : "page set locked"}>
    {available.length > 0 && <div className="set-pick" data-testid="settings-pick">
      <TabNav variant="segmented" layout="strip" label="Settings pages" current={allowed ? tab : ""}
        items={available.map((id) => ({ id, label: settingsShort[id], href: `/app/settings/${id}` }))} />
    </div>}
    <PageHeader title={settingsTabs[tab]} description={settingsDescriptions[tab]} />
    <div className="set-main">
      {boot && !allowed && <Note kind="warn" testId="settings-locked">
        {tab === "users" ? "Only the owner can manage users." : "These settings require an administrator with access to everything."}
      </Note>}
      {allowed && tab === "boards" && <Boards admin={admin} manage={manage} />}
      {allowed && tab === "integrations" && <Integrations admin={admin} manage={manage} />}
      {allowed && Panel && <Panel />}
    </div>
  </div>;
}
function Boards({ admin, manage }: { admin: boolean; manage: boolean }) {
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [settings, setSettings] = useState<DashboardSettings>({ default_board: null, home_board: null, default_theme: null, provider_internet: false });
  const [editing, setEditing] = useState<BoardSummary | "new" | null>(null);
  const [deleting, setDeleting] = useState<BoardSummary | null>(null);
  const [error, setError] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const boardForm = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    if (Object.keys(fields).length) boardForm.current?.querySelector<HTMLElement>('[aria-invalid="true"], [role=alert]')?.focus();
  }, [fields]);
  const [busy, setBusy] = useState(false);
  // `?add=board` (the palette's New board): the create dialog.
  const { search, setSearch } = useRoute();
  const create = manage && search.get("add") === "board";
  useEffect(() => {
    if (!create) return;
    setSearch({ add: null }, { replace: true });
    // Opening the dialog answers the URL once.
    // eslint-disable-next-line react/set-state-in-effect
    setFields({}); setEditing("new");
  }, [create, setSearch]);
  const load = useCallback(async () => {
    const [list, prefs] = await Promise.all([api.get<BoardSummary[]>("/api/v1/boards"), api.get<DashboardSettings>("/api/v1/settings")]);
    if (list.kind === "ok") setBoards(list.data); else setError(list.message);
    if (prefs.kind === "ok") setSettings(prefs.data);
  }, []);
  // load updates state only after the asynchronous server response.
  // eslint-disable-next-line react/set-state-in-effect
  useEffect(() => { void load(); return onConfigChange(() => { void load(); }); }, [load]);
  const refresh = async () => { await load(); await fetchBootstrap(); };
  const move = async (board: BoardSummary, other?: BoardSummary) => {
    if (!other || busy) return; setBusy(true); setError("");
    for (const [entry, position] of [[board, other.position], [other, board.position]] as const) {
      const result = await api.request("PATCH", `/api/v1/boards/${entry.id}`, { body: { version: entry.version, name: entry.name, icon: entry.icon, position } });
      if (result.kind !== "ok") { setError(result.message); break; }
    }
    await refresh(); setBusy(false);
  };
  return <section className="settings-section" data-testid="settings-boards"><header className="board-heading"><div><h2>Your boards</h2><p className="muted">Choose what appears on each board. New boards start empty.</p></div>{manage && <Button variant="default" size="sm" data-testid="board-create" onClick={() => { setFields({}); setEditing("new"); }}>Create board</Button>}</header>
    {error && <Note kind="bad">{error}</Note>}
    {manage && <div className="settings-pair">
      <Select label="Home board" value={settings.home_board ?? ""} options={[{ value: "", label: "None" }, ...boards.map((board) => ({ value: board.id, label: board.name }))]} onChange={async (value) => {
        const result = await api.request<DashboardSettings>("PATCH", "/api/v1/settings", { body: { home_board: value || null } });
        if (result.kind === "ok") { setSettings(result.data); await fetchBootstrap(); toast(value ? "Home board saved" : "Home board cleared", { kind: "ok" }); } else setError(result.message);
      }} />
      <p className="muted">The board shown first in the sidebar and when Hobnail opens.</p>
    </div>}
    {!boards.length && <EmptyState level={3} icon={<span>◇</span>} title="No boards yet">Create an empty board, then add the services and links you want.</EmptyState>}
    <div className="settings-list">{boards.map((board, index) => <div key={board.id} className="settings-row" data-home={board.id === settings.home_board ? "" : undefined}><a href={`/app/boards/${board.id}`}>{board.name}</a>{board.id === settings.home_board && <span className="muted">Home</span>}{admin && <div className="settings-actions">
      <Button variant="ghost" size="icon" aria-label={`Move ${board.name} up`} disabled={busy || index === 0} onClick={() => { void move(board, boards[index - 1]); }}>↑</Button>
      <Button variant="ghost" size="icon" aria-label={`Move ${board.name} down`} disabled={busy || index === boards.length - 1} onClick={() => { void move(board, boards[index + 1]); }}>↓</Button>
      <Button variant="ghost" onClick={() => { setFields({}); setEditing(board); }}>Rename</Button>{manage && <Button variant="ghost" onClick={() => setDeleting(board)}>Delete</Button>}</div>}</div>)}</div>
    <Dialog open={editing !== null} title={editing === "new" ? "Create board" : "Rename board"} onClose={() => setEditing(null)} testId="board-form" cancelLabel="Cancel" footer={<><Button type="submit" form="board-form" variant="default" busy={busy}>Save</Button></>}>
      {editing && <form ref={boardForm} id="board-form" onSubmit={async (e) => { e.preventDefault(); if (busy) return; const form = new FormData(e.currentTarget); setBusy(true); setFields({});
        const body = { name: String(form.get("name")), icon: String(form.get("icon")) || null, ...(editing === "new" ? {} : { version: editing.version, position: editing.position }) };
        const result = await api.request<BoardSummary>(editing === "new" ? "POST" : "PATCH", `/api/v1/boards${editing === "new" ? "" : `/${editing.id}`}`, { body });
        if (result.kind === "ok") {
          toast(editing === "new" ? "Board created." : "Board renamed.");
          setEditing(null); await refresh();
          // A new board opens, empty, ready for its first widget.
          if (editing === "new" && result.data.id) navigate(`/app/boards/${result.data.id}`);
        } else {
          const field = result.kind === "invalid" && ["name", "icon"].includes(result.field ?? "") ? result.field ?? "form" : "form";
          setFields({ [field]: field === "name" ? "Enter a board name with 1 to 80 characters, without control characters." : field === "icon" ? "Use a valid dashboard icon name." : "Hobnail could not save the board. Your input is kept; try again." });
        }
        setBusy(false);
      }}><Field id="board-name" label="Name" error={fields.name}><TextInput name="name" required maxLength={80} defaultValue={editing === "new" ? "" : editing.name} /></Field>
        <Field id="board-icon" label="Icon name" hint="Dashboard icon name. Icons appear only when remote icons are enabled." error={fields.icon}><TextInput name="icon" defaultValue={editing === "new" ? "" : editing.icon ?? ""} /></Field>{fields.form && <Note kind="bad">{fields.form}</Note>}
      </form>}
    </Dialog>
    <Dialog open={!!deleting} title="Delete board?" onClose={() => setDeleting(null)} footer={<><Button onClick={() => setDeleting(null)}>Keep board</Button><Button variant="destructive" busy={busy} onClick={async () => {
      if (!deleting) return; setBusy(true); const result = await api.request("DELETE", `/api/v1/boards/${deleting.id}`);
      if (result.kind === "ok") { setDeleting(null); await refresh(); } else setError(result.message); setBusy(false);
    }}>Delete board</Button></>}><p>Delete “{deleting?.name}” and its layout? Services and integrations remain available.</p></Dialog>
  </section>;
}

const checkTone = (item: IntegrationView): { tone: StatusTone; label: string } =>
  !item.enabled ? { tone: "off", label: "Disabled" }
    : !item.check ? { tone: "off", label: "Not tested" }
      : item.check.verdict.ok ? { tone: "ok", label: "Connected" }
        : item.check.last_good_at !== null ? { tone: "warn", label: "Stale" } : { tone: "bad", label: "Failing" };

function Integrations({ admin, manage }: { admin: boolean; manage: boolean }) {
  const { search } = useRoute();
  // The advanced section opens for a widget's ?add= / ?edit= link and stays
  // open when its editor closes.
  const linked = search.has("add") || search.has("edit");
  const [advanced, setAdvanced] = useState(linked);
  if (linked && !advanced) setAdvanced(true);
  const [items, setItems] = useState<IntegrationView[]>([]);
  const [editing, setEditing] = useState<IntegrationView | null>(null);
  const [deleting, setDeleting] = useState<IntegrationView | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [providers, setProviders] = useState<Provider[]>([]);
  const [internet, setInternet] = useState(false);
  const boot = useBootstrap();
  const [scan, setScan] = useState(0);
  const detection = useDetected(manage && !boot?.scoped, scan);
  const load = useCallback(async () => {
    const [result, catalog, settings] = await Promise.all([
      api.get<IntegrationView[]>("/api/v1/integrations"), api.get<Provider[]>("/api/v1/providers"),
      api.get<DashboardSettings>("/api/v1/settings"),
    ]);
    if (result.kind === "ok") setItems(result.data); else setError(result.message);
    if (catalog.kind === "ok") setProviders(catalog.data); else setError(catalog.message);
    if (settings.kind === "ok") setInternet(settings.data.provider_internet);
  }, []);
  // eslint-disable-next-line react/set-state-in-effect
  useEffect(() => { void load(); return onConfigChange(() => { void load(); }); }, [load]);
  const close = () => setEditing(null);
  const icons = !!boot?.remote_icons;
  // Connections are made where a widget needs one: a board's Add widget.
  const addWidget = `${homeHref(boot)}?add=widget`;
  const revealed = useRef("");
  useEffect(() => {
    const hash = window.location.hash;
    if (!hash.startsWith("#connection-") || revealed.current === hash) return;
    const row = document.getElementById(hash.slice(1));
    if (row) { row.scrollIntoView({ block: "center", behavior: "instant" }); revealed.current = hash; }
  }, [items]);
  const found = manage ? visibleDetected(detection.services ?? [], detection.dismissed, providers).length : 0;
  return <section className="set-int" data-testid="settings-integrations">
    {manage && <div className="toolbar set-int-bar"><a className="btn btn-default" data-testid="integration-add-widget" href={addWidget}><PlusIcon aria-hidden="true" />Add a widget</a>
      <span className="muted">A connection is made when you add a service's widget to a board.</span></div>}
    {error && <Note kind="bad">{error}</Note>}
    {found > 0 && <Note kind="info" testId="integration-detected">{found === 1 ? "1 service" : `${found} services`} found on this host. <a href={addWidget}>Add their widgets from a board</a>; Hobnail connects them there.</Note>}
    {!items.length && <div className="card-list"><EmptyState compact level={3} icon={<PlugIcon aria-hidden="true" />} title="No integrations yet">Add a widget for a service such as Pi-hole, Sonarr or Jellyfin to a board; its connection then appears here.</EmptyState></div>}
    <div className="integration-grid">{items.map((item) => {
      const provider = providers.find((entry) => entry.id === item.kind);
      const status = checkTone(item);
      const widgets = item.admin?.widgets;
      const url = item.admin?.base_url ?? item.origin;
      return <article key={item.id} id={`connection-${item.id}`} className="integration-card" data-testid="integration-row" data-tone={status.tone} style={{ "--brand": brandColor(provider?.color) } as CSSProperties}>
        <header>
          {item.kind === "feed" && !item.admin?.icon ? <FeedAvatar icon={item.feed_icon} name={item.display_name ?? item.name} />
            : <ServiceIcon tint name={item.admin?.icon || provider?.icon} title={item.name} enabled={icons} />}
          <div><h3>{item.display_name ?? item.name}</h3><small>{url ? <code className="integration-url">{url}</code> : provider?.name ?? item.kind}</small></div>
          <StatusPill tone={status.tone}>{status.label}</StatusPill>
        </header>
        <div className="integration-meta"><span className="integration-kind">{provider?.name ?? item.kind}</span><IntegrationStatus integration={item} />
          {widgets !== undefined && <span className="integration-widgets"><LayoutGridIcon aria-hidden="true" />{widgets === 1 ? "1 widget" : `${widgets} widgets`} on boards</span>}</div>
        {admin && <footer className="settings-actions">
          <Button size="sm" disabled={!providers.length} onClick={() => setEditing(item)}>Edit</Button>
          <Button size="sm" variant="ghost" busy={busy === item.id} disabled={!item.enabled} data-testid="integration-test" icon={<ZapIcon aria-hidden="true" />} onClick={async () => {
            setBusy(item.id); const result = await api.post(`/api/v1/integrations/${item.id}/test`);
            if (result.kind === "ok") await load(); else setError(result.message); setBusy("");
          }}>Test</Button>
          {manage && <Button size="sm" variant="ghost" className="danger" onClick={() => setDeleting(item)}>Remove</Button>}
        </footer>}
      </article>;
    })}</div>
    {editing && <Suspense fallback={<p>Opening integration catalog…</p>}>
      <ProviderDialog providers={providers} item={editing}
        icons={icons} onClose={close} onSaved={() => { close(); setScan((n) => n + 1); void load(); }} />
    </Suspense>}
    {manage && <section className="settings-section set-int-more">
      <h2>Provider internet access</h2>
      <div className="settings-list">
        <div className="settings-row set-int-net">
          <div><strong>Allow provider internet access</strong><p>{internet ? "Providers may contact public destinations." : "Providers are blocked from public destinations."}</p></div>
          <Switch label={<span className="sr">Allow provider internet access</span>} checked={internet} onChange={async (provider_internet) => {
            const result = await api.request<DashboardSettings>("PATCH", "/api/v1/settings", { body: { provider_internet } });
            if (result.kind === "ok") setInternet(result.data.provider_internet); else setError(result.message);
          }} />
        </div>
        <details className="line-fold contacts-disclosure" data-testid="provider-contacts">
          <summary>What each provider contacts <span className="muted">({providers.filter((provider) => provider.public_internet).length} use a public API)</span></summary>
          <ul className="contacts-list">{providers.map((provider) => <li key={provider.id}><strong>{provider.name}</strong>{provider.public_internet && <span className="contacts-public">public API</span>}<span>{provider.contacts}</span></li>)}</ul>
        </details>
        <details className="line-fold contacts-disclosure" data-testid="config-widgets" open={advanced} onToggle={(e) => setAdvanced(e.currentTarget.open)}>
          <summary>Advanced: custom JSON widgets from the config file</summary>
          <div className="set-int-adv"><Widgets /></div>
        </details>
      </div>
    </section>}
    <Dialog open={!!deleting} title="Remove integration?" onClose={() => setDeleting(null)} footer={<><Button onClick={() => setDeleting(null)}>Keep integration</Button><Button variant="destructive" busy={busy === "delete"} onClick={async () => {
      if (!deleting) return; setBusy("delete"); const result = await api.request("DELETE", `/api/v1/integrations/${deleting.id}`);
      if (result.kind === "ok") { setDeleting(null); setScan((n) => n + 1); await load(); } else setError(result.message); setBusy("");
    }}>Remove integration</Button></>}><p>Remove “{deleting?.name}” and its saved credential? Board items will show a missing target.</p></Dialog>
  </section>;
}
