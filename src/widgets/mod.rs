//! Custom widgets: `custom-api` (fetch JSON, pick fields, render a template)
//! and `command` (run a program, show its JSON output; off unless enabled).
//!
//! # Config reference
//!
//! ```toml
//! [[widgets]]
//! id = "mailpit"                 # unique, [A-Za-z0-9_-]; DOM id and alert-rule key
//! type = "custom-api"            # or "command"
//! title = "Mailpit"              # default: the id
//! link = "http://100.64.0.10:8025"   # optional, makes the title a link
//! icon = "mailpit.svg"           # optional, a file in data/icons/
//! refresh = "30s"                # default 30s, minimum 1s
//! timeout = "5s"                 # default 5s
//! # enabled = false              # turn a widget off without deleting it
//!
//! # --- custom-api ---
//! url = "http://100.64.0.10:8025/api/v1/info"
//! # method = "GET"               # any method; default GET
//! # body = '{"query": "..."}'    # request body (content-type defaults to JSON)
//! # headers = { Accept = "application/json" }
//! # Secrets never go in the config. Header values can come from an
//! # environment variable (give its NAME) or a file (first line, trimmed):
//! # headers_env = { Authorization = "MAILPIT_AUTH" }
//! # headers_file = { Authorization = "/data/secrets/mailpit" }
//!
//! # --- command (disabled unless `enabled = true`) ---
//! # command = ["sh", "-c", "echo '{\"a\": 1}'"]   # argv, no implicit shell
//! # env = { FOO = "bar" }        # the environment is cleared except PATH
//! # Runs in /data (if it exists); stdout is capped at 256 KiB; the timeout
//! # kills the whole process group; a non-zero exit is an error.
//!
//! # --- both ---
//! # output = "json"              # or "text": show stdout/body as-is (`{{_text}}`)
//!
//! [widgets.fields]               # name = path into the JSON
//! messages = "Messages"
//! unread = "Unread"
//! size = "DatabaseSize"
//! uptime = "RuntimeStats.Uptime"
//!
//! # How to show it. All optional:
//! # template = "{{unread}} unread"   # one big headline value
//! [[widgets.rows]]                   # label / value rows under it
//! label = "Unread"
//! value = "{{unread | number}} / {{messages | number}}"
//! [[widgets.rows]]
//! label = "DB"
//! value = "{{size | bytes}}"
//! # With neither template nor rows: one row per field, sorted by name
//! # (no fields either: the raw JSON, shortened).
//!
//! # Status dot: which field decides, and the values that mean "ok".
//! # Without `ok`, any truthy value (true, non-zero, non-empty) is ok.
//! # status = { field = "status", ok = ["pass"] }
//! ```
//!
//! **Paths** (see `path.rs`): `a.b.c`, `a[0]`, `a[-1]`, `a.0`, `a.#` (length),
//! `a."x.y"` / `a["x.y"]` for odd keys, `""` or `$` for the whole document.
//! A path that matches nothing gives `null`, shown as "—".
//!
//! **Templates** (see `template.rs`): `{{name}}` or `{{name | filter | …}}` with
//! filters `bytes`, `duration` (seconds), `round:N`, `percent`, `number`,
//! `upper`, `lower`, `default:"x"`. Besides the fields, templates and the
//! status rule can use `_status` (HTTP status or exit code), `_ms` (latency)
//! and, with `output = "text"`, `_text`.
//!
//! Unknown fields, filters, bad paths and duplicate ids are config errors that
//! name the widget, so a typo keeps the last good config instead of silently
//! showing nothing. At runtime a failing widget shows a compact error; it
//! never breaks the page or the other widgets.

mod path;
pub(crate) mod template;

#[cfg(test)]
mod tests;

pub use path::Path;
pub use template::Template;

mod rich;
pub use rich::{RichBlock, RichKind, RichSpan};

use serde::Deserialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::{AsyncRead, AsyncReadExt};

use crate::config::HttpPolicy;

pub const DISABLED: &str = "disabled — set enabled = true";
/// Largest stdout a command widget may produce.
pub const MAX_STDOUT: usize = 256 * 1024;
/// How much stderr is kept for the error message.
const MAX_STDERR: usize = 4096;
/// `_text` is cut to this length before presentation and rule evaluation.
const MAX_TEXT_VALUE: usize = 8192;
/// Raw JSON shown when a widget has no fields.
const MAX_RAW_JSON: usize = 400;
/// Largest secret file read for `headers_file`.
const MAX_SECRET_FILE: u64 = 16 * 1024;

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WidgetConfig {
    /// Unique id (used in the DOM and by alert rules).
    pub id: String,
    /// "custom-api" or "command".
    #[serde(rename = "type")]
    pub kind: String,
    pub title: Option<String>,
    pub icon: Option<String>,
    /// Link for the widget title.
    pub link: Option<String>,
    #[serde(default = "default_refresh")]
    pub refresh: crate::util::Dur,
    #[serde(default = "default_timeout")]
    pub timeout: crate::util::Dur,
    /// custom-api: default on. command: default off, must be `true`.
    pub enabled: Option<bool>,

    // custom-api
    pub url: Option<String>,
    pub method: Option<String>,
    pub body: Option<String>,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    /// Header name → environment variable NAME holding the value.
    #[serde(default)]
    pub headers_env: BTreeMap<String, String>,
    /// Header name → file holding the value.
    #[serde(default)]
    pub headers_file: BTreeMap<String, String>,

    // command
    #[serde(default)]
    pub command: Vec<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,

    // both
    #[serde(default)]
    pub output: Output,
    /// `[widgets.fields]`: name → path into the JSON.
    #[serde(default)]
    pub fields: BTreeMap<String, String>,
    pub template: Option<String>,
    #[serde(default)]
    pub rows: Vec<RowConfig>,
    pub status: Option<StatusConfig>,
}

fn default_refresh() -> crate::util::Dur {
    crate::util::Dur::secs(30)
}
fn default_timeout() -> crate::util::Dur {
    crate::util::Dur::secs(5)
}

impl WidgetConfig {
    /// Command widgets need `enabled = true`; others can be switched off.
    pub fn is_enabled(&self) -> bool {
        match self.kind.as_str() {
            "command" => self.enabled == Some(true),
            _ => self.enabled != Some(false),
        }
    }
}

#[derive(Debug, Clone, Copy, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Output {
    #[default]
    Json,
    Text,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RowConfig {
    pub label: String,
    /// A template, e.g. `"{{size | bytes}}"`.
    pub value: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StatusConfig {
    /// Field (or `_status`) that decides ok / bad.
    pub field: String,
    /// Values that mean ok (compared as text, so `200` matches `"200"`).
    #[serde(default)]
    pub ok: Vec<Value>,
}

/// The structured display body, with all values as text.
#[derive(Debug, Clone, Default, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct WidgetBody {
    pub headline: Option<String>,
    pub rows: Vec<(String, String)>,
    pub text: Option<String>,
}

