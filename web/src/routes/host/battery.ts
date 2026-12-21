// Battery words for the Host page (GET /api/v1/host `power`). Pure.
import type { HostBattery } from "../../api/gen/HostBattery.ts";
import type { HostPower } from "../../api/gen/HostPower.ts";
import { duration } from "../../format/index.ts";

export type Tone = "good" | "warn" | "bad";

/**
 * How worn a battery is, from its full capacity in percent of the design.
 * Laptop makers treat 80 % as the end of "like new" (most warranties
 * cover a battery that drops below it early); under 60 % a charge lasts
 * well under two thirds of what it did, which is when people replace it.
 */
export function healthVerdict(healthPct: number | null): { tone: Tone; word: string } | null {
  if (healthPct === null) return null;
  if (healthPct >= 80) return { tone: "good", word: "Good" };
  if (healthPct >= 60) return { tone: "warn", word: "Worn" };
  return { tone: "bad", word: "Replace soon" };
}

/** "Charging", "On battery", "Plugged in, not charging"… */
export function statusWord(b: Pick<HostBattery, "status">, ac: boolean | null): string {
  switch (b.status) {
    case "Charging": return "Charging";
    case "Discharging": return "On battery";
    case "Full": return "Full";
    case "Not charging": return ac === false ? "Not charging" : "Plugged in, not charging";
    default: return ac === true ? "Plugged in" : ac === false ? "On battery" : "Status unknown";
  }
}

/** "2 h 10 m left" or "full in 40 m", else null. */
export function timeLeft(b: Pick<HostBattery, "status" | "time_left_secs">): string | null {
  if (b.time_left_secs === null) return null;
  const d = duration(b.time_left_secs);
  return b.status === "Charging" ? `full in ${d}` : `${d} left`;
}

/** The one line the overview shows when there is no battery. */
export function noBattery(power: HostPower): string {
  return power.ac_online === true ? "No battery, on mains power" : "No battery found";
}

export const wh = (v: number | null): string => (v === null ? "—" : `${v.toFixed(1)} Wh`);
export const watts = (v: number | null): string => (v === null ? "—" : `${v.toFixed(1)} W`);
