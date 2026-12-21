//! Read-only Docker client over the unix socket. Only GET requests, ever.
//!
//! Cost model: one `GET /containers/json?all=1` at start, then one long-lived
//! `GET /events` connection that sits idle until a container changes state.
//! A change triggers a debounced re-list. A safety re-list runs every 60s.
//! Nothing here polls faster than that, so it is cheap to keep running with no
//! viewers (alerting depends on fresh container state). While someone has a
//! page open, a `GET /_ping` every 15 s (a few bytes) checks that a quiet
//! events connection still has a Docker behind it: a daemon that stops
//! answering is reported within about 20 s instead of at the next re-list.

use bytes::Bytes;
use http_body_util::BodyExt;
use hyper::body::Incoming;
use hyper::Method;
use serde::Deserialize;
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::net::UnixStream;

use crate::http::client::{read_body, request_on_io};
use crate::model::{Container, ContainerStats, NetworkAddr, PortMapping, Snapshot, StatsMap};
use crate::state::AppState;

/// Largest container list we accept (35 containers is ~100 KiB).
const MAX_LIST_BODY: usize = 16 * 1024 * 1024;
/// A single event line longer than this is dropped (they are ~1 KiB).
const MAX_EVENT_LINE: usize = 256 * 1024;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const DEBOUNCE: Duration = Duration::from_millis(300);
const SAFETY_RELIST: Duration = Duration::from_secs(60);
/// With viewers, how often a quiet events connection checks that Docker answers.
const PING_EVERY: Duration = Duration::from_secs(15);
const PING_TIMEOUT: Duration = Duration::from_secs(5);
const BACKOFF_MIN: Duration = Duration::from_secs(1);
const BACKOFF_MAX: Duration = Duration::from_secs(30);
/// How long `die` timestamps are remembered.
const DIE_WINDOW_SECS: u64 = 3600;

/// Container actions that can change what the page shows. Exec and
/// attach events (healthchecks fire `exec_*` constantly) are not in here.
const EVENTS: &[&str] = &[
    "create",
    "start",
    "restart",
    "die",
    "stop",
    "kill",
    "oom",
    "destroy",
    "pause",
    "unpause",
    "rename",
    "health_status",
];

/// `GET /containers/json?all=1`, mapped to our model.
pub async fn list_containers(socket: &str) -> Result<Vec<Container>, String> {
    let body = tokio::time::timeout(REQUEST_TIMEOUT, async {
        let resp = get(socket, "/containers/json?all=1").await?;
        read_body(resp.into_body(), MAX_LIST_BODY).await
    })
    .await
    .map_err(|_| "docker: listing containers timed out".to_string())??;
    parse_containers(&body)
}

/// `GET /_ping`: Docker answers within `limit` (PING_TIMEOUT).
async fn ping(socket: &str, limit: Duration) -> Result<(), String> {
    tokio::time::timeout(limit, async {
        let resp = get(socket, "/_ping").await?;
        read_body(resp.into_body(), 64).await.map(drop)
    })
    .await
    .map_err(|_| "docker: not answering".to_string())?
}

/// Open a GET request on the socket and check the status.
async fn get(socket: &str, path: &str) -> Result<hyper::Response<Incoming>, String> {
    let io = UnixStream::connect(socket)
        .await
        .map_err(|e| format!("cannot connect to {socket}: {e}"))?;
    let resp = request_on_io(io, Method::GET, "docker", path, &[], None).await?;
    let status = resp.status();
    if !status.is_success() {
        let body = read_body(resp.into_body(), 4096).await.unwrap_or_default();
        let msg = serde_json::from_slice::<serde_json::Value>(&body)
            .ok()
            .and_then(|v| v.get("message")?.as_str().map(str::to_string))
            .unwrap_or_else(|| String::from_utf8_lossy(&body).trim().to_string());
        return Err(format!("docker returned {}: {msg}", status.as_u16()));
    }
    Ok(resp)
}

// ---------------------------------------------------------------------------
// Parsing (pure, unit-tested)

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct RawContainer {
    id: String,
    #[serde(default)]
    names: Option<Vec<String>>,
    #[serde(default)]
    image: String,
    #[serde(default)]
    state: String,
    #[serde(default)]
    status: String,
    #[serde(default)]
    created: i64,
    #[serde(default)]
    labels: Option<BTreeMap<String, String>>,
    #[serde(default)]
    ports: Option<Vec<RawPort>>,
    /// Present on API >= 1.52 (`{"Status":"healthy"|"none",..}`).
    #[serde(default)]
    health: Option<RawHealth>,
    #[serde(default)]
    network_settings: Option<RawNetworkSettings>,
}

#[derive(Deserialize)]
struct RawNetworkSettings {
    #[serde(rename = "Networks", default)]
    networks: Option<BTreeMap<String, RawEndpoint>>,
}

#[derive(Deserialize)]
struct RawEndpoint {
    #[serde(rename = "IPAddress", default)]
    ip: Option<String>,
}

#[derive(Deserialize)]
struct RawPort {
    #[serde(rename = "IP", default)]
    ip: String,
    #[serde(rename = "PrivatePort", default)]
    private_port: u16,
    #[serde(rename = "PublicPort", default)]
    public_port: Option<u16>,
    #[serde(rename = "Type", default)]
    kind: String,
}

#[derive(Deserialize)]
struct RawHealth {
    #[serde(rename = "Status", default)]
    status: String,
}