/// Shared provider display vocabulary. Providers select a shape, and supply text
/// values rather than markup. The legacy TOML widget body remains compatible.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(tag = "kind", rename_all = "snake_case"))]
pub enum StructuredBody {
    Stat {
        value: String,
    },
    StatGrid {
        rows: Vec<(String, String)>,
    },
    StatusList {
        rows: Vec<(String, Health)>,
    },
    ItemList {
        items: Vec<BodyItem>,
    },
    Clock {
        zones: Vec<(String, String)>,
        hour12: bool,
        calendar: bool,
    },
    RichText {
        blocks: Vec<RichBlock>,
    },
    Meter {
        label: String,
        percent: u8,
    },
    Table {
        headings: Vec<String>,
        rows: Vec<Vec<String>>,
    },
    Unavailable {
        message: String,
    },
    /// Labelled bars, such as CPU, memory and disk use.
    Meters {
        rows: Vec<MeterRow>,
    },
    /// Stat tiles: a value with a glyph, an optional delta and trend.
    Tiles {
        tiles: Vec<StatTile>,
    },
    /// Rows with a status dot, progress, secondary text, a trailing value
    /// and recent status bars.
    Rows {
        rows: Vec<BodyRow>,
    },
    /// Dated entries; the client groups them by its local day.
    Agenda {
        entries: Vec<AgendaEntry>,
    },
    /// One thing in detail: labelled bars, then rows, then stat tiles; an
    /// empty list draws nothing. `title` names it (the tile's header shows it
    /// unless the user set a title) and `aside` is a short note at the right
    /// of the header, such as an uptime.
    Detail {
        title: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        aside: Option<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(test, ts(as = "Option<Vec<MeterRow>>", optional))]
        meters: Vec<MeterRow>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(test, ts(as = "Option<Vec<BodyRow>>", optional))]
        rows: Vec<BodyRow>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(test, ts(as = "Option<Vec<StatTile>>", optional))]
        tiles: Vec<StatTile>,
        /// A short note for a body with nothing else to draw.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(test, ts(optional))]
        message: Option<String>,
    },
    /// One of Hobnail's own widgets (`view`: `attention`, `host`, `containers`,
    /// `stacks`, `events`, `logs`, `history`), drawn by the client from the
    /// host, container, history and log data it already reads.
    Hobnail {
        view: String,
        #[serde(default)]
        options: HobnailOptions,
    },
    /// A forecast: conditions now, the next hours and the coming days.
    /// Condition codes are WMO weather codes (Open-Meteo's); the client maps
    /// each to an icon and words. Times are unix seconds; `offset` is the
    /// place's UTC offset in seconds, for its local hours and weekdays.
    Weather(Box<Forecast>),
    /// An RSS 2.0 or Atom 1.0 feed: what the response says about itself
    /// (title, site, icon) and its entries. `icon` and each `image` are
    /// opaque media ids for `GET /api/v1/feed-media/{id}`, never URLs.
    Feed(Box<FeedBody>),
}

/// The feed body (boxed, like the weather).
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct FeedBody {
    /// The feed's own title, at most 120 bytes.
    pub title: Option<String>,
    /// The site the feed belongs to: an absolute http(s) link.
    pub site_link: Option<String>,
    /// Media id of the feed's icon.
    pub icon: Option<String>,
    pub items: Vec<FeedItem>,
    /// Media id → upstream URL, for the media proxy. Never serialized: the
    /// fetch hands it to the proxy's map and the cached body drops it.
    #[serde(skip)]
    #[cfg_attr(test, ts(skip))]
    pub media: Vec<(String, String)>,
}

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct FeedItem {
    pub title: String,
    pub link: Option<String>,
    /// Unix seconds (published, else updated).
    pub time: Option<u64>,
    pub summary: Option<String>,
    /// Media id of the entry's image.
    pub image: Option<String>,
    pub category: Option<String>,
    pub author: Option<String>,
}

/// The weather body (boxed: it is far larger than the other shapes).
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Forecast {
    /// A name for the place; empty when none is known.
    pub place: String,
    /// "°C" or "°F".
    pub unit: String,
    /// "km/h" or "mph".
    pub wind_unit: String,
    pub offset: i32,
    pub temp: Option<f32>,
    pub feels: Option<f32>,
    pub code: Option<u16>,
    /// Daylight at the place now.
    pub day: bool,
    /// Relative humidity, percent.
    pub humidity: Option<u8>,
    pub wind: Option<f32>,
    /// From the current hour, at most [`MAX_SERIES`].
    pub hours: Vec<ForecastHour>,
    /// From today, at most 16.
    pub days: Vec<ForecastDay>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ForecastHour {
    pub time: i64,
    pub temp: Option<f32>,
    /// Chance of precipitation, percent.
    pub rain: Option<u8>,
    pub code: Option<u16>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ForecastDay {
    /// The local midnight that starts the day.
    pub time: i64,
    pub code: Option<u16>,
    pub high: Option<f32>,
    pub low: Option<f32>,
    pub rain: Option<u8>,
}

/// A Hobnail widget's validated options.
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct HobnailOptions {
    /// `cpu` or `memory` (top containers).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub sort: Option<String>,
    /// Containers listed or log lines shown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub count: Option<u8>,
    /// The log tail's container; none means the busiest running one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub container: Option<String>,
    /// A `/api/v1/history` series key, e.g. `cpu`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub metric: Option<String>,
    /// `1h`, `6h` or `24h`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub range: Option<String>,
    /// Recent events: also list clean starts, stops and exits with code 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub clean: Option<bool>,
}

/// A labelled bar. `detail` says what the percentage is of, e.g. "4.1 of 16 GiB".
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct MeterRow {
    pub label: String,
    pub percent: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub detail: Option<String>,
    /// The label is a name from the service: cut it with an ellipsis instead
    /// of wrapping it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(test, ts(as = "Option<bool>", optional))]
    pub clip: bool,
}

/// A generic glyph for a stat tile. The client maps each to one icon.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename_all = "snake_case"))]
pub enum Glyph {
    Activity,
    Alert,
    Calendar,
    Check,
    Clock,
    Cpu,
    Database,
    Disk,
    Download,
    Film,
    Globe,
    Image,
    Memory,
    Music,
    Play,
    Server,
    Shield,
    Tv,
    Upload,
    Users,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct StatTile {
    pub label: String,
    pub value: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub glyph: Option<Glyph>,
    /// A short change, e.g. "+12%" or "3 new".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub delta: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub tone: Option<Health>,
    /// Oldest first, at most [`MAX_SERIES`] points, for a sparkline.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(test, ts(as = "Option<Vec<f32>>", optional))]
    pub series: Vec<f32>,
}

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct BodyRow {
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub secondary: Option<String>,
    /// Right-aligned text, e.g. a speed or a count.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub value: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub status: Option<Health>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub progress: Option<u8>,
    /// Recent checks, oldest first, at most [`MAX_SERIES`].
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(test, ts(as = "Option<Vec<Health>>", optional))]
    pub bars: Vec<Health>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AgendaEntry {
    /// Unix seconds.
    pub time: u64,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub secondary: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(test, ts(as = "Option<bool>", optional))]
    pub all_day: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub status: Option<Health>,
}

/// The most points a series or status-bar strip keeps.
pub const MAX_SERIES: usize = 48;

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename_all = "snake_case"))]
pub enum Health {
    Up,
    Down,
    Warn,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct BodyItem {
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub icon: Option<String>,
    pub secondary: Option<String>,
    pub link: Option<String>,
    pub time: Option<u64>,
}

impl StructuredBody {
    /// Keep percentages in range and the newest [`MAX_SERIES`] points.
    pub(crate) fn limit(&mut self) {
        fn newest<T>(items: &mut Vec<T>) {
            if items.len() > MAX_SERIES {
                items.drain(..items.len() - MAX_SERIES);
            }
        }
        fn meters(rows: &mut [MeterRow]) {
            for row in rows {
                row.percent = row.percent.min(100);
            }
        }
        fn stat_tiles(tiles: &mut [StatTile]) {
            for tile in tiles {
                tile.series.retain(|n| n.is_finite());
                newest(&mut tile.series);
            }
        }
        fn body_rows(rows: &mut [BodyRow]) {
            for row in rows {
                row.progress = row.progress.map(|n| n.min(100));
                newest(&mut row.bars);
            }
        }
        match self {
            Self::Meter { percent, .. } => *percent = (*percent).min(100),
            Self::Meters { rows } => meters(rows),
            Self::Tiles { tiles } => stat_tiles(tiles),
            Self::Rows { rows } => body_rows(rows),
            Self::Detail {
                meters: bars,
                rows,
                tiles,
                ..
            } => {
                meters(bars);
                body_rows(rows);
                stat_tiles(tiles);
            }
            Self::Weather(forecast) => {
                forecast.hours.truncate(MAX_SERIES);
                forecast.days.truncate(16);
                forecast.humidity = forecast.humidity.map(|n| n.min(100));
                for hour in &mut forecast.hours {
                    hour.rain = hour.rain.map(|n| n.min(100));
                }
                for day in &mut forecast.days {
                    day.rain = day.rain.map(|n| n.min(100));
                }
            }
            _ => {}
        }
    }

