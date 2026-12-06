//! Database snapshots: `[backup]` on a schedule, and `hobnail backup [dir]`.
//!
//! A snapshot is a folder `hobnail-YYYYMMDD-HHMMSSZ` (UTC) holding
//! `hobnail.db` and, when they exist, copies of `config.toml` and
//! `custom.css`. It is written as `.hobnail-…partial` and renamed when
//! complete, so a folder with the final name is always a whole snapshot.
//!
//! The database is copied with SQLite's online backup API on a separate
//! connection, inside one read transaction: in WAL mode the server keeps
//! writing while it runs, the copy is the state at its start, and the copy
//! never restarts. It goes `STEP_PAGES` pages at a time, and the copy is
//! flushed to disk after each step. That bounds the dirty page cache, which
//! counts against the container's memory limit: `VACUUM INTO` (no fsync
//! until the end) got a 20 MiB container OOM-killed copying a 40 MB
//! database. Each connection's page cache is 512 KiB.
//!
//! Retention deletes only folders whose name is exactly a snapshot name, and
//! only the files a snapshot holds; a folder with anything else in it stays.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use rusqlite::{Connection, OpenFlags};

use crate::config::BackupConfig;
use crate::state::AppState;

pub const MIN_INTERVAL: Duration = Duration::from_secs(60);
pub const MAX_INTERVAL: Duration = Duration::from_secs(30 * 86_400);
/// After a failure, try again after this long (or the interval, if shorter).
const RETRY_SECS: u64 = 3600;
/// The scheduler checks at least this often (config changes apply by then).
const CHECK_MAX: Duration = Duration::from_secs(600);
const CHECK_MIN: Duration = Duration::from_secs(30);
/// A partial folder this old is left over from a crash.
const STALE_PARTIAL_SECS: u64 = 3600;

const PREFIX: &str = "hobnail-";
const PARTIAL: &str = ".partial";
pub const DB_FILE: &str = "hobnail.db";
/// Every file a snapshot may hold. Retention removes these and nothing else.
const FILES: [&str; 3] = [DB_FILE, "config.toml", "custom.css"];
/// Pages per backup step; the copy is flushed after each (1 MiB at 4 KiB).
const STEP_PAGES: i32 = 256;

/// What to copy.
pub struct Sources {
    pub db: PathBuf,
    pub config: PathBuf,
    pub css: PathBuf,
}

impl Sources {
    pub fn for_state(state: &AppState) -> Option<Self> {
        Some(Self {
            db: state.db.path()?.to_path_buf(),
            config: state.env.config_path.clone(),
            css: state.env.data_dir.join("custom.css"),
        })
    }
}

/// A finished snapshot.
#[derive(Debug, Clone)]
pub struct Made {
    pub path: PathBuf,
    /// Size of the database copy.
    pub bytes: u64,
    pub user_version: i64,
    pub ms: u128,
}

/// The scheduler's last attempt (kept in memory; the folder is the record
/// of successful ones).
#[derive(Debug, Clone)]
pub struct Attempt {
    pub ts: u64,
    pub result: Result<Made, String>,
}

#[derive(Debug, Default)]
pub struct Status {
    pub last: Option<Attempt>,
}

impl Status {
    /// When the last attempt failed, and why.
    pub fn failure(&self) -> Option<(u64, &str)> {
        let a = self.last.as_ref()?;
        a.result.as_ref().err().map(|e| (a.ts, e.as_str()))
    }
}

/// `hobnail-20261205-030000Z` for that unix time.
pub fn name_for(unix: u64) -> String {
    let t = crate::util::fmt_utc(unix); // 2026-12-05T03:00:00Z
    let digits: String = t.chars().filter(char::is_ascii_digit).collect();
    format!("{PREFIX}{}-{}Z", &digits[..8], &digits[8..])
}

