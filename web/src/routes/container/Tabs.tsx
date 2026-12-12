import { useState } from "react";
import { ArrowDownIcon, ArrowUpIcon, EyeIcon, EyeOffIcon } from "lucide-react";
import { NearCharts } from "./NearCharts.tsx";
import type { ContainerDetail } from "../../api/gen/ContainerDetail.ts";
import type { ContainerInspect } from "../../api/gen/ContainerInspect.ts";
import type { ContainerEnvironment } from "../../api/gen/ContainerEnvironment.ts";
import type { ContainerProcesses } from "../../api/gen/ContainerProcesses.ts";
import type { ContainerEvents } from "../../api/gen/ContainerEvents.ts";
import type { ContainerMetrics } from "../../api/gen/ContainerMetrics.ts";
import type { HistoryMetric } from "../../api/gen/HistoryMetric.ts";
import { useRoute } from "../../app/router.ts";
import { bytes, duration } from "../../format/index.ts";
import { useRead } from "../../live/read.ts";
import { Button } from "../../ui/Button.tsx";
import { RelativeTime } from "../../ui/RelativeTime.tsx";
import { eventLabel } from "./events.ts";
import { Pairs } from "./bits.tsx";
import { apiQuery, logsAt, parseWindow, type Tab } from "./range.ts";

const KINDS = [["all", "All"], ["lifecycle", "Lifecycle"], ["alerts", "Alerts"], ["die", "Exits"], ["health", "Health"], ["oom", "OOM"], ["start", "Starts"]];

interface Props {
  detail: ContainerDetail;
  tab: Tab["id"];
  admin: boolean;
  scoped: boolean;
  recording: boolean;
  onZoom: (from: number, to: number) => void;
  onMarker: (id: number, at: number) => void;
}

export default function ExtraTab(props: Props) {
  const root = `/api/v1/containers/${encodeURIComponent(props.detail.row.name)}`;
  switch (props.tab) {
    case "metrics": return <Metrics root={root} {...props} />;
    case "inspect": return <Inspect root={root} admin={props.admin} image={props.detail.row.image} />;
    case "events": return <Events root={root} name={props.detail.row.name} scoped={props.scoped} />;
    case "processes": return props.admin ? <Processes root={root} /> : null;
    default: return null;
  }
}

function Metrics({ root, detail, recording, onZoom, onMarker }: Props & { root: string }) {
  const { query } = useRoute();
  const win = apiQuery(parseWindow(query));
  const { data, error } = useRead<ContainerMetrics>(`${root}/metrics?${win}`);
  const s = detail.series;
  const { data: levels } = useRead<{ step: number; points: [number, number[]][] }>(
    `/api/logs/levels?c=${encodeURIComponent(detail.row.name)}&range=${s.range}`);
  const limit = data?.memory_limit_bytes;
  const quiet = new Set(["throttled", "oom", "block_read", "block_write"]);
  const zeroed = data?.series?.filter((m) => quiet.has(m.key) && m.points.length && m.points.every(([, v]) => v === 0)) ?? [];
  const metrics: HistoryMetric[] = [
    { key: "cpu", step: s.step, points: s.cpu, max: s.cpu_max, yesterday: null },
    { key: "mem", step: s.step, points: s.mem, max: s.mem_max, yesterday: null },
    ...(limit ? [{ key: "mem_pct", step: s.step, points: s.mem.map(([t, value]): [number, number] => [t, value / limit * 100]), max: null, yesterday: null }] : []),
    ...data?.series?.filter((m) => !zeroed.includes(m) && (data.network === "container" || !m.key.startsWith("net_"))) ?? [],
  ];
  return <>
    {error && <p role="alert">{error}</p>}
    {data?.series && <section className="sec" aria-labelledby="cd-limits">
      <div className="sec-h"><h2 id="cd-limits">Current limits and activity</h2></div>
      <div className="facts">
        <Fact label="Policy restarts" value={data.policy_restarts ?? "—"} />
        <Fact label="Starts" value={data.starts_24h} sub={`in 24 h · ${data.starts_7d} in 7 days`} />
        <Fact label="OOM kills" value={data.oom_killed ? "Last exit" : data.oom_kills ?? "—"} sub={data.oom_killed ? "was an OOM kill" : undefined} />
        <Fact label="PIDs" value={data.pids ?? "—"} sub={`of ${data.pid_limit ?? "unlimited"}`} />
        <Fact label="Memory limit" value={data.memory_limit_bytes ? bytes(data.memory_limit_bytes) : "Unlimited"} />
        <Fact label="CPU throttling" value={data.throttled_periods === null ? "—" : `${data.throttled_periods} of ${data.cpu_periods ?? "—"}`}
          sub={data.throttled_periods === null ? undefined : `periods · ${duration((data.throttled_usec ?? 0) / 1e6)} throttled`} />
      </div>
      {data.network === "host" && <p className="muted small cd-hnote">Traffic is counted on the <a href="/app/host">host</a>.</p>}
      {data.network === "shared" && <p className="muted small cd-hnote">Traffic is counted in the shared network namespace.</p>}
      {data.network === "container" && <p className="muted small cd-hnote">This container has its own network, so network figures are its own.</p>}
    </section>}
    <NearCharts series={s} metrics={metrics} recording={recording} onZoom={onZoom} onMarker={onMarker} legend={false} />
    <section className="sec" aria-labelledby="cd-levels">
      <div className="sec-h"><h2 id="cd-levels">Log levels</h2></div>
      {levels?.points.length ? <NearCharts series={s} metrics={["error", "warn"].map((level, i) => ({
          key: `log_${level}`, step: levels.step, points: levels.points.filter(([t]) => t >= s.from && t <= s.to).map(([t, counts]): [number, number] => [t, counts[i] ?? 0]), max: null, yesterday: null,
        }))} recording={recording} onZoom={onZoom} onMarker={onMarker} legend={false} />
        : <div className="card-list"><p className="line muted">No log lines counted in this range yet.</p></div>}
      <div><a className="btn sm btn-outline" href="/app/alerts">Add a log alert</a></div>
    </section>
    {!!zeroed.length && <p className="muted small cd-hnote">Zero over this range · {zeroed.map((item) => item.key.replaceAll("_", " ")).join(", ")}</p>}
  </>;
}

