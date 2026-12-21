// Host › Overview: one row of stat tiles (figure, a line, the last hour as
// a sparkline). Each opens a side sheet with the detail that used to fill
// the page: the CPU split and cores, the memory breakdown, load and
// pressure, temperatures, the battery. History follows the tiles.
import { useState, type CSSProperties } from "react";
import type { HostValue } from "../../api/gen/HostValue.ts";
import type { HostView } from "../../api/gen/HostView.ts";
import { bytes, pct } from "../../format/index.ts";
import { useSystem, useVitalsRings } from "../../live/index.ts";
import { Dialog } from "../../ui/Dialog.tsx";
import { useGlides } from "../../ui/useGlides.ts";
import { BatteryCard } from "./Hardware.tsx";
import { healthVerdict, noBattery, statusWord, timeLeft } from "./battery.ts";
import { format, hottest, pressure, sensors, tone, type Facts } from "./facts.ts";
import { Kv, SensorList } from "./Sensors.tsx";
import { Ring, Stack, Tile, type Part } from "./viz.tsx";

type Sheet = "cpu" | "mem" | "load" | "temp" | "battery" | null;

/** The CPU time split's colours (the sketch's legend). */
const SPLIT: Record<string, string> = { User: "--ch-cpu", System: "--plum", "I/O wait": "--warn", Interrupts: "--sea", Steal: "--copper" };

export function Overview({ host, facts, onTab }: { host: HostView; facts: Facts; onTab: (tab: string) => void }) {
  const rings = useVitalsRings();
  const system = useSystem();
  const [sheet, setSheet] = useState<Sheet>(null);
  const mem = new Map(facts.get("Memory")?.map((v) => [v.label, v.value ?? 0]));
  const used = mem.get("Used") ?? 0, total = mem.get("Total") ?? 0;
  const memPct = total > 0 ? (used / total) * 100 : null;
  const temps = sensors(facts);
  const hot = hottest(temps);
  const psi = pressure(facts);
  const root = system?.disks[0];
  const rootPct = root && root.used + root.avail > 0 ? (root.used * 100) / (root.used + root.avail) : null;
  const battery = host.power.batteries[0];
  const health = healthVerdict(battery?.health_pct ?? null);
  const close = () => setSheet(null);
  return <>
    <section className="hx-tiles" aria-label="At a glance" data-testid="host-sample" data-sampled-at={host.at}>
      <Tile label="CPU" value={pct(host.cpu_pct)} sub={`${host.cpu_cores} cores, load ${host.load[0].toFixed(2)}`} tone={tone(host.cpu_pct)}
        trail={rings.cpu.v} max={100} color="--ch-cpu" onOpen={() => setSheet("cpu")} testId="tile-cpu" />
      <Tile label="Memory" value={memPct === null ? "—" : pct(memPct)} sub={`${bytes(used)} of ${bytes(total)}`} tone={tone(memPct)}
        trail={rings.mem.v} max={100} color="--ch-mem" onOpen={() => setSheet("mem")} testId="tile-mem" />
      <Tile label="Load" value={host.load[0].toFixed(2)} sub={psi.io !== null ? `I/O stalled ${pct(psi.io)}` : `5 min ${host.load[1].toFixed(2)}`}
        trail={rings.load.v} color="--ch-load" onOpen={() => setSheet("load")} testId="tile-load" />
      {rootPct !== null && <Tile label="Disk" value={pct(rootPct)} sub={`${bytes(root?.avail ?? 0)} free`} tone={tone(rootPct)}
        trail={rings.disk.v} max={100} color="--ch-disk" onOpen={() => onTab("storage")} testId="tile-disk" />}
      {hot && <Tile label="Temperature" value={format(hot.value, "temp")} sub={hot.label} tone={hot.critical && hot.value !== null && hot.value >= hot.critical - 5 ? "bad" : hot.high && hot.value !== null && hot.value >= hot.high ? "warn" : ""}
        trail={rings.temp.v} color="--ch-temp" onOpen={() => setSheet("temp")} testId="tile-temp" />}
      {battery
        ? <Tile label="Battery" value={pct(battery.charge_pct)} testId="tile-battery" onOpen={() => setSheet("battery")}
          sub={health ? <>Health <span className={`tone-${health.tone}`}>{pct(battery.health_pct)}, {health.word.toLowerCase()}</span></> : statusWord(battery, host.power.ac_online)}
          aside={<Ring size="sm" value={battery.charge_pct} label="Charge" color="--ch-rx" />} />
        : <Tile label="Battery" value="None" sub={noBattery(host.power)} testId="tile-battery" />}
    </section>

    <Dialog open={sheet === "cpu"} layout="peek" title="CPU" description={`${host.cpu_cores} cores, busy ${pct(host.cpu_pct)}`} onClose={close} testId="sheet-cpu">
      <CpuDetail host={host} facts={facts} />
    </Dialog>
    <Dialog open={sheet === "mem"} layout="peek" title="Memory" description={`${bytes(used)} of ${bytes(total)} in use`} onClose={close} testId="sheet-mem">
      <MemDetail facts={facts} />
    </Dialog>
    <Dialog open={sheet === "load"} layout="peek" title="Load and pressure" description="Run queue length and time spent waiting for CPU, memory and I/O." onClose={close} testId="sheet-load">
      <LoadDetail host={host} facts={facts} />
    </Dialog>
    <Dialog open={sheet === "temp"} layout="peek" title="Temperatures" onClose={close} testId="sheet-temp">
      <div className="hx-sheet"><SensorList facts={facts} /></div>
    </Dialog>
    <Dialog open={sheet === "battery"} layout="peek" title="Battery" description={battery ? [statusWord(battery, host.power.ac_online), timeLeft(battery)].filter(Boolean).join(", ") : undefined} onClose={close} testId="sheet-battery">
      <div className="hx-sheet">{host.power.batteries.map((b) => <BatteryCard key={b.name} battery={b} ac={host.power.ac_online} flat />)}</div>
    </Dialog>
  </>;
}