/// The unix time of a snapshot name, or None if `name` is not exactly one.
pub fn parse_name(name: &str) -> Option<u64> {
    let rest = name.strip_prefix(PREFIX)?.strip_suffix('Z')?;
    let b = rest.as_bytes();
    if b.len() != 15 || b[8] != b'-' {
        return None;
    }
    if !b[..8].iter().chain(&b[9..]).all(u8::is_ascii_digit) {
        return None;
    }
    let num = |r: std::ops::Range<usize>| rest[r].parse::<u64>().ok();
    let (y, mo, d) = (num(0..4)?, num(4..6)?, num(6..8)?);
    let (h, mi, s) = (num(9..11)?, num(11..13)?, num(13..15)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || s > 59 {
        return None;
    }
    let days = crate::util::days_from_civil(y as i64, mo as u32, d as u32);
    let unix = u64::try_from(days).ok()? * 86_400 + h * 3600 + mi * 60 + s;
    // Round trip: rejects 31 February and the like.
    (name_for(unix) == name).then_some(unix)
}

/// Snapshot folders in `dir`, newest first: `(unix time, path)`. Only real
/// folders (not symlinks) with an exact snapshot name count.
pub fn list(dir: &Path) -> Vec<(u64, PathBuf)> {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out: Vec<_> = rd
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| Some((parse_name(e.file_name().to_str()?)?, e.path())))
        .collect();
    out.sort_by_key(|e| std::cmp::Reverse(e.0));
    out
}

/// When the next snapshot is due (unix seconds).
pub fn due_at(newest: Option<u64>, failed: Option<u64>, interval: u64, now: u64) -> u64 {
    let mut due = newest.map_or(0, |t| t.min(now) + interval);
    if let Some(f) = failed.filter(|f| newest.is_none_or(|t| *f >= t)) {
        due = due.max(f + interval.min(RETRY_SECS));
    }
    due
}

fn mkdir_private(path: &Path, recursive: bool) -> std::io::Result<()> {
    let mut b = std::fs::DirBuilder::new();
    b.recursive(recursive);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        b.mode(0o700);
    }
    b.create(path)
}

fn create_private(path: &Path) -> std::io::Result<std::fs::File> {
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    o.open(path)
}

fn sync_dir(path: &Path) {
    // Best effort: makes the rename durable on file systems that need it.
    if let Ok(d) = std::fs::File::open(path) {
        let _ = d.sync_all();
    }
}

/// Make one snapshot in `dir` (created 0700 if missing). Nothing is pruned.
pub fn snapshot(src: &Sources, dir: &Path, now: u64) -> Result<Made, String> {
    let t0 = std::time::Instant::now();
    if !src.db.is_file() {
        return Err(format!("{}: no database file", src.db.display()));
    }
    mkdir_private(dir, true).or_else(|e| match e.kind() {
        std::io::ErrorKind::AlreadyExists if dir.is_dir() => Ok(()),
        _ => Err(format!("create {}: {e}", dir.display())),
    })?;
    let name = name_for(now);
    let path = dir.join(&name);
    // lstat: a link with this name counts as taken, and is never followed.
    if std::fs::symlink_metadata(&path).is_ok() {
        return Err(format!("{} already exists", path.display()));
    }
    // A fresh name, created with create-new semantics (mkdir fails on any
    // existing path, link or not): an existing path is never reused.
    let tmp = dir.join(partial_name(&name));
    mkdir_private(&tmp, false).map_err(|e| format!("create {}: {e}", tmp.display()))?;
    let result = fill(src, &tmp).and_then(|(bytes, user_version)| {
        std::fs::rename(&tmp, &path).map_err(|e| format!("rename to {}: {e}", path.display()))?;
        sync_dir(dir);
        Ok(Made {
            path: path.clone(),
            bytes,
            user_version,
            ms: t0.elapsed().as_millis(),
        })
    });
    if result.is_err() {
        let _ = remove_snapshot(&tmp);
    }
    result
}