/// Parse the JSON body of `GET /containers/json`.
pub fn parse_containers(body: &[u8]) -> Result<Vec<Container>, String> {
    let raw: Vec<RawContainer> =
        serde_json::from_slice(body).map_err(|e| format!("docker: bad container list: {e}"))?;
    let mut out: Vec<Container> = raw.into_iter().map(convert).collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

fn convert(r: RawContainer) -> Container {
    let name = r
        .names
        .as_ref()
        .and_then(|n| n.first())
        .map(|n| n.trim_start_matches('/').to_string())
        .unwrap_or_else(|| r.id.chars().take(12).collect());
    let labels = r.labels.unwrap_or_default();
    let health = parse_health(&r.status).or_else(|| {
        r.health
            .map(|h| h.status)
            .filter(|s| matches!(s.as_str(), "healthy" | "unhealthy" | "starting"))
    });
    let exit_code = parse_exit_code(&r.status);
    Container {
        project: labels.get("com.docker.compose.project").cloned(),
        service: labels.get("com.docker.compose.service").cloned(),
        ports: convert_ports(r.ports.unwrap_or_default()),
        id: r.id,
        name,
        image: r.image,
        state: r.state,
        status: r.status,
        health,
        exit_code,
        labels,
        created: r.created,
        die_times: Vec::new(),
        networks: r
            .network_settings
            .and_then(|n| n.networks)
            .unwrap_or_default()
            .into_iter()
            .take(16)
            .map(|(name, endpoint)| NetworkAddr {
                name,
                ip: endpoint.ip.unwrap_or_default(),
            })
            .collect(),
    }
}

/// Published ports only, deduplicated, in a stable order. Docker reports a
/// port published on all interfaces twice (`0.0.0.0` and `::`); we keep the
/// IPv4 entry.
fn convert_ports(raw: Vec<RawPort>) -> Vec<PortMapping> {
    let mut ports: Vec<PortMapping> = raw
        .into_iter()
        .filter_map(|p| {
            Some(PortMapping {
                host_port: p.public_port.filter(|&n| n != 0)?,
                host_ip: p.ip,
                container_port: p.private_port,
                proto: if p.kind.is_empty() {
                    "tcp".into()
                } else {
                    p.kind
                },
            })
        })
        .collect();
    let has_v4_any = |ports: &[PortMapping], p: &PortMapping| {
        ports.iter().any(|q| {
            q.host_ip == "0.0.0.0"
                && q.host_port == p.host_port
                && q.container_port == p.container_port
                && q.proto == p.proto
        })
    };
    let dup_v6: Vec<bool> = ports
        .iter()
        .map(|p| p.host_ip == "::" && has_v4_any(&ports, p))
        .collect();
    let mut keep = dup_v6.iter().map(|d| !d);
    ports.retain(|_| keep.next().unwrap_or(true));
    ports.sort_by(|a, b| {
        (a.container_port, a.host_port, &a.proto, &a.host_ip).cmp(&(
            b.container_port,
            b.host_port,
            &b.proto,
            &b.host_ip,
        ))
    });
    ports.dedup();
    ports
}

/// `Up 3 hours (healthy)` → healthy, `(unhealthy)`, `(health: starting)` → starting.
pub fn parse_health(status: &str) -> Option<String> {
    if status.contains("(unhealthy)") {
        Some("unhealthy".into())
    } else if status.contains("(healthy)") {
        Some("healthy".into())
    } else if status.contains("(health: starting)") {
        Some("starting".into())
    } else {
        None
    }
}

/// `Exited (137) 3 hours ago` → 137 (also `Restarting (1) …`).
pub fn parse_exit_code(status: &str) -> Option<i64> {
    let rest = status
        .strip_prefix("Exited (")
        .or_else(|| status.strip_prefix("Restarting ("))?;
    rest.split(')').next()?.trim().parse().ok()
}

/// One relevant event from the `/events` stream.
#[derive(Debug, Clone, PartialEq)]
pub struct Event {
    pub action: String,
    pub name: Option<String>,
    pub time: u64,
    /// `die`: the exit code; `health_status`: healthy / unhealthy / starting.
    pub detail: Option<String>,
}

#[derive(Deserialize)]
struct RawEvent {
    #[serde(rename = "Type", default)]
    kind: String,
    #[serde(rename = "Action", default)]
    action: String,
    #[serde(rename = "Actor", default)]
    actor: Option<RawActor>,
    #[serde(default)]
    time: u64,
}

#[derive(Deserialize)]
struct RawActor {
    #[serde(rename = "Attributes", default)]
    attributes: Option<HashMap<String, String>>,
}

/// Parse one event line; None if it is not a container event we care about.
pub fn parse_event(line: &[u8]) -> Option<Event> {
    let raw: RawEvent = serde_json::from_slice(line).ok()?;
    if raw.kind != "container" {
        return None;
    }
    // `health_status: healthy` → `health_status`.
    let base = raw.action.split(':').next().unwrap_or("").trim();
    if !EVENTS.contains(&base) {
        return None;
    }
    let mut attrs = raw.actor.and_then(|a| a.attributes).unwrap_or_default();
    let name = attrs.remove("name");
    let detail = match base {
        "die" => attrs.remove("exitCode"),
        "health_status" => raw
            .action
            .split_once(':')
            .map(|(_, s)| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        _ => None,
    };
    Some(Event {
        action: base.to_string(),
        name,
        time: raw.time,
        detail,
    })
}

/// Accumulates stream bytes and yields complete newline-terminated lines.
/// Frames can split a JSON object anywhere.
#[derive(Debug, Default)]
pub struct LineBuffer {
    buf: Vec<u8>,
}

impl LineBuffer {
    pub fn push(&mut self, data: &[u8], mut on_line: impl FnMut(&[u8])) {
        self.buf.extend_from_slice(data);
        let mut start = 0;
        while let Some(i) = self.buf[start..].iter().position(|&b| b == b'\n') {
            let line = &self.buf[start..start + i];
            if !line.iter().all(u8::is_ascii_whitespace) {
                on_line(line);
            }
            start += i + 1;
        }
        self.buf.drain(..start);
        if self.buf.len() > MAX_EVENT_LINE {
            self.buf.clear();
        }
        if self.buf.capacity() > 64 * 1024 && self.buf.is_empty() {
            self.buf.shrink_to(4096);
        }
    }
}

/// Recent `die` timestamps per container name.
#[derive(Debug, Default)]
pub struct DieTracker {
    by_name: HashMap<String, Vec<u64>>,
}

impl DieTracker {
    pub fn record(&mut self, name: &str, time: u64) {
        self.by_name.entry(name.to_string()).or_default().push(time);
    }

    pub fn prune(&mut self, now: u64) {
        let cutoff = now.saturating_sub(DIE_WINDOW_SECS);
        self.by_name.retain(|_, v| {
            v.retain(|&t| t >= cutoff);
            !v.is_empty()
        });
    }

    /// Fill `die_times` on each container.
    pub fn apply(&mut self, containers: &mut [Container], now: u64) {
        self.prune(now);
        for c in containers {
            c.die_times = self.by_name.get(&c.name).cloned().unwrap_or_default();
        }
    }
}

// ---------------------------------------------------------------------------
// Background task

/// Background task: keeps `state.containers` fresh. Lists once at start,
/// follows `GET /events` (push, near-zero cost) and re-lists on container
/// events (debounced), plus a slow safety re-list. Reconnects with backoff.
/// Calls `state.publish_containers(..)` with each new snapshot.
pub async fn run(state: Arc<AppState>) {
    let mut w = Watcher {
        state,
        dies: DieTracker::default(),
        last: Vec::new(),
        last_error: None,
    };
    let mut backoff = BACKOFF_MIN;
    loop {
        if !w.state.config.current().docker.enabled {
            if !w.last.is_empty() || w.last_error.is_some() || w.state.snapshot().fetched_at == 0 {
                w.last.clear();
                w.last_error = None;
                w.state.publish_containers(Snapshot {
                    containers: vec![],
                    fetched_at: crate::util::unix_now(),
                    error: None,
                });
            }
            tokio::time::sleep(SAFETY_RELIST).await;
            continue;
        }
        let err = w.session(&mut backoff).await;
        if w.last_error.as_deref() != Some(err.as_str()) {
            crate::warn!("docker unavailable, retrying with backoff", error = err);
        }
        w.publish_error(err);
        tokio::time::sleep(backoff).await;
        backoff = (backoff * 2).min(BACKOFF_MAX);
    }
}

struct Watcher {
    state: Arc<AppState>,
    dies: DieTracker,
    last: Vec<Container>,
    last_error: Option<String>,
}

impl Watcher {
    fn socket(&self) -> String {
        self.state.env.docker_socket.clone()
    }

    /// One connected session. Returns the error that ended it.
    async fn session(&mut self, backoff: &mut Duration) -> String {
        // Subscribe before listing so nothing between the two is missed.
        let path = format!("/events?filters={}", events_filter());
        let resp = match tokio::time::timeout(REQUEST_TIMEOUT, get(&self.socket(), &path)).await {
            Ok(Ok(r)) => r,
            Ok(Err(e)) => return e,
            Err(_) => return "docker: events request timed out".into(),
        };
        if let Err(e) = self.relist().await {
            return e;
        }
        *backoff = BACKOFF_MIN;
        let mut body = resp.into_body();
        let mut lines = LineBuffer::default();
        let mut dirty_since: Option<Instant> = None;
        let mut next_safety = Instant::now() + SAFETY_RELIST;
        let mut next_ping = Instant::now() + PING_EVERY;
        loop {
            let relist_at = match dirty_since {
                Some(t) => (t + DEBOUNCE).min(next_safety),
                None => next_safety,
            };
            let deadline = relist_at.min(next_ping);
            tokio::select! {
                frame = body.frame() => {
                    let data: Bytes = match frame {
                        None => return "docker: events stream closed".into(),
                        Some(Err(e)) => return format!("docker: events stream: {e}"),
                        Some(Ok(f)) => match f.into_data() {
                            Ok(d) => d,
                            Err(_) => continue,
                        },
                    };
                    let mut relevant = false;
                    let dies = &mut self.dies;
                    lines.push(&data, |line| {
                        if let Some(ev) = parse_event(line) {
                            crate::db::record_docker_event(&self.state.db, &ev);
                            if ev.action == "die" {
                                if let Some(n) = &ev.name {
                                    dies.record(n, if ev.time > 0 { ev.time } else { crate::util::unix_now() });
                                }
                            }
                            relevant = true;
                        }
                    });
                    if relevant && dirty_since.is_none() {
                        dirty_since = Some(Instant::now());
                    }
                }
                _ = tokio::time::sleep_until(deadline.into()) => {
                    if !self.state.config.current().docker.enabled {
                        return "docker: disabled in config".into();
                    }
                    let now = Instant::now();
                    // A re-list is an answer too.
                    next_ping = now + PING_EVERY;
                    if now < relist_at {
                        if self.state.viewers() > 0 {
                            if let Err(e) = ping(&self.socket(), PING_TIMEOUT).await {
                                return e;
                            }
                        }
                        continue;
                    }
                    dirty_since = None;
                    next_safety = now + SAFETY_RELIST;
                    if let Err(e) = self.relist().await {
                        return e;
                    }
                }
            }
        }
    }

    async fn relist(&mut self) -> Result<(), String> {
        let mut containers = list_containers(&self.socket()).await?;
        let now = crate::util::unix_now();
        self.dies.apply(&mut containers, now);
        if containers != self.last
            || self.last_error.is_some()
            || self.state.snapshot().fetched_at == 0
        {
            if self.last_error.take().is_some() || self.last.is_empty() {
                crate::info!("docker connected", containers = containers.len());
            }
            self.last = containers.clone();
            self.state.publish_containers(Snapshot {
                containers,
                fetched_at: now,
                error: None,
            });
        }
        Ok(())
    }

    fn publish_error(&mut self, err: String) {
        if self.last_error.as_deref() == Some(err.as_str()) {
            return;
        }
        self.last_error = Some(err.clone());
        let fetched_at = self.state.snapshot().fetched_at;
        self.state.publish_containers(Snapshot {
            containers: self.last.clone(),
            fetched_at,
            error: Some(err),
        });
    }
}

/// URL-encoded `{"type":["container"],"event":[...]}`. The server-side event
/// filter keeps healthcheck `exec_*` noise off the connection entirely.
fn events_filter() -> String {
    let json = serde_json::json!({ "type": ["container"], "event": EVENTS }).to_string();
    let mut out = String::with_capacity(json.len() * 3);
    for b in json.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

// ---------------------------------------------------------------------------
// cgroup v2 stats

/// Per-container CPU% and memory from cgroup v2 files under `RH_HOST_SYS`
/// (`fs/cgroup/system.slice/docker-<id>.scope/`). Keeps previous CPU counters
/// to compute rates. Only called while someone is viewing.
#[derive(Debug, Default)]
pub struct StatsSampler {
    root: PathBuf,
    /// id → (usage_usec, when read).
    prev: HashMap<String, (u64, Instant)>,
}

impl StatsSampler {
    pub fn new(host_sys: &str) -> Self {
        Self {
            root: Path::new(host_sys).join("fs/cgroup"),
            prev: HashMap::new(),
        }
    }

    /// Sample every running container. A container's first sample only
    /// primes the CPU counter and is left out of the result (no fake 0%).
    pub fn sample(&mut self, containers: &[Container]) -> StatsMap {
        self.sample_at(containers, Instant::now())
    }

    fn sample_at(&mut self, containers: &[Container], now: Instant) -> StatsMap {
        let root = self.root.clone();
        self.sample_with(containers, now, |c| {
            let dir = cgroup_dir_in(&root, &c.id)?;
            Some((read_cpu_usage(&dir)?, read_memory(&dir)))
        })
    }

    /// Like [`StatsSampler::sample`], from readings the caller has already
    /// taken (`id -> (usage_usec, memory as docker stats shows it)`), so the
    /// history tick reads each container's cgroup files once for both of
    /// its samplers. A container missing from `readings` is skipped.
    pub fn sample_from(
        &mut self,
        containers: &[Container],
        readings: &HashMap<String, (u64, Option<u64>)>,
    ) -> StatsMap {
        self.sample_with(containers, Instant::now(), |c| readings.get(&c.id).copied())
    }

    fn sample_with(
        &mut self,
        containers: &[Container],
        now: Instant,
        mut read: impl FnMut(&Container) -> Option<(u64, Option<u64>)>,
    ) -> StatsMap {
        let mut out = StatsMap::new();
        let mut seen: HashMap<String, (u64, Instant)> = HashMap::new();
        for c in containers.iter().filter(|c| c.is_running()) {
            let Some((usage, mem)) = read(c) else {
                continue;
            };
            let entry = match self.prev.get(&c.id) {
                Some(&(prev_usage, prev_t)) if usage >= prev_usage => {
                    let wall = now.saturating_duration_since(prev_t).as_micros() as f64;
                    if wall < 100_000.0 {
                        // Sampled too soon after the previous read: keep the
                        // older baseline for a meaningful rate next time.
                        seen.insert(c.id.clone(), (prev_usage, prev_t));
                        continue;
                    }
                    Some(ContainerStats {
                        cpu_percent: (usage - prev_usage) as f64 / wall * 100.0,
                        mem_bytes: mem.unwrap_or(0),
                    })
                }
                _ => None,
            };
            seen.insert(c.id.clone(), (usage, now));
            if let Some(s) = entry {
                out.insert(c.id.clone(), s);
            }
        }
        self.prev = seen;
        out
    }

    #[cfg(test)]
    fn cgroup_dir(&self, id: &str) -> Option<PathBuf> {
        cgroup_dir_in(&self.root, id)
    }
}

/// A container's cgroup v2 directory under `root` (`<host_sys>/fs/cgroup`):
/// the systemd driver layout, then the cgroupfs one.
fn cgroup_dir_in(root: &Path, id: &str) -> Option<PathBuf> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let systemd = root.join("system.slice").join(format!("docker-{id}.scope"));
    if systemd.is_dir() {
        return Some(systemd);
    }
    let cgroupfs = root.join("docker").join(id);
    cgroupfs.is_dir().then_some(cgroupfs)
}

fn read_cpu_usage(dir: &Path) -> Option<u64> {
    let text = std::fs::read_to_string(dir.join("cpu.stat")).ok()?;
    stat_value(&text, "usage_usec")
}

/// `memory.current` minus `inactive_file`, which is what `docker stats` shows.
fn read_memory(dir: &Path) -> Option<u64> {
    let current: u64 = std::fs::read_to_string(dir.join("memory.current"))
        .ok()?
        .trim()
        .parse()
        .ok()?;
    let inactive = std::fs::read_to_string(dir.join("memory.stat"))
        .ok()
        .and_then(|t| stat_value(&t, "inactive_file"))
        .unwrap_or(0);
    Some(current.saturating_sub(inactive))
}

/// Value of `key` in a flat-keyed cgroup file (`key value` per line).
fn stat_value(text: &str, key: &str) -> Option<u64> {
    text.lines().find_map(|l| {
        let (k, v) = l.split_once(' ')?;
        (k == key).then(|| v.trim().parse().ok())?
    })
}

// ---------------------------------------------------------------------------
// Container detail: inspect, top, image digests (GET only)
//
// A tiny blocking HTTP/1.0 client over the socket: the detail page renders
// on the blocking pool and the sampler refreshes a PID only when a container
// changed, so an async round trip buys nothing. HTTP/1.0 makes Docker answer
// without chunking and close the connection; chunked bodies are decoded
// anyway, in case a proxy sits in front of the socket.

/// Largest inspect / top body accepted.
const MAX_DETAIL_BODY: usize = 4 * 1024 * 1024;
const DETAIL_TIMEOUT: Duration = Duration::from_secs(3);

/// `GET path` on the Docker socket, blocking. Only ever a GET.
pub fn get_blocking(socket: &str, path: &str) -> Result<Vec<u8>, String> {
    get_blocking_with(socket, path, DETAIL_TIMEOUT, MAX_DETAIL_BODY).map_err(|e| e.to_string())
}

/// How `GetError::TimedOut` reads.
pub const TIMED_OUT: &str = "docker: timed out";

/// Why a blocking GET failed. `Display` is the message callers log.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GetError {
    /// Nothing accepted the connection, or it broke mid-answer: Docker is
    /// not there (or went away).
    Unreachable(String),
    /// Docker did not answer within the socket timeout.
    TimedOut,
    /// Docker answered, but not with a body Hobnail can use: a non-2xx
    /// status, a body over the limit, a broken response or bad JSON.
    Unreadable(String),
    /// The socket refused this path (`401`/`403`): a socket proxy's access
    /// list, which asking again does not change.
    Forbidden(String),
}

impl std::fmt::Display for GetError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unreachable(m) | Self::Unreadable(m) | Self::Forbidden(m) => f.write_str(m),
            Self::TimedOut => f.write_str(TIMED_OUT),
        }
    }
}