    fn retained_bytes(&self) -> usize {
        fn opt(text: &Option<String>) -> usize {
            text.as_ref().map_or(0, String::capacity)
        }
        fn strings(items: &Vec<String>) -> usize {
            items.capacity() * size_of::<String>()
                + items.iter().map(String::capacity).sum::<usize>()
        }
        fn meter_bytes(rows: &Vec<MeterRow>) -> usize {
            rows.capacity() * size_of::<MeterRow>()
                + rows
                    .iter()
                    .map(|r| r.label.capacity() + opt(&r.detail))
                    .sum::<usize>()
        }
        fn tile_bytes(tiles: &Vec<StatTile>) -> usize {
            tiles.capacity() * size_of::<StatTile>()
                + tiles
                    .iter()
                    .map(|t| {
                        t.label.capacity()
                            + t.value.capacity()
                            + opt(&t.delta)
                            + t.series.capacity() * size_of::<f32>()
                    })
                    .sum::<usize>()
        }
        fn row_bytes(rows: &Vec<BodyRow>) -> usize {
            rows.capacity() * size_of::<BodyRow>()
                + rows
                    .iter()
                    .map(|r| {
                        r.title.capacity()
                            + opt(&r.secondary)
                            + opt(&r.value)
                            + r.bars.capacity() * size_of::<Health>()
                    })
                    .sum::<usize>()
        }
        match self {
            Self::Stat { value }
            | Self::Meter { label: value, .. }
            | Self::Unavailable { message: value } => value.capacity(),
            Self::Clock { zones: rows, .. } | Self::StatGrid { rows } => {
                rows.capacity() * size_of::<(String, String)>()
                    + rows
                        .iter()
                        .map(|(k, v)| k.capacity() + v.capacity())
                        .sum::<usize>()
            }
            Self::StatusList { rows } => {
                rows.capacity() * size_of::<(String, Health)>()
                    + rows.iter().map(|(k, _)| k.capacity()).sum::<usize>()
            }
            Self::ItemList { items } => {
                items.capacity() * size_of::<BodyItem>()
                    + items
                        .iter()
                        .map(|i| {
                            i.title.capacity()
                                + i.icon.as_ref().map_or(0, String::capacity)
                                + i.secondary.as_ref().map_or(0, String::capacity)
                                + i.link.as_ref().map_or(0, String::capacity)
                        })
                        .sum::<usize>()
            }
            Self::RichText { blocks } => {
                blocks.capacity() * size_of::<RichBlock>()
                    + blocks.iter().map(RichBlock::retained_bytes).sum::<usize>()
            }
            Self::Table { headings, rows } => {
                strings(headings)
                    + rows.capacity() * size_of::<Vec<String>>()
                    + rows.iter().map(strings).sum::<usize>()
            }
            Self::Meters { rows } => meter_bytes(rows),
            Self::Tiles { tiles } => tile_bytes(tiles),
            Self::Rows { rows } => row_bytes(rows),
            Self::Detail {
                title,
                aside,
                meters,
                rows,
                tiles,
                message,
            } => {
                title.capacity()
                    + opt(aside)
                    + opt(message)
                    + meter_bytes(meters)
                    + row_bytes(rows)
                    + tile_bytes(tiles)
            }
            Self::Hobnail { view, options } => {
                view.capacity()
                    + opt(&options.sort)
                    + opt(&options.container)
                    + opt(&options.metric)
                    + opt(&options.range)
            }
            Self::Weather(forecast) => {
                size_of::<Forecast>()
                    + forecast.place.capacity()
                    + forecast.unit.capacity()
                    + forecast.wind_unit.capacity()
                    + forecast.hours.capacity() * size_of::<ForecastHour>()
                    + forecast.days.capacity() * size_of::<ForecastDay>()
            }
            Self::Agenda { entries } => {
                entries.capacity() * size_of::<AgendaEntry>()
                    + entries
                        .iter()
                        .map(|e| e.title.capacity() + opt(&e.secondary))
                        .sum::<usize>()
            }
            Self::Feed(feed) => {
                size_of::<FeedBody>()
                    + opt(&feed.title)
                    + opt(&feed.site_link)
                    + opt(&feed.icon)
                    + feed.media.capacity() * size_of::<(String, String)>()
                    + feed
                        .media
                        .iter()
                        .map(|(id, url)| id.capacity() + url.capacity())
                        .sum::<usize>()
                    + feed.items.capacity() * size_of::<FeedItem>()
                    + feed
                        .items
                        .iter()
                        .map(|i| {
                            i.title.capacity()
                                + opt(&i.link)
                                + opt(&i.summary)
                                + opt(&i.image)
                                + opt(&i.category)
                                + opt(&i.author)
                        })
                        .sum::<usize>()
            }
        }
    }
}

/// Result of one widget run.
#[derive(Debug, Clone, Default, serde::Serialize)]
pub struct WidgetOutput {
    #[serde(skip)]
    pub display: WidgetBody,
    #[serde(skip)]
    pub structured: Option<Arc<StructuredBody>>,
    /// Extracted values by name, for alert rules (`widget` rules read these).
    /// Every field, plus `_status` (HTTP status / exit code), `_ms`
    /// (latency), `_ok` (status rule result, when one is set) and `_text`
    /// (text output).
    pub values: BTreeMap<String, Value>,
    /// Error message on failure (shown on the widget, never breaks the page).
    pub error: Option<String>,
    /// Unix seconds.
    pub fetched_at: u64,
    pub duration_ms: u64,
    /// Timestamp of retained display data, present only after a refresh fails.
    #[serde(skip)]
    pub stale_since: Option<u64>,
}

// Retained display and alert values share one cache. Reserve space for a
// later error beside the last good data. The aggregate is 1.25% of 20 MiB.
pub(crate) const WIDGET_OUTPUT_BYTES: usize = 32 * 1024;
const WIDGET_CACHE_BYTES: usize = 256 * 1024;
pub(crate) const WIDGET_ERROR_BYTES: usize = 512;

fn map_bytes<'a>(len: usize, entries: impl Iterator<Item = (&'a String, &'a Value)>) -> usize {
    // Allow for the tree root, node slack and links as well as the entries.
    let overhead = if len == 0 { 0 } else { 1024 + 256 * len };
    overhead
        + entries
            .map(|(key, value)| key.capacity() + value_bytes(value))
            .sum::<usize>()
}

