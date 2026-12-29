use super::*;
use crate::util::{human_bytes, human_duration};
use std::collections::BTreeMap;
use widgets::{BodyRow, Glyph, Health, MeterRow, StatTile, StructuredBody};

const IDENTITY: &str = "identity";
const SECRET: &str = "secret";
/// Systems read per refresh; the widgets show fewer.
const PAGE: &str = "50";
const MAX_ROWS: usize = 12;
const MAX_METER_SYSTEMS: usize = 4;
/// Pages of `PAGE` systems the Machine widget searches for its system.
const MAX_PAGES: u32 = 20;
/// GPUs the Machine widget draws, lowest id first.
const MAX_GPUS: usize = 4;
/// Extra disks the Machine widget draws, first names first; the rest are counted.
const MAX_DISKS: usize = 6;
const SYSTEM: Field = Field {
    required: true,
    max_length: Some(256),
    ..Field::new(
        "system",
        "System name",
        Kind::Text,
        "The system's name, exactly as Beszel shows it.",
    )
};

/// A Machine widget row's on/off switch.
const fn switch(
    id: &'static str,
    label: &'static str,
    default: &'static str,
    help: &'static str,
) -> Field {
    Field {
        default: Some(default),
        ..Field::new(id, label, Kind::Bool, help)
    }
}

const CPU: Field = switch("cpu", "CPU", "true", "");
const MEMORY: Field = switch("memory", "Memory", "true", "");
const DISK: Field = switch("disk", "Disk", "true", "");
const EXTRA_DISKS: Field = switch("extra_disks", "Extra disks", "true", "");
const NETWORK: Field = switch("network", "Network", "true", "");
const DISK_IO: Field = switch("disk_io", "Disk activity", "true", "");
const TEMPERATURE: Field = switch("temperature", "Temperature", "true", "");
const LOAD: Field = switch(
    "load",
    "Load",
    "true",
    "Windows has no load average; switch this off there.",
);
const GPU: Field = switch("gpu", "GPU", "true", "Shown when the system reports a GPU.");
const SWAP: Field = switch("swap", "Swap", "false", "");
const BATTERY: Field = switch("battery", "Battery", "false", "");

/// The rows switched on. An option a saved tile does not have is its default.
struct Show {
    cpu: bool,
    memory: bool,
    disk: bool,
    extra_disks: bool,
    network: bool,
    disk_io: bool,
    temperature: bool,
    load: bool,
    gpu: bool,
    swap: bool,
    battery: bool,
}

impl Show {
    fn read(options: &Values) -> Self {
        let on = |field: Field| {
            options
                .get(field.id)
                .and_then(Value::as_bool)
                .unwrap_or(field.default == Some("true"))
        };
        Self {
            cpu: on(CPU),
            memory: on(MEMORY),
            disk: on(DISK),
            extra_disks: on(EXTRA_DISKS),
            network: on(NETWORK),
            disk_io: on(DISK_IO),
            temperature: on(TEMPERATURE),
            load: on(LOAD),
            gpu: on(GPU),
            swap: on(SWAP),
            battery: on(BATTERY),
        }
    }

    fn any(&self) -> bool {
        [
            self.cpu,
            self.memory,
            self.disk,
            self.extra_disks,
            self.network,
            self.disk_io,
            self.temperature,
            self.load,
            self.gpu,
            self.swap,
            self.battery,
        ]
        .contains(&true)
    }

    /// The `system_stats` fields these rows read, if any. PocketBase selects
    /// no wildcard in the middle of a path, so `stats.g` comes whole.
    fn stats_fields(&self) -> Option<String> {
        let fields: Vec<&str> = [
            (self.cpu, "stats.cpu"),
            (self.memory, "stats.mp,stats.m,stats.mu"),
            (self.disk, "stats.dp,stats.d,stats.du"),
            (self.extra_disks, "stats.efs"),
            (self.network, "stats.b,stats.ns,stats.nr"),
            (self.disk_io, "stats.dio,stats.dr,stats.dw"),
            (self.load, "stats.la"),
            (self.gpu, "stats.g"),
            (self.swap, "stats.swap,stats.s,stats.su"),
            (self.battery, "stats.bat"),
        ]
        .into_iter()
        .filter_map(|(on, fields)| on.then_some(fields))
        .collect();
        (!fields.is_empty()).then(|| fields.join(","))
    }
}

pub const BESZEL: Provider = Provider {
    id: "beszel",
    name: "Beszel",
    category: "System",
    icon: "beszel",
    color: "#747bff",
    // The agent image (`henrygd/beszel-agent`) has no web API.
    detect: super::detect_except(&["beszel"], &["beszel-agent"], 8090),
    description: "Show every monitored system's status with its CPU, memory and disk use, and a fleet summary.",
    docs: "https://beszel.dev/guide/what-is-beszel",
    public_internet: false,
    widget_only: false,
    contacts: "Your configured Beszel hub (its PocketBase REST API).",
    fields: &[
        Field {
            help: "The Beszel hub address, e.g. http://192.168.1.10:8090.",
            ..SERVICE_URL
        },
        Field {
            required: true,
            max_length: Some(256),
            ..Field::new(
                IDENTITY,
                "Account email",
                Kind::Secret,
                "The email of a Beszel user who can see the systems to show. A read-only user (Settings → Users) is enough.",
            )
        },
        Field {
            required: true,
            max_length: Some(4096),
            ..Field::new(
                SECRET,
                "Account password",
                Kind::Secret,
                "That user's Beszel password. Hobnail exchanges it for a short-lived token.",
            )
        },
        ENABLED,
    ],
    test,
    widgets: &[
        Widget {
            id: "systems",
            name: "Systems",
            description: "Up to twelve systems with their status, CPU, memory and disk use and uptime.",
            recommended: true,
            default_size: size(4, 3),
            min_size: size(3, 2),
            sample: r#"{"kind":"rows","rows":[{"title":"nas","secondary":"CPU 12% · RAM 43% · Disk 61%","value":"12 d","status":"up","progress":61},{"title":"pi","secondary":"CPU 4% · RAM 38% · Disk 22%","value":"3 d","status":"up","progress":38},{"title":"backup","secondary":"Last seen offline","value":"Down","status":"down"}]}"#,
            fields: &[REFRESH],
            fetch: systems,
            validate: no_widget_options,
        },
        Widget {
            id: "resources",
            name: "System resources",
            description: "CPU, memory and disk meters for up to four systems that are up.",
            recommended: false,
            default_size: size(4, 3),
            min_size: size(3, 2),
            sample: r#"{"kind":"meters","rows":[{"label":"CPU","percent":12,"detail":"12.4% of 8 cores"},{"label":"Memory","percent":43,"detail":"43.0%"},{"label":"Disk","percent":61,"detail":"61.2%"}]}"#,
            fields: &[REFRESH],
            fetch: resources,
            validate: no_widget_options,
        },
        Widget {
            id: "summary",
            name: "Fleet summary",
            description: "Systems up, down and paused, and the average CPU use of those up.",
            recommended: false,
            default_size: size(4, 2),
            min_size: size(3, 2),
            sample: r#"{"kind":"tiles","tiles":[{"label":"Up","value":"4","glyph":"check","tone":"up"},{"label":"Down","value":"1","glyph":"server","tone":"down"},{"label":"Paused","value":"0","glyph":"clock"},{"label":"Avg CPU","value":"9%","glyph":"cpu"}]}"#,
            fields: &[REFRESH],
            fetch: summary,
            validate: no_widget_options,
        },
        Widget {
            id: "machine",
            name: "Machine",
            description: "One system in detail: uptime, CPU, memory, disk, network and disk speed, extra disks, temperature, load and GPU, and optional swap and battery.",
            recommended: false,
            default_size: size(4, 5),
            min_size: size(3, 3),
            sample: r#"{"kind":"detail","title":"mini","aside":"up 7d 22h","meters":[{"label":"CPU","percent":7,"detail":"of 8 threads"},{"label":"Memory","percent":69,"detail":"5.5 / 8 GB"},{"label":"Disk","percent":60,"detail":"136 / 228 GB"},{"label":"Disk D:","percent":31,"detail":"145 / 464 GB","clip":true},{"label":"GPU RTX 4060","percent":34,"detail":"1.5 GB / 8 GB · 45.2 W"}],"tiles":[{"label":"Network","value":"↓ 12.0 KiB/s","glyph":"globe","delta":"↑ 4.0 KiB/s"},{"label":"Disk I/O","value":"R 3.6 MiB/s","glyph":"disk","delta":"W 205 KiB/s"},{"label":"Temp","value":"52 °C"},{"label":"Load","value":"1.29"}]}"#,
            fields: &[
                SYSTEM,
                CPU,
                MEMORY,
                DISK,
                EXTRA_DISKS,
                NETWORK,
                DISK_IO,
                TEMPERATURE,
                LOAD,
                GPU,
                SWAP,
                BATTERY,
                REFRESH,
            ],
            fetch: machine,
            validate: no_widget_options,
        },
    ],
};

