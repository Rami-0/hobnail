// Temperatures and fans as a list (the Overview's sheet and Hardware), and
// label/value facts.
import type { HostValue } from "../../api/gen/HostValue.ts";
import { format, sensors, type Facts } from "./facts.ts";

/** Temperatures (a meter to the sensor's critical point) and fans. */
export function SensorList({ facts }: { facts: Facts }) {
  const list = sensors(facts);
  if (!list.length) return <p className="hint-line small">No hwmon temperatures or fans are exposed under /sys/class/hwmon.</p>;
  return <ul className="card-list inset hx-sensors">{list.map((s) => {
    const top = s.critical ?? s.high ?? 100;
    const share = s.value === null ? 0 : Math.max(0, Math.min(1, s.value / top));
    const t = s.unit !== "temp" || s.value === null ? "" : s.critical && s.value >= s.critical - 5 ? "bad" : s.high && s.value >= s.high ? "warn" : "";
    return <li className="line" key={s.label}>
      <span className="t">{s.label}{s.unit === "temp" && (s.high || s.critical) && <small>{[s.high && `high ${format(s.high, "temp")}`, s.critical && `critical ${format(s.critical, "temp")}`].filter(Boolean).join(", ")}</small>}</span>
      {s.unit === "temp" && <span className={`hx-psi-bar temp ${t}`} aria-hidden="true"><i style={{ width: `${share * 100}%` }} /></span>}
      <b className={`num${t ? ` tone-${t}` : ""}`}>{format(s.value, s.unit)}</b>
    </li>;
  })}</ul>;
}

export function Kv({ values }: { values: HostValue[] | undefined }) {
  return <dl className="kv">{values?.map((entry) => <div className="kv-r" key={entry.label}>
    <dt>{entry.label}</dt><dd>{format(entry.value, entry.unit)}</dd>
  </div>)}</dl>;
}