/// Write the files of a snapshot into the (new, empty) folder `to`.
fn fill(src: &Sources, to: &Path) -> Result<(u64, i64), String> {
    let out = to.join(DB_FILE);
    let e = |what: &str, e: &dyn std::fmt::Display| format!("{what}: {e}");
    // Created 0600 up front: the copy holds password and session hashes.
    // This handle flushes the copy between steps.
    let file = create_private(&out).map_err(|x| e("create the copy", &x))?;
    {
        // No CREATE flag: a missing database is an error, not a new file.
        // The connection never writes to the source.
        let from = Connection::open_with_flags(
            &src.db,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .map_err(|x| e("open the database", &x))?;
        from.busy_timeout(Duration::from_secs(10))
            .map_err(|x| e("open the database", &x))?;
        from.execute_batch("PRAGMA cache_size = -512; PRAGMA mmap_size = 0;")
            .map_err(|x| e("open the database", &x))?;
        // A temporary file until the rename: no journal, no syncs of its own.
        let mut to = Connection::open_with_flags(
            &out,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .map_err(|x| e("open the copy", &x))?;
        to.execute_batch(
            "PRAGMA cache_size = -512; PRAGMA mmap_size = 0;
             PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;",
        )
        .map_err(|x| e("open the copy", &x))?;
        // One read transaction for the whole copy: a fixed snapshot, so
        // the server's writes in between never restart the backup.
        from.execute_batch("BEGIN")
            .map_err(|x| e("read the database", &x))?;
        from.query_row("SELECT count(*) FROM sqlite_schema", [], |r| {
            r.get::<_, i64>(0)
        })
        .map_err(|x| e("read the database", &x))?;
        let b = rusqlite::backup::Backup::new(&from, &mut to)
            .map_err(|x| e("copy the database", &x))?;
        let mut waits = 0;
        loop {
            use rusqlite::backup::StepResult;
            match b.step(STEP_PAGES).map_err(|x| e("copy the database", &x))? {
                StepResult::Done => break,
                StepResult::More => {
                    file.sync_data().map_err(|x| e("sync the copy", &x))?;
                }
                // Not expected with the snapshot held; bounded all the same.
                _ if waits < 200 => {
                    waits += 1;
                    std::thread::sleep(Duration::from_millis(50));
                }
                _ => return Err("copy the database: busy for 10 s".into()),
            }
        }
        drop(b);
        let _ = from.execute_batch("COMMIT");
    }
    // The backup copies the source's WAL marker (header bytes 18 and 19 =
    // 2). The copy has no WAL: mark it rollback mode (1), as `PRAGMA
    // journal_mode = DELETE` would, so opening a snapshot with sqlite3
    // leaves no -wal or -shm next to it. A restored file goes back to WAL
    // when the server opens it.
    #[cfg(unix)]
    {
        use std::os::unix::fs::FileExt;
        let mut head = [0u8; 2];
        std::fs::File::open(&out)
            .and_then(|f| f.read_exact_at(&mut head, 18))
            .map_err(|x| e("read the copy", &x))?;
        if head == [2, 2] {
            file.write_all_at(&[1, 1], 18)
                .map_err(|x| e("write the copy", &x))?;
        }
    }
    file.sync_all().map_err(|x| e("sync the copy", &x))?;
    let bytes = file.metadata().map(|m| m.len()).unwrap_or(0);
    drop(file);
    let user_version = check(&out)?;
    for (from, name) in [(&src.config, "config.toml"), (&src.css, "custom.css")] {
        match std::fs::File::open(from) {
            Ok(mut f) => {
                let mut w = create_private(&to.join(name)).map_err(|x| e(name, &x))?;
                std::io::copy(&mut f, &mut w).map_err(|x| e(name, &x))?;
                w.sync_all().map_err(|x| e(name, &x))?;
            }
            Err(x) if x.kind() == std::io::ErrorKind::NotFound => {}
            Err(x) => return Err(e(name, &x)),
        }
    }
    sync_dir(to);
    Ok((bytes, user_version))
}

/// Open a copy without touching it (no -wal or -shm next to it), run a
/// quick check, and return its `user_version`.
pub fn check(path: &Path) -> Result<i64, String> {
    let s = path
        .to_str()
        .ok_or_else(|| format!("{}: path is not UTF-8", path.display()))?;
    let mut uri = String::from("file:");
    for c in s.chars() {
        match c {
            '%' => uri.push_str("%25"),
            '?' => uri.push_str("%3f"),
            '#' => uri.push_str("%23"),
            c => uri.push(c),
        }
    }
    uri.push_str("?immutable=1");
    let conn = Connection::open_with_flags(
        &uri,
        OpenFlags::SQLITE_OPEN_READ_ONLY
            | OpenFlags::SQLITE_OPEN_URI
            | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("check the copy: {e}"))?;
    let _ = conn.execute_batch("PRAGMA cache_size = -512; PRAGMA mmap_size = 0;");
    let ok: String = conn
        .query_row("PRAGMA quick_check(1)", [], |r| r.get(0))
        .map_err(|e| format!("check the copy: {e}"))?;
    if ok != "ok" {
        return Err(format!("check the copy: {ok}"));
    }
    conn.query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(|e| format!("check the copy: {e}"))
}

/// `.hobnail-20261205-030000Z-1a2b3c4d.partial`: the snapshot name, a
/// random suffix, and the partial marker.
fn partial_name(name: &str) -> String {
    use ring::rand::SecureRandom;
    let mut r = [0u8; 4];
    let suffix = match ring::rand::SystemRandom::new().fill(&mut r) {
        Ok(()) => u32::from_be_bytes(r),
        // mkdir still refuses an existing path; this only picks the name.
        Err(_) => std::process::id().rotate_left(16) ^ crate::util::unix_now() as u32,
    };
    format!(".{name}-{suffix:08x}{PARTIAL}")
}

/// True for a name `partial_name` makes.
fn is_partial_name(n: &str) -> bool {
    let Some(rest) = n.strip_prefix('.').and_then(|n| n.strip_suffix(PARTIAL)) else {
        return false;
    };
    let Some((name, suffix)) = rest.rsplit_once('-') else {
        return false;
    };
    suffix.len() == 8 && suffix.bytes().all(|b| b.is_ascii_hexdigit()) && parse_name(name).is_some()
}

/// Remove a snapshot folder: its known files, then the folder itself. Only
/// a real folder (not a link to one) holding nothing but regular files with
/// snapshot names qualifies; otherwise nothing is removed at all. Links are
/// never followed.
fn remove_snapshot(path: &Path) -> Result<(), String> {
    let md = std::fs::symlink_metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if !md.file_type().is_dir() {
        return Err(format!("{} is not a folder; kept", path.display()));
    }
    let rd = std::fs::read_dir(path).map_err(|e| format!("read {}: {e}", path.display()))?;
    for entry in rd {
        let entry = entry.map_err(|e| format!("read {}: {e}", path.display()))?;
        let known = entry
            .file_name()
            .to_str()
            .is_some_and(|n| FILES.contains(&n))
            && entry.file_type().is_ok_and(|t| t.is_file());
        if !known {
            return Err(format!(
                "{} holds {:?}, which is not part of a snapshot; kept",
                path.display(),
                entry.file_name()
            ));
        }
    }
    for f in FILES {
        match std::fs::remove_file(path.join(f)) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("remove {}: {e}", path.join(f).display())),
        }
    }
    std::fs::remove_dir(path).map_err(|e| format!("remove {}: {e}", path.display()))
}

