// The weather card (StructuredBody "weather"): conditions now large, the
// next 24 hours as a temperature Trend with hour ticks and rain chances, and
// the week as rows with a low–high range bar. What shows follows the tile's
// size (board.css, `.wx`). Times are the place's own: unix seconds shifted
// by its UTC offset and read as UTC.
import { createElement as h } from "react";
import {
  CloudFogIcon, CloudIcon, CloudLightningIcon, CloudMoonIcon, CloudRainIcon, CloudSnowIcon,
  CloudSunIcon, DropletsIcon, MoonIcon, SunIcon, UmbrellaIcon, WindIcon, type LucideIcon,
} from "lucide-react";
import type { Forecast } from "../api/gen/Forecast.ts";
import { useFit } from "./fit.ts";
import { Trend } from "./trend.ts";

/** The animation a sky gets (board.css), and its tint. */
export type Sky = "sun" | "moon" | "cloud" | "fog" | "rain" | "snow" | "storm";

/** A WMO weather code in words, with its icon kind. */
export function condition(code: number | null, day = true): { label: string; sky: Sky; icon: LucideIcon } {
  const clear = day ? { sky: "sun" as const, icon: SunIcon } : { sky: "moon" as const, icon: MoonIcon };
  switch (code) {
    case 0: return { label: "Clear", ...clear };
    case 1: return { label: "Mainly clear", ...clear };
    case 2: return { label: "Partly cloudy", sky: day ? "sun" : "moon", icon: day ? CloudSunIcon : CloudMoonIcon };
    case 3: return { label: "Overcast", sky: "cloud", icon: CloudIcon };
    case 45: case 48: return { label: "Fog", sky: "fog", icon: CloudFogIcon };
    case 51: case 53: case 55: return { label: code === 51 ? "Light drizzle" : code === 55 ? "Dense drizzle" : "Drizzle", sky: "rain", icon: CloudRainIcon };
    case 56: case 57: return { label: "Freezing drizzle", sky: "rain", icon: CloudRainIcon };
    case 61: case 63: case 65: return { label: code === 61 ? "Light rain" : code === 65 ? "Heavy rain" : "Rain", sky: "rain", icon: CloudRainIcon };
    case 66: case 67: return { label: "Freezing rain", sky: "rain", icon: CloudRainIcon };
    case 71: case 73: case 75: return { label: code === 71 ? "Light snow" : code === 75 ? "Heavy snow" : "Snow", sky: "snow", icon: CloudSnowIcon };
    case 77: return { label: "Snow grains", sky: "snow", icon: CloudSnowIcon };
    case 80: case 81: case 82: return { label: code === 82 ? "Violent showers" : "Rain showers", sky: "rain", icon: CloudRainIcon };
    case 85: case 86: return { label: "Snow showers", sky: "snow", icon: CloudSnowIcon };
    case 95: return { label: "Thunderstorm", sky: "storm", icon: CloudLightningIcon };
    case 96: case 99: return { label: "Thunderstorm with hail", sky: "storm", icon: CloudLightningIcon };
    default: return { label: "Conditions unavailable", sky: "cloud", icon: CloudIcon };
  }
}

const hourFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", timeZone: "UTC" });
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });

/** "15" or "3 PM": the place's hour at `time`. */
export const placeHour = (time: number, offset: number) => hourFormat.format((time + offset) * 1000);
/** "Today", then "Thu": the place's weekday of a day starting at `time`. */
export const placeDay = (time: number, offset: number, index: number) => index === 0 ? "Today" : dayFormat.format((time + offset) * 1000 + 43_200_000);

/** "21°": temperatures on the card are whole degrees. */
export const degrees = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? "—" : `${Math.round(value)}°`;

/** Where a day's low–high sits on the week's scale, in percent. */
export function rangeBar(low: number | null, high: number | null, min: number, max: number): { left: number; width: number } | null {
  if (low === null || high === null || !(max > min)) return null;
  const left = ((low - min) / (max - min)) * 100;
  return { left, width: Math.max(2, ((high - low) / (max - min)) * 100) };
}

const finite = (values: readonly (number | null)[]) => values.filter((n): n is number => n !== null && Number.isFinite(n));

function glyph(sky: Sky, Icon: LucideIcon, className = "wx-glyph") {
  return h("span", { className, "data-sky": sky, "aria-hidden": true }, h(Icon));
}

