import { BatteryIcon, ChevronRightIcon, CpuIcon, GpuIcon, HardDriveIcon, MemoryStickIcon, PlugIcon, ServerIcon, type LucideIcon } from "lucide-react";
import { useState } from "react";
import type { HostGpu } from "../../api/gen/HostGpu.ts";
import type { HostBattery } from "../../api/gen/HostBattery.ts";
import type { HostView } from "../../api/gen/HostView.ts";
import { bytes, pct } from "../../format/index.ts";
import { Badge } from "../../ui/Badge.tsx";
import { CardButton } from "../../ui/CardButton.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { EmptyState } from "../../ui/Note.tsx";
import { healthVerdict, noBattery, statusWord, timeLeft, watts, wh } from "./battery.ts";
import { cpuTopology, memory, type Facts } from "./facts.ts";
import { ResourceSheets } from "./ResourceSheets.tsx";
import { SensorList } from "./Sensors.tsx";
import { Ring, Stack } from "./viz.tsx";

const BADGE = { good: "success", warn: "warning", bad: "destructive" } as const;

/** One battery: charge and health as rings, what it holds against what it
 * held new, and the kernel's facts. `flat`: inside a sheet, no card. */
export function BatteryCard({ battery: b, ac, flat = false }: { battery: HostBattery; ac: boolean | null; flat?: boolean }) {
  const verdict = healthVerdict(b.health_pct);
  const left = timeLeft(b);
  const design = b.design_wh ?? b.full_wh ?? 0;
  const lost = b.design_wh !== null && b.full_wh !== null ? Math.max(0, b.design_wh - b.full_wh) : 0;
  const body = <>
    <div className="hx-bat">
      <Ring size="lg" value={b.charge_pct} label="Charge" color="--ch-rx"><b>{pct(b.charge_pct)}</b><small>charge</small></Ring>
      <Ring size="lg" value={b.health_pct} label="Health" tone={verdict?.tone}><b>{b.health_pct === null ? "—" : pct(b.health_pct)}</b><small>health</small></Ring>
      <div className="hx-bat-say">
        {verdict && <Badge variant={BADGE[verdict.tone]}>{verdict.word}</Badge>}
        <p><b>{statusWord(b, ac)}</b>{left && <>, {left}</>}</p>
        <p className="muted small">{b.health_pct === null
          ? "This battery does not report its design capacity, so its wear is unknown."
          : `Holds ${wh(b.full_wh)} when full, ${pct(b.health_pct)} of the ${wh(b.design_wh)} it held new.`}</p>
      </div>
    </div>
    {design > 0 && b.full_wh !== null && <Stack total={design} label="Capacity" parts={[
      { key: "now", label: "Charge now", value: b.now_wh ?? 0, color: "--ch-rx", text: wh(b.now_wh) },
      { key: "room", label: "Room to full", value: Math.max(0, b.full_wh - (b.now_wh ?? 0)), color: "--muted", text: wh(Math.max(0, b.full_wh - (b.now_wh ?? 0))) },
      ...(lost > 0 ? [{ key: "lost", label: "Lost to wear", value: lost, color: "--bad", text: wh(lost) }] : []),
    ]} />}
    <dl className="kv hx-kv">
      <div className="kv-r"><dt>Power</dt><dd>{watts(b.power_w)}{b.power_w !== null && b.status === "Charging" ? " in" : b.power_w !== null && b.status === "Discharging" ? " out" : ""}</dd></div>
      <div className="kv-r"><dt>Charge cycles</dt><dd>{b.cycles ?? "Not reported"}</dd></div>
      {b.technology && <div className="kv-r"><dt>Chemistry</dt><dd>{b.technology}</dd></div>}
      {(b.vendor || b.model) && <div className="kv-r"><dt>Model</dt><dd>{[b.vendor, b.model].filter(Boolean).join(" ")}</dd></div>}
      <div className="kv-r"><dt>Device</dt><dd><code>{b.name}</code></dd></div>
    </dl>
  </>;
  return flat ? <div className="hx-bat-flat">{body}</div> : <section className="card hx-bat-card" data-testid="battery">
    <div className="ch"><h2>Battery</h2><span className="dim">{b.name}</span></div>
    <div className="cbody">{body}</div>
  </section>;
}

function Spec({ icon: Icon, label, name, detail, onOpen, testId }: {
  icon: LucideIcon; label: string; name: string; detail: string; onOpen: () => void; testId: string;
}) {
  return <CardButton className="hx-spec" data-kind={label} data-testid={testId} onClick={onOpen} aria-haspopup="dialog">
    <span className="hx-spec-label"><Icon aria-hidden="true" />{label}<ChevronRightIcon aria-hidden="true" /></span>
    <strong>{name}</strong>
    <small>{detail}</small>
  </CardButton>;
}

