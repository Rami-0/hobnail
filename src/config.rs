//! TOML config: overrides and additions only. An empty or missing file is a
//! valid config (everything is auto-discovered).
//!
//! Hot reload: `ConfigStore::poll` checks the file's mtime and length every
//! couple of seconds (a single `stat`). We do not use `notify`/inotify: it
//! needs an extra thread, and inotify on bind mounts misses editors that
//! replace the file by rename. A broken edit keeps the last good config and
//! records the error (with file, line and column) for the page to show.

use serde::Deserialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::SystemTime;
use tokio::sync::watch;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Config {
    pub page: PageConfig,
    pub docker: DockerConfig,
    pub http: HttpPolicy,
    pub icons: IconsConfig,
    pub system: crate::system::SystemConfig,
    /// `[history]`: the local history database (docs/DESIGN.md section 4).
    pub history: HistoryConfig,
    /// `[backup]`: scheduled snapshots of the database (src/db/backup.rs).
    pub backup: BackupConfig,
    /// `[updates]`: ask GitHub for a newer release twice a day (src/updates.rs).
    pub updates: UpdatesConfig,
    /// `[logs]`: the in-app log viewer and background log tails.
    pub logs: crate::logs::LogsConfig,
    /// `[[groups]]`: order, columns, layout and collapse state of groups.
    pub groups: Vec<GroupConfig>,
    /// `[containers.<container-name>]`: per-container overrides.
    pub containers: BTreeMap<String, ContainerOverride>,
    /// `[[bookmarks]]`: extra links that are not containers.
    pub bookmarks: Vec<Bookmark>,
    /// `[[widgets]]`: custom API and command widgets.
    pub widgets: Vec<crate::widgets::WidgetConfig>,
    /// `[channels.<name>]`: notification destinations. Nothing is sent by default.
    pub channels: BTreeMap<String, crate::alerts::ChannelConfig>,
    /// `[[alerts]]`: rules that send to channels.
    pub alerts: Vec<crate::alerts::RuleConfig>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct PageConfig {
    /// Page title. Default: the host name.
    pub title: Option<String>,
    /// Greeting line under the title. Default: time-of-day greeting.
    pub greeting: Option<String>,
    /// Default columns per group (1..=6).
    pub columns: u8,
    /// "grid" (cards) or "list" (compact rows).
    pub layout: Layout,
    /// "auto" (follow OS), "dark" or "light".
    pub theme: String,
    /// Web search URL for the quick-launch box; `{q}` is replaced.
    pub search_url: String,
    /// Show stopped containers (default true).
    pub show_stopped: bool,
    /// Show live CPU/memory on container cards (default true).
    pub show_stats: bool,
}

impl Default for PageConfig {
    fn default() -> Self {
        Self {
            title: None,
            greeting: None,
            columns: 4,
            layout: Layout::Grid,
            theme: "auto".into(),
            search_url: "https://duckduckgo.com/?q={q}".into(),
            show_stopped: true,
            show_stats: true,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Layout {
    #[default]
    Grid,
    List,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct DockerConfig {
    /// Discover containers at all (default true).
    pub enabled: bool,
    /// Hide containers matching these globs (by container name).
    pub exclude: Vec<String>,
    /// Retired (the "Open in Dozzle" and "Beszel" links are gone; logs and
    /// metrics live in the app). Still accepted and ignored, so a config file
    /// that has them keeps loading.
    #[serde(rename = "logs_url")]
    pub retired_logs_url: Option<serde::de::IgnoredAny>,
    #[serde(rename = "metrics_url")]
    pub retired_metrics_url: Option<serde::de::IgnoredAny>,
    /// Name of the group for containers without a compose project.
    pub standalone_group: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct HistoryConfig {
    /// Record host and container samples (default true). Events are always
    /// recorded while the database is available.
    pub enabled: bool,
    /// How often the host and every running container are sampled, with or
    /// without a viewer (5s to 5m, default 15s).
    pub sample_interval: crate::util::Dur,
}

impl Default for HistoryConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            sample_interval: crate::util::Dur::secs(15),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct BackupConfig {
    /// Snapshot the database on a schedule (default false: turned on in
    /// Settings › Data collection, or here).
    pub enabled: bool,
    /// Time between snapshots (1m to 30d, default 1d).
    pub interval: crate::util::Dur,
    /// Snapshots kept in `dir`; older ones are deleted (1 to 365, default 7).
    pub keep: u32,
    /// Folder for the snapshots. Relative paths are inside the data
    /// directory. Default `backups`.
    pub dir: String,
}

impl Default for BackupConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            interval: crate::util::Dur::secs(86_400),
            keep: 7,
            dir: "backups".into(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct UpdatesConfig {
    /// Ask GitHub for the latest release at 00:00 and 12:00 server time and
    /// tell the Owner and Admins when it is newer (default true).
    pub check: bool,
}

impl Config {
    /// Names of the environment variables the configuration reads secrets
    /// from (the `*_env` keys of channels and widgets).
    pub fn secret_env_names(&self) -> std::collections::BTreeSet<&str> {
        self.channels
            .values()
            .flat_map(crate::alerts::ChannelConfig::env_names)
            .chain(
                self.widgets
                    .iter()
                    .flat_map(|w| w.headers_env.values().map(String::as_str)),
            )
            .collect()
    }
}

impl Default for UpdatesConfig {
    fn default() -> Self {
        Self { check: true }
    }
}

impl BackupConfig {
    /// `dir` resolved against the data directory.
    pub fn dir_in(&self, data_dir: &Path) -> PathBuf {
        data_dir.join(&self.dir)
    }
}

impl Default for DockerConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            exclude: vec![],
            retired_logs_url: None,
            retired_metrics_url: None,
            standalone_group: "Standalone".into(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct IconsConfig {
    /// Fetch dashboard-icons by name from `cdn` on first use (then cached in
    /// `data/icons/di/`). Off by default: no internet calls unless you opt in.
    pub remote: bool,
    /// Base URL of the dashboard-icons repository (`{cdn}/svg/{name}.svg`).
    pub cdn: String,
    /// Guess icons for containers from their image name (default true).
    pub auto: bool,
}

impl Default for IconsConfig {
    fn default() -> Self {
        Self {
            remote: false,
            cdn: "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons".into(),
            auto: true,
        }
    }
}

/// Outgoing HTTP policy for widgets, checks and notifications.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct HttpPolicy {
    /// If non-empty, only these hosts (exact host names/IPs, or `*.example.com`
    /// globs) may be contacted. Empty = any host. An exact entry also lets
    /// that host resolve to a restricted address (loopback, link-local,
    /// metadata); a glob entry, `*` included, never does.
    pub allow_hosts: Vec<String>,
}

impl HttpPolicy {
    pub fn allows(&self, host: &str) -> bool {
        self.allow_hosts.is_empty()
            || self
                .allow_hosts
                .iter()
                .any(|p| crate::util::glob_match(p, host))
    }

    /// Whether `host` is listed by name, without wildcards, so the operator
    /// has chosen to reach it even at a restricted address.
    pub fn exempts(&self, host: &str) -> bool {
        self.allow_hosts
            .iter()
            .any(|p| !p.contains(['*', '?']) && p.eq_ignore_ascii_case(host))
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct GroupConfig {
    /// Group name. Matches a compose project name or a `group` override.
    pub name: String,
    /// Display title (default: `name`).
    pub title: Option<String>,
    pub columns: Option<u8>,
    pub layout: Option<Layout>,
    pub collapsed: bool,
    /// Icon name for the group header.
    pub icon: Option<String>,
    /// Hide the whole group.
    pub hide: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct ContainerOverride {
    pub name: Option<String>,
    pub group: Option<String>,
    pub icon: Option<String>,
    pub url: Option<String>,
    pub description: Option<String>,
    pub hide: Option<bool>,
    /// Sort weight inside the group (lower first, default 0, then by name).
    pub order: Option<i32>,
    /// "small" | "normal" | "wide".
    pub size: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Bookmark {
    pub name: String,
    pub url: String,
    /// Group to show it in (default "Bookmarks").
    pub group: Option<String>,
    pub icon: Option<String>,
    pub description: Option<String>,
}

impl Config {
    /// Semantic checks after parsing. Messages should name the offending item.
    pub fn validate(&self) -> Result<(), String> {
        if !(1..=6).contains(&self.page.columns) {
            return Err(format!(
                "page.columns must be 1..=6, got {}",
                self.page.columns
            ));
        }
        let iv = self.history.sample_interval.0;
        if iv < crate::db::sampler::MIN_INTERVAL || iv > crate::db::sampler::MAX_INTERVAL {
            return Err(format!(
                "history.sample_interval must be between 5s and 5m, got {:?}",
                iv
            ));
        }
        let b = &self.backup;
        if b.interval.0 < crate::db::backup::MIN_INTERVAL
            || b.interval.0 > crate::db::backup::MAX_INTERVAL
        {
            return Err(format!(
                "backup.interval must be between 1m and 30d, got {:?}",
                b.interval.0
            ));
        }
        if !(1..=365).contains(&b.keep) {
            return Err(format!("backup.keep must be 1..=365, got {}", b.keep));
        }
        if b.dir.trim().is_empty() {
            return Err("backup.dir must not be empty".into());
        }
        for g in &self.groups {
            if g.name.is_empty() {
                return Err("[[groups]] entry without a name".into());
            }
            if let Some(c) = g.columns {
                if !(1..=6).contains(&c) {
                    return Err(format!("group {:?}: columns must be 1..=6", g.name));
                }
            }
        }
        for b in &self.bookmarks {
            if b.name.is_empty() || b.url.is_empty() {
                return Err("[[bookmarks]] entries need name and url".into());
            }
        }
        crate::widgets::validate(&self.widgets)?;
        crate::alerts::validate(self)?;
        Ok(())
    }
}

/// Parse and validate. Errors are prefixed with the file path and, for syntax
/// errors, include line and column.
pub fn parse(text: &str, file: &str) -> Result<Config, String> {
    let cfg: Config = toml_edit::de::from_str(text).map_err(|e| {
        let pos = e
            .span()
            .map(|s| {
                let (line, col) = line_col(text, s.start);
                format!(":{line}:{col}")
            })
            .unwrap_or_default();
        format!("{file}{pos}: {}", e.message())
    })?;
    cfg.validate().map_err(|e| format!("{file}: {e}"))?;
    Ok(cfg)
}

/// Errors from host-loaded documents can quote inline values. Keep only location.
pub(crate) fn public_file_error(file: &str, error: &str) -> String {
    let mut parts = error.strip_prefix(file).unwrap_or("").split(':').skip(1);
    let location = match (parts.next(), parts.next()) {
        (Some(line), Some(col)) => match (line.parse::<usize>(), col.parse::<usize>()) {
            (Ok(line), Ok(col)) => format!(":{line}:{col}"),
            _ => String::new(),
        },
        _ => String::new(),
    };
    format!("{file}{location}: invalid configuration; check the file on the host")
}

fn line_col(text: &str, offset: usize) -> (usize, usize) {
    let before = &text[..offset.min(text.len())];
    let line = before.matches('\n').count() + 1;
    let col = before.len() - before.rfind('\n').map(|i| i + 1).unwrap_or(0) + 1;
    (line, col)
}

#[derive(Debug, Clone)]
pub struct Loaded {
    pub config: Arc<Config>,
    /// Error from the latest load attempt (the config above is the last good one).
    pub error: Option<String>,
    /// Bumped on every successful (re)load.
    pub generation: u64,
    /// Unix seconds of the last successful load.
    pub loaded_at: u64,
    /// Whether the file exists at all.
    pub file_exists: bool,
}

pub struct ConfigStore {
    path: PathBuf,
    inner: RwLock<Loaded>,
    http_revision: watch::Sender<()>,
    stamp: RwLock<Option<(SystemTime, u64)>>,
}

impl ConfigStore {
    pub fn open(path: PathBuf) -> Self {
        let store = Self {
            path,
            inner: RwLock::new(Loaded {
                config: Arc::new(Config::default()),
                error: None,
                generation: 0,
                loaded_at: crate::util::unix_now(),
                file_exists: false,
            }),
            http_revision: watch::channel(()).0,
            stamp: RwLock::new(None),
        };
        store.reload();
        store
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn current(&self) -> Arc<Config> {
        self.inner.read().unwrap().config.clone()
    }

    pub(crate) fn provider_http(&self) -> (Arc<Config>, watch::Receiver<()>) {
        let inner = self.inner.read().unwrap();
        (inner.config.clone(), self.http_revision.subscribe())
    }

    pub fn snapshot(&self) -> Loaded {
        self.inner.read().unwrap().clone()
    }

    /// Check the file and reload if it changed. Returns true when a new config
    /// was applied *or* the error state changed (the page should refresh).
    pub fn poll(&self) -> bool {
        let stamp = file_stamp(&self.path);
        if *self.stamp.read().unwrap() == stamp {
            return false;
        }
        self.reload()
    }

    /// Re-read the file now (used after an in-app save; no 2 s wait).
    pub fn reload(&self) -> bool {
        let stamp = file_stamp(&self.path);
        *self.stamp.write().unwrap() = stamp;
        let display = self.path.display().to_string();
        let result = match std::fs::read_to_string(&self.path) {
            Ok(text) => parse(&text, &display).map(|c| (c, true)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok((Config::default(), false)),
            Err(e) => Err(format!("{display}: cannot read: {e}")),
        };
        let mut inner = self.inner.write().unwrap();
        match result {
            Ok((cfg, exists)) => {
                if inner.config.http.allow_hosts != cfg.http.allow_hosts {
                    self.http_revision.send_replace(());
                }
                inner.config = Arc::new(cfg);
                inner.error = None;
                inner.generation += 1;
                inner.loaded_at = crate::util::unix_now();
                inner.file_exists = exists;
                crate::info!(
                    "config loaded",
                    path = display,
                    generation = inner.generation,
                    exists = exists
                );
                true
            }
            Err(e) => {
                let e = public_file_error(&display, &e);
                crate::warn!("config invalid, keeping last good config", error = e);
                let changed = inner.error.as_deref() != Some(e.as_str());
                inner.error = Some(e);
                inner.file_exists = true;
                changed
            }
        }
    }
}

fn file_stamp(path: &Path) -> Option<(SystemTime, u64)> {
    let md = std::fs::metadata(path).ok()?;
    Some((md.modified().ok()?, md.len()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_config_is_valid() {
        let c = parse("", "config.toml").unwrap();
        assert_eq!(c.page.columns, 4);
        assert!(c.docker.enabled);
        assert!(c.widgets.is_empty());
    }

    #[test]
    fn secret_environment_names_cover_every_channel_and_widget_reference() {
        let c = parse(
            r#"
[channels.hook]
type = "webhook"
url_env = "HOOK_URL"
headers_env = { Authorization = "HEADER_SECRET" }
[channels.slack]
type = "slack"
webhook_url_env = "SLACK_URL"
[channels.telegram]
type = "telegram"
token_env = "TG_TOKEN"
chat_id_env = "TG_CHAT"
[channels.mail]
type = "smtp"
host = "smtp.example.com"
username = "example"
password_env = "SMTP_PASSWORD"
from = "dashboard@example.com"
to = ["ops@example.com"]
[channels.resend]
type = "resend"
api_key_env = "RESEND_KEY"
to = ["ops@example.com"]
[[widgets]]
id = "example"
type = "custom-api"
url = "https://api.example.com"
headers_env = { Authorization = "WIDGET_AUTH", "X-Token" = "HEADER_SECRET" }
"#,
            "config.toml",
        )
        .unwrap();
        assert_eq!(
            c.secret_env_names(),
            [
                "HOOK_URL",
                "HEADER_SECRET",
                "SLACK_URL",
                "TG_TOKEN",
                "TG_CHAT",
                "SMTP_PASSWORD",
                "RESEND_KEY",
                "WIDGET_AUTH",
            ]
            .into_iter()
            .collect()
        );
    }

    #[test]
    fn overrides_parse() {
        let c = parse(
            r#"
[page]
title = "homelab"
columns = 3

[[groups]]
name = "beszel"
title = "Monitoring"
collapsed = true

[containers.dozzle]
name = "Logs"
group = "beszel"
icon = "dozzle"

[[bookmarks]]
name = "GitHub"
url = "https://github.com"
"#,
            "config.toml",
        )
        .unwrap();
        assert_eq!(c.page.title.as_deref(), Some("homelab"));
        assert_eq!(c.groups[0].title.as_deref(), Some("Monitoring"));
        assert_eq!(c.containers["dozzle"].name.as_deref(), Some("Logs"));
        assert_eq!(c.bookmarks.len(), 1);
    }

    #[test]
    fn syntax_error_has_line_and_column() {
        let e = parse(
            "[page]\ntitle = \"x\"\ncolumns = = 3\n",
            "/data/config.toml",
        )
        .unwrap_err();
        assert!(e.starts_with("/data/config.toml:3:"), "{e}");
    }

    /// The Dozzle and Beszel links are gone (OV-20, OV-35, NAV-53); a file
    /// that still sets their templates loads, and the values do nothing.
    #[test]
    fn retired_link_templates_still_load() {
        let c = parse(
            "[docker]\nlogs_url = \"http://{host}:8888/container/{id}\"\nmetrics_url = \"http://{host}:8090/\"\n",
            "c.toml",
        )
        .unwrap();
        assert!(c.docker.enabled);
        assert!(c.docker.retired_logs_url.is_some() && c.docker.retired_metrics_url.is_some());
    }

    #[test]
    fn unknown_field_is_an_error() {
        let e = parse("[page]\ntitel = \"x\"\n", "c.toml").unwrap_err();
        assert!(e.contains("titel"), "{e}");
    }

    #[test]
    fn history_section() {
        let c = parse("", "c.toml").unwrap();
        assert!(c.history.enabled);
        assert_eq!(c.history.sample_interval.0.as_secs(), 15);
        let c = parse(
            "[history]\nsample_interval = \"30s\"\nenabled = false\n",
            "c.toml",
        )
        .unwrap();
        assert_eq!(c.history.sample_interval.0.as_secs(), 30);
        assert!(!c.history.enabled);
        let e = parse("[history]\nsample_interval = \"2s\"\n", "c.toml").unwrap_err();
        assert!(e.contains("sample_interval"), "{e}");
        assert!(parse("[history]\nsample_interval = \"1h\"\n", "c.toml").is_err());
        assert!(parse("[history]\nsample_interval = \"5s\"\n", "c.toml").is_ok());
        assert!(parse("[history]\nkeep = 1\n", "c.toml").is_err());
    }

    #[test]
    fn malformed_values_are_errors_not_panics() {
        let e = parse("[system]\nrefresh = \"99999999999999999999d\"\n", "c.toml").unwrap_err();
        assert!(e.contains("too long"), "{e}");
        for bad in [
            "[history]\nsample_interval = \"18446744073709551615s1s\"\n",
            "[history]\nsample_interval = 1e400\n",
            "[history]\nsample_interval = -1\n",
            "[history]\nsample_interval = \"5é\"\n",
            "[page",
            "[page]\ntitle = \"unterminated\n",
            "[page]\ncolumns = 99999999999999999999999\n",
        ] {
            assert!(parse(bad, "c.toml").is_err(), "{bad}");
        }
    }

    #[test]
    fn semantic_error() {
        let e = parse("[page]\ncolumns = 9\n", "c.toml").unwrap_err();
        assert!(e.contains("columns"), "{e}");
    }

    #[test]
    fn hot_reload_keeps_last_good() {
        let dir = std::env::temp_dir().join(format!("rh-cfg-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("config.toml");
        let _ = std::fs::remove_file(&path);
        let store = ConfigStore::open(path.clone());
        assert!(store.snapshot().error.is_none());
        assert!(!store.snapshot().file_exists);

        std::fs::write(&path, "[page]\ntitle = \"one\"\n").unwrap();
        assert!(store.poll());
        assert_eq!(store.current().page.title.as_deref(), Some("one"));

        std::fs::write(&path, "[page]\ntitle = \n").unwrap();
        assert!(store.poll());
        let snap = store.snapshot();
        assert!(snap.error.is_some());
        assert_eq!(snap.config.page.title.as_deref(), Some("one"));

        std::fs::write(&path, "[page]\ntitle = \"two\"\n").unwrap();
        assert!(store.poll());
        assert!(store.snapshot().error.is_none());
        assert_eq!(store.current().page.title.as_deref(), Some("two"));
        assert!(!store.poll());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn backup_section() {
        let c = parse("", "c.toml").unwrap();
        assert!(!c.backup.enabled);
        assert_eq!(c.backup.interval.0.as_secs(), 86_400);
        assert_eq!(c.backup.keep, 7);
        assert_eq!(
            c.backup.dir_in(Path::new("/data")),
            Path::new("/data/backups")
        );
        let c = parse(
            "[backup]\nenabled = true\ninterval = \"6h\"\nkeep = 3\ndir = \"/srv/hobnail-backups\"\n",
            "c.toml",
        )
        .unwrap();
        assert!(c.backup.enabled);
        assert_eq!(c.backup.interval.0.as_secs(), 6 * 3600);
        assert_eq!(c.backup.keep, 3);
        assert_eq!(
            c.backup.dir_in(Path::new("/data")),
            Path::new("/srv/hobnail-backups")
        );
        for bad in [
            "interval = \"30s\"",
            "interval = \"31d\"",
            "keep = 0",
            "keep = 366",
            "dir = \" \"",
            "every = \"1d\"",
        ] {
            let e = parse(&format!("[backup]\n{bad}\n"), "c.toml").unwrap_err();
            assert!(e.contains("backup") || e.contains("every"), "{bad}: {e}");
        }
    }
}