const fact = (Icon: LucideIcon, label: string, value: string) =>
  h("li", { key: label, title: label }, h(Icon, { "aria-hidden": true }), h("span", { className: "sr" }, `${label} `), value);

export function Weather(body: Forecast) {
  const now = condition(body.code, body.day);
  const today = body.days[0];
  const temps = body.hours.map((hour) => hour.temp);
  const known = finite(temps);
  const lo = known.length ? Math.min(...known) : 0, hi = known.length ? Math.max(...known) : 0;
  const pad = Math.max(1, hi - lo);
  const week = body.days.flatMap((day) => finite([day.low, day.high]));
  const weekMin = week.length ? Math.min(...week) : 0, weekMax = week.length ? Math.max(...week) : 0;
  const rain = body.hours[0]?.rain ?? today?.rain ?? null;
  const [box, shown] = useFit<HTMLDivElement>(body.days.length, 0);
  const last = Math.max(1, body.hours.length - 1);
  // Ticks every six hours: now, then the place's hours.
  const ticks = body.hours.flatMap((hour, i) => i % 6 === 0 ? [{ i, label: i === 0 ? "Now" : placeHour(hour.time, body.offset) }] : []);
  return h("div", { className: "wx", "data-sky": now.sky },
    h("div", { className: "wx-now" },
      glyph(now.sky, now.icon, "wx-glyph wx-big"),
      h("div", { className: "wx-temp" },
        h("span", { className: "wx-deg num" }, degrees(body.temp)),
        h("span", { className: "wx-unit" }, body.unit.replace("°", ""))),
      h("div", { className: "wx-what" },
        h("strong", null, now.label),
        h("span", { className: "wx-hilo num" },
          today && h("span", null, `H ${degrees(today.high)}`), today && h("span", null, `L ${degrees(today.low)}`),
          body.feels !== null && h("span", { className: "wx-feels" }, `Feels ${degrees(body.feels)}`)),
        body.place && h("span", { className: "wx-place" }, body.place))),
    h("ul", { className: "wx-facts num" },
      body.humidity !== null && fact(DropletsIcon, "Humidity", `${body.humidity}%`),
      body.wind !== null && fact(WindIcon, "Wind", `${Math.round(body.wind)} ${body.wind_unit}`),
      rain !== null && fact(UmbrellaIcon, "Chance of rain", `${rain}%`)),
    known.length > 1 && h("figure", { className: "wx-hours" },
      h("div", { className: "wx-curve" },
        h(Trend, { values: temps, min: lo - pad * 0.6, max: hi + pad * 0.25, now: 0, label: `Temperature, next ${body.hours.length - 1} hours: ${degrees(lo)} to ${degrees(hi)}`, color: "--wx-line" }),
        h("span", { className: "wx-rain", "aria-hidden": true }, body.hours.map((hour, i) =>
          h("i", { key: i, style: { blockSize: `${hour.rain ?? 0}%` } })))),
      h("ol", { className: "wx-ticks num", "aria-hidden": true }, ticks.map(({ i, label }) =>
        h("li", { key: i, style: { insetInlineStart: `${(i / last) * 100}%` } }, h("b", null, degrees(temps[i])), label)))),
    body.days.length > 1 && h("div", { className: "wx-week fit", ref: box },
      h("ul", { className: "wx-days" }, body.days.slice(0, shown).map((day, i) => {
        const sky = condition(day.code);
        const bar = rangeBar(day.low, day.high, weekMin, weekMax);
        return h("li", { key: day.time, "data-row": "" },
          h("span", { className: "wx-day" }, placeDay(day.time, body.offset, i)),
          glyph(sky.sky, sky.icon),
          h("span", { className: "wx-day-rain num" }, day.rain !== null && day.rain >= 20 ? `${day.rain}%` : ""),
          h("span", { className: "wx-lo num" }, degrees(day.low)),
          h("span", { className: "wx-range", role: "img", "aria-label": `${sky.label}, ${degrees(day.low)} to ${degrees(day.high)}` },
            bar && h("i", { style: { insetInlineStart: `${bar.left}%`, inlineSize: `${bar.width}%` } }),
            i === 0 && body.temp !== null && bar && h("b", { style: { insetInlineStart: `${Math.min(100, Math.max(0, ((body.temp - weekMin) / (weekMax - weekMin || 1)) * 100))}%` } })),
          h("span", { className: "wx-hi num" }, degrees(day.high)));
      }))));
}