fn value_bytes(value: &Value) -> usize {
    match value {
        Value::String(s) => s.capacity(),
        Value::Array(values) => {
            values.capacity() * size_of::<Value>() + values.iter().map(value_bytes).sum::<usize>()
        }
        Value::Object(values) => map_bytes(values.len(), values.iter()),
        _ => 0,
    }
}

impl WidgetOutput {
    pub(crate) fn retained_bytes(&self) -> usize {
        size_of::<Self>()
            + self.structured.as_ref().map_or(0, |body| {
                size_of::<StructuredBody>() + 2 * size_of::<usize>() + body.retained_bytes()
            })
            + self.display.rows.capacity() * size_of::<(String, String)>()
            + self
                .display
                .rows
                .iter()
                .map(|(label, value)| label.capacity() + value.capacity())
                .sum::<usize>()
            + [&self.display.headline, &self.display.text, &self.error]
                .into_iter()
                .flatten()
                .map(String::capacity)
                .sum::<usize>()
            + map_bytes(self.values.len(), self.values.iter())
    }

    fn bound(&mut self) {
        if let Some(error) = &mut self.error {
            if error.capacity() > WIDGET_ERROR_BYTES {
                *error = error[..error.floor_char_boundary(WIDGET_ERROR_BYTES)].to_owned();
            }
        }
        if self.retained_bytes() > WIDGET_OUTPUT_BYTES - WIDGET_ERROR_BYTES {
            self.display = WidgetBody::default();
            self.structured = None;
            self.values.clear();
            self.error = Some("Widget output exceeded the 32 KiB retained data limit.".into());
        }
    }

    /// Keep the display but show it as stale (from its fetch time) until the
    /// next result replaces it. An error with no retained data is left as is.
    fn mark_stale(&mut self) {
        if self.stale_since.is_none() && self.error.is_none() {
            self.stale_since = Some(self.fetched_at);
        }
    }

    pub(crate) fn record(&mut self, mut next: Self) {
        if next.error.is_some() {
            let last_good = self
                .stale_since
                .or_else(|| self.error.is_none().then_some(self.fetched_at));
            if let Some(at) = last_good {
                next.display = std::mem::take(&mut self.display);
                next.structured = self.structured.take();
                next.values = std::mem::take(&mut self.values);
                next.duration_ms = self.duration_ms;
                next.stale_since = Some(at);
            }
        }
        *self = next;
    }
}

#[derive(Default)]
pub(crate) struct WidgetCache {
    slots: std::collections::HashMap<String, WidgetSlot>,
    retained_bytes: usize,
    next_attempt: u64,
    // Live provider fetch keys outlast evictable body slots and config reloads.
    provider_attempts: std::collections::HashMap<String, ProviderAttempt>,
}

const PROVIDER_PREFIX: &str = "provider-fetch:";

/// When a provider fetch key last started or completed, and whether its
/// provider is declared public (its refresh floor protects a public quota).
#[derive(Clone, Copy)]
pub(crate) struct ProviderAttempt {
    at: Instant,
    public: bool,
}

#[derive(Default)]
struct WidgetSlot {
    first_attempt: u64,
    completed: Option<(u64, Instant)>,
    output: Option<Box<WidgetOutput>>,
    bytes: usize,
    /// `output` came from the inputs before the last invalidation (another
    /// origin, credential or pin). The next completed fetch replaces it,
    /// failed or not, so old data never stands in for the new binding.
    rebound: bool,
}

impl WidgetCache {
    /// After a config.toml reload: drop the file-configured widgets' output.
    /// Provider fetches do not read config.toml (apart from `[http]
    /// allow_hosts`, see [`Self::invalidate_providers`]), so their last
    /// output stays on screen.
    pub(crate) fn clear(&mut self) {
        self.slots.retain(|id, slot| {
            let keep = id.starts_with(PROVIDER_PREFIX);
            if !keep {
                self.retained_bytes -= slot.bytes;
            }
            keep
        });
    }

    /// The inputs of the provider fetch keys under `prefix` changed (an
    /// integration's credential, URL or pin, the internet switch or the
    /// allowed hosts). Each keeps its last output, marked stale, until the
    /// next fetch completes; that result replaces it even when it fails, so
    /// data from the old inputs is never kept as last good for the new ones.
    /// Fetches already in flight cannot record. Keys of
    /// non-public providers become due at once; public ones keep their
    /// deadline, whose floor protects the public service's quota.
    pub(crate) fn invalidate_providers(&mut self, prefix: &str) {
        let first = self.next_attempt + 1;
        let attempts = &mut self.provider_attempts;
        for (id, slot) in self.slots.iter_mut() {
            if !id.starts_with(PROVIDER_PREFIX) || !id.starts_with(prefix) {
                continue;
            }
            slot.first_attempt = first;
            if let Some(output) = slot.output.as_deref_mut() {
                output.mark_stale();
                slot.rebound = true;
            }
            if !attempts.get(id).is_some_and(|attempt| attempt.public) {
                slot.completed = None;
            }
        }
        attempts.retain(|id, attempt| attempt.public || !id.starts_with(prefix));
    }

