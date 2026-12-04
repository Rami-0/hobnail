import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_LINES, AWAY_DAYS, MAX_LINE, daysAway, firstName, greet, inSlot, slotOf } from "./greeting.ts";

const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 30); // Dec 2026: the 7th is a Monday
const HOURS = [2, 6, 10, 13, 16, 20, 23]; // one per slot

/** Every slot of every day of four years (2028 is a leap year). */
function everySlot(visit: (now: Date) => void) {
  for (let day = 0; day < 4 * 365 + 1; day++) for (const hour of HOURS) visit(new Date(2026, 0, 1 + day, hour, 30));
}

/** A line with the clock in it keeps up with the clock: compare without it. */
const clockless = (line: string) => line.replace(/\d+:\d+/, "");
/** A line that lost its name has no stray punctuation or placeholder left. */
const reads = (line: string) => assert.ok(!/\{|\}|,\s*[,.?!:]|\s[,.?!:]|^\W|\s\s/.test(line), line);
/** What a written line sounds like once filled, as a pattern. */
const pattern = (line: string) => new RegExp(`^${line.replace(/[.*+?^$()|[\]\\]/g, "\\$&")
  .replace("{name}", "Rami").replace("{time}", ".+").replace("{crashes}", "4 crashes").replace("{away}", "(5 days|2 months)")}$`);
const seconds = (now: Date) => Math.floor(now.getTime() / 1000);

test("slots cover the day", () => {
  assert.deepEqual([0, 4, 5, 8, 12, 14, 18, 22, 23].map(slotOf),
    ["small-hours", "small-hours", "early", "morning", "midday", "afternoon", "evening", "night", "night"]);
});

test("first names: capitalised, role accounts unnamed", () => {
  assert.equal(firstName("rami"), "Rami");
  assert.equal(firstName("rami.ragy"), "Rami");
  assert.equal(firstName("rami-admin"), "Rami");
  assert.equal(firstName("admin"), undefined);
  assert.equal(firstName(null), undefined);
});

test("the lines keep the rules: a name, not first, short enough, said once", () => {
  for (const line of ALL_LINES) {
    assert.ok(line.includes("{name}"), `no name: ${line}`);
    assert.ok(!line.startsWith("{name}"), `starts with the name: ${line}`);
    assert.ok(line.length <= MAX_LINE, `${line.length} characters: ${line}`);
    assert.deepEqual(line.match(/\{\w+\}/g)?.filter((key) => !["{name}", "{time}", "{crashes}", "{away}"].includes(key)), [], line);
  }
  // "Hey {name}, working late tonight?" is asked late at night and in the small hours.
  assert.equal(new Set(ALL_LINES).size, ALL_LINES.length - 1);
});

test("a greeting is stable within a slot and names the viewer", () => {
  const a = greet({ now: at(8, 23), name: "rami" });
  assert.equal(clockless(a), clockless(greet({ now: new Date(2026, 11, 8, 23, 59), name: "rami" })));
  assert.match(a, /Rami/);
  assert.ok(!/\{|\}/.test(a));
});

test("without a name every line still reads", () => {
  everySlot((now) => reads(greet({ now, name: "admin" })));
  for (let day = 1; day <= 31; day++) {
    reads(greet({ now: at(day, 10), name: "admin", crashes: 4 }));
    reads(greet({ now: at(day, 10), name: "admin", away: 5 }));
    reads(greet({ now: at(day, 10), name: "admin", away: 70 }));
  }
});

test("every line gets said", () => {
  const said = new Set<string>();
  everySlot((now) => said.add(greet({ now, name: "rami" })));
  for (let day = 1; day <= 31; day++) for (const more of [{ crashes: 4 }, { away: 5 }, { away: 70 }]) said.add(greet({ now: at(day, 10), name: "rami", ...more }));
  for (const line of ALL_LINES) assert.ok([...said].some((heard) => pattern(line).test(heard)), `never said: ${line}`);
});

test("a slot does not say the same line two days running", () => {
  for (const hour of HOURS) {
    let before = "";
    for (let day = 0; day < 800; day++) {
      const line = greet({ now: new Date(2026, 0, 1 + day, hour, 30), name: "rami" }).replace(/\d+:\d+(\s?[AP]M)?/, "");
      assert.notEqual(line, before, `day ${day}, ${hour}:30`);
      before = line;
    }
  }
});