#[derive(Deserialize)]
struct Token {
    token: String,
}

#[derive(Deserialize)]
struct Page {
    items: Vec<System>,
    #[serde(rename = "totalItems")]
    total: Option<u64>,
}

#[derive(Deserialize)]
struct System {
    /// Only the Machine widget asks for it.
    #[serde(default)]
    id: String,
    name: String,
    /// `up`, `down`, `paused` or `pending`.
    status: String,
    #[serde(default)]
    info: Info,
}

/// Beszel's `system.Info`, abbreviated JSON keys as the hub stores them.
#[derive(Deserialize, Default)]
#[serde(default)]
struct Info {
    /// Uptime, seconds.
    u: u64,
    cpu: f64,
    /// Memory used, percent.
    mp: f64,
    /// Root disk used, percent.
    dp: f64,
    /// CPU cores (agents before 0.18; later ones move it to the details).
    c: u32,
    /// CPU threads, still in `info`.
    t: u32,
    /// Dashboard temperature, °C: the chosen sensor, else the hottest.
    dt: Option<f64>,
}

fn percent(value: f64) -> u8 {
    if value.is_finite() {
        value.round().clamp(0.0, 100.0) as u8
    } else {
        0
    }
}

async fn login(conn: &Conn<'_>) -> Result<Option<Session>, Fault> {
    let response = conn
        .request(Step {
            verb: Verb::Post,
            body: Some(Body::Json(
                Values::new(),
                &[
                    ("identity", Input::Credential(IDENTITY)),
                    ("password", Input::Credential(SECRET)),
                ],
            )),
            accept_json: true,
            ..Step::get("api/collections/users/auth-with-password")
        })
        .await?;
    // PocketBase answers a wrong email or password with 400.
    if response.status == 400 {
        return Err(Class::Auth.into());
    }
    let token: Token = parse_json(response)?;
    Ok(Some(conn.session(&token.token)?))
}

async fn list(conn: &Conn<'_>, session: &Session) -> Result<Page, Fault> {
    parse_json(
        conn.request(Step {
            // PocketBase documents the token as the bare header value.
            auth: &[Auth::Header("authorization", Input::Session(session))],
            query: &[
                ("perPage", Input::Text(PAGE)),
                ("sort", Input::Text("name")),
                ("fields", Input::Text("name,status,info")),
            ],
            accept_json: true,
            ..Step::get("api/collections/systems/records")
        })
        .await?,
    )
}

async fn with_systems(conn: &Conn<'_>) -> Result<Page, Fault> {
    conn.retry_session(
        || login(conn),
        |session| async move {
            let session = session.ok_or(Class::Auth)?;
            list(conn, &session).await
        },
    )
    .await
}

fn test<'a>(conn: &'a Conn<'_>) -> Job<'a, ()> {
    Box::pin(async move { with_systems(conn).await.map(|_| ()) })
}

fn health(status: &str) -> Health {
    match status {
        "up" => Health::Up,
        "down" => Health::Down,
        _ => Health::Warn,
    }
}

/// The note and the short state of a system that is not up.
fn state_words(status: &str) -> (&'static str, String) {
    let note = match status {
        "down" => "Not reporting",
        "paused" => "Monitoring paused",
        _ => "Waiting for the agent",
    };
    let mut word = status.to_owned();
    if let Some(first) = word.get_mut(0..1) {
        first.make_ascii_uppercase();
    }
    (note, word)
}

fn systems<'a>(conn: &'a Conn<'_>, _: &'a Values) -> Job<'a, StructuredBody> {
    Box::pin(async move {
        let page = with_systems(conn).await?;
        if page.items.is_empty() {
            return Ok(StructuredBody::Unavailable {
                message: "No systems are visible to this Beszel user.".into(),
            });
        }
        let rows = page
            .items
            .into_iter()
            .take(MAX_ROWS)
            .map(|system| {
                let up = system.status == "up";
                let info = &system.info;
                let (note, state) = state_words(&system.status);
                BodyRow {
                    secondary: Some(if up {
                        format!(
                            "CPU {}% · RAM {}% · Disk {}%",
                            percent(info.cpu),
                            percent(info.mp),
                            percent(info.dp)
                        )
                    } else {
                        note.into()
                    }),
                    value: Some(if up {
                        human_duration(info.u)
                    } else {
                        display_text(conn, state)
                    }),
                    status: Some(health(&system.status)),
                    progress: up.then(|| percent(info.cpu.max(info.mp).max(info.dp))),
                    title: display_text(conn, system.name),
                    ..Default::default()
                }
            })
            .collect();
        Ok(StructuredBody::Rows { rows })
    })
}

fn resources<'a>(conn: &'a Conn<'_>, _: &'a Values) -> Job<'a, StructuredBody> {
    Box::pin(async move {
        let page = with_systems(conn).await?;
        let up: Vec<System> = page
            .items
            .into_iter()
            .filter(|system| system.status == "up")
            .take(MAX_METER_SYSTEMS)
            .collect();
        if up.is_empty() {
            return Ok(StructuredBody::Unavailable {
                message: "No system is up.".into(),
            });
        }
        let single = up.len() == 1;
        let mut rows = Vec::new();
        for system in up {
            let name = display_text(conn, system.name);
            let label = |what: &str| {
                if single {
                    what.to_string()
                } else {
                    format!("{name} {}", what.to_ascii_lowercase())
                }
            };
            let info = system.info;
            let cores = if info.c > 0 {
                format!("{:.1}% of {} cores", info.cpu, info.c)
            } else if info.t > 0 {
                format!("{:.1}% of {} threads", info.cpu, info.t)
            } else {
                format!("{:.1}%", info.cpu)
            };
            rows.push(MeterRow {
                clip: false,
                label: label("CPU"),
                percent: percent(info.cpu),
                detail: Some(cores),
            });
            rows.push(MeterRow {
                clip: false,
                label: label("Memory"),
                percent: percent(info.mp),
                detail: Some(format!("{:.1}%", info.mp)),
            });
            rows.push(MeterRow {
                clip: false,
                label: label("Disk"),
                percent: percent(info.dp),
                detail: Some(format!("{:.1}%", info.dp)),
            });
        }
        Ok(StructuredBody::Meters { rows })
    })
}

fn summary<'a>(conn: &'a Conn<'_>, _: &'a Values) -> Job<'a, StructuredBody> {
    Box::pin(async move {
        let page = with_systems(conn).await?;
        let count = |status: &str| page.items.iter().filter(|s| s.status == status).count();
        let (up, down, paused) = (count("up"), count("down"), count("paused"));
        let cpu: Vec<f64> = page
            .items
            .iter()
            .filter(|s| s.status == "up")
            .map(|s| s.info.cpu)
            .collect();
        let average = if cpu.is_empty() {
            "–".to_string()
        } else {
            format!("{}%", percent(cpu.iter().sum::<f64>() / cpu.len() as f64))
        };
        let shown = page.items.len() as u64;
        let mut tiles = vec![
            StatTile {
                label: "Up".into(),
                value: up.to_string(),
                glyph: Some(Glyph::Check),
                delta: page
                    .total
                    .filter(|total| *total > shown)
                    .map(|total| format!("{shown} of {total} read")),
                tone: Some(Health::Up),
                series: Vec::new(),
            },
            StatTile {
                label: "Down".into(),
                value: down.to_string(),
                glyph: Some(Glyph::Server),
                delta: None,
                tone: (down > 0).then_some(Health::Down),
                series: Vec::new(),
            },
            StatTile {
                label: "Paused".into(),
                value: paused.to_string(),
                glyph: Some(Glyph::Clock),
                delta: None,
                tone: None,
                series: Vec::new(),
            },
        ];
        tiles.push(StatTile {
            label: "Avg CPU".into(),
            value: average,
            glyph: Some(Glyph::Cpu),
            delta: None,
            tone: None,
            series: Vec::new(),
        });
        Ok(StructuredBody::Tiles { tiles })
    })
}

