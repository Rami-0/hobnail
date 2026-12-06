import { useState } from "react";
import { api } from "../../api/session.ts";
import { bytes } from "../../format/index.ts";
import { useBootstrap } from "../../live/hooks.ts";
import { Button } from "../../ui/Button.tsx";
import { Checkbox } from "../../ui/Checkbox.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Field, TextInput } from "../../ui/Field.tsx";
import { Switch } from "../../ui/Switch.tsx";
import { toast } from "../../ui/toast.ts";
import type { Values } from "./forms.ts";
import { SettingsForm } from "./SettingsForm.tsx";
import { endpoint, FailureNote, saved, type Control, type Failure, type Save } from "./shared.tsx";

/** One snapshot folder (src/db/backup.rs `status_json`). */
type Snapshot = { name: string; ts: number; bytes: number; schema: number | null; config: boolean; css: boolean };

/** `[backup]` and its snapshots as the server reports them. */
export type BackupStatus = {
  available: boolean; enabled: boolean; dir: string; interval_secs: number; keep: number; count: number;
  last_ts: number | null; schema: number; snapshots: Snapshot[]; staged: boolean;
  failed: { ts: number; error: string } | null;
  restored: { ts: number; ok: boolean; detail: string } | null;
};

const fields: Control[] = [
  { key: "interval", format: "duration", label: "Every", placeholder: "1d", half: true, hint: "1 minute to 30 days. For example, 12h or 1d." },
  { key: "keep", format: "number", label: "Keep", placeholder: "7", half: true, unit: "backups", hint: "1 to 365. Older ones are deleted." },
];

const when = (ts: number) => new Date(ts * 1000).toLocaleString();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** After a restore the server restarts in place: wait until it answers
 * again (the old process may still answer for a moment, hence the pause). */
async function backUp(): Promise<boolean> {
  await sleep(2500);
  for (let tries = 0; tries < 90; tries++) {
    try {
      if ((await fetch("/healthz", { cache: "no-store" })).ok) return true;
    } catch { /* still restarting */ }
    await sleep(1000);
  }
  return false;
}

export function Backups({ hash, values, status, load }: {
  hash: string;
  values: Values | null;
  status: BackupStatus;
  load: () => Promise<{ hash: string; values: Values } | undefined>;
}) {
  const owner = useBootstrap()?.role === "owner";
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Failure>();
  const [restore, setRestore] = useState<Snapshot>();
  const [withConfig, setWithConfig] = useState(true);
  const [phrase, setPhrase] = useState("");
  const [restoreProblem, setRestoreProblem] = useState<Failure>();
  const [restarting, setRestarting] = useState(false);

  async function toggle(enabled: boolean) {
    setBusy(true);
    const result = await api.post<Save>(endpoint("backup"), { base_hash: hash, values: { enabled } });
    if (result.kind === "ok") { setProblem(undefined); saved(result.data); await load(); }
    else setProblem(result);
    setBusy(false);
  }

  async function now() {
    setBusy(true);
    const result = await api.post<{ name: string; bytes: number }>(endpoint("backups/now"));
    if (result.kind === "ok") { setProblem(undefined); toast(`Backed up: ${result.data.name} (${bytes(result.data.bytes)}).`); await load(); }
    else setProblem(result);
    setBusy(false);
  }

  async function confirmRestore() {
    if (!restore || busy || phrase !== "restore") return;
    setBusy(true);
    const result = await api.post<{ safety: string }>(endpoint("backups/restore"), { name: restore.name, config: withConfig });
    if (result.kind !== "ok") { setRestoreProblem(result); setBusy(false); return; }
    setRestarting(true);
    // Signed-in sessions are those in the restored database: reloading
    // shows the app, or the sign-in page if this session is not in it.
    if (await backUp()) window.location.reload();
    else { setBusy(false); setRestoreProblem({ kind: "network", message: "Hobnail has not come back after 90 seconds. Check the container's log." }); }
  }

  if (!status.available) return <section className="settings-section"><h2>Backups</h2><p>Backups need the history database, which is unavailable.</p></section>;
  return <section className="settings-section"><h2>Backups</h2>
    <Switch label="Back up the database on a schedule" checked={status.enabled} busy={busy} onChange={(enabled) => { void toggle(enabled); }} />
    <p className="muted">A backup holds the database (accounts, boards, history) with config.toml and custom.css, in {status.dir}. It is on the same disk as Hobnail's data, so copy backups elsewhere to survive a disk failure.</p>
    {status.enabled && <SettingsForm title="Schedule" path="backup" fields={fields} snapshot={{ hash, values: values ?? {} }} reload={load} />}
    <dl>
      <dt>Last backup</dt><dd>{status.last_ts ? when(status.last_ts) : "None yet"}</dd>
      <dt>Kept</dt><dd>{status.count} of {status.keep}</dd>
    </dl>
    {status.failed && <p className="bad-fg" role="alert">Last backup failed {when(status.failed.ts)}: {status.failed.error}</p>}
    {status.restored && <p className={status.restored.ok ? "muted" : "bad-fg"} role="status">
      {status.restored.ok ? `Restored ${when(status.restored.ts)}: ${status.restored.detail}.` : `Restore failed ${when(status.restored.ts)}, nothing was changed: ${status.restored.detail}`}
    </p>}
    <FailureNote failure={problem} rebase={() => { void load().then(() => setProblem(undefined)); }} />
    <div className="settings-actions"><Button busy={busy} disabled={status.staged} onClick={() => { void now(); }}>Back up now</Button></div>
    {status.snapshots.length > 0 && <div className="settings-list">{status.snapshots.map((snapshot) => <div key={snapshot.name} className="settings-row">
      <div><strong>{when(snapshot.ts)}</strong><p className="muted">{snapshot.name} · {bytes(snapshot.bytes)}{snapshot.config ? " · with config" : ""}</p></div>
      {owner && <div className="settings-actions">
        <Button variant="ghost" disabled={busy || status.staged || (snapshot.schema ?? 0) > status.schema}
          onClick={() => { setRestore(snapshot); setWithConfig(snapshot.config || snapshot.css); setPhrase(""); setRestoreProblem(undefined); }}>Restore…</Button>
      </div>}
    </div>)}</div>}
    <Dialog open={!!restore} title={restore ? `Restore the backup from ${when(restore.ts)}?` : ""} onClose={() => { if (!busy) setRestore(undefined); }}
      footer={<Button variant="destructive" disabled={phrase !== "restore" || restarting} busy={busy} onClick={() => { void confirmRestore(); }}>Restore and restart</Button>}>
      {restarting ? <p role="status">Restarting Hobnail on the backup… This page reloads when it is back.</p> : <>
        <p>Hobnail backs up its current state first, then restarts on this backup. Anything changed since {restore ? when(restore.ts) : ""} is replaced; restore the new backup to undo.</p>
        <p>Sign-ins are those in the backup: you may need to sign in again.</p>
        {restore && (restore.config || restore.css) && <Checkbox checked={withConfig} onChange={setWithConfig} label="Also restore config.toml and custom.css" />}
        <Field id="restore-phrase" label='Type “restore” to continue'><TextInput autoComplete="off" value={phrase} onChange={(event) => setPhrase(event.target.value)} /></Field>
      </>}
      <FailureNote failure={restoreProblem} />
    </Dialog>
  </section>;
}