function Fact({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string | undefined }) {
  return <div className="fact"><span className="label">{label}</span><b>{value}</b>{sub && <small>{sub}</small>}</div>;
}

function Section({ title, id, action, children }: { title: string; id: string; action?: React.ReactNode; children: React.ReactNode }) {
  return <section className="sec" aria-labelledby={id}>
    <div className="sec-h"><h2 id={id}>{title}</h2>{action}</div>
    {children}
  </section>;
}

function Table({ heads, rows, className = "" }: { heads: string[]; rows: (readonly React.ReactNode[])[]; className?: string }) {
  return <div className={`card-list tw ${className}`}><table className="tbl">
    <thead><tr>{heads.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
    {/* eslint-disable-next-line react/no-array-index-key -- rows are a fixed read-out */}
    <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={heads[j] ?? j} data-l={heads[j]}>{c}</td>)}</tr>)}</tbody>
  </table></div>;
}

function Environment({ root, keys }: { root: string; keys: string[] }) {
  const { data, error } = useRead<ContainerEnvironment>(`${root}/env`);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Loading environment…</p>;
  return <Table className="cd-env" heads={["Key", "Value"]} rows={(data.env.length ? data.env : keys.map((k) => [k, ""] as const)).map(([k, v]) => [<code key="k">{k}</code>,
    v === null ? <span key="v" className="muted" data-testid="env-secret">Hidden · Hobnail reads a secret from it</span> : <span key="v" className="mono wrap">{v}</span>])} />;
}

function Masked({ keys }: { keys: string[] }) {
  return <Table className="cd-env" heads={["Key", "Value"]} rows={keys.map((key) => [<code key="k">{key}</code>, <span key="v"><span className="muted" aria-hidden="true">••••••••</span><span className="sr">hidden</span></span>])} />;
}