/// The newest `system_stats` record's values, as Beszel stores them.
#[derive(Default, Deserialize)]
#[serde(default)]
struct Stats {
    cpu: Option<f64>,
    mp: Option<f64>,
    dp: Option<f64>,
    m: Option<f64>,
    mu: Option<f64>,
    d: Option<f64>,
    du: Option<f64>,
    /// [sent, received] bytes per second.
    b: Option<Vec<f64>>,
    /// MiB per second, from older agents.
    ns: Option<f64>,
    nr: Option<f64>,
    /// [read, write] bytes per second.
    dio: Option<Vec<f64>>,
    /// MiB per second, from older agents.
    dr: Option<f64>,
    dw: Option<f64>,
    /// Load averages over 1, 5 and 15 minutes.
    la: Option<Vec<f64>>,
    /// [total, used] bytes.
    swap: Option<Vec<f64>>,
    /// Swap total and used in GiB, from older agents.
    s: Option<f64>,
    su: Option<f64>,
    /// [percent, state].
    bat: Option<Vec<f64>>,
    /// GPUs by id.
    g: Option<BTreeMap<String, Gpu>>,
    /// Extra disks by name.
    efs: Option<BTreeMap<String, Disk>>,
}

fn at(values: &Option<Vec<f64>>, index: usize) -> Option<f64> {
    values.as_ref()?.get(index).copied()
}

impl Stats {
    /// [down, up] bytes per second.
    fn network(&self) -> [Option<f64>; 2] {
        [
            at(&self.b, 1).or(mib(self.nr)),
            at(&self.b, 0).or(mib(self.ns)),
        ]
    }

    /// [read, write] bytes per second.
    fn disk_io(&self) -> [Option<f64>; 2] {
        [
            at(&self.dio, 0).or(mib(self.dr)),
            at(&self.dio, 1).or(mib(self.dw)),
        ]
    }

    /// GPUs with a usage, lowest id first.
    fn gpus(&self) -> Vec<(&String, &Gpu)> {
        let mut gpus: Vec<_> = self
            .g
            .iter()
            .flatten()
            .filter(|(_, gpu)| gpu.u.is_some())
            .collect();
        // Shorter first, so "10" follows "2".
        gpus.sort_by_key(|(id, _)| (id.len(), *id));
        gpus
    }

    /// Extra disks with a size, by name.
    fn disks(&self) -> impl Iterator<Item = (&String, &Disk)> {
        self.efs
            .iter()
            .flatten()
            .filter(|(_, disk)| disk.d.is_some_and(|total| total > 0.0))
    }
}

fn mib(rate: Option<f64>) -> Option<f64> {
    rate.map(|n| n * 1_048_576.0)
}

/// One GPU: name, usage, memory used and total in Beszel's MB, power in watts.
#[derive(Default, Deserialize)]
#[serde(default)]
struct Gpu {
    n: String,
    u: Option<f64>,
    mu: Option<f64>,
    mt: Option<f64>,
    p: Option<f64>,
}

/// One extra disk, total and used in GB.
#[derive(Default, Deserialize)]
#[serde(default)]
struct Disk {
    d: Option<f64>,
    du: Option<f64>,
}

#[derive(Deserialize)]
struct Records {
    items: Vec<Record>,
}

#[derive(Deserialize)]
struct Record {
    #[serde(default)]
    stats: Stats,
}

async fn find(conn: &Conn<'_>, session: &Session, name: &str) -> Result<Option<System>, Fault> {
    for page in 1..=MAX_PAGES {
        let page: Page = parse_json(
            conn.request(Step {
                auth: &[Auth::Header("authorization", Input::Session(session))],
                query: &[
                    ("perPage", Input::Text(PAGE)),
                    ("sort", Input::Text("name")),
                    ("fields", Input::Text("id,name,status,info")),
                    ("page", Input::Text(&page.to_string())),
                ],
                accept_json: true,
                ..Step::get("api/collections/systems/records")
            })
            .await?,
        )?;
        let last = page.items.len().to_string() != PAGE;
        // Matched here: the name never goes into a filter or a URL.
        if let Some(system) = page.items.into_iter().find(|system| system.name == name) {
            return Ok(Some(system));
        }
        if last {
            break;
        }
    }
    Ok(None)
}

/// The newest one-minute record; empty when there is none.
async fn newest(
    conn: &Conn<'_>,
    session: &Session,
    id: &str,
    fields: &str,
) -> Result<Stats, Fault> {
    // The id goes into a filter expression, so it must be a plain record id.
    if id.is_empty() || id.len() > 64 || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Err(Class::Protocol.into());
    }
    let filter = format!("system='{id}' && type='1m'");
    let records: Records = parse_json(
        conn.request(Step {
            auth: &[Auth::Header("authorization", Input::Session(session))],
            query: &[
                ("filter", Input::Text(&filter)),
                ("sort", Input::Text("-created")),
                ("perPage", Input::Text("1")),
                ("skipTotal", Input::Text("1")),
                ("fields", Input::Text(fields)),
            ],
            accept_json: true,
            ..Step::get("api/collections/system_stats/records")
        })
        .await?,
    )?;
    Ok(records
        .items
        .into_iter()
        .next()
        .map_or_else(Stats::default, |record| record.stats))
}

/// `5.5`, `8` or `136`: one decimal below 100, none when it is zero.
fn short(n: f64) -> String {
    if n >= 100.0 {
        return format!("{n:.0}");
    }
    let text = format!("{n:.1}");
    text.strip_suffix(".0").unwrap_or(&text).to_owned()
}

/// `↓ 1.0 KiB/s`, or nothing for a rate Beszel did not report.
fn speed(mark: &str, rate: Option<f64>) -> Option<String> {
    let rate = rate.filter(|n| *n >= 0.0)?;
    Some(format!("{mark} {}/s", human_bytes(rate.round() as u64)))
}

/// GPU memory as Beszel's web UI writes it: its MB are 1024-based, and GB
/// starts at 1000 of them.
fn gpu_memory(mb: f64) -> String {
    if mb < 1000.0 {
        format!("{} MB", short(mb))
    } else {
        format!("{} GB", short(mb / 1024.0))
    }
}

fn gpu_meter(conn: &Conn<'_>, id: &str, gpu: &Gpu) -> Option<MeterRow> {
    // Beszel leaves out a zero: no `mu` with a total is none used, while no
    // `p` is a power it does not know.
    let memory = gpu.mt.filter(|total| *total > 0.0).map(|total| {
        let used = gpu.mu.unwrap_or(0.0);
        format!("{} / {}", gpu_memory(used), gpu_memory(total))
    });
    let power = gpu.p.map(|watts| format!("{} W", short(watts)));
    let parts: Vec<String> = [memory, power].into_iter().flatten().collect();
    let name = gpu.n.as_str();
    let says_gpu = name
        .split(|c: char| !c.is_alphanumeric())
        .any(|word| word.eq_ignore_ascii_case("gpu"));
    let label = match name {
        "" => format!("GPU {id}"),
        _ if says_gpu => name.to_owned(),
        _ => format!("GPU {name}"),
    };
    Some(MeterRow {
        clip: false,
        label: display_text(conn, label),
        percent: percent(gpu.u?),
        detail: (!parts.is_empty()).then(|| parts.join(" · ")),
    })
}

