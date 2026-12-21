// Host › Processes, Storage and Network: compact cards and bar lists, with
// long text (a process's command line) in a sheet instead of the table.
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { lazy, useState } from "react";
import type { HostProcess } from "../../api/gen/HostProcess.ts";
import type { HostProcessGroup } from "../../api/gen/HostProcessGroup.ts";
import type { HostView } from "../../api/gen/HostView.ts";
import { logsHref } from "../../app/paths.ts";
import { bytes, pct } from "../../format/index.ts";
import { Button } from "../../ui/Button.tsx";
import { CardButton } from "../../ui/CardButton.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { LoadBoundary } from "../../ui/LoadBoundary.tsx";
import { Sparkline } from "../../ui/Sparkline.tsx";
import { disks, format, mounts, nets, tone, type Facts, type NetFacts } from "./facts.ts";
import { useTrails } from "./viz.tsx";

// Docker disk loads with the Storage tab, and asks Docker only then.
const LazyDockerDisk = lazy(() => import("./DockerDisk.tsx").then((m) => ({ default: m.DockerDisk })));

/** A share bar: the vitals tones from 80 %. */
function Bar({ share, color, toned = false }: { share: number | null; color?: string; toned?: boolean }) {
  const t = toned ? tone(share) : "";
  return <span className={`hx-bar${t ? ` ${t}` : ""}`} aria-hidden="true">
    <i style={{ width: `${Math.max(0, Math.min(100, share ?? 0))}%`, ...(color && !t ? { background: `var(${color})` } : {}) }} />
  </span>;
}

/** Containers listed before "All N containers". */
const SHOWN = 6;

function GroupList({ groups, max }: { groups: HostProcessGroup[]; max: number }) {
  return <ul className="card-list hx-bars">{groups.map((g) => <li className="line" key={g.container ?? "host"}>
    <span className="t">{g.container ? <a href={logsHref(g.container)}>{g.container}</a> : "Host"}<small>{g.count} {g.count === 1 ? "process" : "processes"}, {bytes(g.rss_bytes)}</small></span>
    <Bar share={(g.cpu_pct / max) * 100} color="--ch-cpu" />
    <b className="num">{pct(g.cpu_pct)}</b>
  </li>)}</ul>;
}

export function Processes({ host }: { host: HostView }) {
  const [open, setOpen] = useState<HostProcess | null>(null);
  const [all, setAll] = useState(false);
  const groups = host.process_groups ?? [];
  const max = Math.max(1, ...groups.map((g) => g.cpu_pct));
  const top = host.processes ?? [];
  const cpuMax = Math.max(1, ...top.map((p) => p.cpu_pct));
  return <div className="hx-tab hx-procs">
    {groups.length > 0 && <section className="sec">
      <div className="sec-h"><h2>By container</h2>{host.process_lifetime && <span className="muted small">CPU averaged since each process started.</span>}</div>
      <GroupList groups={groups.slice(0, SHOWN)} max={max} />
      {groups.length > SHOWN && <div className="hx-more"><Button size="sm" variant="ghost" aria-haspopup="dialog" onClick={() => setAll(true)}>All {groups.length} containers</Button></div>}
    </section>}
    <Dialog open={all} title="CPU by container" description={host.process_lifetime ? "CPU averaged since each process started." : undefined} onClose={() => setAll(false)} testId="sheet-groups">
      <div className="hx-sheet"><GroupList groups={groups} max={max} /></div>
    </Dialog>
    <section className="sec">
      <div className="sec-h"><h2>Top processes</h2><span className="muted small">Select one for its full command.</span></div>
      {top.length
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        ? <div className="card-list tw host-table" role="region" aria-label="Top processes" tabIndex={0}><table className="tbl"><thead><tr>
          <th scope="col">Process</th><th scope="col">Container</th>
          <th scope="col" className="num">CPU</th><th scope="col" className="num">Memory</th>
        </tr></thead><tbody>{top.map((p) => <tr key={p.pid}>
          <td className="hx-cmd"><CardButton className="hx-cmd-btn" aria-haspopup="dialog" aria-label={`Process ${p.pid}: ${p.command}`} onClick={() => setOpen(p)}>
            <code>{p.command}</code><small>PID {p.pid}</small></CardButton></td>
          <td>{p.container === null ? <span className="muted">Host</span> : <a href={logsHref(p.container)}>{p.container}</a>}</td>
          <td className="num hx-cpu-cell"><Bar share={(p.cpu_pct / cpuMax) * 100} color="--ch-cpu" /><span>{pct(p.cpu_pct)}</span></td>
          <td className="num">{bytes(p.rss_bytes)}</td>
        </tr>)}</tbody></table></div>
        : <div className="card-list"><p className="line muted">No processes visible.</p></div>}
    </section>
    <Dialog open={!!open} title={open ? `Process ${open.pid}` : "Process"} onClose={() => setOpen(null)} testId="sheet-process">
      {open && <div className="hx-sheet">
        <h3>Command</h3>
        <pre className="hx-pre"><code>{open.command}</code></pre>
        <dl className="kv hx-kv">
          <div className="kv-r"><dt>Container</dt><dd>{open.container === null ? "Host" : <a href={logsHref(open.container)}>{open.container}</a>}</dd></div>
          <div className="kv-r"><dt>CPU</dt><dd>{pct(open.cpu_pct)}</dd></div>
          <div className="kv-r"><dt>Memory (RSS)</dt><dd>{bytes(open.rss_bytes)}</dd></div>
          <div className="kv-r"><dt>Threads</dt><dd>{open.threads}</dd></div>
          <div className="kv-r"><dt>User ID</dt><dd>{open.uid ?? "—"}</dd></div>
        </dl>
      </div>}
    </Dialog>
  </div>;
}

