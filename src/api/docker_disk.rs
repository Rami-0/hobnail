//! `GET /api/v1/docker/disk`: what `docker system df` would say, and what
//! could be reclaimed. Read only: the page shows the prune commands and
//! Hobnail never runs them.
//!
//! `/system/df` sizes every layer and volume, which takes seconds on a
//! quiet host and minutes on a big one (~100 s for 140 GB of images with
//! the containerd store), longer than a browser waits for one request. So a
//! request never waits for Docker: it starts one measurement in the
//! background when there is none (single flight) and answers at once with
//! the last summary (`measuring` says another is on its way) or, before the
//! first one, `503 docker_measuring`, which the page polls. The summary is
//! measured again when a view asks and it is over half an hour old;
//! `?refresh=1` measures again when it is at least a minute old, or a
//! failure at least ten seconds old. Nothing schedules it; only a page or a
//! board tile that asks does. With `[docker] enabled = false` the socket is
//! never asked.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use hyper::{Response, StatusCode};
use serde::Serialize;

use super::error::ApiError;
use crate::docker::{DiskSummary, GetError};
use crate::http::server::Body;
use crate::state::AppState;

/// A summary older than this is measured again when a view asks.
pub const FRESH: Duration = Duration::from_secs(1800);
/// The shortest gap between two measurements asked for with `?refresh=1`.
pub const REFRESH_GAP: Duration = Duration::from_secs(60);
/// How long a failure is served before Docker is asked again.
const FAILED: Duration = Duration::from_secs(60);
/// The shortest gap before `?refresh=1` (Try again) asks again after a failure.
pub const RETRY_GAP: Duration = Duration::from_secs(10);
/// A measurement that has not reported back after this long is given up on
/// (the read ends by `DF_TIMEOUT` on its own; this only guards the flag).
const STUCK: Duration = Duration::from_secs(crate::docker::DF_TIMEOUT.as_secs() + 30);
/// Stack of the measuring thread: the JSON parse is not deep.
const DF_STACK: usize = 256 * 1024;

/// One measurement, as kept.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Measured {
    /// Unix seconds when Docker answered.
    pub at: u64,
    pub summary: DiskSummary,
}

/// The answer: the last summary, and whether a newer one is being measured.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct DockerDisk {
    /// Unix seconds when Docker answered.
    pub at: u64,
    pub summary: DiskSummary,
    /// Docker is measuring again now; ask again in a few seconds.
    pub measuring: bool,
    /// The last measurement since this summary failed: why, in plain words.
    pub last_error: Option<String>,
}

/// What a request gets right now.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Reply {
    Ready(DockerDisk),
    /// No summary yet; the first is being measured.
    Measuring,
    Failed(ApiError),
}

/// The last summary and the last failure since it, each with when it ended,
/// and when the measurement under way started.
#[derive(Default)]
struct Slots {
    ok: Option<(Instant, Arc<Measured>)>,
    failed: Option<(Instant, ApiError)>,
    running: Option<Instant>,
}

/// The one cached summary.
#[derive(Default)]
pub struct DiskCache(Mutex<Slots>);

impl DiskCache {
    fn slots(&self) -> std::sync::MutexGuard<'_, Slots> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// What to answer at `now`, and whether the caller must start a
    /// measurement (then it calls [`DiskCache::finish`] when it ends).
    pub fn poll(&self, now: Instant, refresh: bool) -> (Reply, bool) {
        let mut s = self.slots();
        let age = |at: Instant| now.saturating_duration_since(at);
        if s.running.is_some_and(|at| age(at) >= STUCK) {
            s.running = None;
        }
        let blocked = s.failed.as_ref().is_some_and(|(at, _)| {
            let age = age(*at);
            age < FAILED && !(refresh && age >= RETRY_GAP)
        });
        let wanted = match &s.ok {
            None => true,
            Some((at, _)) => age(*at) >= FRESH || (refresh && age(*at) >= REFRESH_GAP),
        };
        let start = s.running.is_none() && !blocked && wanted;
        if start {
            s.running = Some(now);
        }
        let reply = match (&s.ok, &s.failed) {
            (Some((_, m)), failed) => Reply::Ready(DockerDisk {
                at: m.at,
                summary: m.summary.clone(),
                measuring: s.running.is_some(),
                last_error: failed.as_ref().map(|(_, e)| e.message.clone()),
            }),
            (None, _) if s.running.is_some() => Reply::Measuring,
            (None, Some((_, e))) => Reply::Failed(e.clone()),
            (None, None) => Reply::Measuring,
        };
        (reply, start)
    }

