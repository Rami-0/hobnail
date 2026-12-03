/**
 * The Home greeting when Settings › General leaves it blank: picked by the
 * viewer's own clock (the server cannot know their time of day), their
 * first name, the weekday and what happened since they last looked.
 *
 * A line holds for the whole slot of the day (it is seeded by the date and
 * the slot), so the tile does not reshuffle on every render or refresh.
 */

export type Slot = "small-hours" | "early" | "morning" | "midday" | "afternoon" | "evening" | "night";

export function slotOf(hour: number): Slot {
  if (hour < 5) return "small-hours";
  if (hour < 8) return "early";
  if (hour < 12) return "morning";
  if (hour < 14) return "midday";
  if (hour < 18) return "afternoon";
  if (hour < 22) return "evening";
  return "night";
}

// `{name}` is the viewer's first name, or the line is used without it.
const LINES: Record<Slot, string[]> = {
  "small-hours": [
    "Hey {name}, working late tonight?",
    "Still up, {name}? The containers are, too.",
    "It's {time}, {name}. The servers won't tell anyone.",
    "Night shift, {name}? Coffee's on you.",
    "The logs are quiet. Suspiciously quiet, {name}.",
  ],
  early: [
    "Up early, {name}? Respect.",
    "Good morning, {name}. The servers beat you to it.",
    "Early bird gets the uptime, {name}.",
    "Morning, {name}. Coffee first, dashboards second.",
  ],
  morning: [
    "Good morning, {name}.",
    "Morning, {name}. Everything stayed up while you slept.",
    "Good morning, {name}. Ready to restart something?",
    "Morning, {name}. Let's see what broke overnight.",
  ],
  midday: [
    "Good afternoon, {name}. Lunch break check-in?",
    "Midday, {name}. Half the day, all of the containers.",
    "Hey {name}, have you eaten? The containers have.",
  ],
  afternoon: [
    "Good afternoon, {name}.",
    "Afternoon, {name}. Nothing a quick restart can't fix.",
    "Afternoon slump, {name}? The CPU isn't slumping.",
    "Hey {name}, still on top of things.",
  ],
  evening: [
    "Good evening, {name}.",
    "Evening, {name}. Time to admire the uptime.",
    "Good evening, {name}. One more deploy, or call it a day?",
    "Evening, {name}. The homelab says hi.",
  ],
  night: [
    "Good night, {name}. Or is it \"one more thing\"?",
    "Hey {name}, working late tonight?",
    "Late one, {name}? The servers don't sleep either.",
    "Burning the midnight oil, {name}?",
  ],
};

const MONDAY = ["Happy Monday, {name}. Don't touch prod.", "Monday again, {name}. Be gentle with the deploys."];
const FRIDAY = ["It's Friday, {name}. Read-only mode?", "Friday deploy, {name}? Bold."];
const WEEKEND = ["Weekend tinkering, {name}?", "Homelab weekend, {name}? Love that."];
const ROUGH = ["Rough patch, {name}: {crashes} since you looked.", "Hey {name}, a few things fell over. Let's look."];

export type Context = { now: Date; name?: string | null; crashes?: number };

/** A first name worth greeting: role-like accounts get no name. */
export function firstName(name?: string | null): string | undefined {
  const first = name?.trim().split(/[\s._@-]+/)[0];
  if (!first || /^(admin|administrator|root|owner|user|hobnail)$/i.test(first)) return undefined;
  return first.charAt(0).toUpperCase() + first.slice(1);
}

function seeded(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return h >>> 0;
}

function fill(line: string, name: string | undefined, values: Record<string, string>): string {
  let out = line.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");
  if (!name) {
    // "Hey {name}, working late" → "Hey, working late"; "Morning, {name}." → "Morning."
    out = out.replace(/,\s*,/g, ",").replace(/\s+([,.?!:])/g, "$1").replace(/,([.?!])/g, "$1");
  }
  return out.trim();
}

export function greet({ now, name, crashes = 0 }: Context): string {
  const who = firstName(name);
  const slot = slotOf(now.getHours());
  const day = now.getDay();
  const pool: string[] = [...LINES[slot]];
  // Occasion lines join the pool rather than replacing it.
  if (day === 1 && (slot === "early" || slot === "morning")) pool.push(...MONDAY);
  if (day === 5 && (slot === "afternoon" || slot === "evening")) pool.push(...FRIDAY);
  if ((day === 0 || day === 6) && slot !== "small-hours") pool.push(...WEEKEND);
  // Crashes since the last visit come first: a joke would miss the mood.
  const lines = crashes >= 3 ? ROUGH : pool;
  const date = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
  const line = lines[seeded(`${date}|${slot}|${who ?? ""}`) % lines.length] ?? "Hello, {name}.";
  const time = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return fill(line, who, { name: who ?? "", time, crashes: `${crashes} crashes` });
}