/// `get_blocking` with its own deadline and body limit (`/system/df` walks
/// every layer and volume, and is slow on a big host). `timeout` bounds the
/// whole exchange, not each read: an answer that trickles in still ends by
/// then, so the blocking thread is free again (the runtime has two). A
/// response over `max_body` (plus room for the head) is refused, never cut
/// short.
fn get_blocking_with(
    socket: &str,
    path: &str,
    timeout: Duration,
    max_body: usize,
) -> Result<Vec<u8>, GetError> {
    use std::io::{ErrorKind, Read, Write};
    if !path.starts_with('/') || path.bytes().any(|b| b <= b' ' || b == 0x7f) {
        return Err(GetError::Unreadable("bad request path".into()));
    }
    let io = |e: std::io::Error| match e.kind() {
        ErrorKind::WouldBlock | ErrorKind::TimedOut => GetError::TimedOut,
        _ => GetError::Unreachable(format!("docker: {e}")),
    };
    let deadline = Instant::now() + timeout;
    // What is left of `timeout`; none left is a timeout.
    let left = || {
        deadline
            .checked_duration_since(Instant::now())
            .filter(|d| !d.is_zero())
            .ok_or(GetError::TimedOut)
    };
    let mut s = std::os::unix::net::UnixStream::connect(socket)
        .map_err(|e| GetError::Unreachable(format!("cannot connect to {socket}: {e}")))?;
    let _ = s.set_write_timeout(Some(left()?));
    s.write_all(format!("GET {path} HTTP/1.0\r\nHost: docker\r\n\r\n").as_bytes())
        .map_err(io)?;
    let limit = max_body as u64 + 64 * 1024;
    let mut buf = Vec::new();
    let mut chunk = vec![0u8; 64 * 1024];
    loop {
        let _ = s.set_read_timeout(Some(left()?));
        match s.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => buf.extend_from_slice(&chunk[..n]),
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(e) => return Err(io(e)),
        }
        if buf.len() as u64 > limit {
            return Err(GetError::Unreadable(format!(
                "docker: response over {max_body} bytes"
            )));
        }
    }
    let (status, body) = split_response(&buf).map_err(GetError::Unreadable)?;
    if !(200..300).contains(&status) {
        let msg = serde_json::from_slice::<serde_json::Value>(&body)
            .ok()
            .and_then(|v| v.get("message")?.as_str().map(str::to_string))
            .unwrap_or_else(|| String::from_utf8_lossy(&body).trim().to_string());
        let msg = format!("docker returned {status}: {msg}");
        return Err(if matches!(status, 401 | 403) {
            GetError::Forbidden(msg)
        } else {
            GetError::Unreadable(msg)
        });
    }
    Ok(body)
}

/// Status code and (de-chunked) body of a raw HTTP/1.x response.
fn split_response(buf: &[u8]) -> Result<(u16, Vec<u8>), String> {
    let end = buf
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or("docker: truncated response")?;
    let head = String::from_utf8_lossy(&buf[..end]);
    let mut lines = head.split("\r\n");
    let status: u16 = lines
        .next()
        .and_then(|l| l.split(' ').nth(1))
        .and_then(|s| s.parse().ok())
        .ok_or("docker: bad status line")?;
    let chunked = lines.any(|l| {
        let l = l.to_ascii_lowercase();
        l.starts_with("transfer-encoding:") && l.contains("chunked")
    });
    let body = &buf[end + 4..];
    if !chunked {
        return Ok((status, body.to_vec()));
    }
    let mut out = Vec::new();
    let mut rest = body;
    loop {
        let nl = rest
            .windows(2)
            .position(|w| w == b"\r\n")
            .ok_or("docker: bad chunk")?;
        let size_txt = String::from_utf8_lossy(&rest[..nl]);
        let size = usize::from_str_radix(size_txt.split(';').next().unwrap_or("").trim(), 16)
            .map_err(|_| "docker: bad chunk size")?;
        rest = &rest[nl + 2..];
        if size == 0 {
            break;
        }
        if rest.len() < size {
            return Err("docker: truncated chunk".into());
        }
        out.extend_from_slice(&rest[..size]);
        rest = rest.get(size + 2..).unwrap_or(&[]);
    }
    Ok((status, out))
}

/// The parts of `GET /containers/{id}/json` the detail page shows.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct Inspect {
    pub id: String,
    pub name: String,
    pub created: String,
    /// Image id (`sha256:…`).
    pub image: String,
    pub restart_count: u64,
    pub config: InspectConfig,
    pub state: InspectState,
    pub host_config: InspectHost,
    pub network_settings: InspectNet,
    pub mounts: Vec<InspectMount>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct InspectConfig {
    pub image: String,
    pub cmd: Option<Vec<String>>,
    pub entrypoint: Option<Vec<String>>,
    pub working_dir: String,
    pub user: String,
    /// `KEY=value`. Values are secrets: never render them into a page.
    pub env: Option<Vec<String>>,
    pub healthcheck: Option<HealthConfig>,
}

impl InspectConfig {
    /// Environment keys only, in order.
    pub fn env_keys(&self) -> Vec<&str> {
        self.env
            .iter()
            .flatten()
            .map(|e| e.split_once('=').map_or(e.as_str(), |(k, _)| k))
            .collect()
    }