/**
 * One bar per core. A bar is scaled (a compositor-only transform) and
 * glides only on a real move, so an open sheet does not lay out or animate
 * on every sample (R-02).
 */
function Cores({ cores }: { cores: HostValue[] }) {
  const glide = useGlides(Object.fromEntries(cores.map((entry) => [entry.label, entry.value])));
  return <ul className="cores" aria-label="CPU cores">{cores.map((entry) => <li key={entry.label} title={`${entry.label}: ${format(entry.value, entry.unit)}`}>
    <span className="core-bar" aria-hidden="true"><i className={glide[entry.label] ? "moving" : undefined} style={{ transform: `scaleY(${Math.max(0, Math.min(100, entry.value ?? 0)) / 100})` } as CSSProperties} />
      <small>{entry.label.replace(/^Core /, "")}</small></span>
    <b>{format(entry.value, entry.unit)}</b>
    <span className="sr">{entry.label}</span>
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
    {cores.length > 0 && <><h3>Cores</h3><Cores cores={cores} /></>}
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

const WINDOWS = [["some now", "Now"], ["some 10 s", "10 s"], ["some 1 min", "1 min"], ["some 5 min", "5 min"], ["full 10 s", "Full 10 s"]];

function LoadDetail({ host, facts }: { host: HostView; facts: Facts }) {
  const values = facts.get("Pressure");
  const by = new Map(values?.map((v) => [v.label, v.value]));
  return <div className="hx-sheet">
    <dl className="hx-mini wide">
      {(["1 min", "5 min", "15 min"] as const).map((w, i) => <div key={w}><dt>{w}</dt><dd>{host.load[i]?.toFixed(2)}</dd></div>)}
      <div><dt>Cores</dt><dd>{host.cpu_cores}</dd></div>
    </dl>
    <p className="hint-line small">Load above the core count means work is queueing for the CPU.</p>
    <h3>Pressure stall</h3>
    {values?.length ? <>
      <div className="hx-psi">{[["cpu", "CPU"], ["memory", "Memory"], ["io", "I/O"]].map(([key, label]) => {
        const now = by.get(`${key} some 10 s`) ?? null;
        return <div key={key} className="hx-psi-r">
          <span className="t">{label}</span>
          <span className="hx-psi-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, now ?? 0)}%` }} /></span>
          <b className="num">{pct(now)}</b>
        </div>;
      })}</div>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div className="card-list inset tw" role="region" aria-label="Pressure by window" tabIndex={0}><table className="tbl hx-t"><thead><tr><th scope="col"><span className="sr">Resource</span></th>
        {WINDOWS.map(([, label]) => <th scope="col" className="num" key={label}>{label}</th>)}
      </tr></thead><tbody>{[["cpu", "CPU"], ["memory", "Memory"], ["io", "I/O"]].map(([key, label]) => <tr key={key}>
        <th scope="row">{label}</th>
        {WINDOWS.map(([w]) => <td className="num" key={w}>{format(by.get(`${key} ${w}`) ?? null, "pct")}</td>)}
      </tr>)}</tbody></table></div>
      <p className="hint-line small">Share of time tasks were stalled waiting for this resource. <strong>Some</strong>: at least one task waited. <strong>Full</strong>: all non-idle tasks waited at once.</p>
    </> : <p className="hint-line small">This kernel does not report pressure stall information.</p>}
  </div>;
}

