/**
 * The Home greeting: picked by the viewer's own clock (the server cannot
 * know their time of day), their first name, the weekday, the date, how
 * long they have been away and what crashed meanwhile (`boards/visit.ts`).
 *
 * THE PLACE TO CHANGE THE WORDS: every line the heading can say is in the
 * lists below. Three rules keep them honest:
 *
 * - A line never claims a state it cannot know ("everything stayed up"):
 *   the heading sits above tiles that may say otherwise. Ask or tease.
 * - A line reads without the name too (`fill` drops it and tidies the
 *   punctuation), so it never starts with `{name}`.
 * - A line fits the heading: at most `MAX_LINE` characters as written.
 *
 * A line holds for the whole slot of the day, so the heading does not
 * reshuffle on every render or refresh. From one day to the next a slot
 * walks through all its lines before any of them comes back.
 */

export type Slot = "small-hours" | "early" | "morning" | "midday" | "afternoon" | "evening" | "night";

const SLOTS: readonly Slot[] = ["small-hours", "early", "morning", "midday", "afternoon", "evening", "night"];

export function slotOf(hour: number): Slot {
  if (hour < 5) return "small-hours";
  if (hour < 8) return "early";
  if (hour < 12) return "morning";
  if (hour < 14) return "midday";
  if (hour < 18) return "afternoon";
  if (hour < 22) return "evening";
  return "night";
}

/** The longest a line may be as written here (placeholders included). */
export const MAX_LINE = 72;

// `{name}` is the viewer's first name (the line is used without it when
// there is none); `{time}` is their clock, "2:14 AM" or "02:14".
const LINES: Record<Slot, string[]> = {
  "small-hours": [
    "Hey {name}, working late tonight?",
    "It's {time}, {name}. Nothing good gets deployed at this hour.",
    "It's {time}, {name}. The servers won't tell anyone.",
    "Can't sleep, {name}? The containers never learned how either.",
    "It's {time}, {name}. This is how a quick fix becomes a sunrise.",
    "Go to bed, {name}. The bug will still be there in the morning.",
    "Nobody's awake to notice an outage, {name}. Just saying.",
    "Still up, {name}? The servers are too, but that's their whole job.",
  ],
  early: [
    "Up early, {name}? The servers still beat you to it.",
    "It's {time}, {name}. Did you wake up, or never go to bed?",
    "Morning, {name}. A dashboard before coffee? Bold.",
    "Up at {time}, {name}? On purpose?",
    "Early start, {name}. The backups just finished, if you set any up.",
    "First one up, {name}. Not counting the servers.",
    "Morning, {name}. Too early for YAML. Start with coffee.",
  ],
  morning: [
    "Morning, {name}. Let's see what broke overnight.",
    "Good morning, {name}. It works on your machine. This is your machine.",
    "Morning, {name}. If something's wrong, it's DNS. It's always DNS.",
    "Good morning, {name}. No, you don't need another Raspberry Pi.",
    "Morning, {name}. A fresh day to not touch what's working.",
    "Good morning, {name}. Is today the day you test the backups?",
    "Morning, {name}. The containers have no idea what you've got planned.",
    "Good morning, {name}. Coffee first, then production.",
  ],
  midday: [
    "Lunchtime, {name}. The containers already ate your RAM.",
    "Lunchtime, {name}. Never deploy on an empty stomach.",
    "Eating at your desk again, {name}?",
    "Go eat, {name}. The containers can watch themselves for an hour.",
    "Lunch break, {name}? And you're spending it with a dashboard.",
    "Midday, {name}. Half the day left to break something.",
    "Step away from the YAML, {name}. It's lunchtime.",
  ],
  afternoon: [
    "Afternoon, {name}. Is that \"temporary\" container still running?",
    "Afternoon, {name}. Somewhere, a \"latest\" tag just changed.",
    "Good afternoon, {name}. Good time to write some docs. Kidding.",
    "Afternoon slump, {name}? The servers don't get one. Show-offs.",
    "Afternoon, {name}. When in doubt, restart it and act natural.",
    "Good afternoon, {name}. A fine hour to refactor what already works.",
    "Afternoon, {name}. Is this a quick change, or a \"quick change\"?",
  ],
  evening: [
    "Evening, {name}. Work's done. Time for the other servers.",
    "Good evening, {name}. One more deploy, or call it a day?",
    "Evening, {name}. Self-hosting: for when one job isn't enough.",
    "Good evening, {name}. Remember when this was going to save time?",
    "Evening, {name}. \"Just five minutes\" of tinkering starts now.",
    "Good evening, {name}. Pull up a chair and admire the uptime.",
    "Evening, {name}. Change it tonight, explain it to yourself tomorrow.",
    "Evening, {name}. Other people just pay for cloud storage.",
  ],
  night: [
    "Hey {name}, working late tonight?",
    "Good night, {name}. Or is it \"one more thing\"?",
    "Late one, {name}? The servers don't sleep either.",
    "It's {time}, {name}. \"One last change\" is how it starts.",
    "Getting late, {name}. Deploy now, regret it at breakfast.",
    "Still here, {name}? The backups would like some privacy.",
    "Go to bed, {name}. That's what restart policies are for.",
    "It's late, {name}. Sleep is also a form of maintenance.",
  ],
};

