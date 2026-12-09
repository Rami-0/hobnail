//! `GET /api/v1/docker/disk`: what `docker system df` would say, and what
//! could be reclaimed. Read only: the page shows the prune commands and
//! Hobnail never runs them.
//!
//! `/system/df` sizes every layer and volume, which takes seconds on a big
//! host, so one summary is kept for ten minutes and computed by one request
//! at a time: viewers who ask while it runs wait for that answer (single
//! flight). Nothing schedules it; only a page or a board tile that asks
//! does. `?refresh=1` measures again when the summary is at least a minute
//! old, or a failure at least ten seconds old. A measurement that fails while
//! the last summary is still fresh answers only the one who asked: everyone
//! else keeps that summary. With `[docker] enabled = false` the socket is
//! never asked.

use std::future::Future;
use std::sync::Arc;
use std::time::{Duration, Instant};

use hyper::{Response, StatusCode};
use serde::Serialize;

use super::error::ApiError;
use crate::docker::{DiskSummary, GetError};
use crate::http::server::Body;
use crate::state::AppState;

/// How long a summary is served before Docker is asked again.
pub const FRESH: Duration = Duration::from_secs(600);
/// The shortest gap between two measurements asked for with `?refresh=1`.
pub const REFRESH_GAP: Duration = Duration::from_secs(60);
/// How long a failure is served before Docker is asked again.
const FAILED: Duration = Duration::from_secs(60);
/// The shortest gap before `?refresh=1` (Try again) asks again after a failure.
pub const RETRY_GAP: Duration = Duration::from_secs(10);
/// Stack of the measuring thread: the JSON parse is not deep.
const DF_STACK: usize = 256 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct DockerDisk {
    /// Unix seconds when Docker was asked.
    pub at: u64,
    pub summary: DiskSummary,
}

type Outcome = Result<Arc<DockerDisk>, ApiError>;

/// The last summary and the last failure since it, each with when it ended.
#[derive(Default)]
struct Slots {
    ok: Option<(Instant, Arc<DockerDisk>)>,
    failed: Option<(Instant, ApiError)>,
}

/// The one cached summary. The lock is held while Docker is asked, so
/// concurrent requests make one call.
#[derive(Default)]
pub struct DiskCache(tokio::sync::Mutex<Slots>);

