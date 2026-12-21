// CPU and memory share their detail views across Overview and Hardware.
import { CpuIcon } from "lucide-react";
import type { CSSProperties } from "react";
import type { HostValue } from "../../api/gen/HostValue.ts";
import type { HostView } from "../../api/gen/HostView.ts";
import { bytes, pct } from "../../format/index.ts";
import { Dialog } from "../../ui/Dialog.tsx";
import { useGlides } from "../../ui/useGlides.ts";
import { cpuTopology, format, memory, tone, type Facts } from "./facts.ts";
import { Kv } from "./Sensors.tsx";
import { Ring, Stack, type Part } from "./viz.tsx";

export function ResourceSheets({ host, facts, sheet, close }: {
  host: HostView; facts: Facts; sheet: string | null; close: () => void;
}) {
  const { used, total } = memory(facts);
  const model = host.hardware?.cpu_model;
  return <>
    <Dialog open={sheet === "cpu"} title="CPU" description={cpuTopology(host)} onClose={close} testId="sheet-cpu">
      {model && <div className="hx-model" data-testid="cpu-model"><CpuIcon aria-hidden="true" /><strong>{model}</strong></div>}
      <CpuDetail host={host} facts={facts} />
    </Dialog>
    <Dialog open={sheet === "mem"} title="Memory" description={total ? `${bytes(used)} of ${bytes(total)} in use` : undefined} onClose={close} testId="sheet-mem">
      <MemDetail facts={facts} />
    </Dialog>
  </>;
}

/** The CPU time split's colours (the sketch's legend). */
const SPLIT: Record<string, string> = { User: "--ch-cpu", System: "--plum", "I/O wait": "--warn", Interrupts: "--sea", Steal: "--copper" };

/**
 * One bar per logical CPU. A bar is scaled (a compositor-only transform) and
 * glides only on a real move, so an open sheet does not lay out or animate
 * on every sample (R-02).
 */
function Cores({ cores }: { cores: HostValue[] }) {
  const glide = useGlides(Object.fromEntries(cores.map((entry) => [entry.label, entry.value])));
  return <ul className="cores" aria-label="CPU threads">{cores.map((entry) => <li key={entry.label} title={`${entry.label.replace(/^Core /, "Thread ")}: ${format(entry.value, entry.unit)}`}>
    <span className="core-bar" aria-hidden="true"><i className={glide[entry.label] ? "moving" : undefined} style={{ transform: `scaleY(${Math.max(0, Math.min(100, entry.value ?? 0)) / 100})` } as CSSProperties} />
      <small>{entry.label.replace(/^Core /, "")}</small></span>
    <b>{format(entry.value, entry.unit)}</b>
    <span className="sr">{entry.label.replace(/^Core /, "Thread ")}</span>
  </li>)}</ul>;
}

function CpuDetail({ host, facts }: { host: HostView; facts: Facts }) {
  const split = facts.get("CPU time") ?? [];
  const parts: Part[] = split.map((v) => ({ key: v.label, label: v.label, value: v.value ?? 0, color: SPLIT[v.label] ?? "--muted-foreground", text: format(v.value, v.unit) }));
  const cores = facts.get("CPU cores") ?? [];
  return <div className="hx-sheet">
    <div className="hx-hero">
      <Ring size="lg" value={host.cpu_pct} label="CPU busy" color="--ch-cpu" tone={tone(host.cpu_pct) || undefined}><b>{pct(host.cpu_pct)}</b><small>busy</small></Ring>
      <dl className="hx-mini">
        <div><dt>Load 1 min</dt><dd>{host.load[0].toFixed(2)}</dd></div>
        <div><dt>5 min</dt><dd>{host.load[1].toFixed(2)}</dd></div>
        <div><dt>15 min</dt><dd>{host.load[2].toFixed(2)}</dd></div>
      </dl>
    </div>
    <h3>Where the time goes</h3>
    <Stack parts={parts} total={100} label="CPU time split" />
    {cores.length > 0 && <><h3>Threads</h3><Cores cores={cores} /></>}
  </div>;
}

function MemDetail({ facts }: { facts: Facts }) {
  const m = new Map(facts.get("Memory")?.map((v) => [v.label, v.value ?? 0]));
  const total = m.get("Total") ?? 0;
  const used = m.get("Used") ?? 0, cache = (m.get("Page cache") ?? 0) + (m.get("Buffers") ?? 0);
  const free = Math.max(0, total - used - cache);
  const swapTotal = m.get("Swap total") ?? 0, swapUsed = m.get("Swap used") ?? 0;
  const parts: Part[] = [
    { key: "used", label: "Used by programs", value: used, color: "--ch-mem", text: bytes(used) },
    { key: "cache", label: "Cache and buffers", value: cache, color: "--sea", text: bytes(cache) },
    { key: "free", label: "Free", value: free, color: "--muted", text: bytes(free) },
  ];
  const rest = facts.get("Memory")?.filter((v) => !["Total", "Used", "Page cache", "Buffers", "Swap total", "Swap used"].includes(v.label)) ?? [];
  return <div className="hx-sheet">
    <Stack parts={parts} total={total} label="Memory" />
    {swapTotal > 0 && <><h3>Swap</h3><Stack total={swapTotal} label="Swap" parts={[
      { key: "used", label: "Used", value: swapUsed, color: "--ch-swap", text: bytes(swapUsed) },
      { key: "free", label: "Free", value: swapTotal - swapUsed, color: "--muted", text: bytes(swapTotal - swapUsed) },
    ]} /></>}
    <h3>Details</h3>
    <div className="card-list inset"><Kv values={rest} /></div>
    {!!facts.get("Paging activity")?.length && <><h3>Paging</h3><div className="card-list inset"><Kv values={facts.get("Paging activity")} /></div></>}
  </div>;
}
