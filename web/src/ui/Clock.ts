import { createElement as h, useEffect, useMemo, useState } from "react";
import type { StructuredBody } from "../api/gen/StructuredBody.ts";
import { offsetLabel, resolveZone, zoneLabel, zoneOffset } from "./clockZones.ts";
import { useFit } from "./fit.ts";

const captionDate = new Intl.DateTimeFormat(undefined, { timeZone: "UTC", calendar: "gregory", month: "long", year: "numeric" });

/** The month around `date` ("M/D/YYYY" in the first zone), today marked. */
function month(date: string) {
  const parts = date.split("/");
  const year = Number(parts[2]), index = Number(parts[0]) - 1, today = Number(parts[1]);
  const first = new Date(Date.UTC(year, index, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, index + 1, 0)).getUTCDate();
  const caption = captionDate.format(Date.UTC(year, index, 1));
  return h("table", { className: "widget-month" },
    h("caption", null, caption),
    h("thead", null, h("tr", null,
      "Sun Mon Tue Wed Thu Fri Sat".split(" ").map((day) => h("th", { key: day, scope: "col", abbr: day }, day.slice(0, 2))))),
    h("tbody", null, Array.from({ length: Math.ceil((first + days) / 7) }, (_week, week) =>
      h("tr", { key: week }, Array.from({ length: 7 }, (_, column) => {
        const day = week * 7 + column - first + 1;
        return h("td", { key: column, "aria-current": day === today ? "date" : undefined }, day > 0 && day <= days ? day : "");
      })))));
}

type Formats = { time: Intl.DateTimeFormat; date: Intl.DateTimeFormat; short: Intl.DateTimeFormat; day: Intl.DateTimeFormat } | null;

function formats(zone: string, hour12: boolean, seconds: boolean): Formats {
  try {
    const timeZone = resolveZone(zone);
    return {
      time: new Intl.DateTimeFormat(undefined, { timeZone, hourCycle: hour12 ? "h12" : "h23", hour: "2-digit", minute: "2-digit", second: seconds ? "2-digit" : undefined }),
      date: new Intl.DateTimeFormat(undefined, { timeZone, weekday: "long", day: "numeric", month: "long" }),
      short: new Intl.DateTimeFormat(undefined, { timeZone, weekday: "short", day: "numeric", month: "short" }),
      day: new Intl.DateTimeFormat("en-US", { timeZone }),
    };
  } catch {
    return null;
  }
}

/** "14:05", ":32" and "PM" of one moment, so the seconds and the day period
 * can be drawn smaller. */
function timeParts(format: Intl.DateTimeFormat, at: number) {
  const parts = format.formatToParts(at);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const hour = parts.findIndex((part) => part.type === "hour");
  const minute = parts.findIndex((part) => part.type === "minute");
  return { main: parts.slice(hour, minute + 1).map((part) => part.value).join(""), seconds: value("second"), period: value("dayPeriod") };
}

/** The first zone large with its date, further zones as rows with their
 * offset from the first, and an optional month calendar that hides when the
 * tile is too short for it (board.css) instead of being cut. */
export function Clock({ zones: given, hour12, calendar }: Extract<StructuredBody, { kind: "clock" }>) {
  // A zone listed twice under the same name ("UTC | UTC" beside "UTC") shows once.
  const zones = useMemo(() => given.filter(([zone, label], i) =>
    given.findIndex(([z, l]) => resolveZone(z) === resolveZone(zone) && zoneLabel(z, l) === zoneLabel(zone, label)) === i), [given]);
  const [now, setNow] = useState(Date.now);
  const [reduced, setReduced] = useState(() => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => setReduced(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  useEffect(() => {
    const period = reduced ? 60000 : 1000;
    let timer: number;
    const tick = () => {
      clearTimeout(timer);
      if (document.hidden) return;
      const current = Date.now();
      setNow(current);
      timer = window.setTimeout(tick, period - current % period);
    };
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [reduced]);
  const clocks = useMemo(() => zones.map(([zone], index) => formats(zone, hour12, index === 0 && !reduced)), [zones, hour12, reduced]);
  const [firstZone = "local", firstLabel = "local"] = zones[0] ?? [];
  const first = clocks[0];
  const day = calendar && first ? first.day.format(now) : "";
  const grid = useMemo(() => day && month(day), [day]);
  const base = zoneOffset(firstZone, now);
  const main = first ? timeParts(first.time, now) : null;
  const more = zones.slice(1);
  const [box, shown] = useFit<HTMLDivElement>(more.length, 0);
  return h("div", { className: "clock", "data-calendar": calendar ? "" : undefined, "data-zones": more.length || undefined },
    h("div", { className: "clock-main" },
      main ? h("time", { className: "clock-time", dateTime: new Date(now).toISOString() },
        h("span", { className: "clock-hm" }, main.main),
        main.seconds && h("span", { className: "clock-sec" }, `:${main.seconds}`),
        main.period && h("span", { className: "clock-period" }, main.period))
        : h("p", { className: "clock-unknown" }, "Unknown time zone"),
      h("p", { className: "clock-date" },
        first && h("span", { className: "clock-day" }, first.date.format(now)),
        first && h("span", { className: "clock-day-short" }, first.short.format(now)),
        h("span", { className: "clock-place", title: resolveZone(firstZone) }, zoneLabel(firstZone, firstLabel)))),
    more.length > 0 && h("div", { className: "clock-more fit", ref: box }, h("ul", { className: "clock-zones" }, more.slice(0, shown).map(([zone, label], index) => {
      const format = clocks[index + 1];
      const time = format && timeParts(format.time, now);
      const offset = zoneOffset(zone, now);
      return h("li", { key: index, "data-row": "" },
        h("span", { className: "clock-zone-name", title: resolveZone(zone) }, zoneLabel(zone, label)),
        h("span", { className: "clock-zone-offset" }, offset === null || base === null ? "" : offsetLabel(offset - base)),
        h("span", { className: "clock-zone-time num" }, time ? [time.main, time.period].filter(Boolean).join(" ") : "Unknown time zone"));
    }))),
    grid && h("div", { className: "clock-cal" }, grid));
}
