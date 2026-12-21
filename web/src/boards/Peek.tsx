// The container peek (the sketch's `peek` layer): a side sheet (a bottom
// sheet on phones) with what the board already knows about one container:
// its state, CPU and memory now, their last samples, and its key facts. Logs
// and the full page are one click away. Read-only: Hobnail does not start,
// stop or restart containers.
import type { ReactNode } from "react";
import { ScrollTextIcon } from "lucide-react";
import { containerHref, logsHref } from "../app/paths.ts";
import { bytes, duration, imageLabel, pct, portLinks, statusText, viewerHost } from "../format/index.ts";
import { stats, useContainers, useNow, useStat } from "../live/index.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { StatusPill, type StatusTone } from "../ui/StatusPill.tsx";
import { Trend } from "../ui/trend.ts";
import type { ContainerRow } from "../api/gen/ContainerRow.ts";
import { stateWhy } from "./hobnail.ts";
import { closePeek, usePeek } from "./peek.ts";

const TONE: Record<string, StatusTone> = { ok: "ok", warn: "warn", bad: "bad", off: "off" };

function Facts({ row }: { row: ContainerRow }) {
  const now = useNow();
  const host = viewerHost(window.location.hostname);
  const ports = portLinks(row.ports, host);
  const up = row.started_at && row.state === "running" ? duration(Math.max(0, now - row.started_at)) : null;
  const facts: [string, ReactNode][] = [
    ["Image", <span key="i" className="mono" title={row.image}>{imageLabel(row.image)}</span>],
    ["Stack", row.stack],
    ["State", statusText(row, now)],
  ];
  if (up) facts.push(["Up", up]);
  if (row.health) facts.push(["Health", row.health]);
  if (row.restarts > 0) facts.push(["Restarts", `${row.restarts} in the last hour`]);
  if (row.exit_code !== null && row.state !== "running") facts.push(["Exit code", String(row.exit_code)]);
  if (ports.length) facts.push(["Ports", <span key="p" className="peek-ports">{ports.map((p) => p.url
    ? <a key={p.detail} href={p.url} target="_blank" rel="noopener noreferrer" title={p.detail}>{p.label}</a>
    : <span key={p.detail} title={p.detail}>{p.label}{p.local ? " (local)" : ""}</span>)}</span>]);
  return <dl className="peek-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

function Body({ row }: { row: ContainerRow }) {
  const stat = useStat(row.name);
  const cpu = stat.cpu_pct ?? row.cpu_pct;
  const mem = stat.mem_bytes ?? row.mem_bytes;
  const trail = stats.trail(row.name);
  const running = row.state === "running";
  return <div className="peek" data-testid="peek-body">
    <p className="peek-state"><StatusPill tone={TONE[row.dot] ?? "off"}>{row.label}</StatusPill>
      {stateWhy(row.label, row.attention?.reason) && <span className="peek-why">{row.attention?.reason}</span>}</p>
    {running && <div className="peek-metrics">
      <div className="peek-metric"><span>CPU</span><b className="num">{pct(cpu)}</b>
        <Trend className="peek-trend" values={trail.cpu} label={`CPU, last ${trail.cpu.length} samples`} color="--ch-cpu" /></div>
      <div className="peek-metric"><span>Memory</span><b className="num">{mem === null ? "—" : bytes(mem)}</b>
        <Trend className="peek-trend" values={trail.mem} label={`Memory, last ${trail.mem.length} samples`} color="--ch-mem" /></div>
    </div>}
    <Facts row={row} />
  </div>;
}

/** Rendered once by the board page; opened with openPeek(name). */
export function Peek() {
  const peek = usePeek();
  const { data } = useContainers();
  const row = peek ? data?.groups.flatMap((g) => g.containers).find((c) => c.name === peek.name) ?? null : null;
  return <Dialog open={!!peek} className="container-peek" title={row?.title ?? peek?.name ?? ""} description={row && row.title !== row.name ? <span className="mono">{row.name}</span> : undefined}
    onClose={closePeek} testId="peek"
    footer={peek && <>
      <a className="btn btn-outline" href={logsHref(peek.name)} onClick={closePeek}><ScrollTextIcon aria-hidden="true" />Logs</a>
      <a className="btn btn-default" href={containerHref(peek.name)} onClick={closePeek} data-testid="peek-open">Open full page</a>
    </>}>
    {row ? <Body row={row} /> : peek && <p className="tile-note">This container is no longer listed.</p>}
  </Dialog>;
}