    /// Forget the provider fetch keys under `prefix` (a deleted integration).
    pub(crate) fn remove_providers(&mut self, prefix: &str) {
        self.remove_prefix(prefix);
        self.provider_attempts
            .retain(|id, _| !id.starts_with(prefix));
    }

    pub(crate) fn get(&self, id: &str) -> Option<&WidgetOutput> {
        self.slots.get(id)?.output.as_deref()
    }

    pub(crate) fn deadline(&self, id: &str, refresh: Duration) -> Option<Instant> {
        let at = self
            .provider_attempts
            .get(id)
            .map(|attempt| attempt.at)
            .or_else(|| self.slots.get(id)?.completed.map(|(_, at)| at))?;
        Some(refresh_deadline(at, refresh))
    }

    /// The fetch for `id` reached a public address: from now on its refresh
    /// floor and invalidation follow the public rules, like a public provider.
    pub(crate) fn mark_public(&mut self, id: &str) {
        if let Some(attempt) = self.provider_attempts.get_mut(id) {
            attempt.public = true;
        }
    }

    /// Whether the last fetch of `id` was public (declared or resolved).
    pub(crate) fn attempt_public(&self, id: &str) -> bool {
        self.provider_attempts
            .get(id)
            .is_some_and(|attempt| attempt.public)
    }

    /// A viewer asked for `id` now: make it due at once, unless a fetch of
    /// it started or finished less than `floor` ago.
    pub(crate) fn expedite(&mut self, id: &str, now: Instant, floor: Duration) -> bool {
        let last = self
            .provider_attempts
            .get(id)
            .map(|attempt| attempt.at)
            .or_else(|| self.slots.get(id)?.completed.map(|(_, at)| at));
        if last.is_some_and(|at| now.saturating_duration_since(at) < floor) {
            return false;
        }
        // The next fetch restores the public flag when it reaches one.
        self.provider_attempts.remove(id);
        if let Some(slot) = self.slots.get_mut(id) {
            slot.completed = None;
        }
        true
    }

    pub(crate) fn begin_provider(&mut self, id: &str, started: Instant, public: bool) -> u64 {
        self.provider_attempts.insert(
            id.into(),
            ProviderAttempt {
                at: started,
                public,
            },
        );
        self.begin(id)
    }

    pub(crate) fn provider_attempts(
        &mut self,
    ) -> &mut std::collections::HashMap<String, ProviderAttempt> {
        &mut self.provider_attempts
    }

    pub(crate) fn begin(&mut self, id: &str) -> u64 {
        const MAX_PROVIDER_SLOTS: usize = 128;
        if id.starts_with(PROVIDER_PREFIX) && !self.slots.contains_key(id) {
            let mut providers = self
                .slots
                .iter()
                .filter(|(id, _)| id.starts_with(PROVIDER_PREFIX));
            if providers.clone().count() >= MAX_PROVIDER_SLOTS {
                if let Some(oldest) = providers
                    .by_ref()
                    .min_by_key(|(_, slot)| {
                        (slot.completed.is_none(), slot.completed.map(|(_, at)| at))
                    })
                    .map(|(id, _)| id.clone())
                {
                    self.retained_bytes -= self.slots.remove(&oldest).expect("cache slot").bytes;
                }
            }
        }
        self.next_attempt += 1;
        self.slots
            .entry(id.to_owned())
            .or_insert_with(|| WidgetSlot {
                first_attempt: self.next_attempt,
                ..Default::default()
            });
        self.next_attempt
    }

    pub(crate) fn remove_prefix(&mut self, prefix: &str) {
        self.slots.retain(|id, slot| {
            let remove = id.starts_with(prefix);
            if remove {
                self.retained_bytes -= slot.bytes;
            }
            !remove
        });
    }

    pub(crate) fn record(
        &mut self,
        id: &str,
        attempt: u64,
        completed: Instant,
        mut out: WidgetOutput,
    ) -> bool {
        let Some(slot) = self.slots.get_mut(id) else {
            return false;
        };
        if attempt < slot.first_attempt
            || slot.completed.is_some_and(|(latest, _)| latest >= attempt)
        {
            return false;
        }
        slot.completed = Some((attempt, completed));
        if let Some(attempt) = self.provider_attempts.get_mut(id) {
            attempt.at = completed;
        }
        out.bound();
        self.retained_bytes -= slot.bytes;
        match &mut slot.output {
            Some(current) if !slot.rebound => current.record(out),
            _ => slot.output = Some(Box::new(out)),
        }
        slot.rebound = false;
        slot.bytes = slot
            .output
            .as_deref()
            .map_or(0, WidgetOutput::retained_bytes);
        self.retained_bytes += slot.bytes;
        while self.retained_bytes > WIDGET_CACHE_BYTES {
            let oldest = self
                .slots
                .iter_mut()
                .filter(|(other, slot)| other.as_str() != id && slot.output.is_some())
                .min_by_key(|(_, slot)| slot.completed.map(|(_, at)| at))
                .expect("aggregate budget exceeds the single-widget budget")
                .1;
            self.retained_bytes -= std::mem::take(&mut oldest.bytes);
            oldest.output = None;
        }
        true
    }
}

pub(crate) fn refresh_deadline(now: Instant, refresh: Duration) -> Instant {
    // Durations too large to represent as a deadline are effectively never due.
    now.checked_add(refresh)
        .unwrap_or_else(|| now + Duration::from_secs(100 * 365 * 24 * 3600))
}

/// Parsed paths and templates of one widget.
struct Compiled {
    fields: Vec<(String, Path)>,
    template: Option<Template>,
    rows: Vec<(String, Template)>,
}

fn compile(w: &WidgetConfig) -> Result<Compiled, String> {
    let mut known: HashSet<&str> = ["_status", "_ms"].into_iter().collect();
    if w.output == Output::Text {
        known.insert("_text");
    }
    let mut fields = Vec::new();
    for (name, p) in &w.fields {
        if !template::valid_name(name) || name.starts_with('_') {
            return Err(format!(
                "field name {name:?}: use letters, digits, '-' and '_' (not starting with '_')"
            ));
        }
        let path = Path::parse(p).map_err(|e| format!("field {name}: path {p:?}: {e}"))?;
        fields.push((name.clone(), path));
        known.insert(name);
    }
    let check = |t: &Template, what: &str| -> Result<(), String> {
        match t.names().find(|n| !known.contains(n)) {
            Some(n) => Err(format!(
                "{what}: unknown field {n:?} (add it under [widgets.fields])"
            )),
            None => Ok(()),
        }
    };
    let template = match &w.template {
        Some(t) => {
            let t = Template::parse(t).map_err(|e| format!("template: {e}"))?;
            check(&t, "template")?;
            Some(t)
        }
        None => None,
    };
    let mut rows = Vec::new();
    for r in &w.rows {
        let what = format!("row {:?}", r.label);
        let t = Template::parse(&r.value).map_err(|e| format!("{what}: {e}"))?;
        check(&t, &what)?;
        rows.push((r.label.clone(), t));
    }
    if let Some(s) = &w.status {
        if !known.contains(s.field.as_str()) {
            return Err(format!(
                "status: unknown field {:?} (add it under [widgets.fields])",
                s.field
            ));
        }
    }
    Ok(Compiled {
        fields,
        template,
        rows,
    })
}

