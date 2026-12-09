import { useState } from "react";
import { api } from "../../api/session.ts";
import { bytes } from "../../app/fmt.ts";
import { footprintDetail } from "../../app/sidebar.ts";
import { useBootstrap, useSystem } from "../../live/index.ts";
import { Switch } from "../../ui/Switch.tsx";
import { SettingsForm } from "./SettingsForm.tsx";
import type { Values } from "./forms.ts";
import { endpoint, FailureNote, saved, useSettings, type Control, type Failure, type Save } from "./shared.tsx";

/** `[updates]` and the last check (src/updates.rs `status_json`). */
type Updates = {
  check: boolean;
  status: { running: string; latest: string | null; url: string | null; checked_at: number | null; available: boolean; next_at: number };
};

export type GeneralData = { hash: string; page: Values | null; effective: Values; defaults: Values; updates: Updates };

const when = (ts: number) => new Date(ts * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

export default function General() {
  const { data, failure, load } = useSettings<GeneralData>("general");
  const fields: Control[] = [
    { key: "title", label: "Title", max: 80, placeholder: String(data?.defaults.title ?? "") },
    { key: "greeting", label: "Greeting", max: 200, hint: "Leave blank for a greeting based on the time of day." },
    { key: "search_url", label: "Search URL", format: "url", hint: "Put {q} where the search terms go.",
      validate: (value) => value.includes("{q}") ? undefined : "Include {q} for the search query." },
    { key: "show_stopped", label: "Show stopped containers", format: "switch", default: data?.effective.show_stopped },
    { key: "show_stats", label: "Show live CPU and memory", format: "switch", default: data?.effective.show_stats },
  ];
  return <>
    <FailureNote failure={failure} retry={() => { void load(); }} />
    {data && <SettingsForm title="Page" path="general" fields={fields} snapshot={{ hash: data.hash, values: data.page ?? {} }}
      reload={async () => {
        const result = await load();
        if (result.kind === "ok") return { hash: result.data.hash, values: result.data.page ?? {} };
      }} />}
    {data && <FootprintSection />}
    {data?.updates && <UpdatesSection hash={data.hash} updates={data.updates} reload={async () => { await load(); }} />}
  </>;
}

/** Hobnail's own memory now, from the host samples it already streams (no route of its own). */
function FootprintSection() {
  const b = useBootstrap();
  if (!b || b.scoped) return null;
  return <section className="settings-section" data-testid="settings-footprint"><h2>Footprint</h2>
    {b.features.system ? <FootprintNow /> : <p className="muted">Shown while host stats are on (<code>[system] enabled</code>).</p>}
  </section>;
}

function FootprintNow() {
  const s = useSystem();
  const now = footprintDetail(s?.self_rss, s?.self_rss_anon, bytes);
  return <>
    <p className="muted">The memory Hobnail itself uses right now: resident in RAM, and in brackets its private part, which no other process shares.</p>
    <div className="card-list"><dl className="kv"><div className="kv-r">
      <dt>Memory now</dt>
      <dd className="num" data-testid="self-rss-detail">{now ?? (s ? "Not available on this system" : "Waiting for the first reading")}</dd>
    </div></dl></div>
  </>;
}

function UpdatesSection({ hash, updates, reload }: { hash: string; updates: Updates; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Failure>();
  const s = updates.status;
  async function toggle(check: boolean) {
    setBusy(true);
    const result = await api.post<Save>(endpoint("updates"), { base_hash: hash, values: { check } });
    if (result.kind === "ok") { setProblem(undefined); saved(result.data); await reload(); }
    else setProblem(result);
    setBusy(false);
  }
  return <section className="settings-section" data-testid="settings-updates"><h2>Updates</h2>
    <Switch label="Check for new versions" checked={updates.check} busy={busy} onChange={(check) => { void toggle(check); }} />
    <p className="muted">Twice a day, at 00:00 and 12:00 server time, Hobnail asks GitHub for its latest release. GitHub sees this server’s address; nothing else is sent. A newer version shows at the foot of the sidebar for the owner and admins.</p>
    <dl>
      <dt>This version</dt><dd>v{s.running}</dd>
      {updates.check && <><dt>Latest release</dt><dd>{s.latest
        ? <>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">v{s.latest}</a> : `v${s.latest}`}{s.available ? " (available)" : " (up to date)"}{s.checked_at ? `, checked ${when(s.checked_at)}` : ""}</>
        : "Not checked yet"}</dd>
      <dt>Next check</dt><dd>{when(s.next_at)}</dd></>}
    </dl>
    {s.available && updates.check && <p>To upgrade, run <code>sh install.sh upgrade</code> with the latest installer (<a href="https://github.com/Rami-0/hobnail/blob/main/docs/install.md#upgrading" target="_blank" rel="noreferrer">how</a>). It backs up the database first.</p>}
    <FailureNote failure={problem} rebase={() => { void reload().then(() => setProblem(undefined)); }} />
  </section>;
}