function Inspect({ root, admin, image }: { root: string; admin: boolean; image: string }) {
  const { data, error } = useRead<ContainerInspect>(`${root}/inspect`);
  const [revealed, setRevealed] = useState(false);
  if (!data) return <p role={error ? "alert" : "status"}>{error || "Loading inspection…"}</p>;
  return <div className="cd-inspect" data-testid="container-inspect">
    {error && <p role="alert">{error}</p>}
    <h2 className="sr">Inspect</h2>
    <div className="cols">
      <Section title="Image and process" id="cd-i-image">
        <div className="card-list"><Pairs rows={[
          ["Image", <span key="i" className="mono">{image}</span>],
          ["Image ID", <span key="d" className="mono">{data.image_id || "—"}</span>],
          ["Image digests", <span key="g" className="mono">{data.image_digests.join(", ") || "—"}</span>],
          ["User", data.user || "Default"], ["Working directory", data.work_dir || "Default"],
          ...(admin ? [
            ["Command", <span key="c" className="mono">{data.command?.join(" ") || "—"}</span>],
            ["Entrypoint", <span key="e" className="mono">{data.entrypoint?.join(" ") || "—"}</span>],
            ["Health test", <span key="h" className="mono">{data.health_test?.join(" ") || "—"}</span>],
          ] as const : []),
        ]} /></div>
      </Section>
      <Section title="Runtime" id="cd-i-runtime">
        <div className="card-list"><Pairs rows={[
          ["Started", data.started_at === null ? "—" : <RelativeTime key="started" at={data.started_at} />],
          ["Finished", data.finished_at === null ? "—" : <RelativeTime key="finished" at={data.finished_at} />],
          ["Restart policy", data.restart_policy || "None"], ["Policy restarts", data.restart_count],
          ["Last exit OOM killed", data.oom_killed ? "Yes" : "No"],
          ["Memory limit", data.memory_limit_bytes > 0 ? bytes(data.memory_limit_bytes) : "Unlimited"],
          ["PID limit", data.pid_limit && data.pid_limit > 0 ? data.pid_limit : "Unlimited"],
          ["Privileged", data.privileged ? "Yes" : "No"], ["Read-only root", data.read_only ? "Yes" : "No"],
          ["Network mode", data.network_mode || "Default"], ["Networks", data.networks.join(", ") || "—"],
        ]} /></div>
      </Section>
    </div>
    <Section title="Network addresses" id="cd-i-net">
      {data.network_addresses.length
        ? <Table heads={["Network", "IPv4", "IPv6", "Gateway", "MAC"]} rows={data.network_addresses.map(([network, ipv4, ipv6, gateway, mac]) =>
          [network, <span key="4" className="mono">{ipv4 || "—"}</span>, <span key="6" className="mono">{ipv6 || "—"}</span>, <span key="g" className="mono">{gateway || "—"}</span>, <span key="m" className="mono">{mac || "—"}</span>])} />
        : <div className="card-list"><p className="line muted">No attached networks.</p></div>}
    </Section>
    <Section title="Health-check schedule" id="cd-i-health">
      <div className="card-list">{data.health_schedule ? <Pairs rows={[
        ["Interval", data.health_schedule[0] > 0 ? duration(data.health_schedule[0] / 1e9) : "Docker default (30s)"],
        ["Timeout", data.health_schedule[1] > 0 ? duration(data.health_schedule[1] / 1e9) : "Docker default (30s)"],
        ["Retries", data.health_schedule[2] > 0 ? data.health_schedule[2] : 3],
        ["Start period", duration(data.health_schedule[3] / 1e9)],
      ]} /> : <p className="line muted">No health check configured.</p>}</div>
    </Section>
    <Section title="Mounts" id="cd-i-mounts">
      {data.mounts.length
        ? <Table heads={["Type", "Source", "Destination", "Mode"]} rows={data.mounts.map((m) =>
          [m.kind, <span key="s" className="mono wrap">{m.source ?? "—"}</span>, <span key="d" className="mono wrap">{m.destination}</span>, m.writable ? "read and write" : "read only"])} />
        : <div className="card-list"><p className="line muted">No mounts.</p></div>}
    </Section>
    <Section title="Environment" id="cd-i-env" action={admin && data.env_keys.length && !data.env_withheld ? <Button size="sm" variant="ghost" data-testid="reveal-env" aria-expanded={revealed} onClick={() => setRevealed(!revealed)}
      icon={revealed ? <EyeOffIcon aria-hidden="true" /> : <EyeIcon aria-hidden="true" />}>{revealed ? "Hide values" : "Reveal values"}</Button> : undefined}>
      {data.env_withheld && <p className="muted small cd-hnote" data-testid="env-withheld">This is Hobnail's own container. Its environment holds the secrets Hobnail reads, so the values are never shown here. Read them on the server.</p>}
      {!data.env_keys.length ? <div className="card-list"><p className="line muted">No environment variables.</p></div>
        : revealed && admin && !data.env_withheld ? <Environment root={root} keys={data.env_keys} />
        : <Masked keys={data.env_keys} />}
    </Section>
  </div>;
}

const numericColumn = (title: string | undefined) => /^(p?id|ppid|uid|%?(cpu|mem)%?|rss|vsz|threads|nlwp)$/i.test(title ?? "") ? "num" : undefined;

function Processes({ root }: { root: string }) {
  const { search, setSearch } = useRoute();
  const sort = search.get("sort") ?? "";
  const dir = search.get("dir") === "asc" ? "asc" : "desc";
  const { data, error } = useRead<ContainerProcesses>(`${root}/top?${new URLSearchParams({ sort, dir })}`, undefined, 3000);
  return <section className="sec" data-testid="container-processes" aria-labelledby="cd-procs">
    <div className="sec-h"><h2 id="cd-procs">{data ? `${data.processes.length} ${data.processes.length === 1 ? "process" : "processes"}` : "Processes"}</h2>
      <span className="muted small">refreshed every 3 s</span></div>
    {data?.args_withheld && <p className="muted small cd-hnote">This is Hobnail's own container: commands show the program only, without arguments.</p>}
    {data && error && <p role="alert">{error}</p>}
    {!data ? <p role={error ? "alert" : "status"}>{error || "Loading processes…"}</p> :
      <div className="card-list tw detail-table"><table className="tbl proc">
        <thead><tr>{data.titles.map((title, i) => {
          const on = String(i) === sort;
          return <th key={title} className={numericColumn(title)} scope="col" aria-sort={on ? (dir === "asc" ? "ascending" : "descending") : undefined}>
            <Button variant="ghost" className="sort-b" onClick={() => setSearch({ sort: String(i), dir: on && dir === "desc" ? "asc" : "desc" })}>
              {title}{on ? (dir === "asc" ? <ArrowUpIcon className="sort-i" aria-hidden="true" /> : <ArrowDownIcon className="sort-i" aria-hidden="true" />) : null}
            </Button>
          </th>;
        })}</tr></thead>
        <tbody>{data.processes.map((row) => <tr key={row.join("\0")}>{row.map((value, i) => <td key={data.titles[i] ?? i} className={numericColumn(data.titles[i]) ?? (/^(cmd|command)$/i.test(data.titles[i] ?? "") ? "cmd" : undefined)}>{/^(cmd|command)$/i.test(data.titles[i] ?? "") ? <code>{value}</code> : value}</td>)}</tr>)}</tbody>
      </table></div>}
  </section>;
}

function Events({ name, root, scoped }: { name: string; root: string; scoped: boolean }) {
  const { search, query, setSearch } = useRoute();
  const kind = KINDS.some(([k]) => k === search.get("kind")) ? search.get("kind") ?? "all" : "all";
  const params = new URLSearchParams({ kind });
  const w = parseWindow(query);
  if (w.kind === "zoom") { params.set("from", String(w.from)); params.set("to", String(w.to)); }
  if (search.has("before")) params.set("before", search.get("before") ?? "");
  const { data, error } = useRead<ContainerEvents>(`${root}/events?${params}`, undefined, 15000);
  return <section className="sec" data-testid="container-events" aria-labelledby="cd-events">
    <h2 id="cd-events" className="sr">Events</h2>
    <div className="chips" role="group" aria-label="Event type">{KINDS.map(([key, label]) => <Button key={key} className="chip" aria-pressed={kind === key}
      onClick={() => setSearch({ kind: key ?? "all", before: null })}>{label}</Button>)}</div>
    {error && <p role="alert">{error}</p>}
    {data && !data.events.length && <div className="card-list"><p className="line muted">No matching events.</p></div>}
    {!!data?.events.length && <ul className="card-list history-events">{data.events.map((event) => <li key={event.id} id={`ev-${event.id}`} className="line ev" tabIndex={-1}>
      <span className={`dot ${event.level === "error" ? "bad" : event.level === "warn" ? "warn" : "ok"}`} aria-hidden="true" />
      <span className="grow ev-t"><span className="ev-k">{event.message || eventLabel(event.kind)}</span></span>
      <span className="pill">{eventLabel(event.kind)}</span>
      <span className="when"><RelativeTime at={event.at} /></span>
      {!scoped && event.kind.startsWith("container.") ? <a className="btn sm ghost" href={logsAt(name, event.at)} aria-label={`Logs of ${name} at that moment`}>Logs</a> : <span className="ev-pad" aria-hidden="true" />}
    </li>)}</ul>}
    <div className="toolbar-tight">
      {data && data.older !== null && <Button size="sm" variant="ghost" onClick={() => setSearch({ before: String(data.older) })}>Older</Button>}
      {params.has("before") && <Button size="sm" variant="ghost" onClick={() => setSearch({ before: null })}>Newest</Button>}
    </div>
  </section>;
}