pub fn validate(widgets: &[WidgetConfig]) -> Result<(), String> {
    let mut seen = HashSet::new();
    for w in widgets {
        if !seen.insert(w.id.as_str()) {
            return Err(format!("duplicate widget id {:?}", w.id));
        }
        validate_one(w).map_err(|e| format!("widget {:?}: {e}", w.id))?;
    }
    Ok(())
}

fn validate_one(w: &WidgetConfig) -> Result<(), String> {
    if w.id.is_empty()
        || w.id.len() > 64
        || !w
            .id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("id must be 1-64 characters of A-Z, a-z, 0-9, '-', '_'".into());
    }
    if w.refresh.0 < Duration::from_secs(1) {
        return Err("refresh must be at least 1s".into());
    }
    if w.timeout.0 < Duration::from_millis(100) || w.timeout.0 > Duration::from_secs(300) {
        return Err("timeout must be between 100ms and 5m".into());
    }
    if let Some(l) = &w.link {
        if !safe_link(l) {
            return Err("link must start with http://, https:// or /".into());
        }
    }
    let http_only = w.url.is_some()
        || w.method.is_some()
        || w.body.is_some()
        || !w.headers.is_empty()
        || !w.headers_env.is_empty()
        || !w.headers_file.is_empty();
    match w.kind.as_str() {
        "custom-api" => {
            let url = w.url.as_deref().ok_or("custom-api needs url")?;
            let lower = url.to_ascii_lowercase();
            if !(lower.starts_with("http://") || lower.starts_with("https://"))
                || url.parse::<hyper::Uri>().is_err()
            {
                return Err("url must be a valid http:// or https:// URL".into());
            }
            if let Some(m) = &w.method {
                hyper::Method::from_bytes(m.to_ascii_uppercase().as_bytes())
                    .map_err(|_| format!("invalid method {m:?}"))?;
            }
            for k in w
                .headers
                .keys()
                .chain(w.headers_env.keys())
                .chain(w.headers_file.keys())
            {
                hyper::header::HeaderName::from_bytes(k.as_bytes())
                    .map_err(|_| format!("invalid header name {k:?}"))?;
                // Host comes from the URL; a second one would reach the
                // destination alongside it.
                if k.eq_ignore_ascii_case("host") {
                    return Err("header Host is set from the url and cannot be configured".into());
                }
            }
            for (k, v) in &w.headers {
                hyper::header::HeaderValue::from_str(v)
                    .map_err(|_| format!("header {k}: invalid value"))?;
            }
            if !w.command.is_empty() || !w.env.is_empty() {
                return Err("command and env are only for type = \"command\"".into());
            }
        }
        "command" => {
            if w.command.first().is_none_or(|c| c.is_empty()) {
                return Err("command widget needs command = [\"program\", \"arg\", …]".into());
            }
            if http_only {
                return Err(
                    "url, method, body and headers* are only for type = \"custom-api\"".into(),
                );
            }
        }
        other => {
            return Err(format!(
                "unknown type {other:?} (expected \"custom-api\" or \"command\")"
            ))
        }
    }
    if w.output == Output::Text && !w.fields.is_empty() {
        return Err("fields need output = \"json\" (with \"text\", use {{_text}})".into());
    }
    compile(w).map(|_| ())
}

pub fn safe_link(l: &str) -> bool {
    if l.chars().any(|c| c.is_control() || c == ' ') {
        return false;
    }
    let lower = l.to_ascii_lowercase();
    lower.starts_with("http://")
        || lower.starts_with("https://")
        || (lower.starts_with('/') && !matches!(lower.as_bytes().get(1), Some(b'/' | b'\\')))
}

/// What a fetch produced before fields are extracted.
enum Data {
    Json(Value),
    Text(String),
}

struct Fetched {
    code: i64,
    data: Data,
}

struct Failure {
    code: Option<i64>,
    msg: String,
}

impl Failure {
    fn new(msg: impl Into<String>) -> Self {
        Self {
            code: None,
            msg: msg.into(),
        }
    }
}

/// Run one widget. Never panics; all failures become `WidgetOutput.error`.
pub async fn run(w: &WidgetConfig, policy: &HttpPolicy) -> WidgetOutput {
    let t0 = Instant::now();
    let mut out = WidgetOutput {
        fetched_at: crate::util::unix_now(),
        ..Default::default()
    };
    if !w.is_enabled() {
        out.error = Some(DISABLED.into());
        return out;
    }
    let compiled = match compile(w) {
        Ok(c) => c,
        Err(e) => {
            out.error = Some(e);
            return out;
        }
    };
    // The fetchers enforce `timeout` themselves; this is the safety net.
    let limit = w.timeout.0 + Duration::from_millis(250);
    let fut = async {
        match w.kind.as_str() {
            "custom-api" => fetch_api(w, policy).await,
            "command" => run_command(w).await,
            other => Err(Failure::new(format!("unknown widget type {other:?}"))),
        }
    };
    let res = tokio::time::timeout(limit, fut)
        .await
        .unwrap_or_else(|_| Err(Failure::new(timeout_msg(w.timeout.0))));
    let ms = t0.elapsed().as_millis() as u64;
    out.duration_ms = ms;
    out.values.insert("_ms".into(), Value::from(ms));
    match res {
        Ok(f) => {
            out.values.insert("_status".into(), Value::from(f.code));
            present(w, &compiled, f.data, &mut out);
        }
        Err(f) => {
            if let Some(c) = f.code {
                out.values.insert("_status".into(), Value::from(c));
            }
            if w.status.is_some() {
                out.values.insert("_ok".into(), Value::Bool(false));
            }
            out.error = Some(f.msg);
        }
    }
    out
}

fn timeout_msg(d: Duration) -> String {
    format!("timed out after {}ms", d.as_millis())
}

