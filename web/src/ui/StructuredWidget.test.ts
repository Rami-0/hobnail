import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { StructuredBody } from "../api/gen/StructuredBody.ts";
import { StructuredWidget } from "./StructuredWidget.ts";

const render = (body: StructuredBody) => renderToStaticMarkup(createElement(StructuredWidget, { body }));

test("renders the shared provider body vocabulary as text and semantic elements", () => {
  assert.match(render({ kind: "stat", value: "<42>" }), /&lt;42&gt;/);
  assert.match(render({ kind: "stat_grid", rows: [["Reading", "42"]] }), /<dt>Reading<\/dt><dd>42<\/dd>/);
  assert.match(render({ kind: "status_list", rows: [["Router", "up"], ["Store", "down"], ["Disk", "warn"]] }), /Router<\/span><span class="sw-health sw-up">up<\/span>.*Store.*sw-down.*Disk.*sw-warn/);
  assert.match(render({ kind: "meter", label: "Used", percent: 92 }), /class="sw-bar bad" role="meter" aria-label="Used".*aria-valuenow="92"/);
  assert.match(render({ kind: "table", headings: ["Disk", "Used"], rows: [["Data", "42%"]] }), /<th scope="col">Disk<\/th>.*<td>Data<\/td><td>42%<\/td>/);
  assert.match(render({ kind: "unavailable", message: "No reading" }), /No reading/);
});

test("item list preserves safe navigation and text while refusing unsafe links", () => {
  const markup = render({ kind: "item_list", items: [
    { title: "Reading", secondary: "42 units", link: "https://fixture.test/updates", time: 1 },
    { title: "<unsafe>", secondary: null, link: "javascript:void(0)", time: null },
  ] });
  assert.match(markup, /<a href="https:\/\/fixture.test\/updates">Reading<\/a><\/span><span class="sw-secondary">42 units<\/span><time dateTime="1970-01-01T00:00:01.000Z"/);
  assert.match(markup, /<span class="sw-label">&lt;unsafe&gt;<\/span><\/li>/);
  assert.equal(markup.includes("javascript:"), false);
});

test("clock: the first zone large with its date, others with their offset, a calendar for the first zone", () => {
  const markup = render({ kind: "clock", zones: [["UTC", "Universal"], ["Imaginary/Zone", "Unknown"], ["Asia/Kolkata", "Asia/Kolkata"]], hour12: false, calendar: true });
  assert.match(markup, /<span class="clock-hm">\d{2}:\d{2}<\/span><span class="clock-sec">:\d{2}<\/span>/);
  assert.match(markup, /class="clock-place" title="UTC">Universal<\/span>/);
  assert.match(markup, /title="Imaginary\/Zone">Unknown<\/span><span class="clock-zone-offset"><\/span><span class="clock-zone-time num">Unknown time zone/);
  assert.match(markup, /title="Asia\/Kolkata">Kolkata<\/span><span class="clock-zone-offset">\+5 h 30 m<\/span><span class="clock-zone-time num">\d{2}:\d{2}</);
  assert.match(markup, /<div class="clock-cal"><table class="widget-month"><caption>.+<\/caption>.*aria-current="date"/);
  const local = render({ kind: "clock", zones: [["local", "local"]], hour12: true, calendar: false });
  assert.ok(!local.includes("clock-cal") && !local.includes("clock-zones"));
  assert.match(local, /class="clock-period">/, "a 12-hour clock says AM or PM");
  const twice = render({ kind: "clock", zones: [["UTC", "UTC"], ["UTC", "UTC"]], hour12: false, calendar: false });
  assert.equal(twice.split(">UTC<").length - 1, 1, "UTC shows once");
  assert.ok(!local.includes(">local<"), "local is labelled with the browser's zone, not the keyword");
});

test("rich text escapes HTML and permits only HTTP(S) and mailto navigation", () => {
  const markup = render({ kind: "rich_text", blocks: [
    { kind: "heading", level: 2, spans: [{ kind: "text", text: "Title" }] },
    { kind: "paragraph", spans: [
      { kind: "text", text: '<img src="bad" onerror="evil()">' },
      { kind: "link", text: "Unsafe", link: "javascript:alert(1)" },
      { kind: "link", text: "Email", link: "mailto:help@example.test" },
      { kind: "link", text: 'Unsafe attribute "onclick"', link: "https://example.test/" },
    ] },
    { kind: "list", start: 4, items: [[{ kind: "italic", text: "Item" }]] },
  ] });
  assert.match(markup, /<h2>Title<\/h2>/);
  assert.ok(markup.includes("&lt;img src=&quot;bad&quot; onerror=&quot;evil()&quot;&gt;Unsafe"));
  assert.match(markup, /<a href="mailto:help@example.test">Email<\/a>/);
  assert.match(markup, /<ol start="4"><li><em>Item<\/em><\/li><\/ol>/);
  assert.ok(!/<img|javascript:| onclick=/.test(markup));
});