/** Lines for a weekday (0 is Sunday), said in about half of the listed slots. */
interface Weekly { days: number[]; slots: Slot[]; lines: string[] }

const DAYTIME: Slot[] = ["early", "morning", "midday", "afternoon", "evening"];

const WEEKLY: Weekly[] = [
  { days: [1], slots: ["early", "morning", "midday"], lines: [
    "Happy Monday, {name}. In a homelab, everything is prod.",
    "Monday, {name}. The containers had a lovely weekend, thanks.",
    "It's Monday, {name}. The servers don't know, and they seem happier.",
    "Monday again, {name}. Go easy on the deploys.",
  ] },
  { days: [3], slots: ["morning", "midday", "afternoon"], lines: [
    "Midweek, {name}. Too late to start over, too early to give up.",
    "Wednesday, {name}. Halfway to the weekend project.",
  ] },
  { days: [4], slots: ["afternoon", "evening"], lines: [
    "Thursday, {name}. Last safe day to break things.",
    "Thursday, {name}. Deploy now and beat the Friday rule.",
  ] },
  { days: [5], slots: ["morning", "midday", "afternoon", "evening"], lines: [
    "Friday deploy, {name}? Bold.",
    "It's Friday, {name}. Read-only Friday exists for a reason.",
    "Friday, {name}. Hands off the keyboard and nobody gets hurt.",
    "It's Friday, {name}. Whatever it is, it can wait until Monday.",
  ] },
  { days: [6], slots: DAYTIME, lines: [
    "Saturday, {name}. Time to fix what wasn't broken.",
    "Weekend tinkering, {name}? Say goodbye to your Saturday.",
    "It's Saturday, {name}. The \"quick weekend project\" starts now.",
  ] },
  { days: [0], slots: DAYTIME, lines: [
    "Sunday, {name}. Break it today and Monday-you inherits it.",
    "Lazy Sunday, {name}? The homelab has other plans.",
    "Sunday, {name}. A good day to finally label those cables.",
  ] },
];

// Days of the year, "month-day". A day's lines own the whole day; with two,
// the slots take turns.
const DATES: Record<string, string[]> = {
  "1-1": ["Happy New Year, {name}. Same containers, fresh uptime.", "New year, {name}. This is the one where you test the backups."],
  "2-14": ["Happy Valentine's Day, {name}. Your containers list you in depends_on."],
  "2-29": ["February 29th, {name}. Somewhere, a date library is struggling."],
  "3-14": ["Happy Pi Day, {name}. No, that's not a reason to buy another one."],
  "3-31": ["It's World Backup Day, {name}. You know what to do."],
  "4-1": ["April 1st, {name}. Trust no changelog today."],
  "5-4": ["May the 4th, {name}. May the uptime be with you."],
  "5-25": ["Towel Day, {name}. Don't panic. Especially not at the logs."],
  "10-31": ["Happy Halloween, {name}. Nothing's scarier than an untested backup."],
  "12-25": ["December 25th, {name}. The servers work today so you don't have to."],
  "12-31": ["Last day of the year, {name}. No deploys until next year."],
};
const FRIDAY_13 = ["Friday the 13th, {name}. Maybe leave that migration for Monday."];
const SYSADMIN_DAY = ["Happy SysAdmin Day, {name}. Yes, a homelab counts."];
const PROGRAMMERS_DAY = ["Day 256 of the year, {name}. Happy Programmers' Day."];

// Three or more crashes since the last visit: no jokes.
const ROUGH = [
  "Rough patch, {name}: {crashes} since you last looked.",
  "Hey {name}, a few things fell over. Let's take a look.",
  "Welcome back, {name}. {crashes} while you were away.",
];

// Back after `AWAY_DAYS` or more; `{away}` is "5 days", "3 weeks", "2 months".
const AWAY = [
  "Welcome back, {name}. {away} away and nobody filed a ticket.",
  "Long time no see, {name}. The containers didn't notice.",
  "{away} without looking, {name}? That's either trust or neglect.",
  "Back after {away}, {name}. Let's see what you missed.",
];
const LONG_AWAY = [
  "It's been {away}, {name}. Impressive that you remembered the password.",
  "{away}, {name}. The servers were starting to think it was them.",
];

/** Every line, for the tests that hold them to the rules above. */
export const ALL_LINES: readonly string[] = [
  ...Object.values(LINES).flat(), ...WEEKLY.flatMap((weekly) => weekly.lines), ...Object.values(DATES).flat(),
  ...FRIDAY_13, ...SYSADMIN_DAY, ...PROGRAMMERS_DAY, ...ROUGH, ...AWAY, ...LONG_AWAY,
];