test("a slot says all of its lines before one comes back", () => {
  // The morning has eight lines, so its rounds are eight days long; a
  // weekday's own line may take a day's place, the rest are all different.
  const first = Array.from({ length: 8 }, (_, i) => 1 + i).find((date) => Date.UTC(2026, 1, date) / 86_400_000 % 8 === 0) ?? 1;
  const days = Array.from({ length: 8 }, (_, i) => greet({ now: new Date(2026, 1, first + i, 10, 30), name: "rami" }));
  const own = days.filter((line) => /^(Good morning|Morning), Rami\./.test(line));
  assert.equal(new Set(own).size, own.length, days.join(" | "));
  assert.ok(own.length >= 4, days.join(" | "));
});

test("the days of the year have their say", () => {
  assert.match(greet({ now: new Date(2026, 9, 31, 10), name: "rami" }), /Halloween/);
  assert.match(greet({ now: new Date(2026, 10, 13, 10), name: "rami" }), /Friday the 13th/);
  assert.match(greet({ now: new Date(2026, 6, 31, 10), name: "rami" }), /SysAdmin Day/);
  assert.match(greet({ now: new Date(2026, 8, 13, 10), name: "rami" }), /Day 256/);
  assert.match(greet({ now: new Date(2028, 8, 12, 10), name: "rami" }), /Day 256/);
  assert.match(greet({ now: new Date(2028, 1, 29, 10), name: "rami" }), /February 29th/);
  // New Year's two lines take turns through the day.
  assert.equal(new Set(HOURS.map((hour) => greet({ now: new Date(2027, 0, 1, hour), name: "rami" }))).size, 2);
});

test("weekdays have lines of their own, some of the time", () => {
  const fridays = [4, 11, 18].flatMap((day) => [10, 13, 16, 20].map((hour) => greet({ now: at(day, hour), name: "rami" })));
  const own = fridays.filter((line) => /Friday/.test(line)).length;
  assert.ok(own > 0 && own < fridays.length, fridays.join(" | "));
});

test("crashes since the last visit set the tone", () => {
  assert.match(greet({ now: at(8, 10), name: "rami", crashes: 4 }), /Rami/);
  assert.match(greet({ now: at(8, 10), name: "rami", crashes: 4 }), /4 crashes|fell over/);
  // Not even Halloween jokes over crashes.
  assert.match(greet({ now: new Date(2026, 9, 31, 10), name: "rami", crashes: 4 }), /4 crashes|fell over/);
});

test("late at night it can ask about working late", () => {
  const seen = new Set<string>();
  for (let day = 1; day <= 31; day++) seen.add(greet({ now: at(day, 23), name: "rami" }));
  assert.ok([...seen].some((line) => line === "Hey Rami, working late tonight?"), [...seen].join(" | "));
});

test("back after a few days, the viewer is welcomed back", () => {
  // A first visit, and a visit the next day: nobody was away.
  assert.equal(daysAway({ seen: 0, at: seconds(at(8, 10)) }), 0);
  assert.equal(daysAway({ seen: seconds(at(7, 10)), at: seconds(at(8, 10)) }), 1);
  assert.ok(daysAway({ seen: seconds(at(7, 10)), at: seconds(at(8, 10)) }) < AWAY_DAYS);
  assert.equal(daysAway({ seen: seconds(at(3, 9)), at: seconds(at(8, 10)) }), 5);
  // A clock set back is not time away.
  assert.equal(daysAway({ seen: seconds(at(9, 9)), at: seconds(at(8, 10)) }), 0);

  const short = greet({ now: at(8, 10), name: "rami", away: 5 });
  assert.match(short, /Welcome back|Long time no see|5 days/);
  assert.equal(greet({ now: at(8, 10), name: "rami", away: 2 }), greet({ now: at(8, 10), name: "rami" }));
  const long = greet({ now: at(8, 10), name: "rami", away: 70 });
  assert.match(long, /2 months/);
  assert.match([8, 9, 10, 11].map((day) => greet({ now: at(day, 10), name: "rami", away: 20 })).join(" "), /2 weeks/);
});

test("a return is news in the slot it happened in", () => {
  const look = seconds(at(8, 10));
  assert.ok(inSlot(look, at(8, 10)));
  assert.ok(inSlot(look, new Date(2026, 11, 8, 11, 59)));
  assert.ok(!inSlot(look, at(8, 12)));
  // The same hour the next day is another slot.
  assert.ok(!inSlot(look, at(9, 10)));
});