    /// A measurement ended at `now`.
    pub fn finish(&self, now: Instant, outcome: Result<Measured, ApiError>) {
        let mut s = self.slots();
        s.running = None;
        match outcome {
            Ok(m) => {
                s.ok = Some((now, Arc::new(m)));
                s.failed = None;
            }
            // The summary stays and is still served, with the failure beside it.
            Err(e) => s.failed = Some((now, e)),
        }
    }
}

fn measuring() -> ApiError {
    ApiError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "docker_measuring",
        "Docker is measuring its disk use. On a host with many images this takes a minute or two.",
    )
}

fn unavailable() -> ApiError {
    ApiError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "docker_unavailable",
        "Docker is not reachable, so its disk use is unknown.",
    )
}

/// Docker answered, but not with a disk summary Hobnail can read (an error
/// status, a body over the limit, JSON that does not parse).
fn unreadable() -> ApiError {
    ApiError::new(
        StatusCode::BAD_GATEWAY,
        "docker_disk_unreadable",
        "Docker answered, but its disk use could not be read.",
    )
}

/// The socket (a socket proxy's access list) refuses `/system/df`: asking
/// again does not help, a setting does.
fn forbidden() -> ApiError {
    ApiError::new(
        StatusCode::BAD_GATEWAY,
        "docker_disk_forbidden",
        "The Docker socket does not allow reading disk use (/system/df). Behind a socket proxy such as tecnativa/docker-socket-proxy, set SYSTEM=1.",
    )
}

fn disabled() -> ApiError {
    ApiError::new(
        StatusCode::CONFLICT,
        "docker_disabled",
        "Docker discovery is off in the config, so its disk use is not measured.",
    )
}

fn too_slow() -> ApiError {
    ApiError::new(
        StatusCode::GATEWAY_TIMEOUT,
        "docker_timeout",
        "Docker took too long to measure its disk use.",
    )
}

/// Ask Docker once. The error keeps no socket path or Docker message: this
/// is a Viewer route. The blocking read ends by `DF_TIMEOUT` on its own and
/// runs on a thread of its own, not the runtime's two blocking threads:
/// a slow Docker (`/system/df` can take most of a minute on a busy host)
/// never holds up sign-in, the Host page or container details. It is
/// awaited to the end (the cache's lock is held meanwhile), so at most one
/// such thread exists.
async fn measure(socket: String) -> Result<Measured, ApiError> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let spawned = std::thread::Builder::new()
        .name("docker-df".into())
        .stack_size(DF_STACK)
        .spawn(move || {
            let _ = tx.send(crate::docker::system_df_blocking(&socket));
        });
    if spawned.is_err() {
        return Err(unavailable());
    }
    match rx.await {
        Err(_) => Err(ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal",
            "the request failed",
        )),
        Ok(Err(GetError::TimedOut)) => Err(too_slow()),
        Ok(Err(GetError::Unreadable(_))) => Err(unreadable()),
        Ok(Err(GetError::Forbidden(_))) => Err(forbidden()),
        Ok(Err(GetError::Unreachable(_))) => Err(unavailable()),
        Ok(Ok(usage)) => Ok(Measured {
            at: crate::util::unix_now(),
            summary: crate::docker::reclaimable(&usage),
        }),
    }
}