export function Storage({ host, facts, admin, docker }: { host: HostView; facts: Facts; admin: boolean; docker: boolean }) {
  const list = disks(facts);
  const models = new Map(host.hardware?.drives.map((d) => [d.name, d.model]));
  const trails = useTrails(host.at, Object.fromEntries(list.flatMap((d) => [[`${d.name}:r`, d.read], [`${d.name}:w`, d.write]])));
  const mnts = admin ? mounts(facts) : [];
  return <div className="hx-tab">
    {list.length > 0 && <section className="sec">
      <div className="sec-h"><h2>Disks</h2></div>
      <div className="hx-cards">{list.map((d) => <article className="hx-card" key={d.name} data-testid="disk-card">
        <header><code>{d.name}</code>{d.capacity !== null && <span className="muted small">{bytes(d.capacity)}</span>}</header>
        {models.get(d.name) && <strong className="hx-drive-name">{models.get(d.name)}</strong>}
        <div className="hx-io">
          <span><ArrowDownIcon aria-hidden="true" /><span className="sr">Read </span><b>{format(d.read, "rate")}</b></span>
          <span><ArrowUpIcon aria-hidden="true" /><span className="sr">Write </span><b>{format(d.write, "rate")}</b></span>
        </div>
        <div className="hx-sparks">
          <Sparkline values={trails[`${d.name}:r`] ?? []} label={`${d.name} reads, last minutes`} color="--ch-rx" />
          <Sparkline values={trails[`${d.name}:w`] ?? []} label={`${d.name} writes, last minutes`} color="--ch-tx" />
        </div>
        <footer><span className="muted small">Busy</span><Bar share={d.busy} toned color="--ch-disk" /><span className="num small">{pct(d.busy)}</span>
          {d.iops !== null && <span className="muted small">{format(d.iops, "per_sec")} ops</span>}</footer>
      </article>)}</div>
    </section>}
    {mnts.length > 0 && <section className="sec">
      <div className="sec-h"><h2>File systems</h2></div>
      <ul className="card-list hx-bars">{mnts.map((m) => {
        const total = (m.used ?? 0) + (m.avail ?? 0);
        const share = total > 0 && m.used !== null ? (m.used / total) * 100 : null;
        return <li className="line" key={m.mount}>
          <span className="t"><code>{m.mount}</code><small>{m.avail === null ? "usage not visible here" : `${bytes(m.avail)} free of ${bytes(total)}`}</small></span>
          <Bar share={share} toned color="--ch-disk" />
          <b className={`num${tone(share) ? ` tone-${tone(share)}` : ""}`}>{share === null ? "—" : pct(share)}</b>
        </li>;
      })}</ul>
    </section>}
    {docker && <LoadBoundary fallback={null}><LazyDockerDisk /></LoadBoundary>}
  </div>;
}