/// Used and total swap, from `swap` or an older agent's `s` and `su`.
fn swap(stats: &Stats) -> Option<String> {
    const GIB: f64 = 1_073_741_824.0;
    let (total, used) = match at(&stats.swap, 0) {
        Some(total) => (total / GIB, at(&stats.swap, 1).unwrap_or(0.0) / GIB),
        None => (stats.s?, stats.su.unwrap_or(0.0)),
    };
    (total > 0.0).then(|| format!("{} / {} GB", short(used), short(total)))
}

fn battery(stats: &Stats) -> Option<String> {
    let charge = at(&stats.bat, 0)?;
    let state = at(&stats.bat, 1);
    let word = match state.map(|n| n as i64) {
        Some(1) => Some("empty"),
        Some(2) => Some("full"),
        Some(3) => Some("charging"),
        Some(4) => Some("discharging"),
        Some(5) => Some("idle"),
        _ => None,
    };
    // [0, 0] is Beszel's "no battery".
    (word.is_some() || charge > 0.0).then(|| {
        let charge = percent(charge);
        word.map_or_else(
            || format!("{charge}%"),
            |word| format!("{charge}% · {word}"),
        )
    })
}

fn detail(conn: &Conn<'_>, title: String, info: &Info, now: &Stats, show: &Show) -> StructuredBody {
    // Without a record yet, `info` has the percentages (a zero there may be
    // an absent key, so it is left out).
    let meter = |on: bool,
                 label: &str,
                 field: fn(&Stats) -> Option<f64>,
                 known: f64,
                 detail: Option<String>| {
        field(now)
            .or((known > 0.0).then_some(known))
            .filter(|_| on)
            .map(|value| MeterRow {
                label: label.into(),
                percent: percent(value),
                detail,
                clip: false,
            })
    };
    let size = |used: Option<f64>, total: Option<f64>| {
        let total = total.filter(|total| *total > 0.0)?;
        Some(format!("{} / {} GB", short(used?), short(total)))
    };
    let cores = if info.c > 0 {
        Some(format!("of {} cores", info.c))
    } else {
        (info.t > 0).then(|| format!("of {} threads", info.t))
    };
    let mut meters: Vec<MeterRow> = [
        meter(show.cpu, "CPU", |s| s.cpu, info.cpu, cores),
        meter(
            show.memory,
            "Memory",
            |s| s.mp,
            info.mp,
            size(now.mu, now.m),
        ),
        meter(show.disk, "Disk", |s| s.dp, info.dp, size(now.du, now.d)),
    ]
    .into_iter()
    .flatten()
    .collect();
    if show.extra_disks {
        meters.extend(now.disks().take(MAX_DISKS).filter_map(|(name, disk)| {
            let total = disk.d?;
            // Beszel's disks always have `du`; a missing one is none used.
            let used = disk.du.unwrap_or(0.0);
            Some(MeterRow {
                label: display_text(conn, format!("Disk {name}")),
                percent: percent(used / total * 100.0),
                detail: size(Some(used), Some(total)),
                clip: true,
            })
        }));
    }
    let gpus = if show.gpu { now.gpus() } else { Vec::new() };
    meters.extend(
        gpus.iter()
            .take(MAX_GPUS)
            .filter_map(|(id, gpu)| gpu_meter(conn, id, gpu)),
    );
    let plain = |on: bool, title: &str, value: Option<String>| {
        Some(BodyRow {
            title: title.into(),
            value: Some(value.filter(|_| on)?),
            ..Default::default()
        })
    };
    let mut rows: Vec<BodyRow> = [
        plain(show.swap, "Swap", swap(now)),
        plain(show.battery, "Battery", battery(now)),
    ]
    .into_iter()
    .flatten()
    .collect();
    let more = now.disks().count().saturating_sub(MAX_DISKS);
    if show.extra_disks && more > 0 {
        rows.push(BodyRow {
            title: format!(
                "{more} more disk{} not shown",
                if more > 1 { "s" } else { "" }
            ),
            ..Default::default()
        });
    }
    let more = now
        .g
        .as_ref()
        .map_or(0, BTreeMap::len)
        .saturating_sub(MAX_GPUS);
    if show.gpu && more > 0 {
        rows.push(BodyRow {
            title: format!(
                "{more} more GPU{} not shown",
                if more > 1 { "s" } else { "" }
            ),
            ..Default::default()
        });
    }
    let tile = |label: &str, value: String, glyph, delta| StatTile {
        label: label.into(),
        value,
        glyph: Some(glyph),
        delta,
        tone: None,
        series: Vec::new(),
    };
    // Network and disk activity: a direction each in the value and the second
    // text.
    let io = |on: bool, label: &str, marks: [&str; 2], glyph, [first, second]: [Option<f64>; 2]| {
        let mut texts = [speed(marks[0], first), speed(marks[1], second)]
            .into_iter()
            .flatten();
        let value = texts.next().filter(|_| on)?;
        Some(tile(label, value, glyph, texts.next()))
    };
    let network = io(
        show.network,
        "Network",
        ["↓", "↑"],
        Glyph::Globe,
        now.network(),
    );
    let disk_io = io(
        show.disk_io,
        "Disk I/O",
        ["R", "W"],
        Glyph::Disk,
        now.disk_io(),
    );
    let temp = info
        .dt
        .filter(|_| show.temperature)
        .map(|dt| tile("Temp", format!("{dt:.0} °C"), Glyph::Activity, None));
    let load = at(&now.la, 0)
        .filter(|_| show.load)
        .map(|load| tile("Load", format!("{load:.2}"), Glyph::Cpu, None));
    let tiles: Vec<StatTile> = [network, disk_io, temp, load]
        .into_iter()
        .flatten()
        .collect();
    let message = (meters.is_empty() && rows.is_empty() && tiles.is_empty()).then(|| {
        if show.any() {
            "Beszel has no data for the rows switched on.".into()
        } else {
            "Every row is switched off in this widget's options.".into()
        }
    });
    StructuredBody::Detail {
        title,
        aside: uptime(info),
        meters,
        rows,
        tiles,
        message,
    }
}

fn uptime(info: &Info) -> Option<String> {
    (info.u > 0).then(|| format!("up {}", human_duration(info.u)))
}

fn machine<'a>(conn: &'a Conn<'_>, options: &'a Values) -> Job<'a, StructuredBody> {
    Box::pin(async move {
        let name = options
            .get(SYSTEM.id)
            .and_then(Value::as_str)
            .ok_or(Class::Protocol)?;
        let show = &Show::read(options);
        conn.retry_session(
            || login(conn),
            |session| async move {
                let session = session.ok_or(Class::Auth)?;
                let Some(system) = find(conn, &session, name).await? else {
                    return Ok(StructuredBody::Unavailable {
                        message: display_text(
                            conn,
                            format!(
                                "No system named \"{name}\" among those this Beszel user can see (first {} searched).",
                                MAX_PAGES * 50
                            ),
                        ),
                    });
                };
                let title = display_text(conn, system.name);
                if system.status != "up" {
                    // `info` keeps its last values, so none of it is shown.
                    let (note, state) = state_words(&system.status);
                    return Ok(StructuredBody::Detail {
                        title,
                        aside: None,
                        meters: Vec::new(),
                        rows: vec![BodyRow {
                            title: note.into(),
                            value: Some(display_text(conn, state)),
                            status: Some(health(&system.status)),
                            ..Default::default()
                        }],
                        tiles: Vec::new(),
                        message: None,
                    });
                }
                let now = match show.stats_fields() {
                    Some(fields) => newest(conn, &session, &system.id, &fields).await?,
                    None => Stats::default(),
                };
                Ok(detail(conn, title, &system.info, &now, show))
            },
        )
        .await
    })
}

#[cfg(test)]
mod tests {
    use super::super::batch_test::{assert_header, assert_test_fault, exercise, Exchange};
    use super::*;
    use serde_json::json;