pub(super) async fn get(state: &Arc<AppState>, query: &str) -> Response<Body> {
    // Checked on every request, before the cache: turning Docker off stops
    // the socket calls at once, and turning it back on is not held up by a
    // cached refusal.
    if !state.config.current().docker.enabled {
        return disabled().response();
    }
    let refresh = query.split('&').any(|pair| pair == "refresh=1");
    let (reply, start) = state.docker_disk.poll(Instant::now(), refresh);
    if start {
        // Its own task: nobody waits for it, and a viewer who leaves does
        // not cancel it.
        let st = state.clone();
        tokio::spawn(async move {
            let outcome = measure(st.env.docker_socket.clone()).await;
            st.docker_disk.finish(Instant::now(), outcome);
        });
    }
    match reply {
        Reply::Ready(disk) => super::json(StatusCode::OK, &disk),
        Reply::Measuring => measuring().response(),
        Reply::Failed(error) => error.response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn m(at: u64) -> Result<Measured, ApiError> {
        Ok(Measured {
            at,
            summary: DiskSummary::default(),
        })
    }

    /// A cache on a virtual clock (`at(secs)`).
    struct Clocked {
        cache: DiskCache,
        t0: Instant,
    }

    impl Clocked {
        fn new() -> Self {
            Self {
                cache: DiskCache::default(),
                t0: Instant::now(),
            }
        }
        fn at(&self, secs: u64) -> Instant {
            self.t0 + Duration::from_secs(secs)
        }
        fn poll(&self, secs: u64, refresh: bool) -> (Reply, bool) {
            self.cache.poll(self.at(secs), refresh)
        }
        fn finish(&self, secs: u64, outcome: Result<Measured, ApiError>) {
            self.cache.finish(self.at(secs), outcome);
        }
        /// The summary's `at` and whether it is measuring again.
        fn ready(&self, secs: u64, refresh: bool) -> (u64, bool, bool) {
            match self.poll(secs, refresh) {
                (Reply::Ready(d), start) => (d.at, d.measuring, start),
                other => panic!("not ready at {secs}: {other:?}"),
            }
        }
    }

    #[test]
    fn the_first_request_starts_one_measurement_and_nobody_waits() {
        let c = Clocked::new();
        assert_eq!(c.poll(0, false), (Reply::Measuring, true));
        // Others asking meanwhile do not start another.
        assert_eq!(c.poll(5, false), (Reply::Measuring, false));
        assert_eq!(c.poll(6, true), (Reply::Measuring, false));
        c.finish(100, m(1));
        assert_eq!(c.ready(101, false), (1, false, false));
    }

    #[test]
    fn stale_and_refresh_measure_again_while_serving_the_summary() {
        let c = Clocked::new();
        c.poll(0, false);
        c.finish(0, m(1));
        assert_eq!(
            c.ready(30, true),
            (1, false, false),
            "refresh within a minute"
        );
        assert_eq!(c.ready(1799, false), (1, false, false));
        assert_eq!(c.ready(90, true), (1, true, true), "refresh after a minute");
        assert_eq!(c.ready(95, true), (1, true, false), "one at a time");
        c.finish(190, m(2));
        assert_eq!(c.ready(191, false), (2, false, false));
        // Half an hour after: measured again on a plain read.
        assert_eq!(c.ready(1990, false), (2, true, true));
    }

    #[test]
    fn failures_are_kept_a_minute_and_retried_after_ten_seconds() {
        let c = Clocked::new();
        c.poll(0, false);
        c.finish(60, Err(too_slow()));
        assert_eq!(c.poll(61, false), (Reply::Failed(too_slow()), false));
        assert_eq!(
            c.poll(65, true),
            (Reply::Failed(too_slow()), false),
            "retry within ten seconds"
        );
        assert_eq!(
            c.poll(71, true),
            (Reply::Measuring, true),
            "retry after ten seconds"
        );
        c.finish(80, Err(unavailable()));
        assert_eq!(c.poll(100, false), (Reply::Failed(unavailable()), false));
        assert_eq!(c.poll(141, false), (Reply::Measuring, true), "a minute on");
    }

    #[test]
    fn a_failed_refresh_keeps_the_summary_and_says_why() {
        let c = Clocked::new();
        c.poll(0, false);
        c.finish(0, m(1));
        assert!(c.poll(61, true).1);
        c.finish(70, Err(too_slow()));
        let (Reply::Ready(d), start) = c.poll(71, false) else {
            panic!()
        };
        assert!(!start && !d.measuring);
        assert_eq!(d.at, 1);
        assert_eq!(d.last_error.as_deref(), Some(too_slow().message.as_str()));
        // A success clears it.
        assert!(c.poll(81, true).1);
        c.finish(90, m(2));
        let (Reply::Ready(d), _) = c.poll(91, false) else {
            panic!()
        };
        assert_eq!((d.at, d.last_error), (2, None));
    }

    #[test]
    fn a_measurement_that_never_reports_is_given_up() {
        let c = Clocked::new();
        assert!(c.poll(0, false).1);
        assert!(!c.poll(STUCK.as_secs() - 1, false).1);
        assert!(c.poll(STUCK.as_secs(), false).1);
    }

    #[tokio::test]
    async fn an_unreachable_socket_is_unavailable_without_its_path() {
        let path = "/nonexistent/hobnail-test/docker.sock".to_string();
        let error = measure(path).await.unwrap_err();
        assert_eq!(error.status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(error.code, "docker_unavailable");
        assert!(!error.message.contains("nonexistent"), "{}", error.message);
    }

    #[tokio::test]
    async fn an_error_answer_is_unreadable_not_unreachable() {
        use std::io::{Read, Write};
        let path = std::env::temp_dir().join(format!("rh-dd-500-{}.sock", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let listener = std::os::unix::net::UnixListener::bind(&path).unwrap();
        let serve = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut buf = [0u8; 512];
            let _ = s.read(&mut buf);
            let _ = s.write_all(b"HTTP/1.0 500 Internal Server Error\r\n\r\n{\"message\":\"/var/lib/docker: boom\"}");
        });
        let error = measure(path.to_string_lossy().into_owned())
            .await
            .unwrap_err();
        serve.join().unwrap();
        let _ = std::fs::remove_file(&path);
        assert_eq!(error.status, StatusCode::BAD_GATEWAY);
        assert_eq!(error.code, "docker_disk_unreadable");
        assert!(!error.message.contains("/var/lib"), "{}", error.message);
    }

    /// A socket proxy that does not allow `/system/df` (tecnativa's without
    /// `SYSTEM=1`): its own code, which says what to change.
    #[tokio::test]
    async fn a_refusing_proxy_is_forbidden_not_unreadable() {
        use std::io::{Read, Write};
        let path = std::env::temp_dir().join(format!("rh-dd-403-{}.sock", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let listener = std::os::unix::net::UnixListener::bind(&path).unwrap();
        let serve = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut buf = [0u8; 512];
            let _ = s.read(&mut buf);
            let _ = s.write_all(b"HTTP/1.0 403 Forbidden\r\nContent-Type: text/html\r\n\r\n<html><body><h1>403 Forbidden</h1>Request forbidden by administrative rules.</body></html>");
        });
        let error = measure(path.to_string_lossy().into_owned())
            .await
            .unwrap_err();
        serve.join().unwrap();
        let _ = std::fs::remove_file(&path);
        assert_eq!(error.status, StatusCode::BAD_GATEWAY);
        assert_eq!(error.code, "docker_disk_forbidden");
        assert!(error.message.contains("SYSTEM=1"), "{}", error.message);
    }
}