/// Keep the `keep` newest snapshots in `dir`, delete older ones, and clear
/// partial folders left by a crash. Returns the names removed.
pub fn prune(dir: &Path, keep: usize) -> Vec<String> {
    let mut removed = Vec::new();
    for (_, path) in list(dir).into_iter().skip(keep.max(1)) {
        match remove_snapshot(&path) {
            Ok(()) => removed.push(
                path.file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into(),
            ),
            Err(e) => crate::warn!("backup retention skipped a folder", error = e),
        }
    }
    if let Ok(rd) = std::fs::read_dir(dir) {
        for entry in rd.flatten() {
            let name = entry.file_name();
            let Some(n) = name.to_str() else { continue };
            let is_partial = is_partial_name(n);
            // DirEntry::metadata and file_type do not follow links.
            let old = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|m| m.elapsed().ok())
                .is_some_and(|age| age.as_secs() >= STALE_PARTIAL_SECS);
            if is_partial
                && old
                && entry.file_type().is_ok_and(|t| t.is_dir())
                && remove_snapshot(&entry.path()).is_ok()
            {
                removed.push(n.to_owned());
            }
        }
    }
    removed
}

/// What one scheduler step did.
#[derive(Debug)]
pub enum Step {
    /// `[backup] enabled = false`, or no database file.
    Off,
    /// Not due; check again after this long.
    Wait(Duration),
    /// Tried; the attempt, and the snapshots retention removed.
    Ran(Attempt, Vec<String>),
}

/// Decide, and back up when due. Pure apart from the file system.
pub fn step(
    cfg: &BackupConfig,
    src: Option<&Sources>,
    data_dir: &Path,
    failed: Option<u64>,
    now: u64,
) -> Step {
    let Some(src) = src.filter(|_| cfg.enabled) else {
        return Step::Off;
    };
    let dir = cfg.dir_in(data_dir);
    let interval = cfg.interval.0.as_secs().max(MIN_INTERVAL.as_secs());
    let due = due_at(list(&dir).first().map(|n| n.0), failed, interval, now);
    if due > now {
        return Step::Wait(Duration::from_secs(due - now));
    }
    let result = snapshot(src, &dir, now);
    let removed = if result.is_ok() {
        prune(&dir, cfg.keep as usize)
    } else {
        Vec::new()
    };
    Step::Ran(Attempt { ts: now, result }, removed)
}