/** Away this many days, the viewer is welcomed back. */
export const AWAY_DAYS = 3;
const LONG_AWAY_DAYS = 30;

export type Context = {
  now: Date;
  name?: string | null;
  /** Crashes since the last visit. */
  crashes?: number;
  /** Whole days since the last visit (`daysAway`). */
  away?: number;
};

/** A first name worth greeting: role-like accounts get no name. */
export function firstName(name?: string | null): string | undefined {
  const first = name?.trim().split(/[\s._@-]+/)[0];
  if (!first || /^(admin|administrator|root|owner|user|hobnail)$/i.test(first)) return undefined;
  return first.charAt(0).toUpperCase() + first.slice(1);
}

/** A well-mixed 32-bit hash (FNV-1a, then a finishing mix so every bit can be used). */
function seeded(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** The n-th line of an endless shuffle of `lines`: each round says every
 * line once, in an order of its own, and no line is said twice running. */
function rotate(lines: readonly string[], key: string, n: number): string {
  const size = lines.length;
  const at = ((n % size) + size) % size;
  if (size < 3) return lines[at] ?? "Hello, {name}.";
  const order = (round: number) => lines.map((_, i) => i).toSorted((a, b) => seeded(`${key}|${round}|${a}`) - seeded(`${key}|${round}|${b}`));
  const round = Math.floor(n / size);
  const now = order(round);
  // Where two rounds meet, do not open with the line the last one closed on.
  const swap = now[0] === order(round - 1)[size - 1];
  return lines[now[swap && at < 2 ? 1 - at : at] ?? 0] ?? "Hello, {name}.";
}

/** Days since 1970 on the viewer's calendar. */
function dayNumber(now: Date): number {
  return Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000);
}

/** The lines of a day of the year, if it is one. */
function dated(now: Date): string[] | undefined {
  const month = now.getMonth() + 1, date = now.getDate(), day = now.getDay();
  const fixed = DATES[`${month}-${date}`];
  if (fixed) return fixed;
  if (day === 5 && date === 13) return FRIDAY_13;
  // System Administrator Appreciation Day: the last Friday of July.
  if (month === 7 && day === 5 && date > 24) return SYSADMIN_DAY;
  // The 256th day of the year: 13 September, or the 12th in a leap year.
  if (dayNumber(now) - dayNumber(new Date(now.getFullYear(), 0, 1)) === 255) return PROGRAMMERS_DAY;
  return undefined;
}

function span(days: number): string {
  if (days < 14) return `${days} days`;
  if (days < 60) return `${Math.floor(days / 7)} weeks`;
  return `${Math.floor(days / 30)} months`;
}

function fill(line: string, name: string | undefined, values: Record<string, string>): string {
  let out = line.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");
  if (!name) {
    // "Hey {name}, working late" → "Hey, working late"; "Morning, {name}." → "Morning."
    out = out.replace(/,\s*,/g, ",").replace(/\s+([,.?!:])/g, "$1").replace(/,([.?!:])/g, "$1");
  }
  return out.trim();
}

function choose({ now, crashes = 0, away = 0 }: Context, who: string): string {
  const slot = slotOf(now.getHours());
  const at = SLOTS.indexOf(slot);
  const day = dayNumber(now);
  // Crashes since the last visit come first: a joke would miss the mood.
  if (crashes >= 3) return rotate(ROUGH, `rough|${who}`, day);
  if (away >= AWAY_DAYS) return rotate(away >= LONG_AWAY_DAYS ? LONG_AWAY : AWAY, `away|${who}`, day);
  const today = dated(now);
  if (today) return today[at % today.length] ?? "Hello, {name}.";
  const weekly = WEEKLY.filter((w) => w.days.includes(now.getDay()) && w.slots.includes(slot)).flatMap((w) => w.lines);
  // A weekday's own lines take about every other slot, and take turns across the day and the weeks.
  if (weekly.length && seeded(`${day}|${slot}|${who}`) % 2 === 0) return rotate(weekly, `weekly|${now.getDay()}|${who}`, Math.floor(day / 7) * SLOTS.length + at);
  return rotate(LINES[slot], `${slot}|${who}`, day);
}

export function greet(context: Context): string {
  const who = firstName(context.name);
  const { now, crashes = 0, away = 0 } = context;
  const time = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return fill(choose(context, who ?? ""), who, { name: who ?? "", time, crashes: `${crashes} crashes`, away: span(away) });
}

/** A return (a welcome back, crashes while away) is news in the slot the
 * look began in (`at`, seconds): it is said once, not for the rest of the day. */
export function inSlot(at: number, now: Date): boolean {
  const then = new Date(at * 1000);
  return dayNumber(then) === dayNumber(now) && slotOf(then.getHours()) === slotOf(now.getHours());
}

/** Whole days between the last visit and this look (both in seconds; no
 * last visit, nobody was away). */
export function daysAway(look: { seen: number; at: number }): number {
  return look.seen > 0 ? Math.max(0, Math.floor((look.at - look.seen) / 86_400)) : 0;
}