function gpuName(gpu: HostGpu) {
  return gpu.model ?? (gpu.pci_id ? `Graphics adapter ${gpu.pci_id}` : gpu.card);
}

function GpuSheet({ gpu, close }: { gpu?: HostGpu; close: () => void }) {
  return <Dialog open={!!gpu} title="GPU" onClose={close} testId="sheet-gpu">
    {gpu && <div className="hx-sheet">
      <div className="hx-model gpu"><GpuIcon aria-hidden="true" /><strong>{gpuName(gpu)}</strong></div>
      {gpu.busy_pct !== null && <Ring size="lg" value={gpu.busy_pct} label="GPU busy" color="--ch-rx"><b>{pct(gpu.busy_pct)}</b><small>busy</small></Ring>}
      <dl className="kv hx-kv">
        <div className="kv-r"><dt>Device</dt><dd><code>{gpu.card}</code></dd></div>
        <div className="kv-r"><dt>Driver</dt><dd>{gpu.driver}</dd></div>
        {gpu.pci_id && <div className="kv-r"><dt>PCI ID</dt><dd><code>{gpu.pci_id}</code></dd></div>}
      </dl>
      {gpu.busy_pct === null && <p className="hint-line">GPU usage isn’t available from this driver through sysfs.</p>}
    </div>}
  </Dialog>;
}

export function Hardware({ host, facts }: { host: HostView; facts: Facts }) {
  const [sheet, setSheet] = useState<string | null>(null);
  const close = () => setSheet(null);
  const hw = host.hardware;
  const gpus = hw?.graphics ?? [];
  const drives = hw?.drives ?? [];
  const { total, available, used } = memory(facts);
  return <div className="hx-tab">
    <section className="hx-machine" data-testid="machine-specs">
      <header>
        <ServerIcon aria-hidden="true" />
        <div><h2>Machine specs</h2><strong>{hw?.system_model ?? host.hostname}</strong></div>
      </header>
      <div className="hx-spec-row">
        <Spec icon={CpuIcon} label="CPU" name={hw?.cpu_model ?? "Processor"} detail={cpuTopology(host)}
          onOpen={() => setSheet("cpu")} testId="spec-cpu" />
        {total > 0 && <Spec icon={MemoryStickIcon} label="Memory" name={`${bytes(total)} RAM`}
          detail={available !== null && available !== undefined ? `${bytes(available)} available` : `${bytes(used)} in use`}
          onOpen={() => setSheet("mem")} testId="spec-memory" />}
        {drives.map((d) => <a key={d.name} className="hx-spec" data-kind="Storage" href="/app/host?tab=storage" data-testid="spec-drive">
          <span className="hx-spec-label"><HardDriveIcon aria-hidden="true" />Storage<ChevronRightIcon aria-hidden="true" /></span>
          <strong>{d.model ?? d.name}</strong>
          <small>{[d.size_bytes ? bytes(d.size_bytes) : null, d.rotational ? "Rotational" : null, d.model ? d.name : null].filter(Boolean).join(" · ")}</small>
        </a>)}
      </div>
      {gpus.length > 0 && <div className="hx-spec-row">{gpus.map((g) =>
        <Spec key={g.card} icon={GpuIcon} label="GPU" name={gpuName(g)} testId="spec-gpu"
          detail={[g.card, g.driver, g.busy_pct !== null ? `${pct(g.busy_pct)} busy` : null].filter(Boolean).join(" · ")}
          onOpen={() => setSheet(g.card)} />
      )}</div>}
    </section>
    <div className="hx-health">
      {host.power.batteries.length
        ? host.power.batteries.map((b) => <BatteryCard key={b.name} battery={b} ac={host.power.ac_online} />)
        : <div className="card-list"><EmptyState compact level={3} testId="no-battery"
          icon={host.power.ac_online ? <PlugIcon aria-hidden="true" /> : <BatteryIcon aria-hidden="true" />} title={noBattery(host.power)}>
          <p>Nothing under /sys/class/power_supply reports a battery, so this machine runs from mains power only.</p>
        </EmptyState></div>}
      <section className="card">
        <div className="ch"><h2>Temperatures and fans</h2></div>
        <div className="cbody"><SensorList facts={facts} /></div>
      </section>
    </div>
    <ResourceSheets host={host} facts={facts} sheet={sheet} close={close} />
    <GpuSheet gpu={gpus.find((g) => g.card === sheet)} close={close} />
  </div>;
}