/// One scheduler step against the running server: log, record an event and
/// keep the status. Returns how long to wait before the next check.
pub fn tick(state: &AppState, now: u64) -> Duration {
    let cfg = state.config.current();
    let failed = state.backup.lock().unwrap().failure().map(|f| f.0);
    let src = Sources::for_state(state);
    match step(&cfg.backup, src.as_ref(), &state.env.data_dir, failed, now) {
        Step::Off => CHECK_MAX,
        Step::Wait(d) => d.clamp(CHECK_MIN, CHECK_MAX),
        Step::Ran(attempt, removed) => {
            match &attempt.result {
                Ok(m) => {
                    let name = m.path.file_name().unwrap_or_default().to_string_lossy();
                    crate::info!(
                        "backup done",
                        path = m.path.display(),
                        bytes = m.bytes,
                        ms = m.ms,
                        user_version = m.user_version,
                        removed = removed.len(),
                    );
                    state.db.record_event(
                        now as i64,
                        "backup.done",
                        "info",
                        "",
                        &format!("{name} ({})", crate::util::human_bytes(m.bytes)),
                    );
                }
                Err(e) => {
                    crate::error!(
                        "backup failed",
                        dir = cfg.backup.dir_in(&state.env.data_dir).display(),
                        error = e
                    );
                    state
                        .db
                        .record_event(now as i64, "backup.failed", "error", "", e);
                }
            }
            state.backup.lock().unwrap().last = Some(attempt);
            state.changed("backup");
            CHECK_MIN
        }
    }
}

/// Background task: first check a minute after start, then as `tick` says.
/// Each step runs on the blocking pool.
pub async fn run(state: Arc<AppState>) {
    if !state.db.is_enabled() {
        return;
    }
    tokio::time::sleep(Duration::from_secs(60)).await;
    loop {
        let s = state.clone();
        let wait = tokio::task::spawn_blocking(move || tick(&s, crate::util::unix_now()))
            .await
            .unwrap_or(CHECK_MAX);
        tokio::time::sleep(wait).await;
    }
}

/// For Settings › Data collection (Admin).
pub fn status_json(state: &AppState) -> serde_json::Value {
    let cfg = state.config.current();
    let dir = cfg.backup.dir_in(&state.env.data_dir);
    let found = list(&dir);
    let status = state.backup.lock().unwrap();
    serde_json::json!({
        "enabled": cfg.backup.enabled,
        "dir": dir.display().to_string(),
        "interval_secs": cfg.backup.interval.0.as_secs(),
        "keep": cfg.backup.keep,
        "count": found.len(),
        "last_ts": found.first().map(|f| f.0),
        "failed": status.failure().map(|(ts, error)| serde_json::json!({"ts": ts, "error": error})),
    })
}