/** A Linux bridge Docker (or libvirt) made: listed compactly, not as a card. */
export const isBridge = (name: string): boolean => /^(br-|docker\d|virbr|cni|podman)/.test(name);

/** Bridges listed before "All N networks", busiest first. */
const BRIDGES = 5;

function BridgeList({ list }: { list: NetFacts[] }) {
  const top = Math.max(1, ...list.map((n) => (n.rx ?? 0) + (n.tx ?? 0)));
  return <ul className="card-list hx-bars">{list.map((n) => <li className="line" key={n.name}>
    <span className="t"><code>{n.name}</code><small>total in {format(n.rxTotal, "bytes")}, out {format(n.txTotal, "bytes")}</small></span>
    <Bar share={(((n.rx ?? 0) + (n.tx ?? 0)) / top) * 100} color="--ch-rx" />
    <b className="num">{format((n.rx ?? 0) + (n.tx ?? 0), "rate")}</b>
  </li>)}</ul>;
}

export function Network({ host, facts }: { host: HostView; facts: Facts }) {
  const [all, setAll] = useState(false);
  const every = nets(facts);
  const list = every.filter((n) => !isBridge(n.name));
  const bridges = every.filter((n) => isBridge(n.name))
    .toSorted((a, b) => ((b.rx ?? 0) + (b.tx ?? 0)) - ((a.rx ?? 0) + (a.tx ?? 0)) || ((b.rxTotal ?? 0) + (b.txTotal ?? 0)) - ((a.rxTotal ?? 0) + (a.txTotal ?? 0)));
  const trails = useTrails(host.at, Object.fromEntries(list.flatMap((n) => [[`${n.name}:rx`, n.rx], [`${n.name}:tx`, n.tx]])));
  if (!every.length) return <div className="card-list"><p className="line muted">No network interfaces are visible.</p></div>;
  return <div className="hx-tab">
    {list.length > 0 && <section className="sec">
      <div className="sec-h"><h2>Interfaces</h2></div>
      <div className="hx-cards">{list.map((n) => <article className="hx-card" key={n.name} data-testid="net-card">
        <header><code>{n.name}</code>{n.speed !== null && <span className="muted small">{format(n.speed, "mbps")}</span>}</header>
        <div className="hx-io">
          <span><ArrowDownIcon aria-hidden="true" /><span className="sr">Received </span><b>{format(n.rx, "rate")}</b></span>
          <span><ArrowUpIcon aria-hidden="true" /><span className="sr">Sent </span><b>{format(n.tx, "rate")}</b></span>
        </div>
        <div className="hx-sparks">
          <Sparkline values={trails[`${n.name}:rx`] ?? []} label={`${n.name} received, last minutes`} color="--ch-rx" />
          <Sparkline values={trails[`${n.name}:tx`] ?? []} label={`${n.name} sent, last minutes`} color="--ch-tx" />
        </div>
        <footer>
          <span className="muted small">Total in <b>{format(n.rxTotal, "bytes")}</b>, out <b>{format(n.txTotal, "bytes")}</b></span>
          {!!n.errors && <span className="tone-warn small">{n.errors} errors or drops</span>}
        </footer>
      </article>)}</div>
    </section>}
    {bridges.length > 0 && <section className="sec">
      <div className="sec-h"><h2>Container networks</h2><span className="muted small">Bridges Docker created, busiest first.</span></div>
      <BridgeList list={bridges.slice(0, BRIDGES)} />
      {bridges.length > BRIDGES && <div className="hx-more"><Button size="sm" variant="ghost" aria-haspopup="dialog" onClick={() => setAll(true)}>All {bridges.length} networks</Button></div>}
      <Dialog open={all} title="Container networks" description="Rates now and totals since boot." onClose={() => setAll(false)} testId="sheet-bridges">
        <div className="hx-sheet"><BridgeList list={bridges} /></div>
      </Dialog>
    </section>}
  </div>;
}