/// Extract the fields, evaluate the status rule and render the body.
fn present(w: &WidgetConfig, c: &Compiled, data: Data, out: &mut WidgetOutput) {
    let raw = match data {
        Data::Json(root) => {
            for (name, p) in &c.fields {
                out.values.insert(name.clone(), p.eval(&root));
            }
            if c.fields.is_empty() {
                Some(shorten(&root.to_string(), MAX_RAW_JSON))
            } else {
                None
            }
        }
        Data::Text(t) => {
            let t = shorten(t.trim_end(), MAX_TEXT_VALUE);
            out.values.insert("_text".into(), Value::String(t.clone()));
            Some(t)
        }
    };
    if let Some(s) = &w.status {
        let v = out.values.get(&s.field).unwrap_or(&Value::Null);
        let ok = if s.ok.is_empty() {
            truthy(v)
        } else {
            !v.is_null() && s.ok.iter().any(|o| template::text(o) == template::text(v))
        };
        out.values.insert("_ok".into(), Value::Bool(ok));
    }

    let headline = c.template.as_ref().map(|t| t.render(&out.values));
    let rows: Vec<(String, String)> = if !c.rows.is_empty() {
        c.rows
            .iter()
            .map(|(l, t)| (l.clone(), t.render(&out.values)))
            .collect()
    } else if headline.is_none() {
        c.fields
            .iter()
            .map(|(name, _)| {
                let v = out.values.get(name).unwrap_or(&Value::Null);
                (name.clone(), template::display(v))
            })
            .collect()
    } else {
        vec![]
    };
    let pre = raw.filter(|_| headline.is_none() && rows.is_empty());
    out.display = WidgetBody {
        headline,
        rows,
        text: pre,
    };
}

fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0),
        Value::String(s) => !s.is_empty(),
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
    }
}

/// Cut to `max` chars (on a char boundary), marking the cut with "…".
pub(crate) fn shorten(s: &str, max: usize) -> String {
    match s.char_indices().nth(max) {
        Some((i, _)) => format!("{}…", &s[..i]),
        None => s.to_string(),
    }
}

/// Collapse whitespace and shorten, for stderr in error messages.
fn one_line(b: &[u8], max: usize) -> String {
    let s = String::from_utf8_lossy(b);
    shorten(&s.split_whitespace().collect::<Vec<_>>().join(" "), max)
}

async fn fetch_api(w: &WidgetConfig, policy: &HttpPolicy) -> Result<Fetched, Failure> {
    use crate::http::client;
    let mut req = client::Request::get(w.url.clone().unwrap_or_default()).timeout(w.timeout.0);
    if let Some(m) = &w.method {
        req.method = hyper::Method::from_bytes(m.to_ascii_uppercase().as_bytes())
            .map_err(|_| Failure::new(format!("invalid method {m:?}")))?;
    }
    let has = |name: &str| {
        w.headers
            .keys()
            .chain(w.headers_env.keys())
            .chain(w.headers_file.keys())
            .any(|k| k.eq_ignore_ascii_case(name))
    };
    if let Some(b) = &w.body {
        req.body = Some(b.clone().into_bytes());
        if !has("content-type") {
            req = req.header("content-type", "application/json");
        }
    }
    for (k, v) in &w.headers {
        req = req.header(k, v);
    }
    // Secret values: never put them in an error message or a log line, and
    // never let them come back in what the destination answers (one that
    // reflects request headers: TRACE, a debug or error page).
    let mut secrets: Vec<String> = w.headers.values().chain(w.body.iter()).cloned().collect();
    for (k, var) in &w.headers_env {
        let v = std::env::var(var).map_err(|_| {
            Failure::new(format!("header {k}: environment variable {var} is not set"))
        })?;
        let v = secret_value(k, v.trim())?;
        req = req.header(k, &v);
        secrets.push(v);
    }
    for (k, file) in &w.headers_file {
        let v = read_secret(file)
            .map_err(|e| Failure::new(format!("header {k}: cannot read {file}: {e}")))?;
        let v = secret_value(k, &v)?;
        req = req.header(k, &v);
        secrets.push(v);
    }
    let scrub = Scrub::new(&secrets);
    let resp = client::send(req, policy)
        .await
        .map_err(|e| Failure::new(scrub.text(&e)))?;
    let code = i64::from(resp.status);
    if !resp.is_success() {
        let reason = hyper::StatusCode::from_u16(resp.status)
            .ok()
            .and_then(|s| s.canonical_reason())
            .map(|r| format!(" {r}"))
            .unwrap_or_default();
        return Err(Failure {
            code: Some(code),
            msg: format!("HTTP {code}{reason}"),
        });
    }
    let data = match w.output {
        Output::Json => {
            let mut v: Value = serde_json::from_slice(&resp.body).map_err(|e| Failure {
                code: Some(code),
                msg: scrub.text(&format!("response is not JSON ({e})")),
            })?;
            scrub.json(&mut v);
            Data::Json(v)
        }
        Output::Text => Data::Text(scrub.text(&resp.text())),
    };
    Ok(Fetched { code, data })
}

/// Replaces the values of a widget's secret headers in what came back
/// (before anything is extracted, shown, stored or logged).
pub(crate) struct Scrub(Vec<String>);

const REDACTED: &str = "<redacted>";

impl Scrub {
    /// Each value, the credentials after its scheme (`Bearer x` → `x`) and
    /// its JSON-escaped form; the longest first.
    pub(crate) fn new(secrets: &[String]) -> Self {
        let mut all: Vec<String> = Vec::new();
        for v in secrets.iter().map(|v| v.trim()).filter(|v| !v.is_empty()) {
            all.push(v.to_string());
            if let Some((_, cred)) = v.split_once(' ') {
                let cred = cred.trim();
                if cred.chars().count() >= 4 {
                    all.push(cred.to_string());
                }
            }
            let esc = Value::from(v).to_string();
            let esc = &esc[1..esc.len() - 1];
            if esc != v {
                all.push(esc.to_string());
            }
        }
        all.sort_by_key(|s| std::cmp::Reverse(s.len()));
        all.dedup();
        Self(all)
    }

    fn text(&self, s: &str) -> String {
        let mut out = s.to_string();
        for v in &self.0 {
            if out.contains(v.as_str()) {
                out = out.replace(v.as_str(), REDACTED);
            }
        }
        out
    }

    pub(crate) fn json(&self, v: &mut Value) {
        if self.0.is_empty() {
            return;
        }
        match v {
            Value::String(s) => *s = self.text(s),
            Value::Array(a) => a.iter_mut().for_each(|x| self.json(x)),
            Value::Object(o) => {
                let old = std::mem::take(o);
                for (k, mut x) in old {
                    self.json(&mut x);
                    o.insert(self.text(&k), x);
                }
            }
            _ => {}
        }
    }
}

fn secret_value(name: &str, v: &str) -> Result<String, Failure> {
    hyper::header::HeaderValue::from_str(v)
        .map(|_| v.to_string())
        .map_err(|_| Failure::new(format!("header {name}: value is not a valid header value")))
}