/// `hobnail backup [dir]`: one snapshot now, into `dir` or the configured
/// folder. Prints the folder made. Retention is left to the server.
pub fn cli(args: &[String]) -> i32 {
    if args.len() > 1 || args.first().is_some_and(|a| a.starts_with('-')) {
        eprintln!("usage: hobnail backup [dir]");
        return 2;
    }
    let data_dir = PathBuf::from(std::env::var("RH_DATA_DIR").unwrap_or_else(|_| "./data".into()));
    let config = std::env::var("RH_CONFIG")
        .map(PathBuf::from)
        .unwrap_or_else(|_| data_dir.join("config.toml"));
    let dir = match args.first() {
        Some(d) => PathBuf::from(d),
        None => {
            let cfg = match std::fs::read_to_string(&config) {
                Ok(text) => match crate::config::parse(&text, &config.display().to_string()) {
                    Ok(c) => c.backup,
                    Err(e) => {
                        eprintln!("backup: {e}; using the default folder");
                        BackupConfig::default()
                    }
                },
                Err(_) => BackupConfig::default(),
            };
            cfg.dir_in(&data_dir)
        }
    };
    let src = Sources {
        db: crate::db::path_from_env(),
        config,
        css: data_dir.join("custom.css"),
    };
    match snapshot(&src, &dir, crate::util::unix_now()) {
        Ok(m) => {
            println!(
                "{} ({} bytes, schema {}, {} ms)",
                m.path.display(),
                m.bytes,
                m.user_version,
                m.ms
            );
            0
        }
        Err(e) => {
            eprintln!("backup: {e}");
            1
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(tag: &str) -> PathBuf {
        use std::sync::atomic::{AtomicU64, Ordering};
        static N: AtomicU64 = AtomicU64::new(0);
        let d = std::env::temp_dir().join(format!(
            "rh-backup-{tag}-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// A data dir with a real database (open, so in WAL mode with a -wal
    /// file holding recent writes) and a config file.
    fn data_dir() -> (PathBuf, crate::db::Db, Sources) {
        let dir = temp("data");
        let db = crate::db::Db::open(&dir.join(DB_FILE)).unwrap();
        db.record_event(1, "app.start", "info", "", "fixture");
        std::fs::write(dir.join("config.toml"), "[page]\ntitle = \"t\"\n").unwrap();
        let src = Sources {
            db: dir.join(DB_FILE),
            config: dir.join("config.toml"),
            css: dir.join("custom.css"),
        };
        (dir, db, src)
    }

    const T: u64 = 1_796_443_200; // 2026-12-05T04:00:00Z

    #[test]
    fn names_round_trip_and_nothing_else_matches() {
        assert_eq!(name_for(T), "hobnail-20261205-040000Z");
        assert_eq!(parse_name("hobnail-20261205-040000Z"), Some(T));
        for t in [0, 951_782_400, T + 86_399] {
            assert_eq!(parse_name(&name_for(t)), Some(t));
        }
        for bad in [
            "hobnail-20261205-040000",
            "hobnail-20261205-040000Z.db",
            "hobnail-20261205040000Z",
            "hobnail-20260231-040000Z",
            "hobnail-20261205-246000Z",
            "Hobnail-20261205-040000Z",
            "x-hobnail-20261205-040000Z",
            "hobnail-2026120a-040000Z",
            ".hobnail-20261205-040000Z.partial",
            "hobnail.db",
        ] {
            assert_eq!(parse_name(bad), None, "{bad}");
        }
    }

    #[test]
    fn snapshot_is_a_valid_database_with_the_same_schema_version() {
        let (data, db, src) = data_dir();
        let live: i64 = db
            .dashboard(|c| c.query_row("PRAGMA user_version", [], |r| r.get(0)))
            .unwrap();
        let out = data.join("backups");
        let made = snapshot(&src, &out, T).unwrap();
        assert_eq!(made.path, out.join("hobnail-20261205-040000Z"));
        assert_eq!(made.user_version, live);
        assert!(made.bytes > 0);
        let copy = made.path.join(DB_FILE);
        // A rollback-mode file (header bytes 18 and 19 are 1): opening it
        // with sqlite3 leaves no -wal or -shm in the snapshot folder.
        let head = std::fs::read(&copy).unwrap();
        assert_eq!((head[18], head[19]), (1, 1));
        // A plain open, as after a restore: the schema and the row are there.
        let restored = crate::db::Db::open(&copy).unwrap();
        let events = restored.events(&Default::default());
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].detail, "fixture");
        assert_eq!(
            std::fs::read_to_string(made.path.join("config.toml")).unwrap(),
            "[page]\ntitle = \"t\"\n"
        );
        assert!(
            !made.path.join("custom.css").exists(),
            "absent: not made up"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(&copy), 0o600);
            assert_eq!(mode(&made.path.join("config.toml")), 0o600);
            assert_eq!(mode(&made.path), 0o700);
            assert_eq!(mode(&out), 0o700);
        }
        // The live database is untouched and still writable.
        db.record_event(2, "app.start", "info", "", "after");
        assert_eq!(db.events(&Default::default()).len(), 2);
        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn snapshot_goes_through_a_partial_folder_and_cleans_up_on_failure() {
        let (data, _db, src) = data_dir();
        let out = data.join("backups");
        // The final name already exists: refused, and no partial is left.
        std::fs::create_dir_all(out.join(name_for(T))).unwrap();
        assert!(snapshot(&src, &out, T)
            .unwrap_err()
            .contains("already exists"));
        let names = |d: &Path| {
            let mut v: Vec<String> = std::fs::read_dir(d)
                .unwrap()
                .map(|e| e.unwrap().file_name().into_string().unwrap())
                .collect();
            v.sort();
            v
        };
        assert_eq!(names(&out), vec![name_for(T)]);
        // A failed copy (no database) leaves no folder with a final name.
        let missing = Sources {
            db: data.join("nope.db"),
            config: src.config.clone(),
            css: src.css.clone(),
        };
        assert!(snapshot(&missing, &out, T + 1).is_err());
        assert_eq!(names(&out), vec![name_for(T)]);
        // A partial left by a crash is not reused; retention clears it
        // once it is an hour old, not before.
        let tmp = out.join(partial_name(&name_for(T + 2)));
        assert!(is_partial_name(tmp.file_name().unwrap().to_str().unwrap()));
        std::fs::create_dir_all(&tmp).unwrap();
        std::fs::write(tmp.join(DB_FILE), b"half").unwrap();
        let made = snapshot(&src, &out, T + 2).unwrap();
        assert!(tmp.is_dir());
        assert!(check(&made.path.join(DB_FILE)).is_ok());
        assert!(prune(&out, 7).is_empty(), "too young to be a crash");
        let hour_ago = std::time::SystemTime::now() - Duration::from_secs(2 * STALE_PARTIAL_SECS);
        std::fs::File::open(&tmp)
            .unwrap()
            .set_modified(hour_ago)
            .unwrap();
        assert_eq!(
            prune(&out, 7),
            vec![tmp.file_name().unwrap().to_str().unwrap()]
        );
        assert_eq!(names(&out), vec![name_for(T), name_for(T + 2)]);
        let _ = std::fs::remove_dir_all(&data);
    }

    /// Links named like a snapshot or a partial are never followed: cleanup,
    /// retention and a new snapshot leave them and their targets alone.
    #[cfg(unix)]
    #[test]
    fn links_are_never_followed() {
        use std::os::unix::fs::symlink;
        let (data, _db, src) = data_dir();
        let out = data.join("backups");
        std::fs::create_dir_all(&out).unwrap();
        // Outside the backup folder, shaped like a snapshot.
        let outside = temp("outside");
        std::fs::write(outside.join(DB_FILE), b"precious").unwrap();
        let old = std::time::SystemTime::now() - Duration::from_secs(2 * STALE_PARTIAL_SECS);
        std::fs::File::open(&outside)
            .unwrap()
            .set_modified(old)
            .unwrap();
        let partial = out.join(format!(".{}-0000abcd{PARTIAL}", name_for(T - 7200)));
        let snap = out.join(name_for(T - 86_400));
        let taken = out.join(name_for(T));
        for link in [&partial, &snap, &taken] {
            symlink(&outside, link).unwrap();
        }
        // Real snapshots so that retention reaches the link's position.
        for i in 1..=3 {
            let d = out.join(name_for(T + i));
            std::fs::create_dir_all(&d).unwrap();
            std::fs::write(d.join(DB_FILE), b"x").unwrap();
        }
        assert!(snapshot(&src, &out, T)
            .unwrap_err()
            .contains("already exists"));
        let removed = prune(&out, 1);
        assert_eq!(removed, vec![name_for(T + 2), name_for(T + 1)]);
        assert!(remove_snapshot(&partial)
            .unwrap_err()
            .contains("not a folder"));
        for link in [&partial, &snap, &taken] {
            assert!(link.is_symlink(), "{}", link.display());
        }
        assert_eq!(std::fs::read(outside.join(DB_FILE)).unwrap(), b"precious");
        let _ = std::fs::remove_dir_all(&data);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[test]
    fn retention_keeps_the_newest_and_never_touches_other_files() {
        let dir = temp("prune");
        for i in 0..5 {
            let d = dir.join(name_for(T + i * 86_400));
            std::fs::create_dir_all(&d).unwrap();
            std::fs::write(d.join(DB_FILE), b"x").unwrap();
            std::fs::write(d.join("config.toml"), b"x").unwrap();
        }
        // Look-alikes and other people's things.
        std::fs::write(
            dir.join("hobnail-20200101-000000Z"),
            b"a file, not a folder",
        )
        .unwrap();
        std::fs::create_dir_all(dir.join("hobnail-20200101-000000Z.old")).unwrap();
        std::fs::create_dir_all(dir.join("my-backups")).unwrap();
        std::fs::write(dir.join("hobnail.db"), b"keep").unwrap();
        // An old snapshot with a file of the owner's inside: kept whole.
        let mine = dir.join("hobnail-20200102-000000Z");
        std::fs::create_dir_all(&mine).unwrap();
        std::fs::write(mine.join(DB_FILE), b"x").unwrap();
        std::fs::write(mine.join("notes.txt"), b"mine").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&mine, dir.join("hobnail-20190101-000000Z")).unwrap();

        let removed = prune(&dir, 2);
        assert_eq!(
            removed,
            vec![name_for(T + 2 * 86_400), name_for(T + 86_400), name_for(T)]
        );
        assert_eq!(
            list(&dir).iter().map(|e| e.0).collect::<Vec<_>>(),
            vec![T + 4 * 86_400, T + 3 * 86_400, 1_577_923_200]
        );
        assert!(dir.join("hobnail-20200101-000000Z").is_file());
        assert!(dir.join("hobnail-20200101-000000Z.old").is_dir());
        assert!(dir.join("my-backups").is_dir());
        assert!(dir.join("hobnail.db").is_file());
        assert!(mine.join("notes.txt").is_file());
        assert!(mine.join(DB_FILE).is_file(), "not even the known file");
        #[cfg(unix)]
        assert!(dir.join("hobnail-20190101-000000Z").is_symlink());
        // Keep can never be zero.
        prune(&dir, 0);
        assert_eq!(list(&dir).len(), 2, "the newest and the owner's folder");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn due_after_the_interval_and_retried_after_a_failure() {
        let day = 86_400;
        assert_eq!(due_at(None, None, day, T), 0, "no snapshot yet: now");
        assert_eq!(due_at(Some(T), None, day, T + 5), T + day);
        assert_eq!(
            due_at(Some(T + day), None, day, T),
            T + day,
            "clock went back"
        );
        assert_eq!(due_at(None, Some(T), day, T), T + RETRY_SECS);
        assert_eq!(due_at(Some(T - day), Some(T), day, T), T + RETRY_SECS);
        assert_eq!(
            due_at(Some(T), Some(T - 10), day, T),
            T + day,
            "older failure"
        );
        assert_eq!(due_at(None, Some(T), 60, T), T + 60, "short interval");
    }

    #[test]
    fn disabled_config_does_nothing() {
        let (data, _db, src) = data_dir();
        let cfg = BackupConfig {
            enabled: false,
            ..Default::default()
        };
        assert!(matches!(step(&cfg, Some(&src), &data, None, T), Step::Off));
        assert!(!data.join("backups").exists());
        // No database file: nothing either.
        assert!(matches!(
            step(&BackupConfig::default(), None, &data, None, T),
            Step::Off
        ));
        assert!(!data.join("backups").exists());
        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn step_backs_up_when_due_then_waits_and_prunes() {
        let (data, _db, src) = data_dir();
        let cfg = BackupConfig {
            keep: 2,
            interval: crate::util::Dur::secs(3600),
            ..Default::default()
        };
        for i in 0..3 {
            let Step::Ran(a, _) = step(&cfg, Some(&src), &data, None, T + i * 3600) else {
                panic!("due");
            };
            a.result.unwrap();
            match step(&cfg, Some(&src), &data, None, T + i * 3600 + 10) {
                Step::Wait(d) => assert_eq!(d.as_secs(), 3590),
                s => panic!("{s:?}"),
            }
        }
        let kept: Vec<_> = list(&data.join("backups")).iter().map(|e| e.0).collect();
        assert_eq!(kept, vec![T + 7200, T + 3600]);
        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn tick_records_the_outcome_for_the_owner() {
        let st = crate::testutil::state_with(vec![], "[backup]\ninterval = \"1h\"\n");
        assert_eq!(tick(&st, T), CHECK_MIN);
        let made = st.backup.lock().unwrap().last.clone().unwrap();
        assert!(made.result.is_ok());
        let j = status_json(&st);
        assert_eq!(j["count"], 1);
        assert_eq!(j["last_ts"], T);
        assert!(j["failed"].is_null());
        let events = st.db.events(&crate::db::EventFilter {
            kind_prefix: Some("backup.".into()),
            ..Default::default()
        });
        assert_eq!(events[0].kind, "backup.done");
        // Not due: a capped wait.
        assert_eq!(tick(&st, T + 60), CHECK_MAX);
        // A failure (the folder is a file) is kept, shown and retried later.
        std::fs::write(
            st.env.config_path.clone(),
            "[backup]\ninterval = \"1h\"\ndir = \"blocked\"\n",
        )
        .unwrap();
        st.config.reload();
        std::fs::write(st.env.data_dir.join("blocked"), b"").unwrap();
        tick(&st, T + 3600);
        let j = status_json(&st);
        assert_eq!(j["failed"]["ts"], T + 3600);
        assert!(j["failed"]["error"].as_str().unwrap().contains("blocked"));
        let events = st.db.events(&crate::db::EventFilter {
            kind_prefix: Some("backup.".into()),
            ..Default::default()
        });
        assert_eq!(
            (events[0].kind.as_str(), events[0].level.as_str()),
            ("backup.failed", "error")
        );
        assert_eq!(tick(&st, T + 3660), CHECK_MAX, "no retry right away");
        let _ = std::fs::remove_dir_all(&st.env.data_dir);
    }
}