    /// `(key, value)` pairs. Only for a signed-in viewer.
    pub fn env_pairs(&self) -> Vec<(&str, &str)> {
        self.env
            .iter()
            .flatten()
            .map(|e| e.split_once('=').unwrap_or((e.as_str(), "")))
            .collect()
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct HealthConfig {
    pub test: Option<Vec<String>>,
    /// Nanoseconds (0 = Docker's default).
    pub interval: i64,
    pub timeout: i64,
    pub start_period: i64,
    pub retries: i64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct InspectState {
    pub status: String,
    pub running: bool,
    pub restarting: bool,
    #[serde(rename = "OOMKilled")]
    pub oom_killed: bool,
    pub dead: bool,
    pub pid: i64,
    pub exit_code: i64,
    pub error: String,
    pub started_at: String,
    pub finished_at: String,
    pub health: Option<InspectHealth>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct InspectHealth {
    pub status: String,
    pub failing_streak: u64,
    pub log: Option<Vec<HealthLog>>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct HealthLog {
    pub start: String,
    pub end: String,
    pub exit_code: i64,
    pub output: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct InspectHost {
    pub network_mode: String,
    pub restart_policy: Option<RestartPolicy>,
    /// Bytes; 0 = unlimited.
    pub memory: i64,
    pub memory_reservation: i64,
    pub memory_swap: i64,
    pub nano_cpus: i64,
    pub cpu_shares: i64,
    pub cpu_quota: i64,
    pub cpu_period: i64,
    pub cpuset_cpus: String,
    pub pids_limit: Option<i64>,
    pub privileged: bool,
    pub readonly_rootfs: bool,
    pub cap_add: Option<Vec<String>>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct RestartPolicy {
    pub name: String,
    pub maximum_retry_count: i64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct InspectNet {
    pub networks: Option<BTreeMap<String, InspectEndpoint>>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct InspectEndpoint {
    #[serde(rename = "IPAddress")]
    pub ip_address: String,
    #[serde(rename = "GlobalIPv6Address")]
    pub ipv6_address: String,
    pub gateway: String,
    pub mac_address: String,
    pub aliases: Option<Vec<String>>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct InspectMount {
    #[serde(rename = "Type")]
    pub kind: String,
    pub name: String,
    pub source: String,
    pub destination: String,
    pub mode: String,
    #[serde(rename = "RW")]
    pub rw: bool,
}

pub fn parse_inspect(body: &[u8]) -> Result<Inspect, String> {
    serde_json::from_slice(body).map_err(|e| format!("docker: bad inspect: {e}"))
}

fn valid_ref(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 256
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':'))
}

/// `GET /containers/{id}/json`.
pub fn inspect_blocking(socket: &str, id: &str) -> Result<Inspect, String> {
    if !valid_ref(id) {
        return Err("bad container id".into());
    }
    parse_inspect(&get_blocking(socket, &format!("/containers/{id}/json"))?)
}

/// `RepoDigests` of an image (`GET /images/{id}/json`).
pub fn image_digests_blocking(socket: &str, image_id: &str) -> Result<Vec<String>, String> {
    if !valid_ref(image_id) {
        return Err("bad image id".into());
    }
    let body = get_blocking(socket, &format!("/images/{image_id}/json"))?;
    let v: serde_json::Value =
        serde_json::from_slice(&body).map_err(|e| format!("docker: bad image: {e}"))?;
    Ok(v.get("RepoDigests")
        .and_then(|d| d.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default())
}

/// `GET /containers/{id}/top`: column titles and rows.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct Top {
    pub titles: Vec<String>,
    pub processes: Vec<Vec<String>>,
}

pub fn parse_top(body: &[u8]) -> Result<Top, String> {
    let t: Top =
        serde_json::from_slice(body).map_err(|e| format!("docker: bad process list: {e}"))?;
    Ok(t)
}

/// Columns asked for first; Docker runs `ps` on the host with them. When the
/// host `ps` refuses (busybox), the default columns are used instead.
pub const TOP_ARGS: &str = "-eo pid,user,%cpu,%mem,rss,etime,args";

pub fn top_blocking(socket: &str, id: &str) -> Result<Top, String> {
    if !valid_ref(id) {
        return Err("bad container id".into());
    }
    let q = TOP_ARGS
        .bytes()
        .map(|b| match b {
            b' ' => "%20".to_string(),
            b'%' => "%25".to_string(),
            b',' => "%2C".to_string(),
            b => (b as char).to_string(),
        })
        .collect::<String>();
    match get_blocking(socket, &format!("/containers/{id}/top?ps_args={q}")) {
        Ok(b) => parse_top(&b),
        Err(_) => parse_top(&get_blocking(socket, &format!("/containers/{id}/top"))?),
    }
}

// ---------------------------------------------------------------------------
// Disk use: `GET /system/df`, as Docker reports it: the daemon's own totals
// when it sends them (API 1.52+, Docker 29), else summed the way `docker
// system df` sums the lists. Read only: Hobnail shows what could be reclaimed
// and the commands that would do it, and never runs them.

/// `/system/df` sizes every layer, container and volume: 5 s on a quiet
/// dev host with ~60 images and 1,000 build-cache records, 26 s on the same
/// host under heavy load, ~100 s for 140 GB of images with the containerd
/// store. It runs in the background (nobody waits on it), so the limit only
/// bounds a Docker that never answers.
pub const DF_TIMEOUT: Duration = Duration::from_secs(300);
/// Largest `/system/df` body accepted (a build cache can list thousands of records).
const MAX_DF_BODY: usize = 16 * 1024 * 1024;
/// How many unused images the summary names.
pub const UNUSED_IMAGES_SHOWN: usize = 10;

/// The parts of `GET /system/df` the summary needs. Docker writes `-1` for a
/// size or count it did not compute, and `null` for an empty list. API 1.52+
/// (Docker 29) adds the `*Usage` objects: the daemon's own totals, which
/// differ from the classic arithmetic with the containerd image store, and
/// the same lists again as `Items` (the top-level lists may go away).
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct DiskUsage {
    pub layers_size: i64,
    pub images: Option<Vec<DfImage>>,
    pub containers: Option<Vec<DfContainer>>,
    pub volumes: Option<Vec<DfVolume>>,
    pub build_cache: Option<Vec<DfBuildCache>>,
    pub image_usage: Option<DfUsage<DfImage>>,
    pub container_usage: Option<DfUsage<DfContainer>>,
    pub volume_usage: Option<DfUsage<DfVolume>>,
    pub build_cache_usage: Option<DfUsage<DfBuildCache>>,
}

/// One kind's totals as the daemon computed them (`ImageUsage` and the
/// others, API 1.52+). `-1`: not computed.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct DfUsage<T> {
    pub total_count: i64,
    pub active_count: i64,
    pub total_size: i64,
    pub reclaimable: i64,
    pub items: Option<Vec<T>>,
}

impl<T> Default for DfUsage<T> {
    fn default() -> Self {
        Self {
            total_count: -1,
            active_count: -1,
            total_size: -1,
            reclaimable: -1,
            items: None,
        }
    }
}

impl<T> DfUsage<T> {
    /// The daemon's figures in place of the ones summed from the list. A
    /// figure it did not compute keeps the summed one and marks the kind
    /// `unknown`.
    fn apply(&self, category: &mut DiskCategory) {
        let known = |n: i64| u64::try_from(n).ok();
        let mut unknown = false;
        for (n, slot) in [
            (self.total_size, &mut category.size),
            (self.reclaimable, &mut category.reclaimable),
        ] {
            match known(n) {
                Some(n) => *slot = n,
                None => unknown = true,
            }
        }
        for (n, slot) in [
            (self.total_count, &mut category.count),
            (self.active_count, &mut category.active),
        ] {
            match known(n).and_then(|n| u32::try_from(n).ok()) {
                Some(n) => *slot = n,
                None => unknown = true,
            }
        }
        category.unknown |= unknown;
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct DfImage {
    pub id: String,
    pub repo_tags: Option<Vec<String>>,
    pub created: i64,
    pub size: i64,
    pub shared_size: i64,
    /// Containers using the image (`-1`: not counted).
    pub containers: i64,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct DfContainer {
    pub size_rw: i64,
    pub state: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct DfVolume {
    pub usage_data: Option<DfVolumeUsage>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct DfVolumeUsage {
    pub size: i64,
    pub ref_count: i64,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "PascalCase", default)]
pub struct DfBuildCache {
    pub size: i64,
    pub in_use: bool,
    pub shared: bool,
}

/// One row of `docker system df`.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct DiskCategory {
    pub count: u32,
    /// In use: an image with a container, a running container, a volume
    /// something mounts, a build cache record in use.
    pub active: u32,
    pub size: u64,
    pub reclaimable: u64,
    /// Docker did not size some of these (`-1`): the figures leave them out.
    pub unknown: bool,
}

/// An image no container uses: `docker image prune -a` would remove it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct UnusedImage {
    /// Its first tag, or `<none>` and the short id when it has none.
    pub tag: String,
    /// The space only this image holds (shared layers stay for the others).
    pub size: u64,
    /// Unix seconds.
    pub created: i64,
}

/// What `docker system df` reports, and the largest unused images.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct DiskSummary {
    pub images: DiskCategory,
    pub containers: DiskCategory,
    pub volumes: DiskCategory,
    pub build_cache: DiskCategory,
    /// The four reclaimable figures added up.
    pub reclaimable: u64,
    /// Largest first, at most `UNUSED_IMAGES_SHOWN`.
    pub unused_images: Vec<UnusedImage>,
    pub unused_image_count: u32,
}

pub fn parse_df(body: &[u8]) -> Result<DiskUsage, String> {
    serde_json::from_slice(body).map_err(|e| format!("docker: bad disk usage: {e}"))
}

/// `GET /system/df`, with `DF_TIMEOUT`. A body over `MAX_DF_BODY`, a
/// non-2xx status or JSON that does not parse is `Unreadable`: Docker is
/// up, its answer is not usable.
pub fn system_df_blocking(socket: &str) -> Result<DiskUsage, GetError> {
    let body = get_blocking_with(socket, "/system/df", DF_TIMEOUT, MAX_DF_BODY)?;
    parse_df(&body).map_err(GetError::Unreadable)
}

/// The lists from the top level, else from the `*Usage` objects' `Items`.
fn items<'a, T>(list: &'a Option<Vec<T>>, usage: &'a Option<DfUsage<T>>) -> &'a [T] {
    list.as_deref()
        .or_else(|| usage.as_ref()?.items.as_deref())
        .unwrap_or_default()
}

/// Docker's disk use, kind by kind, as Docker reports it. When the daemon
/// sends its own totals (`ImageUsage` and the others, API 1.52+), those are
/// the figures: with the containerd image store (Docker 29's default) the
/// classic arithmetic below overstates reclaimable images several times.
/// Otherwise `docker system df`'s arithmetic (docker/cli
/// `formatter/disk_usage.go`): images are the layer total less what images in
/// use hold alone, so shared layers count once; containers' writable layers
/// are reclaimable unless the container runs; volumes nothing mounts; build
/// cache not in use and not shared. A `-1` is left out and marks its category
/// `unknown`. The unused images are always listed from the images.
pub fn reclaimable(df: &DiskUsage) -> DiskSummary {
    let mut out = classic(df);
    if let Some(usage) = &df.image_usage {
        usage.apply(&mut out.images);
    }
    if let Some(usage) = &df.container_usage {
        usage.apply(&mut out.containers);
    }
    if let Some(usage) = &df.volume_usage {
        usage.apply(&mut out.volumes);
    }
    if let Some(usage) = &df.build_cache_usage {
        usage.apply(&mut out.build_cache);
    }
    out.reclaimable = out.images.reclaimable
        + out.containers.reclaimable
        + out.volumes.reclaimable
        + out.build_cache.reclaimable;
    out
}

/// The classic arithmetic over the lists (see `reclaimable`).
fn classic(df: &DiskUsage) -> DiskSummary {
    let known = |n: i64| u64::try_from(n).ok();
    let mut out = DiskSummary::default();

    let images = items(&df.images, &df.image_usage);
    let mut used = 0u64;
    let mut unused = Vec::new();
    for image in images {
        let category = &mut out.images;
        category.count += 1;
        if image.size < 0 || image.containers < 0 {
            category.unknown = true;
        }
        if image.containers != 0 {
            category.active += 1;
            match (known(image.size), known(image.shared_size)) {
                (Some(size), Some(shared)) => used += size.saturating_sub(shared),
                _ => category.unknown = true,
            }
        } else if let Some(size) = known(image.size) {
            // An unknown SharedSize: the whole image (an upper bound).
            let unique = size.saturating_sub(known(image.shared_size).unwrap_or(0));
            unused.push(UnusedImage {
                tag: image_tag(image),
                size: unique,
                created: image.created,
            });
        }
    }
    out.images.size = known(df.layers_size).unwrap_or_else(|| {
        out.images.unknown = true;
        0
    });
    out.images.reclaimable = out.images.size.saturating_sub(used);
    out.unused_image_count = unused.len() as u32;
    unused.sort_by(|a, b| b.size.cmp(&a.size).then_with(|| a.tag.cmp(&b.tag)));
    unused.truncate(UNUSED_IMAGES_SHOWN);
    out.unused_images = unused;

    for c in items(&df.containers, &df.container_usage) {
        let category = &mut out.containers;
        category.count += 1;
        let active = matches!(c.state.as_str(), "running" | "paused" | "restarting");
        category.active += u32::from(active);
        let Some(size) = known(c.size_rw) else {
            category.unknown = true;
            continue;
        };
        category.size += size;
        if !active {
            category.reclaimable += size;
        }
    }

    for v in items(&df.volumes, &df.volume_usage) {
        let category = &mut out.volumes;
        category.count += 1;
        let Some(usage) = &v.usage_data else {
            category.unknown = true;
            continue;
        };
        category.active += u32::from(usage.ref_count > 0);
        let Some(size) = known(usage.size) else {
            category.unknown = true;
            continue;
        };
        category.size += size;
        match usage.ref_count {
            0 => category.reclaimable += size,
            n if n < 0 => category.unknown = true,
            _ => {}
        }
    }

    for record in items(&df.build_cache, &df.build_cache_usage) {
        let category = &mut out.build_cache;
        category.count += 1;
        category.active += u32::from(record.in_use);
        let Some(size) = known(record.size) else {
            category.unknown = true;
            continue;
        };
        if !record.shared {
            category.size += size;
            if !record.in_use {
                category.reclaimable += size;
            }
        }
    }
    out
}

/// An image's first real tag; `<none>` and its short id when it has none.
fn image_tag(image: &DfImage) -> String {
    image
        .repo_tags
        .as_deref()
        .unwrap_or_default()
        .iter()
        .find(|t| !t.is_empty() && t.as_str() != "<none>:<none>")
        .cloned()
        .unwrap_or_else(|| {
            let id = image.id.strip_prefix("sha256:").unwrap_or(&image.id);
            format!("<none> {}", id.chars().take(12).collect::<String>())
        })
}

/// RFC 3339 (as Docker writes it) to unix seconds. `None` for Docker's
/// zero time (`0001-01-01T00:00:00Z`) and anything unparsable.
pub fn parse_rfc3339(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() < 20 || b[4] != b'-' || b[7] != b'-' || b[10] != b'T' {
        return None;
    }
    let n = |r: std::ops::Range<usize>| -> Option<i64> { s.get(r)?.parse().ok() };
    let (y, mo, d) = (n(0..4)?, n(5..7)?, n(8..10)?);
    let (h, mi, se) = (n(11..13)?, n(14..16)?, n(17..19)?);
    if y < 1971 || !(1..=12).contains(&mo) || !(1..=31).contains(&d) {
        return None;
    }
    // Skip fractional seconds, then the zone.
    let mut i = 19;
    if b.get(i) == Some(&b'.') {
        i += 1;
        while b.get(i).is_some_and(|c| c.is_ascii_digit()) {
            i += 1;
        }
    }
    let off = match b.get(i)? {
        b'Z' | b'z' => 0,
        c @ (b'+' | b'-') => {
            let oh: i64 = s.get(i + 1..i + 3)?.parse().ok()?;
            let om: i64 = s.get(i + 4..i + 6)?.parse().ok()?;
            let v = oh * 3600 + om * 60;
            if *c == b'+' {
                v
            } else {
                -v
            }
        }
        _ => return None,
    };
    // Days from civil (Howard Hinnant's algorithm).
    let y2 = if mo <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let mp = (mo + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(days * 86_400 + h * 3600 + mi * 60 + se - off)
}

/// The cgroup v2 directory of a container under `host_sys` (systemd or
/// cgroupfs driver layout), if it exists.
pub fn container_cgroup_dir(host_sys: &str, id: &str) -> Option<PathBuf> {
    cgroup_dir_in(&Path::new(host_sys).join("fs/cgroup"), id)
}

/// What tells Hobnail's own container apart from the others, read once at
/// start: the container ids its mounts name (the engine bind-mounts
/// `/etc/hostname`, `/etc/hosts` and `/etc/resolv.conf` from its directory
/// for this container) or its cgroup names, then the host name (Docker's
/// default host name is the short id; a container can also be named like
/// it). Empty outside a container, where it matches nothing.
#[derive(Debug, Clone, Default)]
pub struct OwnContainer {
    ids: Vec<String>,
    hostname: String,
}

/// Docker's short container id, and how much of an id two must share.
const SHORT_ID: usize = 12;

impl OwnContainer {
    pub fn detect() -> Self {
        let read = |path: &str| std::fs::read_to_string(path).unwrap_or_default();
        let hostname = std::fs::read_to_string("/etc/hostname")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| std::env::var("HOSTNAME").ok())
            .unwrap_or_default();
        Self::from_sources(
            &read("/proc/self/mountinfo"),
            &read("/proc/self/cgroup"),
            &hostname,
        )
    }

    pub fn from_sources(mountinfo: &str, cgroup: &str, hostname: &str) -> Self {
        let full_id = |s: &str| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit());
        let mut ids: Vec<String> = Vec::new();
        let mut add = |id: &str| {
            if full_id(id) && !ids.iter().any(|known| known == id) {
                ids.push(id.to_ascii_lowercase());
            }
        };
        // `.../docker/containers/<id>/hostname`, `.../overlay-containers/<id>/...`.
        for line in mountinfo.lines() {
            let mut fields = line.split_ascii_whitespace();
            let Some(path) = fields.nth(3) else {
                continue;
            };
            // Only Docker's per-container identity mounts identify us;
            // arbitrary bind mounts may name a different container.
            if !matches!(
                fields.next(),
                Some("/etc/hostname" | "/etc/hosts" | "/etc/resolv.conf")
            ) {
                continue;
            }
            let parts: Vec<&str> = path.split('/').collect();
            for pair in parts.windows(2) {
                if matches!(pair[0], "containers" | "overlay-containers") {
                    add(pair[1]);
                }
            }
        }
        // cgroup v1 or a host cgroup namespace: `/docker/<id>`,
        // `/system.slice/docker-<id>.scope`, `libpod-<id>.scope`.
        for line in cgroup.lines() {
            for part in line.rsplit(':').next().unwrap_or("").split('/') {
                let part = part.strip_suffix(".scope").unwrap_or(part);
                add(part
                    .strip_prefix("docker-")
                    .or_else(|| part.strip_prefix("libpod-"))
                    .unwrap_or(part));
            }
        }
        Self {
            ids,
            hostname: hostname.trim().to_string(),
        }
    }

    /// Hobnail's own container in `containers`, if it is there.
    pub fn find<'a>(&self, containers: &'a [Container]) -> Option<&'a Container> {
        self.ids
            .iter()
            .find_map(|id| {
                containers.iter().find(|c| {
                    c.id.eq_ignore_ascii_case(id)
                        || (c.id.len() == SHORT_ID && id.starts_with(&c.id.to_ascii_lowercase()))
                })
            })
            .or_else(|| {
                let name = self.hostname.as_str();
                containers.iter().find(|c| {
                    !name.is_empty()
                        && ((name.len() >= SHORT_ID && c.id.starts_with(name)) || c.name == name)
                })
            })
    }

    /// Whether `container` is Hobnail's own, among `containers`.
    pub fn is(&self, containers: &[Container], container: &Container) -> bool {
        self.find(containers)
            .is_some_and(|own| own.id == container.id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Trimmed but otherwise verbatim output of Docker 29.5 on the dev host,
    /// plus a stopped container and an unhealthy one.
    const SAMPLE: &str = r#"[
 {"Id":"1dcb32aee455d50d91c4ddd92278db4eb058654511ae22478f8f957893bcafbd","Names":["/example-portal-mailpit-1"],
  "Image":"axllent/mailpit:v1.31.6","ImageID":"sha256:aa","Command":"/mailpit","Created":1794189099,
  "Ports":[{"IP":"","PrivatePort":1110,"Type":"tcp"},{"IP":"100.64.0.10","PrivatePort":8025,"PublicPort":8125,"Type":"tcp"},
           {"IP":"127.0.0.1","PrivatePort":8025,"PublicPort":8125,"Type":"tcp"},{"IP":"","PrivatePort":1025,"Type":"tcp"}],
  "Labels":{"com.docker.compose.project":"example-portal","com.docker.compose.service":"mailpit","com.docker.compose.oneoff":"False"},
  "State":"running","Status":"Up 5 days (healthy)","HostConfig":{"NetworkMode":"example-portal_default"},
  "Health":{"Status":"healthy","FailingStreak":0},"NetworkSettings":{"Networks":{}},"Mounts":[]},
 {"Id":"00fc7aedfce035c9220da998238c1383336dc37e89b691869432c0dc9a9fccdd","Names":["/homepage"],
  "Image":"ghcr.io/gethomepage/homepage:latest","Created":1793056864,
  "Ports":[{"IP":"0.0.0.0","PrivatePort":3000,"PublicPort":3000,"Type":"tcp"},{"IP":"::","PrivatePort":3000,"PublicPort":3000,"Type":"tcp"}],
  "Labels":{},"State":"running","Status":"Up 5 days (healthy)"},
 {"Id":"85577b59c2ab78e151cf9c7cbc25e01ef517e37357baf35a4cc163ee01efcb0a","Names":["/webshop-dev-odoo20-1"],
  "Image":"odoo:20.0","Created":1793881335,
  "Ports":[{"IP":"","PrivatePort":8072,"Type":"tcp"},{"IP":"100.64.0.10","PrivatePort":8069,"PublicPort":8070,"Type":"tcp"},
           {"IP":"127.0.0.1","PrivatePort":8069,"PublicPort":8070,"Type":"tcp"}],
  "Labels":{"com.docker.compose.project":"webshop-dev","com.docker.compose.service":"odoo20"},
  "State":"running","Status":"Up 9 days","Health":{"Status":"none","FailingStreak":0}},
 {"Id":"aaaa","Names":["/old-job"],"Image":"busybox","Created":1700000000,"Ports":[],"Labels":null,
  "State":"exited","Status":"Exited (137) 3 hours ago"},
 {"Id":"bbbb","Names":["/flaky"],"Image":"nginx","Created":1700000001,"Ports":null,
  "Labels":{"hobnail.name":"Flaky"},"State":"running","Status":"Up 2 minutes (unhealthy)"},
 {"Id":"cccc","Names":["/booting"],"Image":"nginx","Created":1700000002,
  "State":"running","Status":"Up 3 seconds (health: starting)"}
]"#;

    fn by_name<'a>(cs: &'a [Container], n: &str) -> &'a Container {
        cs.iter().find(|c| c.name == n).unwrap()
    }

    #[test]
    fn parses_container_list() {
        let cs = parse_containers(SAMPLE.as_bytes()).unwrap();
        assert_eq!(cs.len(), 6);
        let m = by_name(&cs, "example-portal-mailpit-1");
        assert_eq!(m.project.as_deref(), Some("example-portal"));
        assert_eq!(m.service.as_deref(), Some("mailpit"));
        assert_eq!(m.health.as_deref(), Some("healthy"));
        assert_eq!(m.exit_code, None);
        assert!(m.is_running());
        assert_eq!(m.created, 1794189099);
        assert_eq!(m.image, "axllent/mailpit:v1.31.6");
        // Unpublished ports skipped; two bindings of 8025 kept, sorted.
        assert_eq!(
            m.ports,
            vec![
                PortMapping {
                    host_ip: "100.64.0.10".into(),
                    host_port: 8125,
                    container_port: 8025,
                    proto: "tcp".into()
                },
                PortMapping {
                    host_ip: "127.0.0.1".into(),
                    host_port: 8125,
                    container_port: 8025,
                    proto: "tcp".into()
                },
            ]
        );
        assert_eq!(m.labels["com.docker.compose.oneoff"], "False");
    }

    #[test]
    fn dedupes_v4_v6_any() {
        let cs = parse_containers(SAMPLE.as_bytes()).unwrap();
        let h = by_name(&cs, "homepage");
        assert_eq!(h.ports.len(), 1);
        assert_eq!(h.ports[0].host_ip, "0.0.0.0");
        assert_eq!(h.project, None);
    }

    #[test]
    fn parses_network_addresses() {
        let body = br#"[{"Id":"x","Names":["/sonarr"],"State":"running","Status":"Up",
          "NetworkSettings":{"Networks":{"media":{"IPAddress":"172.20.0.5"},"host":{"IPAddress":""}}}}]"#;
        let cs = parse_containers(body).unwrap();
        assert_eq!(
            cs[0].networks,
            [
                NetworkAddr {
                    name: "host".into(),
                    ip: String::new()
                },
                NetworkAddr {
                    name: "media".into(),
                    ip: "172.20.0.5".into()
                }
            ]
        );
        let cs = parse_containers(SAMPLE.as_bytes()).unwrap();
        assert!(by_name(&cs, "homepage").networks.is_empty());
    }

    #[test]
    fn ipv6_only_any_is_kept() {
        let body = br#"[{"Id":"x","Names":["/v6"],"Ports":[{"IP":"::","PrivatePort":80,"PublicPort":8080,"Type":"tcp"}],"State":"running","Status":"Up"}]"#;
        let cs = parse_containers(body).unwrap();
        assert_eq!(cs[0].ports[0].host_ip, "::");
    }

    #[test]
    fn stopped_unhealthy_starting() {
        let cs = parse_containers(SAMPLE.as_bytes()).unwrap();
        let o = by_name(&cs, "old-job");
        assert_eq!(o.state, "exited");
        assert_eq!(o.exit_code, Some(137));
        assert!(!o.is_running());
        assert!(o.labels.is_empty());
        assert_eq!(by_name(&cs, "flaky").health.as_deref(), Some("unhealthy"));
        assert_eq!(by_name(&cs, "booting").health.as_deref(), Some("starting"));
        // "none" in the Health field means no healthcheck.
        assert_eq!(by_name(&cs, "webshop-dev-odoo20-1").health, None);
    }

    #[test]
    fn health_and_exit_code_from_status() {
        assert_eq!(
            parse_health("Up 3 hours (healthy)").as_deref(),
            Some("healthy")
        );
        assert_eq!(
            parse_health("Up 3 hours (unhealthy)").as_deref(),
            Some("unhealthy")
        );
        assert_eq!(
            parse_health("Up 1 second (health: starting)").as_deref(),
            Some("starting")
        );
        assert_eq!(parse_health("Up 3 hours"), None);
        assert_eq!(parse_exit_code("Exited (0) 5 minutes ago"), Some(0));
        assert_eq!(parse_exit_code("Exited (137) 3 hours ago"), Some(137));
        assert_eq!(parse_exit_code("Restarting (1) 2 seconds ago"), Some(1));
        assert_eq!(parse_exit_code("Up 3 hours"), None);
        assert_eq!(parse_exit_code("Created"), None);
    }

    #[test]
    fn bad_json_is_an_error() {
        assert!(parse_containers(b"{\"message\":\"x\"}").is_err());
        assert!(parse_containers(b"[]").unwrap().is_empty());
        for body in [
            &b""[..],
            b"[",
            b"[{\"Id\":\"x\",\"Names\":",
            b"[{\"Id\":7,\"Names\":\"web\",\"State\":[]}]",
            b"[{\"Id\":\"x\",\"Created\":1e400}]",
            b"\xff\xfe[]",
        ] {
            assert!(parse_containers(body).is_err());
            assert!(parse_inspect(body).is_err());
            assert!(parse_event(body).is_none());
        }
    }

    #[test]
    fn malformed_engine_responses_are_errors() {
        assert_eq!(
            split_response(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n[]").unwrap(),
            (200, b"[]".to_vec())
        );
        assert_eq!(
            split_response(
                b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\n[]\r\n0\r\n\r\n"
            )
            .unwrap(),
            (200, b"[]".to_vec())
        );
        for raw in [
            &b""[..],
            b"HTTP/1.1 200 OK\r\n",
            b"\r\n\r\n",
            b"HTTP/1.1 OK\r\n\r\n",
            b"HTTP/1.1 99999 OK\r\n\r\n",
            b"HTTP/1.1 2\xc3\xa9 OK\r\n\r\n",
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n",
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\n",
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n10\r\nshort",
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nffffffffffffffff\r\nx",
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n\xc3\xa9\r\n",
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\n[]",
        ] {
            assert!(
                split_response(raw).is_err(),
                "{}",
                String::from_utf8_lossy(raw)
            );
        }
        for date in [
            "",
            "2026-11-2é01:00:00Z",
            "+999-01-01T00:00:00Z",
            "2026-13-01T00:00:00Z",
        ] {
            assert_eq!(parse_rfc3339(date), None, "{date}");
        }
    }

    const EV_DIE: &str = r#"{"status":"die","id":"85577b59c2ab","from":"odoo:20.0","Type":"container","Action":"die","Actor":{"ID":"85577b59c2ab","Attributes":{"exitCode":"137","image":"odoo:20.0","name":"webshop-dev-odoo20-1"}},"scope":"local","time":1794650000,"timeNano":1794650000123456789}"#;

    #[test]
    fn parses_events() {
        let e = parse_event(EV_DIE.as_bytes()).unwrap();
        assert_eq!(e.action, "die");
        assert_eq!(e.name.as_deref(), Some("webshop-dev-odoo20-1"));
        assert_eq!(e.time, 1794650000);
        assert_eq!(e.detail.as_deref(), Some("137"));
        let h = r#"{"Type":"container","Action":"health_status: unhealthy","Actor":{"ID":"x","Attributes":{"name":"web"}},"time":5}"#;
        let he = parse_event(h.as_bytes()).unwrap();
        assert_eq!(he.action, "health_status");
        assert_eq!(he.detail.as_deref(), Some("unhealthy"));
        let exec = r#"{"Type":"container","Action":"exec_start: /bin/sh -c curl","Actor":{"ID":"x","Attributes":{"name":"web"}},"time":5}"#;
        assert!(parse_event(exec.as_bytes()).is_none());
        let net = r#"{"Type":"network","Action":"connect","Actor":{"ID":"n"},"time":5}"#;
        assert!(parse_event(net.as_bytes()).is_none());
        assert!(parse_event(b"not json").is_none());
    }

    #[test]
    fn line_buffer_handles_split_frames() {
        let stream = format!("{EV_DIE}\n{EV_DIE}\n");
        let bytes = stream.as_bytes();
        let mut lb = LineBuffer::default();
        let mut got = Vec::new();
        // Feed in awkward chunk sizes.
        for chunk in bytes.chunks(37) {
            lb.push(chunk, |l| got.push(parse_event(l).unwrap()));
        }
        assert_eq!(got.len(), 2);
        assert!(lb.buf.is_empty());
        // Two objects in one frame, then a partial line left over.
        let mut n = 0;
        lb.push(format!("{EV_DIE}\n\n{EV_DIE}\n{{\"Ty").as_bytes(), |_| {
            n += 1
        });
        assert_eq!(n, 2);
        assert_eq!(lb.buf, b"{\"Ty");
    }

    #[test]
    fn die_tracker_keeps_last_hour() {
        let mut t = DieTracker::default();
        t.record("a", 1000);
        t.record("a", 5000);
        t.record("b", 4000);
        let mut cs = vec![
            Container {
                name: "a".into(),
                ..Default::default()
            },
            Container {
                name: "b".into(),
                ..Default::default()
            },
        ];
        t.apply(&mut cs, 5000 + 100);
        assert_eq!(cs[0].die_times, vec![5000]);
        assert_eq!(cs[1].die_times, vec![4000]);
        t.apply(&mut cs, 4000 + DIE_WINDOW_SECS + 1);
        assert_eq!(cs[0].die_times, vec![5000]);
        assert!(cs[1].die_times.is_empty());
        assert!(!t.by_name.contains_key("b"));
    }

    #[test]
    fn events_filter_is_urlencoded() {
        let f = events_filter();
        assert!(f.contains("%22type%22%3A%5B%22container%22%5D"), "{f}");
        assert!(f.contains("%22health_status%22"), "{f}");
        assert!(!f.contains('"') && !f.contains('{') && !f.contains(' '));
    }

    // -- cgroup stats --

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(tag: &str) -> Self {
            let p = std::env::temp_dir().join(format!(
                "rh-docker-{tag}-{}-{:?}",
                std::process::id(),
                std::thread::current().id()
            ));
            let _ = std::fs::remove_dir_all(&p);
            std::fs::create_dir_all(&p).unwrap();
            TempDir(p)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn write_cg(root: &Path, id: &str, usage: u64, current: u64, inactive: u64) {
        let d = root.join(format!("fs/cgroup/system.slice/docker-{id}.scope"));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(
            d.join("cpu.stat"),
            format!("usage_usec {usage}\nuser_usec 1\nsystem_usec 2\nnr_periods 0\n"),
        )
        .unwrap();
        std::fs::write(d.join("memory.current"), format!("{current}\n")).unwrap();
        std::fs::write(
            d.join("memory.stat"),
            format!(
                "anon 20525056\nfile 13135872\ninactive_file {inactive}\nactive_file 8556544\n"
            ),
        )
        .unwrap();
    }

    fn running(id: &str) -> Container {
        Container {
            id: id.into(),
            name: id.into(),
            state: "running".into(),
            ..Default::default()
        }
    }

    #[test]
    fn stat_parsing() {
        let t = "usage_usec 111133252\nuser_usec 73369295\n";
        assert_eq!(stat_value(t, "usage_usec"), Some(111133252));
        assert_eq!(stat_value(t, "user_usec"), Some(73369295));
        assert_eq!(stat_value(t, "usage"), None);
    }

    #[test]
    fn sampler_rates_and_memory() {
        let tmp = TempDir::new("stats");
        let root = tmp.0.to_str().unwrap();
        let (a, b) = ("aa11", "bb22");
        write_cg(&tmp.0, a, 1_000_000, 34_881_536, 4_583_424);
        write_cg(&tmp.0, b, 500, 1000, 2000);
        let mut s = StatsSampler::new(root);
        let t0 = Instant::now();
        let cs = vec![running(a), running(b)];
        // First sample primes counters only.
        assert!(s.sample_at(&cs, t0).is_empty());
        // +0.5 s of CPU over 2 s wall = 25% of a core.
        write_cg(&tmp.0, a, 1_500_000, 34_881_536, 4_583_424);
        let m = s.sample_at(&cs, t0 + Duration::from_secs(2));
        let sa = m[a];
        assert!((sa.cpu_percent - 25.0).abs() < 1e-9, "{}", sa.cpu_percent);
        assert_eq!(sa.mem_bytes, 34_881_536 - 4_583_424);
        // inactive_file larger than current must not underflow.
        assert_eq!(m[b].mem_bytes, 0);
        assert_eq!(m[b].cpu_percent, 0.0);
    }

    #[test]
    fn sampler_skips_missing_and_drops_gone() {
        let tmp = TempDir::new("gone");
        let root = tmp.0.to_str().unwrap();
        write_cg(&tmp.0, "aa11", 10, 100, 0);
        let mut s = StatsSampler::new(root);
        let t0 = Instant::now();
        let mut stopped = running("cc33");
        stopped.state = "exited".into();
        let cs = vec![running("aa11"), running("dd44"), stopped, running("../x")];
        assert!(s.sample_at(&cs, t0).is_empty());
        assert_eq!(s.prev.len(), 1);
        // Container disappears: its counters are dropped.
        assert!(s.sample_at(&[], t0 + Duration::from_secs(1)).is_empty());
        assert!(s.prev.is_empty());
        // Comes back: primes again rather than computing against stale data.
        assert!(s
            .sample_at(&cs[..1], t0 + Duration::from_secs(2))
            .is_empty());
    }

    #[test]
    fn sampler_counter_reset_reprimes() {
        let tmp = TempDir::new("reset");
        let root = tmp.0.to_str().unwrap();
        write_cg(&tmp.0, "aa11", 1_000_000, 100, 0);
        let mut s = StatsSampler::new(root);
        let t0 = Instant::now();
        let cs = vec![running("aa11")];
        s.sample_at(&cs, t0);
        write_cg(&tmp.0, "aa11", 10, 100, 0);
        assert!(s.sample_at(&cs, t0 + Duration::from_secs(1)).is_empty());
        write_cg(&tmp.0, "aa11", 100_010, 100, 0);
        let m = s.sample_at(&cs, t0 + Duration::from_secs(2));
        assert!((m["aa11"].cpu_percent - 10.0).abs() < 1e-9);
    }

    #[test]
    fn own_container_by_mounts_cgroup_then_host_name() {
        let id = |c: char| c.to_string().repeat(64);
        let ctr = |name: &str, id: String| Container {
            id,
            name: name.into(),
            ..Default::default()
        };
        let all = vec![
            ctr("web", id('a')),
            ctr("hobnail", id('b')),
            ctr("db", id('c')),
        ];
        let found = |own: OwnContainer| own.find(&all).map(|c| c.name.clone());
        // Docker: hostname, hosts and resolv.conf come from the engine's
        // per-container directory. Overlay layer ids are not container ids.
        let mountinfo = format!(
            "100 90 0:50 / / ro - overlay overlay rw,upperdir=/var/lib/docker/overlay2/{a}/diff\n\
             630 620 8:1 /var/lib/docker/containers/{a} /other-container ro - ext4 /dev/sda1 ro\n\
             640 620 8:1 /var/lib/docker/containers/{b}/hostname /etc/hostname rw - ext4 /dev/sda1 rw\n",
            a = id('a'),
            b = id('b'),
        );
        let own = OwnContainer::from_sources(&mountinfo, "0::/\n", "custom-name");
        assert_eq!(found(own), Some("hobnail".into()));
        // Podman's layout.
        let podman = format!(
            "1 0 0:1 /containers/storage/overlay-containers/{}/userdata/hostname /etc/hostname rw\n",
            id('b')
        );
        assert_eq!(
            found(OwnContainer::from_sources(&podman, "", "")),
            Some("hobnail".into())
        );
        // Full ids must agree in full, even when their first 12 digits agree.
        let other = format!("{}{}", &id('b')[..12], "0".repeat(52));
        assert_eq!(
            found(OwnContainer::from_sources(
                &format!("640 620 8:1 /docker/containers/{other}/hosts /etc/hosts rw"),
                "",
                ""
            )),
            None
        );
        let short = ctr("short", id('b')[..12].to_string());
        assert!(
            OwnContainer::from_sources(&podman, "", "").is(std::slice::from_ref(&short), &short)
        );
        // cgroup v1 and the systemd driver.
        let v1 = format!("12:memory:/docker/{}\n", id('c'));
        assert_eq!(
            found(OwnContainer::from_sources("", &v1, "")),
            Some("db".into())
        );
        let scope = format!("0::/system.slice/docker-{}.scope\n", id('a'));
        assert_eq!(
            found(OwnContainer::from_sources("", &scope, "")),
            Some("web".into())
        );
        // Fallbacks: the short id as host name, then a name.
        let host = &id('c')[..12];
        assert_eq!(
            found(OwnContainer::from_sources("", "", host)),
            Some("db".into())
        );
        assert_eq!(
            found(OwnContainer::from_sources("", "", "web")),
            Some("web".into())
        );
        // Not in a container, or a container not listed: none.
        assert_eq!(found(OwnContainer::default()), None);
        assert_eq!(
            found(OwnContainer::from_sources("", "0::/\n", "laptop")),
            None
        );
        assert!(OwnContainer::from_sources("", "", "web").is(&all, &all[0]));
        assert!(!OwnContainer::from_sources("", "", "web").is(&all, &all[1]));
    }

    #[test]
    fn cgroupfs_layout_fallback() {
        let tmp = TempDir::new("cgfs");
        let d = tmp.0.join("fs/cgroup/docker/ee55");
        std::fs::create_dir_all(&d).unwrap();
        let s = StatsSampler::new(tmp.0.to_str().unwrap());
        assert_eq!(s.cgroup_dir("ee55"), Some(d));
        assert_eq!(s.cgroup_dir("ff66"), None);
    }

    const MB: u64 = 1_000_000;

    #[test]
    fn disk_usage_sums_like_docker_system_df() {
        let df = parse_df(include_bytes!("fixtures/system-df.json")).unwrap();
        let d = reclaimable(&df);
        let cat = |count, active, size, reclaimable| DiskCategory {
            count,
            active,
            size: size * MB,
            reclaimable: reclaimable * MB,
            unknown: false,
        };
        // LayersSize 970 MB less what images in use hold alone (150 + 400).
        assert_eq!(d.images, cat(4, 2, 970, 420));
        // The stopped and the created container's writable layers.
        assert_eq!(d.containers, cat(4, 2, 47, 32));
        // Volumes nothing mounts.
        assert_eq!(d.volumes, cat(3, 1, 1401, 601));
        // A shared record counts nowhere; the one in use is not reclaimable.
        assert_eq!(d.build_cache, cat(3, 1, 800, 700));
        assert_eq!(d.reclaimable, (420 + 32 + 601 + 700) * MB);
        // Largest first; the shared layer stays with nginx; no tag: the short id.
        assert_eq!(d.unused_image_count, 2);
        assert_eq!(
            d.unused_images,
            [
                UnusedImage {
                    tag: "example/app:1.0".into(),
                    size: 250 * MB,
                    created: 1_780_000_000
                },
                UnusedImage {
                    tag: "<none> bbbb11112222".into(),
                    size: 120 * MB,
                    created: 1_770_000_000
                },
            ]
        );
        // No mount points or container names leave the summary.
        let json = serde_json::to_string(&d).unwrap();
        for leak in ["/var/lib", "pgdata", "/web", "node"] {
            assert!(!json.contains(leak), "{leak}");
        }
    }

    /// Docker 29.5.2 (API 1.54) with the containerd image store, trimmed: the
    /// four `*Usage` totals are the daemon's own answer on a real host; the
    /// lists keep a few anonymised entries of it. There the layer total
    /// (88.6 GB) is far above what the images add up to, so the classic
    /// arithmetic said 88.5 GB of images were reclaimable where Docker says
    /// 23.8 GB, and it left out the 12 GB of shared build cache.
    #[test]
    fn disk_usage_takes_the_daemons_own_totals_when_it_sends_them() {
        const FIXTURE: &[u8] = include_bytes!("fixtures/system-df-containerd.json");
        let df = parse_df(FIXTURE).unwrap();
        let d = reclaimable(&df);
        let cat = |count, active, size, reclaimable| DiskCategory {
            count,
            active,
            size,
            reclaimable,
            unknown: false,
        };
        assert_eq!(d.images, cat(68, 23, 88_579_780_503, 23_815_423_696));
        assert_eq!(d.containers, cat(45, 21, 2_306_048, 847_872));
        assert_eq!(d.volumes, cat(102, 26, 46_141_361_550, 41_116_651_977));
        assert_eq!(d.build_cache, cat(1085, 5, 56_702_322_366, 44_391_817_608));
        assert_eq!(
            d.reclaimable,
            23_815_423_696 + 847_872 + 41_116_651_977 + 44_391_817_608
        );
        // What the classic arithmetic makes of the same answer.
        let summed = classic(&df);
        assert_eq!(
            summed.images.reclaimable,
            88_579_780_503 - (15_134_822 - 2) - 15_237_268
        );
        // The unused images still come from the list.
        assert_eq!(d.unused_image_count, 2);
        assert_eq!(d.unused_images[0].tag, "example/builder:1");
        assert_eq!(d.unused_images[0].size, 5_921_486_773 - 32);
        assert!(d.unused_images[1].tag.starts_with("<none> dddd"));

        // Only the `Items` lists (the top-level ones gone): the same summary.
        let mut v: serde_json::Value = serde_json::from_slice(FIXTURE).unwrap();
        for key in ["Images", "Containers", "Volumes", "BuildCache"] {
            v.as_object_mut().unwrap().remove(key);
        }
        let only_items = parse_df(&serde_json::to_vec(&v).unwrap()).unwrap();
        assert_eq!(reclaimable(&only_items), d);
    }

    #[test]
    fn a_total_the_daemon_did_not_compute_keeps_the_summed_one() {
        let df = parse_df(
            br#"{"LayersSize":100,
            "Images":[{"Id":"sha256:1","RepoTags":["a:1"],"Size":60,"SharedSize":0,"Containers":1}],
            "ImageUsage":{"TotalCount":1,"ActiveCount":1,"TotalSize":90,"Reclaimable":-1},
            "VolumeUsage":{}}"#,
        )
        .unwrap();
        let d = reclaimable(&df);
        // Size from the daemon; reclaimable summed (100 - 60) and marked.
        assert_eq!((d.images.size, d.images.reclaimable), (90, 40));
        assert!(d.images.unknown);
        // An empty object: nothing computed, nothing to show either.
        assert!(d.volumes.unknown);
        assert_eq!(d.volumes.size, 0);
    }

    #[test]
    fn disk_usage_leaves_out_what_docker_did_not_size() {
        let df = parse_df(
            br#"{"LayersSize":-1,
            "Images":[{"Id":"sha256:1","RepoTags":["<none>:<none>"],"Size":-1,"SharedSize":-1,"Containers":0},
                      {"Id":"sha256:2","RepoTags":["a:1"],"Size":10,"SharedSize":-1,"Containers":1},
                      {"Id":"sha256:3","RepoTags":["b:1"],"Size":7,"SharedSize":-1,"Containers":-1}],
            "Containers":null,
            "Volumes":[{"Name":"v","UsageData":{"Size":-1,"RefCount":-1}},{"Name":"w","UsageData":null},
                       {"Name":"x","UsageData":{"Size":5,"RefCount":0}}],
            "BuildCache":[{"ID":"r","InUse":false,"Shared":false,"Size":-1},
                          {"ID":"s","InUse":false,"Shared":false,"Size":9}]}"#,
        )
        .unwrap();
        let d = reclaimable(&df);
        assert!(d.images.unknown);
        assert_eq!((d.images.count, d.images.active), (3, 2));
        assert_eq!((d.images.size, d.images.reclaimable), (0, 0));
        // An unsized unused image is not listed.
        assert_eq!(d.unused_image_count, 0);
        assert_eq!(d.containers, DiskCategory::default());
        assert!(d.volumes.unknown);
        assert_eq!(
            (d.volumes.count, d.volumes.size, d.volumes.reclaimable),
            (3, 5, 5)
        );
        assert!(d.build_cache.unknown);
        assert_eq!((d.build_cache.size, d.build_cache.reclaimable), (9, 9));
        assert_eq!(d.reclaimable, 14);
        // Everything absent or null: zeros, nothing unknown.
        assert_eq!(
            reclaimable(&parse_df(b"{}").unwrap()),
            DiskSummary::default()
        );
        assert!(parse_df(b"\"df\"").is_err());
    }

    #[test]
    fn unused_images_are_capped_and_counted() {
        let images = (0..15)
            .map(|i| DfImage {
                id: format!("sha256:{i:064}"),
                repo_tags: Some(vec![format!("img:{i}")]),
                size: i,
                containers: 0,
                ..Default::default()
            })
            .collect();
        let d = reclaimable(&DiskUsage {
            images: Some(images),
            ..Default::default()
        });
        assert_eq!(d.unused_image_count, 15);
        assert_eq!(d.unused_images.len(), UNUSED_IMAGES_SHOWN);
        assert_eq!(d.unused_images[0].tag, "img:14");
    }

    /// The client is read-only: every request this file builds is a GET.
    #[test]
    fn only_get_requests_are_built() {
        let src = include_str!("docker.rs");
        for method in ["POST", "PUT", "PATCH", "DELETE"] {
            assert!(!src.contains(&format!("Method::{method}")), "{method}");
            assert!(!src.contains(&format!("\"{method} ")), "{method}");
        }
        assert!(src.contains("format!(\"GET {path} HTTP/1.0"));
    }

    #[test]
    fn a_silent_socket_times_out() {
        let path = std::env::temp_dir().join(format!("rh-df-silent-{}.sock", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let listener = std::os::unix::net::UnixListener::bind(&path).unwrap();
        let hold = std::thread::spawn(move || listener.accept().map(|(s, _)| s));
        let err = get_blocking_with(
            path.to_str().unwrap(),
            "/system/df",
            Duration::from_millis(100),
            1024,
        )
        .unwrap_err();
        assert_eq!(err, GetError::TimedOut);
        assert_eq!(err.to_string(), TIMED_OUT);
        drop(hold.join());
        let _ = std::fs::remove_file(&path);
    }

    /// An answer that trickles in (a byte at a time, each read well inside
    /// the timeout) still ends at the deadline: the blocking thread is not
    /// held for as long as the socket keeps sending.
    #[test]
    fn a_trickling_answer_ends_at_the_deadline() {
        use std::io::{Read, Write};
        let path = std::env::temp_dir().join(format!("rh-df-trickle-{}.sock", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let listener = std::os::unix::net::UnixListener::bind(&path).unwrap();
        let serve = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut buf = [0u8; 512];
            let _ = s.read(&mut buf);
            for b in b"HTTP/1.0 200 OK\r\n\r\n{\"Images\":[]}"
                .iter()
                .cycle()
                .take(400)
            {
                if s.write_all(&[*b]).is_err() {
                    return;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
        });
        let started = Instant::now();
        let err = get_blocking_with(
            path.to_str().unwrap(),
            "/system/df",
            Duration::from_millis(300),
            1024,
        )
        .unwrap_err();
        let took = started.elapsed();
        assert_eq!(err, GetError::TimedOut);
        assert!(took < Duration::from_millis(1500), "{took:?}");
        serve.join().unwrap();
        let _ = std::fs::remove_file(&path);
    }

    /// A socket that answers one request with `reply` and closes.
    fn answering(tag: &str, reply: Vec<u8>) -> (String, std::thread::JoinHandle<()>) {
        use std::io::{Read, Write};
        let path = std::env::temp_dir().join(format!("rh-df-{tag}-{}.sock", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let listener = std::os::unix::net::UnixListener::bind(&path).unwrap();
        let serve = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut req = Vec::new();
            let mut buf = [0u8; 512];
            while !req.windows(4).any(|w| w == b"\r\n\r\n") {
                match s.read(&mut buf) {
                    Ok(0) | Err(_) => return,
                    Ok(n) => req.extend_from_slice(&buf[..n]),
                }
            }
            let _ = s.write_all(&reply);
        });
        (path.to_string_lossy().into_owned(), serve)
    }

    /// The liveness check: an answer is fine, a socket that accepts and
    /// stays silent (a hung or paused daemon) is "not answering" at the limit.
    #[tokio::test]
    async fn ping_tells_a_silent_docker_from_one_that_answers() {
        let (path, serve) = answering("ping", b"HTTP/1.0 200 OK\r\n\r\nOK".to_vec());
        assert_eq!(ping(&path, Duration::from_secs(2)).await, Ok(()));
        serve.join().unwrap();

        let path = std::env::temp_dir().join(format!("rh-ping-silent-{}.sock", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let listener = std::os::unix::net::UnixListener::bind(&path).unwrap();
        let hold = std::thread::spawn(move || listener.accept().map(|(s, _)| s));
        let started = Instant::now();
        let err = ping(path.to_str().unwrap(), Duration::from_millis(200))
            .await
            .unwrap_err();
        assert_eq!(err, "docker: not answering");
        assert!(started.elapsed() < Duration::from_secs(2));
        drop(hold.join());
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn an_answer_docker_gave_but_hobnail_cannot_use_is_unreadable() {
        let error =
            b"HTTP/1.0 500 Internal Server Error\r\n\r\n{\"message\":\"df failed\"}".to_vec();
        let (path, serve) = answering("500", error);
        assert_eq!(
            system_df_blocking(&path).unwrap_err(),
            GetError::Unreadable("docker returned 500: df failed".into())
        );
        serve.join().unwrap();
        // Over the limit: refused, not cut short and then misread.
        let mut big = b"HTTP/1.0 200 OK\r\n\r\n".to_vec();
        big.resize(big.len() + 70 * 1024, b' ');
        let (path, serve) = answering("big", big);
        let err = get_blocking_with(&path, "/system/df", Duration::from_secs(2), 1024).unwrap_err();
        assert!(
            matches!(err, GetError::Unreadable(ref m) if m.contains("over 1024 bytes")),
            "{err:?}"
        );
        serve.join().unwrap();
        let (path, serve) = answering("json", b"HTTP/1.0 200 OK\r\n\r\n{\"Images\":".to_vec());
        assert!(matches!(
            system_df_blocking(&path),
            Err(GetError::Unreadable(_))
        ));
        serve.join().unwrap();
        // A proxy's access list refusing the path: forbidden, not unreadable.
        let refusal = b"HTTP/1.0 403 Forbidden\r\nContent-Type: text/html\r\n\r\n<html><body><h1>403 Forbidden</h1></body></html>".to_vec();
        let (path, serve) = answering("403", refusal);
        assert!(matches!(
            system_df_blocking(&path),
            Err(GetError::Forbidden(ref m)) if m.starts_with("docker returned 403")
        ));
        serve.join().unwrap();
        // Nothing listening: unreachable.
        assert!(matches!(
            system_df_blocking("/nonexistent/hobnail-test/docker.sock"),
            Err(GetError::Unreachable(_))
        ));
    }
}
