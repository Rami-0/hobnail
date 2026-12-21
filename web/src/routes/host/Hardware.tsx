// Host › Hardware: the battery (charge, wear against its design capacity),
// temperatures and fans, GPUs.
import { BatteryIcon, PlugIcon } from "lucide-react";
import type { HostBattery } from "../../api/gen/HostBattery.ts";
import type { HostView } from "../../api/gen/HostView.ts";
import { pct } from "../../format/index.ts";
import { Badge } from "../../ui/Badge.tsx";
import { EmptyState } from "../../ui/Note.tsx";
import { healthVerdict, noBattery, statusWord, timeLeft, watts, wh } from "./battery.ts";
import { format, type Facts } from "./facts.ts";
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

export function Hardware({ host, facts }: { host: HostView; facts: Facts }) {
  const gpus = facts.get("GPU") ?? [];
  return <div className="hx-tab">
    {host.power.batteries.length
      ? host.power.batteries.map((b) => <BatteryCard key={b.name} battery={b} ac={host.power.ac_online} />)
      : <div className="card-list"><EmptyState compact level={3} testId="no-battery"
        icon={host.power.ac_online ? <PlugIcon aria-hidden="true" /> : <BatteryIcon aria-hidden="true" />} title={noBattery(host.power)}>
        <p>Nothing under /sys/class/power_supply reports a battery, so this machine runs from mains power only.</p>
      </EmptyState></div>}
    <section className="sec">
      <div className="sec-h"><h2>Temperatures and fans</h2></div>
      <SensorList facts={facts} />
    </section>
    {gpus.length > 0 && <section className="sec">
      <div className="sec-h"><h2>GPU</h2></div>
      <ul className="card-list">{gpus.map((g) => <li className="line" key={g.label}>
        <span className="t">{g.label}</span>
        <span className="hx-psi-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, g.value ?? 0)}%` }} /></span>
        <b className="num">{format(g.value, g.unit)}</b>
      </li>)}</ul>
    </section>}
  </div>;
}