impl DiskCache {
    /// The cached outcome, or `fetch`'s when there is none still fresh.
    /// Times are on `now`'s clock: a result is stamped `now` plus how long
    /// `fetch` took.
    pub async fn get<F, Fut>(&self, now: Instant, refresh: bool, fetch: F) -> Outcome
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = Outcome>,
    {
        let mut slots = self.0.lock().await;
        let age = |at: Instant| now.saturating_duration_since(at);
        let fresh = slots
            .ok
            .as_ref()
            .filter(|(at, _)| age(*at) < FRESH)
            .map(|(at, disk)| (age(*at), disk.clone()));
        if let Some((at, error)) = &slots.failed {
            let age = age(*at);
            if age < FAILED && !(refresh && age >= RETRY_GAP) {
                // A recent failure: Docker is not asked again yet, and a
                // summary still fresh is better than the error.
                return match fresh {
                    Some((_, disk)) => Ok(disk),
                    None => Err(error.clone()),
                };
            }
        }
        if let Some((age, disk)) = &fresh {
            if !(refresh && *age >= REFRESH_GAP) {
                return Ok(disk.clone());
            }
        }
        let started = Instant::now();
        let outcome = fetch().await;
        let at = now + started.elapsed();
        match &outcome {
            Ok(disk) => {
                *slots = Slots {
                    ok: Some((at, disk.clone())),
                    failed: None,
                }
            }
            // The summary stays: others keep it while it is fresh; only
            // this caller hears of the failure.
            Err(error) => slots.failed = Some((at, error.clone())),
        }
        outcome
    }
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
async fn measure(socket: String) -> Outcome {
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
        Ok(Ok(usage)) => Ok(Arc::new(DockerDisk {
            at: crate::util::unix_now(),
            summary: crate::docker::reclaimable(&usage),
        })),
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
    let st = state.clone();
    // Its own task: a viewer who leaves does not cancel the measurement
    // the others wait for.
    let task = tokio::spawn(async move {
        let socket = st.env.docker_socket.clone();
        st.docker_disk
            .get(Instant::now(), refresh, || measure(socket))
            .await
    });
    match task.await {
        Ok(Ok(disk)) => super::json(StatusCode::OK, &*disk),
        Ok(Err(error)) => error.response(),
        Err(_) => super::containers::internal(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn disk(at: u64) -> Outcome {
        Ok(Arc::new(DockerDisk {
            at,
            summary: DiskSummary::default(),
        }))
    }

    #[tokio::test]
    async fn concurrent_requests_make_one_call() {
        let cache = Arc::new(DiskCache::default());
        let calls = Arc::new(AtomicUsize::new(0));
        let ask = |cache: Arc<DiskCache>, calls: Arc<AtomicUsize>| async move {
            cache
                .get(Instant::now(), false, || async move {
                    calls.fetch_add(1, Ordering::SeqCst);
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    disk(1)
                })
                .await
        };
        let (a, b) = tokio::join!(
            ask(cache.clone(), calls.clone()),
            ask(cache.clone(), calls.clone())
        );
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(a.unwrap(), b.unwrap());
        // Still fresh: no call.
        ask(cache.clone(), calls.clone()).await.unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    /// A cache and a counting `get` on a virtual clock (`at(secs)`).
    struct Clocked {
        cache: DiskCache,
        calls: AtomicUsize,
        t0: Instant,
    }

    impl Clocked {
        fn new() -> Self {
            Self {
                cache: DiskCache::default(),
                calls: AtomicUsize::new(0),
                t0: Instant::now(),
            }
        }
        async fn get(&self, secs: u64, refresh: bool, outcome: Outcome) -> Outcome {
            let now = self.t0 + Duration::from_secs(secs);
            self.cache
                .get(now, refresh, || async {
                    self.calls.fetch_add(1, Ordering::SeqCst);
                    outcome
                })
                .await
        }
        fn calls(&self) -> usize {
            self.calls.load(Ordering::SeqCst)
        }
    }

    #[tokio::test]
    async fn cache_times_fresh_refresh_failure_retry() {
        let c = Clocked::new();
        assert_eq!(c.get(0, false, disk(1)).await.unwrap().at, 1);
        assert_eq!(
            c.get(30, true, disk(2)).await.unwrap().at,
            1,
            "refresh within a minute"
        );
        assert_eq!(c.get(599, false, disk(2)).await.unwrap().at, 1);
        assert_eq!(c.calls(), 1);
        assert_eq!(
            c.get(90, true, disk(3)).await.unwrap().at,
            3,
            "refresh after a minute"
        );
        assert_eq!(c.calls(), 2);
        // Stale (over ten minutes after the summary at 90 s): asked again, fails.
        assert_eq!(
            c.get(691, false, Err(unavailable())).await,
            Err(unavailable())
        );
        assert_eq!(c.calls(), 3);
        // A failure is kept for a minute; an explicit retry asks again
        // once it is ten seconds old.
        assert_eq!(
            c.get(696, true, disk(4)).await,
            Err(unavailable()),
            "retry within ten seconds"
        );
        assert_eq!(c.get(721, false, disk(4)).await, Err(unavailable()));
        assert_eq!(c.calls(), 3);
        assert_eq!(
            c.get(702, true, Err(too_slow())).await,
            Err(too_slow()),
            "retry after ten seconds"
        );
        assert_eq!(c.calls(), 4);
        assert_eq!(c.get(763, false, disk(5)).await.unwrap().at, 5);
        assert_eq!(c.calls(), 5);
    }

    /// Measure again (or Try again) that fails while the summary is still
    /// fresh: the one who asked hears of it, everyone else keeps the
    /// summary, and nobody's plain read asks Docker again.
    #[tokio::test]
    async fn a_failed_refresh_keeps_a_fresh_summary_for_everyone_else() {
        let c = Clocked::new();
        assert_eq!(c.get(0, false, disk(1)).await.unwrap().at, 1);
        assert_eq!(c.get(61, true, Err(too_slow())).await, Err(too_slow()));
        assert_eq!(c.calls(), 2);
        // The one who refreshed, again within ten seconds: no new call.
        assert_eq!(c.get(65, true, disk(9)).await.unwrap().at, 1);
        // Another viewer 30 s later, and a minute later: the summary.
        assert_eq!(c.get(91, false, disk(9)).await.unwrap().at, 1);
        assert_eq!(c.get(122, false, disk(9)).await.unwrap().at, 1);
        assert_eq!(c.calls(), 2);
        // Ten minutes after the summary it is stale: Docker is asked again.
        assert_eq!(c.get(602, false, disk(9)).await.unwrap().at, 9);
        assert_eq!(c.calls(), 3);
        // A refresh that fails with no fresh summary is what everyone gets.
        let c = Clocked::new();
        assert_eq!(c.get(0, false, disk(1)).await.unwrap().at, 1);
        assert_eq!(c.get(602, false, Err(too_slow())).await, Err(too_slow()));
        assert_eq!(c.get(631, false, disk(2)).await, Err(too_slow()));
        assert_eq!(c.calls(), 2);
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
