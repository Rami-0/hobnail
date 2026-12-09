//! `GET /api/v1/docker/disk`: what `docker system df` would say, and what
//! could be reclaimed. Read only: the page shows the prune commands and
//! Hobnail never runs them.
//!
//! `/system/df` sizes every layer and volume, which takes seconds on a big
//! host, so one summary is kept for ten minutes and computed by one request
//! at a time: viewers who ask while it runs wait for that answer (single
//! flight). Nothing schedules it; only a page or a board tile that asks
//! does. `?refresh=1` measures again when the summary is at least a minute
//! old.

use std::future::Future;
use std::sync::Arc;
use std::time::{Duration, Instant};

use hyper::{Response, StatusCode};
use serde::Serialize;

use super::error::ApiError;
use crate::docker::DiskSummary;
use crate::http::server::Body;
use crate::state::AppState;

/// How long a summary is served before Docker is asked again.
pub const FRESH: Duration = Duration::from_secs(600);
/// The shortest gap between two measurements asked for with `?refresh=1`.
pub const REFRESH_GAP: Duration = Duration::from_secs(60);
/// How long a failure is served before Docker is asked again.
const FAILED: Duration = Duration::from_secs(60);
/// The blocking read has `DF_TIMEOUT` per read; this bounds the whole answer.
const DEADLINE: Duration = Duration::from_secs(25);

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct DockerDisk {
    /// Unix seconds when Docker was asked.
    pub at: u64,
    pub summary: DiskSummary,
}

type Outcome = Result<Arc<DockerDisk>, ApiError>;

/// The one cached summary. The lock is held while Docker is asked, so
/// concurrent requests make one call.
#[derive(Default)]
pub struct DiskCache(tokio::sync::Mutex<Option<(Instant, Outcome)>>);

impl DiskCache {
    /// The cached outcome, or `fetch`'s when there is none still fresh.
    pub async fn get<F, Fut>(&self, now: Instant, refresh: bool, fetch: F) -> Outcome
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = Outcome>,
    {
        let mut slot = self.0.lock().await;
        if let Some((at, outcome)) = slot.as_ref() {
            let age = now.saturating_duration_since(*at);
            let keep = match outcome {
                Ok(_) => age < FRESH && !(refresh && age >= REFRESH_GAP),
                Err(_) => age < FAILED,
            };
            if keep {
                return outcome.clone();
            }
        }
        let outcome = fetch().await;
        *slot = Some((Instant::now(), outcome.clone()));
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

fn too_slow() -> ApiError {
    ApiError::new(
        StatusCode::GATEWAY_TIMEOUT,
        "docker_timeout",
        "Docker took too long to measure its disk use. Try again later.",
    )
}

/// Ask Docker once. The error keeps no socket path or Docker message: this
/// is a Viewer route.
async fn measure(socket: String) -> Outcome {
    let job = tokio::task::spawn_blocking(move || crate::docker::system_df_blocking(&socket));
    match tokio::time::timeout(DEADLINE, job).await {
        Err(_) => Err(too_slow()),
        Ok(Err(_)) => Err(ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal",
            "the request failed",
        )),
        Ok(Ok(Err(e))) if e == crate::docker::TIMED_OUT => Err(too_slow()),
        Ok(Ok(Err(_))) => Err(unavailable()),
        Ok(Ok(Ok(usage))) => Ok(Arc::new(DockerDisk {
            at: crate::util::unix_now(),
            summary: crate::docker::reclaimable(&usage),
        })),
    }
}

pub(super) async fn get(state: &Arc<AppState>, query: &str) -> Response<Body> {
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

    #[tokio::test]
    async fn ten_minutes_fresh_refresh_after_a_minute_failures_for_a_minute() {
        let cache = DiskCache::default();
        let calls = AtomicUsize::new(0);
        let t0 = Instant::now();
        let at = |secs: u64| t0 + Duration::from_secs(secs);
        let get = |now: Instant, refresh: bool, outcome: Outcome| {
            let calls = &calls;
            let cache = &cache;
            async move {
                cache
                    .get(now, refresh, || async move {
                        calls.fetch_add(1, Ordering::SeqCst);
                        outcome
                    })
                    .await
            }
        };
        assert_eq!(get(at(0), false, disk(1)).await.unwrap().at, 1);
        // The stored time is when the call ended (just after t0).
        assert_eq!(
            get(at(30), true, disk(2)).await.unwrap().at,
            1,
            "refresh within a minute"
        );
        assert_eq!(get(at(599), false, disk(2)).await.unwrap().at, 1);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(
            get(at(90), true, disk(3)).await.unwrap().at,
            3,
            "refresh after a minute"
        );
        assert_eq!(calls.load(Ordering::SeqCst), 2);
        let later = Instant::now() + FRESH;
        assert_eq!(
            get(later, false, Err(unavailable())).await,
            Err(unavailable())
        );
        assert_eq!(calls.load(Ordering::SeqCst), 3);
        // A failure is kept for a minute, refresh or not.
        let failed_at = Instant::now();
        assert_eq!(
            get(failed_at + Duration::from_secs(30), true, disk(4)).await,
            Err(unavailable())
        );
        assert_eq!(calls.load(Ordering::SeqCst), 3);
        assert_eq!(get(failed_at + FAILED, false, disk(5)).await.unwrap().at, 5);
        assert_eq!(calls.load(Ordering::SeqCst), 4);
    }

    #[tokio::test]
    async fn an_unreachable_socket_is_unavailable_without_its_path() {
        let path = "/nonexistent/hobnail-test/docker.sock".to_string();
        let error = measure(path).await.unwrap_err();
        assert_eq!(error.status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(error.code, "docker_unavailable");
        assert!(!error.message.contains("nonexistent"), "{}", error.message);
    }
}