/// First line of a small file, trimmed.
fn read_secret(path: &str) -> Result<String, String> {
    use std::io::Read;
    let mut s = String::new();
    std::fs::File::open(path)
        .and_then(|f| f.take(MAX_SECRET_FILE).read_to_string(&mut s))
        .map_err(|e| e.kind().to_string())?;
    Ok(s.lines().next().unwrap_or("").trim().to_string())
}

async fn run_command(w: &WidgetConfig) -> Result<Fetched, Failure> {
    use std::process::Stdio;
    let Some((prog, args)) = w.command.split_first() else {
        return Err(Failure::new("command is empty"));
    };
    let path = std::env::var("PATH").unwrap_or_else(|_| "/usr/local/bin:/usr/bin:/bin".into());
    let mut cmd = tokio::process::Command::new(prog);
    cmd.args(args)
        .env_clear()
        .env("PATH", path)
        .envs(&w.env)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        // Own process group, so a timeout can kill grandchildren too.
        .process_group(0);
    if std::path::Path::new("/data").is_dir() {
        cmd.current_dir("/data");
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| Failure::new(format!("cannot start {prog}: {e}")))?;
    let pid = child.id();
    let (stdout, stderr) = (child.stdout.take(), child.stderr.take());
    let work = async {
        tokio::join!(
            drain(stdout, MAX_STDOUT),
            drain(stderr, MAX_STDERR),
            child.wait()
        )
    };
    let ((out, out_over), (err, _), status) = match tokio::time::timeout(w.timeout.0, work).await {
        Ok(r) => r,
        Err(_) => {
            kill_group(pid);
            return Err(Failure::new(timeout_msg(w.timeout.0)));
        }
    };
    let status = status.map_err(|e| Failure::new(format!("wait: {e}")))?;
    let code = status.code();
    if !status.success() {
        let why = match code {
            Some(c) => format!("exit {c}"),
            None => {
                use std::os::unix::process::ExitStatusExt;
                format!("killed by signal {}", status.signal().unwrap_or(0))
            }
        };
        let detail = one_line(&err, 200);
        return Err(Failure {
            code: code.map(i64::from),
            msg: if detail.is_empty() {
                why
            } else {
                format!("{why}: {detail}")
            },
        });
    }
    let code = i64::from(code.unwrap_or(0));
    if out_over {
        return Err(Failure {
            code: Some(code),
            msg: format!("output larger than {} KiB", MAX_STDOUT / 1024),
        });
    }
    let data = match w.output {
        Output::Text => Data::Text(String::from_utf8_lossy(&out).into_owned()),
        Output::Json => {
            if out.iter().all(u8::is_ascii_whitespace) {
                let detail = one_line(&err, 200);
                return Err(Failure {
                    code: Some(code),
                    msg: if detail.is_empty() {
                        "no output".into()
                    } else {
                        format!("no output: {detail}")
                    },
                });
            }
            Data::Json(serde_json::from_slice(&out).map_err(|e| Failure {
                code: Some(code),
                msg: format!("output is not JSON ({e})"),
            })?)
        }
    };
    Ok(Fetched { code, data })
}

fn kill_group(pid: Option<u32>) {
    if let Some(pid) = pid.and_then(|p| libc::pid_t::try_from(p).ok()) {
        if pid > 0 {
            // SAFETY: plain syscall; the group was created by `process_group(0)`
            // for this child, so -pid only ever addresses our own processes.
            unsafe {
                libc::kill(-pid, libc::SIGKILL);
            }
        }
    }
}

/// Read a pipe to the end, keeping at most `keep` bytes. Returns the kept
/// bytes and whether more was written (and thrown away).
async fn drain<R: AsyncRead + Unpin>(r: Option<R>, keep: usize) -> (Vec<u8>, bool) {
    let Some(mut r) = r else {
        return (Vec::new(), false);
    };
    let mut out = Vec::new();
    let mut over = false;
    let mut buf = vec![0u8; 8192];
    loop {
        match r.read(&mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let room = keep.saturating_sub(out.len());
                if n > room {
                    over = true;
                }
                out.extend_from_slice(&buf[..n.min(room)]);
            }
        }
    }
    (out, over)
}

/// A failed fetch in a few plain words; the raw message stays in "Details".
pub fn plain_error(e: &str) -> String {
    let l = e.to_ascii_lowercase();
    if l.contains("timed out") || l.contains("timeout") {
        "No answer in time".into()
    } else if l.contains("refused") {
        "Refused: nothing is listening there".into()
    } else if l.contains("lookup")
        || l.contains("resolve")
        || l.contains("dns")
        || l.contains("name or service")
    {
        "The name does not resolve".into()
    } else if let Some(code) = e
        .strip_prefix("HTTP ")
        .and_then(|r| r.get(..3))
        .filter(|c| c.bytes().all(|b| b.is_ascii_digit()))
    {
        format!("The service answered HTTP {code}")
    } else if l.contains("certificate") || l.contains("tls") {
        "The secure connection failed".into()
    } else {
        "Could not get an answer".into()
    }
}

#[cfg(test)]
mod plain_error_tests {
    #[test]
    fn describes_connection_failures() {
        assert_eq!(
            super::plain_error("connect 127.0.0.1:9: Connection refused (os error 111)"),
            "Refused: nothing is listening there"
        );
        assert_eq!(
            super::plain_error("timed out after 5000ms"),
            "No answer in time"
        );
    }
}

#[cfg(test)]
mod detail_tests {
    use super::*;

    #[test]
    fn a_detail_body_is_limited_and_omits_what_is_absent() {
        let mut body: StructuredBody = serde_json::from_value(serde_json::json!({
            "kind": "detail",
            "title": "mini",
            "meters": [{ "label": "CPU", "percent": 200 }],
            "rows": [{ "title": "Network", "progress": 101 }],
            "tiles": [{ "label": "Load", "value": "1.29", "series": vec![1.0; MAX_SERIES + 2] }],
        }))
        .unwrap();
        body.limit();
        let StructuredBody::Detail {
            meters,
            rows,
            tiles,
            ..
        } = &body
        else {
            panic!("not a detail body");
        };
        assert_eq!(meters[0].percent, 100);
        assert_eq!(rows[0].progress, Some(100));
        assert_eq!(tiles[0].series.len(), MAX_SERIES);
        assert!(body.retained_bytes() > MAX_SERIES * size_of::<f32>());

        let bare = StructuredBody::Detail {
            title: "mini".into(),
            aside: None,
            meters: Vec::new(),
            rows: Vec::new(),
            tiles: Vec::new(),
            message: None,
        };
        assert_eq!(
            serde_json::to_value(&bare).unwrap(),
            serde_json::json!({ "kind": "detail", "title": "mini" })
        );

        let body: StructuredBody = serde_json::from_value(serde_json::json!({
            "kind": "detail", "title": "mini", "message": "Nothing to show",
        }))
        .unwrap();
        assert_eq!(
            serde_json::to_value(&body).unwrap()["message"],
            "Nothing to show"
        );
    }
}