    const LOGIN: &str = "POST /prefix/api/collections/users/auth-with-password HTTP/1.1";
    const LIST: &str =
        "GET /prefix/api/collections/systems/records?perPage=50&sort=name&fields=name%2Cstatus%2Cinfo HTTP/1.1";
    const SYSTEMS: &str = r#"{"page":1,"perPage":50,"totalItems":3,"totalPages":1,"items":[
        {"name":"nas","status":"up","info":{"h":"nas","c":8,"u":1036800,"cpu":12.44,"mp":43.0,"dp":61.2,"v":"0.12.0"}},
        {"name":"pi","status":"paused","info":{}},
        {"name":"backup","status":"down","info":{"cpu":0,"mp":0,"dp":0}}]}"#;

    #[tokio::test]
    async fn signs_in_renews_the_token_and_reads_systems() {
        exercise(
            &BESZEL,
            &[(IDENTITY, "fake@example.invalid"), (SECRET, "fake-beszel-pass")],
            Values::new(),
            &[
                Exchange {
                    request: LOGIN,
                    status: 200,
                    body: r#"{"token":"fake-first-token","record":{"id":"u1"}}"#,
                },
                Exchange {
                    request: LIST,
                    status: 200,
                    body: SYSTEMS,
                },
                // The token expired: sign in again and retry once.
                Exchange {
                    request: LIST,
                    status: 401,
                    body: "",
                },
                Exchange {
                    request: LOGIN,
                    status: 200,
                    body: r#"{"token":"fake-next-token"}"#,
                },
                Exchange {
                    request: LIST,
                    status: 200,
                    body: SYSTEMS,
                },
                Exchange {
                    request: LIST,
                    status: 200,
                    body: SYSTEMS,
                },
                Exchange {
                    request: LIST,
                    status: 200,
                    body: SYSTEMS,
                },
                Exchange {
                    request: LIST,
                    status: 200,
                    body: "not json",
                },
                Exchange {
                    request: LIST,
                    status: 401,
                    body: "",
                },
                Exchange {
                    request: LOGIN,
                    status: 400,
                    body: r#"{"code":400,"message":"Failed to authenticate."}"#,
                },
            ],
            |index, wire| {
                let (head, body) = wire.split_once("\r\n\r\n").unwrap();
                assert!(
                    !head.contains("fake@example.invalid") && !head.contains("fake-beszel-pass")
                );
                if [0, 3, 9].contains(&index) {
                    assert!(!head.contains("authorization:"));
                    assert_eq!(
                        serde_json::from_str::<Value>(body).unwrap(),
                        json!({"identity":"fake@example.invalid","password":"fake-beszel-pass"})
                    );
                } else {
                    let token = if index < 3 {
                        "fake-first-token"
                    } else {
                        "fake-next-token"
                    };
                    assert_header(wire, &format!("authorization: {token}"), token);
                    assert!(body.is_empty());
                }
                ""
            },
            async |conn| {
                conn.run(test(conn)).await.unwrap();
                let rows = super::super::fetch(conn, &BESZEL.widgets[0], &Values::new())
                    .await
                    .unwrap();
                assert_eq!(
                    serde_json::to_value(rows).unwrap()["rows"],
                    json!([
                        {"title":"nas","secondary":"CPU 12% · RAM 43% · Disk 61%","value":human_duration(1036800),"status":"up","progress":61},
                        {"title":"pi","secondary":"Monitoring paused","value":"Paused","status":"warn"},
                        {"title":"backup","secondary":"Not reporting","value":"Down","status":"down"},
                    ])
                );
                let meters = super::super::fetch(conn, &BESZEL.widgets[1], &Values::new())
                    .await
                    .unwrap();
                assert_eq!(
                    serde_json::to_value(meters).unwrap()["rows"],
                    json!([
                        {"label":"CPU","percent":12,"detail":"12.4% of 8 cores"},
                        {"label":"Memory","percent":43,"detail":"43.0%"},
                        {"label":"Disk","percent":61,"detail":"61.2%"},
                    ])
                );
                let tiles = super::super::fetch(conn, &BESZEL.widgets[2], &Values::new())
                    .await
                    .unwrap();
                let tiles = serde_json::to_value(tiles).unwrap();
                let values: Vec<_> = tiles["tiles"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|t| (t["label"].clone(), t["value"].clone()))
                    .collect();
                assert_eq!(
                    values,
                    [
                        (json!("Up"), json!("1")),
                        (json!("Down"), json!("1")),
                        (json!("Paused"), json!("1")),
                        (json!("Avg CPU"), json!("12%")),
                    ]
                );
                assert_eq!(tiles["tiles"][1]["tone"], "down");
                assert_test_fault(conn, &BESZEL, Class::Protocol).await;
                assert_test_fault(conn, &BESZEL, Class::Auth).await;
            },
        )
        .await;
    }

    /// Beszel 0.21.1 moved `c` (cores) out of `info` and keeps `t`
    /// (threads); recorded from a live hub, the system name replaced.
    #[tokio::test]
    async fn shows_threads_when_info_has_no_cores() {
        const LOGIN: &str = "POST /prefix/api/collections/users/auth-with-password HTTP/1.1";
        const SYSTEMS: &str = "GET /prefix/api/collections/systems/records?perPage=50&sort=name&fields=name%2Cstatus%2Cinfo HTTP/1.1";
        exercise(
            &BESZEL,
            &[(IDENTITY, "fake@example.invalid"), (SECRET, "fake-pass")],
            Values::new(),
            &[
                Exchange { request: LOGIN, status: 200, body: r#"{"token":"fake-token","record":{"id":"fake"}}"# },
                Exchange { request: SYSTEMS, status: 200, body: r#"{"page":1,"perPage":50,"totalItems":1,"totalPages":1,"items":[{"name":"host","status":"up","info":{"ct":1,"mp":52.15,"dp":51.55,"dt":76,"la":[6.04,5.68,3.71],"bat":[59,5],"t":4,"u":4009729,"cpu":78.38,"v":"0.21.1","bb":113}}]}"# },
            ],
            |_, _| "",
            async |conn| {
                let body = super::super::fetch(conn, &BESZEL.widgets[1], &Values::new()).await.unwrap();
                assert_eq!(
                    serde_json::to_value(body).unwrap()["rows"][0],
                    json!({"label":"CPU","percent":78,"detail":"78.4% of 4 threads"})
                );
            },
        )
        .await;
    }

    const FIND: &str = "GET /prefix/api/collections/systems/records?perPage=50&sort=name&fields=id%2Cname%2Cstatus%2Cinfo&page=1 HTTP/1.1";
    const FIND2: &str = "GET /prefix/api/collections/systems/records?perPage=50&sort=name&fields=id%2Cname%2Cstatus%2Cinfo&page=2 HTTP/1.1";
    const STATS: &str = "GET /prefix/api/collections/system_stats/records?filter=system%3D%27abc123%27%20%26%26%20type%3D%271m%27&sort=-created&perPage=1&skipTotal=1&fields=stats.cpu%2C*";

    const INFO: &str = r#"{"u":684000,"cpu":7.2,"mp":69,"dp":60,"t":8,"dt":52}"#;

    fn ok<'a>(request: &'static str, body: &'a str) -> Exchange<'a> {
        Exchange {
            request,
            status: 200,
            body,
        }
    }

    fn found(name: &str, status: &str, info: &str) -> String {
        let info: Value = serde_json::from_str(info).unwrap();
        json!({"items":[{"id":"abc123","name":name,"status":status,"info":info}]}).to_string()
    }

    fn record(stats: Value) -> Value {
        json!({ "stats": stats })
    }

    fn records(items: Vec<Value>) -> String {
        json!({"items":items}).to_string()
    }

    fn full(temp: f64) -> Value {
        json!({"cpu":7.2,"mp":69.0,"dp":60.0,"m":8,"mu":5.5,"d":228.27,"du":136.2,
            "b":[4096,12288],"ns":9,"nr":9,"dio":[3774874,209715],"dr":9,"dw":9,
            "la":[1.29,1.1,1.0],"t":{"cpu":temp,"nvme":temp - 10.0}})
    }

    async fn fetch_machine(name: &str, exchanges: &[Exchange<'_>]) -> Result<Value, Fault> {
        let widget = &BESZEL.widgets[3];
        let options = Values::from_iter([("system".to_string(), json!(name))]);
        let mut result = None;
        exercise(
            &BESZEL,
            &[(IDENTITY, "fake@example.invalid"), (SECRET, "fake-pass")],
            Values::new(),
            exchanges,
            |_, wire| {
                // The name is matched in code and never sent.
                let line = wire.lines().next().unwrap();
                assert!(!line.contains("quoted") && !line.contains("name%21"));
                ""
            },
            async |conn| {
                result = Some(
                    super::super::fetch(conn, widget, &options)
                        .await
                        .map(|body| serde_json::to_value(body).unwrap()),
                );
            },
        )
        .await;
        result.unwrap()
    }

    /// An up system with `info` and these records.
    async fn up(info: &str, stats: &str) -> Value {
        let list = found("mini", "up", info);
        fetch_machine(
            "mini",
            &[
                ok(LOGIN, r#"{"token":"fake-token"}"#),
                ok(FIND, &list),
                ok(STATS, stats),
            ],
        )
        .await
        .unwrap()
    }

    #[tokio::test]
    async fn machine_shows_every_value_of_an_up_system() {
        let stats = records(vec![record(full(52.0))]);
        let body = up(INFO, &stats).await;
        assert_eq!(body["title"], "mini");
        assert_eq!(body["aside"], "up 7d 22h");
        assert_eq!(
            body["meters"],
            json!([
                {"label":"CPU","percent":7,"detail":"of 8 threads"},
                {"label":"Memory","percent":69,"detail":"5.5 / 8 GB"},
                {"label":"Disk","percent":60,"detail":"136 / 228 GB"},
            ])
        );
        assert_eq!(body.get("rows"), None);
        assert_eq!(labels(&body)[3..], ["Network", "Disk I/O", "Temp", "Load"]);
        let tiles = &body["tiles"];
        assert_eq!(
            *tiles,
            json!([
                {"label":"Network","value":"↓ 12.0 KiB/s","delta":"↑ 4.0 KiB/s","glyph":"globe"},
                {"label":"Disk I/O","value":"R 3.6 MiB/s","delta":"W 205 KiB/s","glyph":"disk"},
                {"label":"Temp","value":"52 °C","glyph":"activity"},
                {"label":"Load","value":"1.29","glyph":"cpu"},
            ])
        );
    }

    #[tokio::test]
    async fn machine_leaves_out_an_absent_temperature_and_load() {
        let stats = records(vec![record(
            json!({"cpu":0,"mp":1,"dp":1,"la":null,"b":null}),
        )]);
        let body = up(r#"{"u":60,"c":4}"#, &stats).await;
        assert_eq!(
            body["meters"][0],
            json!({"label":"CPU","percent":0,"detail":"of 4 cores"})
        );
        assert_eq!(body.get("tiles"), None);
        assert_eq!(body.get("rows"), None);
    }

    #[tokio::test]
    async fn machine_reads_old_and_new_agent_shapes() {
        let rates = |body: Value| {
            let tiles = body["tiles"].as_array().unwrap();
            tiles
                .iter()
                .filter(|tile| tile["label"] == "Network" || tile["label"] == "Disk I/O")
                .map(|tile| (tile["value"].clone(), tile["delta"].clone()))
                .collect::<Vec<_>>()
        };
        let pair = |value: &str, delta: &str| (json!(value), json!(delta));
        let old = records(vec![record(json!({"ns":0.5,"nr":1,"dr":2,"dw":0.25}))]);
        assert_eq!(
            rates(up(INFO, &old).await),
            [
                pair("↓ 1.0 MiB/s", "↑ 512 KiB/s"),
                pair("R 2.0 MiB/s", "W 256 KiB/s"),
            ]
        );
        let new = records(vec![record(json!({"b":[1,2],"dio":[3,4]}))]);
        assert_eq!(
            rates(up(INFO, &new).await),
            [pair("↓ 2 B/s", "↑ 1 B/s"), pair("R 3 B/s", "W 4 B/s")]
        );
    }

    async fn not_up(status: &str) -> Value {
        let list = found("mini", status, INFO);
        fetch_machine(
            "mini",
            &[ok(LOGIN, r#"{"token":"fake-token"}"#), ok(FIND, &list)],
        )
        .await
        .unwrap()
    }

    fn state_only(note: &str, value: &str, status: &str) -> Value {
        json!({"kind":"detail","title":"mini","rows":[{"title":note,"value":value,"status":status}]})
    }

    #[tokio::test]
    async fn machine_shows_a_down_system_without_old_numbers() {
        assert_eq!(
            not_up("down").await,
            state_only("Not reporting", "Down", "down")
        );
    }

    #[tokio::test]
    async fn machine_shows_a_paused_system_without_old_numbers() {
        assert_eq!(
            not_up("paused").await,
            state_only("Monitoring paused", "Paused", "warn")
        );
    }

    #[tokio::test]
    async fn machine_shows_a_pending_system_without_old_numbers() {
        assert_eq!(
            not_up("pending").await,
            state_only("Waiting for the agent", "Pending", "warn")
        );
    }

    #[tokio::test]
    async fn machine_searches_every_page_and_reports_an_unknown_name() {
        let other = json!({"id":"other","name":"other","status":"up"});
        let first = json!({"items":vec![other; 50]}).to_string();
        let second = found("late", "down", "{}");
        let exchanges = [
            ok(LOGIN, r#"{"token":"fake-token"}"#),
            ok(FIND, &first),
            ok(FIND2, &second),
        ];
        assert_eq!(
            fetch_machine("late", &exchanges).await.unwrap()["title"],
            "late"
        );
        let body = fetch_machine("Late", &exchanges).await.unwrap();
        assert_eq!(body["kind"], "unavailable");
        assert!(
            body["message"].as_str().unwrap().contains("\"Late\""),
            "{body}"
        );
    }

    #[tokio::test]
    async fn machine_without_a_record_keeps_what_info_has() {
        let none = up(INFO, &records(Vec::new())).await;
        assert_eq!(none["meters"][1], json!({"label":"Memory","percent":69}));
        assert_eq!(
            none["tiles"],
            json!([{"label":"Temp","value":"52 °C","glyph":"activity"}])
        );
    }

    #[tokio::test]
    async fn machine_shows_a_load_that_is_all_zero() {
        let stats = records(vec![record(json!({"cpu":1,"la":[0,0,0]}))]);
        assert_eq!(
            up("{}", &stats).await["tiles"],
            json!([{"label":"Load","value":"0.00","glyph":"cpu"}])
        );
    }

    #[tokio::test]
    async fn machine_keeps_a_zero_load_of_an_idle_system() {
        let stats = records(vec![record(json!({"la":[0.0, 0.0, 0.01]}))]);
        assert_eq!(up("{}", &stats).await["tiles"][0]["value"], "0.00");
    }

    #[tokio::test]
    async fn machine_reports_a_wrong_password() {
        let refused = Exchange {
            request: LOGIN,
            status: 400,
            body: "{}",
        };
        let fault = fetch_machine("mini", &[refused]).await.unwrap_err();
        assert!(matches!(fault.class, Class::Auth));
    }

    #[tokio::test]
    async fn machine_matches_a_name_with_quotes_in_code() {
        let name = "a \"quoted\" name' || name!='";
        let list = found(name, "paused", "{}");
        let body = fetch_machine(
            name,
            &[ok(LOGIN, r#"{"token":"fake-token"}"#), ok(FIND, &list)],
        )
        .await
        .unwrap();
        assert_eq!(body["title"], name);
    }

    #[tokio::test]
    async fn machine_refuses_an_id_that_is_not_plain() {
        let list = json!({"items":[{"id":"a' || id!='","name":"mini","status":"up"}]}).to_string();
        let fault = fetch_machine(
            "mini",
            &[ok(LOGIN, r#"{"token":"fake-token"}"#), ok(FIND, &list)],
        )
        .await
        .unwrap_err();
        assert!(matches!(fault.class, Class::Protocol));
    }

    /// The body with these options, and the fields its record request
    /// selected, if it made one.
    async fn with_options(options: Value, stats: &str) -> (Value, Option<String>) {
        let list = found("mini", "up", INFO);
        let mut all = vec![
            ok(LOGIN, r#"{"token":"fake-token"}"#),
            ok(FIND, &list),
            ok("GET /prefix/api/collections/system_stats/records?*", stats),
        ];
        let mut options: Values = serde_json::from_value(options).unwrap();
        options.insert("system".into(), json!("mini"));
        let show = Show::read(&options);
        if show.stats_fields().is_none() {
            all.pop();
        }
        let fields = std::cell::RefCell::new(None);
        let mut result = None;
        exercise(
            &BESZEL,
            &[(IDENTITY, "fake@example.invalid"), (SECRET, "fake-pass")],
            Values::new(),
            &all,
            |_, wire| {
                let line = wire.lines().next().unwrap();
                if let Some((_, rest)) = line.split_once("&fields=stats.") {
                    let list = rest.split(' ').next().unwrap().replace("%2C", ",");
                    *fields.borrow_mut() = Some(format!("stats.{list}"));
                }
                ""
            },
            async |conn| {
                let body = super::super::fetch(conn, &BESZEL.widgets[3], &options)
                    .await
                    .unwrap();
                result = Some(serde_json::to_value(body).unwrap());
            },
        )
        .await;
        (result.unwrap(), fields.into_inner())
    }

    fn labels(body: &Value) -> Vec<String> {
        ["meters", "rows", "tiles"]
            .iter()
            .flat_map(|list| body[*list].as_array().into_iter().flatten())
            .map(|part| {
                let name = part.get("label").or_else(|| part.get("title"));
                name.unwrap().as_str().unwrap().to_owned()
            })
            .collect()
    }

    fn meter<'a>(body: &'a Value, label: &str) -> Option<&'a Value> {
        let meters = body["meters"].as_array()?;
        meters.iter().find(|meter| meter["label"] == label)
    }

    fn row<'a>(body: &'a Value, title: &str) -> Option<&'a Value> {
        let rows = body["rows"].as_array()?;
        rows.iter().find(|row| row["title"] == title)
    }

    /// The newest record: `full` with these extra stats.
    fn newest_with(extra: Value) -> String {
        let mut stats = full(52.0);
        for (key, value) in extra.as_object().unwrap() {
            stats[key] = value.clone();
        }
        records(vec![record(stats)])
    }

    fn gpu(name: &str, usage: f64) -> Value {
        json!({"n":name,"u":usage,"mu":1536,"mt":8192,"p":45.2,"pp":50,"e":{"3D":usage,"Copy":0}})
    }

    #[tokio::test]
    async fn machine_shows_a_gpu_with_memory_and_power() {
        let reply = newest_with(json!({"g":{"0":gpu("RTX 4060", 34.0)}}));
        let body = up(INFO, &reply).await;
        assert_eq!(
            *meter(&body, "GPU RTX 4060").unwrap(),
            json!({"label":"GPU RTX 4060","percent":34,"detail":"1.5 GB / 8 GB · 45.2 W"})
        );
        assert_eq!(body["meters"].as_array().unwrap().len(), 4);
    }

    #[tokio::test]
    async fn machine_shows_a_gpu_with_usage_only_and_one_idle_at_zero() {
        let reply = newest_with(json!({"g":{"card0":{"n":"Radeon","u":0}}}));
        let body = up(INFO, &reply).await;
        assert_eq!(
            *meter(&body, "GPU Radeon").unwrap(),
            json!({"label":"GPU Radeon","percent":0})
        );
        // Beszel leaves out a zero `mu`.
        let idle = newest_with(json!({"g":{"0":{"n":"A","u":0,"mt":512}}}));
        let body = up(INFO, &idle).await;
        assert_eq!(meter(&body, "GPU A").unwrap()["detail"], "0 MB / 512 MB");
    }

    #[tokio::test]
    async fn machine_shows_up_to_four_gpus_by_id_and_counts_the_rest() {
        let two = newest_with(json!({"g":{"1":gpu("B", 20.0),"0":gpu("A", 10.0)}}));
        let body = up(INFO, &two).await;
        assert_eq!(labels(&body)[3..5], ["GPU A", "GPU B"]);
        assert_eq!(meter(&body, "GPU B").unwrap()["percent"], 20);

        let gpus: serde_json::Map<String, Value> = [10, 2, 0, 1, 11, 3]
            .iter()
            .map(|i| (i.to_string(), gpu(&format!("n{i}"), f64::from(*i))))
            .collect();
        let body = up(INFO, &newest_with(json!({ "g": gpus }))).await;
        assert_eq!(
            labels(&body)[3..7],
            ["GPU n0", "GPU n1", "GPU n2", "GPU n3"]
        );
        assert_eq!(body["meters"].as_array().unwrap().len(), 7);
        assert!(row(&body, "2 more GPUs not shown").is_some(), "{body}");
    }

    #[tokio::test]
    async fn machine_says_gpu_once_in_a_gpu_label() {
        for (name, label) in [
            ("Apple GPU", "Apple GPU"),
            ("Intel gpu 770", "Intel gpu 770"),
            ("RTX 4060", "GPU RTX 4060"),
            ("", "GPU 0"),
        ] {
            let reply = newest_with(json!({"g":{"0":gpu(name, 34.0)}}));
            let body = up(INFO, &reply).await;
            assert_eq!(labels(&body)[3], label, "name {name:?}");
        }
    }

    #[tokio::test]
    async fn machine_leaves_out_a_gpu_it_has_none_of() {
        let body = up(INFO, &newest_with(json!({}))).await;
        assert!(!body.to_string().contains("GPU"), "{body}");
    }

    #[tokio::test]
    async fn machine_shows_a_missing_value_by_hiding_only_its_own_tile() {
        let every = ["Network", "Disk I/O", "Temp", "Load"];
        for (gone, keys) in [
            ("Network", &["b", "ns", "nr"][..]),
            ("Disk I/O", &["dio", "dr", "dw"][..]),
            ("Load", &["la"][..]),
        ] {
            let mut stats = full(52.0);
            for key in keys {
                stats.as_object_mut().unwrap().remove(*key);
            }
            let body = up(INFO, &records(vec![record(stats)])).await;
            let rest: Vec<&str> = every.into_iter().filter(|name| *name != gone).collect();
            assert_eq!(labels(&body)[3..], rest, "{gone}");
        }
    }

    #[tokio::test]
    async fn machine_shows_the_one_direction_it_has() {
        let stats = records(vec![record(json!({"b":[-1, 2048]}))]);
        let tile = &up("{}", &stats).await["tiles"][0];
        assert_eq!(tile["value"], "↓ 2.0 KiB/s");
        assert_eq!(tile.get("delta"), None);
    }

    #[tokio::test]
    async fn machine_shows_swap_from_new_and_old_agents() {
        let swap = async |stats: Value| {
            let stats = records(vec![record(stats)]);
            let (body, fields) = with_options(json!({"swap":true}), &stats).await;
            assert!(fields.unwrap().contains("stats.swap,stats.s,stats.su"));
            row(&body, "Swap").map(|row| row["value"].clone())
        };
        let new = json!({"swap":[4_294_967_296u64, 1_610_612_736u64],"s":9,"su":9});
        assert_eq!(swap(new).await, Some(json!("1.5 / 4 GB")));
        let unused = json!({"swap":[4_294_967_296u64]});
        assert_eq!(swap(unused).await, Some(json!("0 / 4 GB")));
        assert_eq!(
            swap(json!({"s":8,"su":2.25})).await,
            Some(json!("2.2 / 8 GB"))
        );
        assert_eq!(swap(json!({"s":8})).await, Some(json!("0 / 8 GB")));
        assert_eq!(swap(json!({"su":1})).await, None);
    }

    #[tokio::test]
    async fn machine_names_each_battery_state() {
        let battery = async |stats: Value| {
            let stats = records(vec![record(stats)]);
            let (body, _) = with_options(json!({"battery":true}), &stats).await;
            row(&body, "Battery").map(|row| row["value"].as_str().unwrap().to_owned())
        };
        let words = ["empty", "full", "charging", "discharging", "idle"];
        for (state, word) in (1..).zip(words) {
            assert_eq!(
                battery(json!({"bat":[59, state]})).await,
                Some(format!("59% · {word}"))
            );
        }
        for unknown in [0, 9] {
            assert_eq!(
                battery(json!({"bat":[59, unknown]})).await,
                Some("59%".into())
            );
        }
        assert_eq!(
            battery(json!({"bat":[0, 1]})).await,
            Some("0% · empty".into())
        );
        assert_eq!(battery(json!({})).await, None);
    }

    #[tokio::test]
    async fn machine_drops_a_switched_off_row_and_its_fields() {
        let reply = newest_with(
            json!({"g":{"0":gpu("A", 5.0)},"swap":[8, 4],"bat":[59, 3],"efs":{"D:":{"d":10,"du":1}}}),
        );
        let on = json!({"swap":true,"battery":true});
        let (body, fields) = with_options(on.clone(), &reply).await;
        let every = [
            "CPU", "Memory", "Disk", "Disk D:", "GPU A", "Swap", "Battery", "Network", "Disk I/O",
            "Temp", "Load",
        ];
        assert_eq!(labels(&body), every);
        let fields = fields.unwrap();
        assert_eq!(
            fields,
            "stats.cpu,stats.mp,stats.m,stats.mu,stats.dp,stats.d,stats.du,stats.efs,stats.b,stats.ns,\
             stats.nr,stats.dio,stats.dr,stats.dw,stats.la,stats.g,stats.swap,stats.s,\
             stats.su,stats.bat"
        );
        // The option, where its row sits in `every`, and what it asks for.
        let switches = [
            ("cpu", 0, "stats.cpu"),
            ("memory", 1, "stats.mp,stats.m,stats.mu"),
            ("disk", 2, "stats.dp,stats.d,stats.du"),
            ("extra_disks", 3, "stats.efs"),
            ("gpu", 4, "stats.g"),
            ("swap", 5, "stats.swap,stats.s,stats.su"),
            ("battery", 6, "stats.bat"),
            ("network", 7, "stats.b,stats.ns,stats.nr"),
            ("disk_io", 8, "stats.dio,stats.dr,stats.dw"),
            ("temperature", 9, "stats.t"),
            ("load", 10, "stats.la"),
        ];
        for (option, at, asked) in switches {
            let mut options = on.clone();
            options[option] = json!(false);
            let (body, fields) = with_options(options, &reply).await;
            let mut rest = every.to_vec();
            rest.remove(at);
            assert_eq!(labels(&body), rest, "{option}");
            let fields = format!(",{},", fields.unwrap());
            assert!(
                !fields.contains(&format!(",{asked},")),
                "{option}: {fields}"
            );
        }
    }

    #[tokio::test]
    async fn machine_with_every_row_off_says_so_and_reads_no_record() {
        let mut options = json!({});
        for field in BESZEL.widgets[3].fields {
            if field.kind == Kind::Bool {
                options[field.id] = json!(false);
            }
        }
        let (body, fields) = with_options(options, "").await;
        assert_eq!(fields, None);
        assert_eq!(
            body,
            json!({"kind":"detail","title":"mini","aside":"up 7d 22h",
                "message":"Every row is switched off in this widget's options."})
        );
    }

    #[tokio::test]
    async fn machine_says_when_the_rows_switched_on_have_no_data() {
        let only_gpu = json!({"cpu":false,"memory":false,"disk":false,"extra_disks":false,
            "network":false,
            "disk_io":false,"temperature":false,"load":false});
        let (body, fields) = with_options(only_gpu, &newest_with(json!({}))).await;
        assert_eq!(fields.as_deref(), Some("stats.g"));
        assert_eq!(
            body["message"],
            "Beszel has no data for the rows switched on."
        );
    }

    #[tokio::test]
    async fn machine_reads_options_saved_before_or_beside_these() {
        let reply = newest_with(json!({"swap":[8, 4],"bat":[59, 3]}));
        let saved = json!({"refresh":60,"gone":true,"swap":"yes","view":"Table"});
        let (body, _) = with_options(saved, &reply).await;
        let rows = [
            "CPU", "Memory", "Disk", "Network", "Disk I/O", "Temp", "Load",
        ];
        assert_eq!(labels(&body), rows);

        let mut old: Values = serde_json::from_value(json!({"system":"mini"})).unwrap();
        super::super::validate(BESZEL.widgets[3].fields, &mut old).unwrap();
        assert_eq!(old.get("view"), None);
        assert_eq!((&old["gpu"], &old["swap"]), (&json!(true), &json!(false)));
    }

    /// More GPUs than are drawn, each with every field.
    #[tokio::test]
    async fn machine_keeps_its_largest_body_small() {
        let gpus: serde_json::Map<String, Value> = (0..8)
            .map(|i| {
                (
                    i.to_string(),
                    gpu(&format!("NVIDIA GeForce RTX 4090 #{i}"), 33.3),
                )
            })
            .collect();
        let mut stats = full(52.0);
        stats["g"] = json!(gpus);
        stats["swap"] = json!([8_589_934_592u64, 123_456_789u64]);
        stats["bat"] = json!([59, 4]);
        let reply = records(vec![record(stats)]);
        let (body, _) = with_options(json!({"swap":true,"battery":true}), &reply).await;
        let bytes = body.to_string().len();
        println!("reply {} bytes, body {bytes} bytes", reply.len());
        assert!(bytes < 8 * 1024, "{bytes}");
    }

    fn disk(total: f64, used: f64) -> Value {
        json!({"d":total,"du":used,"tr":6_860_014_080u64,"tw":23_872_000,"rb":0,"wb":0})
    }

    #[tokio::test]
    async fn machine_shows_extra_disks_after_the_root_disk() {
        let efs = json!({"E:":disk(223.47, 0.1),"D:":disk(464.37, 144.55),
            "empty":disk(0.0, 0.0),"nosize":{"du":1}});
        let reply = newest_with(json!({"efs":efs,"g":{"0":gpu("A", 10.0)}}));
        let (body, fields) = with_options(json!({}), &reply).await;
        assert!(fields.unwrap().contains(",stats.efs,"));
        assert_eq!(labels(&body)[2..6], ["Disk", "Disk D:", "Disk E:", "GPU A"]);
        assert_eq!(
            *meter(&body, "Disk D:").unwrap(),
            json!({"label":"Disk D:","percent":31,"detail":"145 / 464 GB","clip":true})
        );
        assert_eq!(meter(&body, "Disk E:").unwrap()["detail"], "0.1 / 223 GB");
        assert!(meter(&body, "Disk").unwrap().get("clip").is_none());

        let (body, fields) = with_options(json!({"extra_disks":false}), &reply).await;
        assert!(!fields.unwrap().contains("efs"));
        assert!(meter(&body, "Disk D:").is_none() && meter(&body, "Disk").is_some());
    }

    #[tokio::test]
    async fn machine_shows_no_extra_disk_row_without_one() {
        for extra in [json!({}), json!({"efs":{}}), json!({"efs":null})] {
            let body = up(INFO, &newest_with(extra)).await;
            let disks = labels(&body);
            let disks = disks.iter().filter(|label| label.starts_with("Disk"));
            assert_eq!(disks.collect::<Vec<_>>(), ["Disk", "Disk I/O"]);
        }
    }

    #[tokio::test]
    async fn machine_shows_six_extra_disks_by_name_and_counts_the_rest() {
        // More than are kept, last names first, one without a size.
        let mut efs: serde_json::Map<String, Value> = (0..40)
            .rev()
            .map(|i| (format!("disk{i:02}"), disk(100.0, f64::from(i))))
            .collect();
        efs.insert("aaa".into(), disk(0.0, 0.0));
        let body = up(INFO, &newest_with(json!({ "efs": efs }))).await;
        assert_eq!(
            labels(&body)[3..9],
            [0, 1, 2, 3, 4, 5].map(|i| format!("Disk disk{i:02}"))
        );
        assert_eq!(body["meters"].as_array().unwrap().len(), 9);
        assert!(row(&body, "34 more disks not shown").is_some(), "{body}");
    }

    #[tokio::test]
    async fn machine_cuts_a_long_disk_name_and_keeps_the_disk() {
        let long = "é".repeat(300);
        let efs = json!({ long.as_str(): disk(10.0, 5.0) });
        let body = up(INFO, &newest_with(json!({ "efs": efs }))).await;
        let label = labels(&body)[3].clone();
        assert!(
            label.starts_with("Disk é") && label.ends_with('…'),
            "{label}"
        );
        assert_eq!(label.chars().count(), 161);
    }
}