test("rich shapes render meters, tiles, rows and an agenda as text with accessible values", () => {
  const meters = render({ kind: "meters", rows: [{ label: "Memory", percent: 91, detail: "14.6 of 16 GiB" }, { label: "CPU", percent: 12 }] });
  assert.match(meters, /Memory.*14\.6 of 16 GiB.*91%.*class="sw-bar bad" role="meter" aria-label="Memory".*aria-valuenow="91"/);
  assert.match(meters, /class="sw-bar" role="meter" aria-label="CPU"/);
  const tiles = render({ kind: "tiles", tiles: [{ label: "Queries", value: "<48k>", glyph: "globe", delta: "+3%", tone: "up", series: [1, 4, 2] }] });
  assert.match(tiles, /<dl class="sw-tiles"><div class="sw-tile" data-tone="ok"><dt><span class="sw-glyph" aria-hidden="true"><svg/);
  assert.match(tiles, /&lt;48k&gt;.*\+3%.*aria-label="Queries trend"/);
  const rows = render({ kind: "rows", rows: [{ title: "example.iso", secondary: "Downloading", value: "4 MB/s", status: "up", progress: 95, bars: ["up", "down"] }] });
  assert.match(rows, /aria-label="up".*example\.iso.*Downloading.*4 MB\/s.*class="sw-bar sw-bar-thin" role="meter" aria-label="example.iso progress"/);
  assert.match(rows, /aria-label="example.iso: 1 of 2 recent checks up"><span class="ok"><\/span><span class="bad"><\/span>/);
  const agenda = render({ kind: "agenda", entries: [{ time: 86_400 * 2, title: "Pilot", secondary: "Example Show" }] });
  assert.match(agenda, /<h4>[^<]+<\/h4><ul><li><time dateTime="1970-01-03T00:00:00.000Z">.*Pilot.*Example Show/);
});

test("detail draws meters, rows and tiles in that order and leaves empty lists out", () => {
  const markup = render({ kind: "detail", title: "mini", aside: "up 7d 22h",
    meters: [{ label: "CPU", percent: 7, detail: "of 8 threads" }], rows: [{ title: "Network", value: "12 KB/s" }],
    tiles: [{ label: "Load", value: "1.29" }] });
  assert.match(markup, /<ul class="sw-meters">.*of 8 threads.*<ul class="sw-rich">.*12 KB\/s.*<dl class="sw-tiles">.*Load.*1\.29/);
  assert.equal(markup.includes("up 7d 22h"), false, "the tile header draws the aside");
  assert.equal(render({ kind: "detail", title: "mini", meters: [] }), '<div class="sw-detail"></div>');
});

test("detail: every meter keeps its bar, rates are stat tiles, and a message shows", () => {
  const markup = render({ kind: "detail", title: "mini",
    meters: [{ label: "CPU", percent: 7 }],
    tiles: [{ label: "Network", value: "↓ 12 KiB/s", delta: "↑ 4 KiB/s" },
      { label: "Disk I/O", value: "R 1 MiB/s", delta: "W 2 MiB/s" }] });
  assert.match(markup, /role="meter" aria-label="CPU"/);
  assert.match(markup, /Network.*↓ 12 KiB\/s.*↑ 4 KiB\/s.*Disk I\/O.*R 1 MiB\/s.*W 2 MiB\/s/);
  assert.equal(markup.includes(" trend"), false);
  assert.match(render({ kind: "detail", title: "mini", message: "Nothing to show" }), /<p class="muted">Nothing to show<\/p>/);
});

test("weather: conditions now, a curve of the next hours that starts at now, and the week as range bars", () => {
  const markup = render({
    kind: "weather", place: "Lisbon", unit: "°C", wind_unit: "km/h", offset: 0, temp: 19.4, feels: 18.6, code: 2, day: true, humidity: 64, wind: 14.4,
    hours: [0, 1, 2, 3, 4, 5, 6].map((i) => ({ time: 1764072000 + i * 3600, temp: 19 + i, rain: i * 10, code: 2 })),
    days: [{ time: 1764028800, code: 61, high: 21.2, low: 13.8, rain: 55 }, { time: 1764115200, code: 0, high: 20, low: 10, rain: 0 }],
  });
  assert.match(markup, /data-sky="sun".*19°.*Partly cloudy.*H 21°.*L 14°.*Feels 19°.*Lisbon/);
  assert.match(markup, /Humidity <\/span>64%.*Wind <\/span>14 km\/h.*Chance of rain <\/span>0%/);
  assert.match(markup, /aria-label="Temperature, next 6 hours: 19° to 25°"/);
  assert.match(markup, /class="trend-now" style="left:0%/, "now is the curve's first point");
  assert.match(markup, /Today.*aria-label="Light rain, 14° to 21°".*Wed.*aria-label="Clear, 10° to 20°"/);
});

test("a list row without an icon still renders its supplied local fallback", () => {
  const markup = renderToStaticMarkup(createElement(StructuredWidget, {
    body: { kind: "item_list", items: [{ title: "Router", link: "http://router.example.test", secondary: null, time: null }] },
    renderIcon: (icon, title) => createElement("span", { className: "fallback", "data-icon": icon }, title[0]),
  }));
  assert.match(markup, /class="fallback" data-icon="">R<\/span>/);
});
