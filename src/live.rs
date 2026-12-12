//! The refresh loop for what viewers see. It does nothing while nobody has
//! the page open: it parks on `state.wake` until the first SSE client
//! connects. Alerting has its own background task (`alerts::run`), which
//! keeps running with no viewers, but only for checks that rules use.

use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::state::AppState;

const TICK: Duration = Duration::from_secs(1);
const STATS_EVERY: Duration = Duration::from_secs(5);

/// Watch the configuration file and notify live clients after a change.
pub async fn config_watcher(state: Arc<AppState>) {
    let mut iv = tokio::time::interval(Duration::from_secs(2));
    iv.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        iv.tick().await;
        let mut widgets = state.widgets.lock().unwrap();
        let previous = state.config.current();
        if state.config.poll() {
            reloaded(&state, &previous, &mut widgets);
            state.changed("reload");
        }
    }
}

/// After a config.toml reload, with the widget cache lock held: drop the
/// file-configured widgets' output. Provider widgets keep theirs; only an
/// `[http] allow_hosts` change affects them, and then they refetch (public
/// providers at their floor) showing the last data as stale, and stored
/// integration test verdicts are dropped.
pub(crate) fn reloaded(
    state: &AppState,
    previous: &Arc<crate::config::Config>,
    widgets: &mut crate::widgets::WidgetCache,
) {
    let current = state.config.current();
    if Arc::ptr_eq(previous, &current) {
        return;
    }
    widgets.clear();
    if previous.http.allow_hosts != current.http.allow_hosts {
        widgets.invalidate_providers("provider-fetch:");
        // Stored test verdicts were made under the previous outbound policy.
        state.integration_checks.lock().unwrap().clear();
    }
}

pub async fn run(state: Arc<AppState>) {
    let in_flight: Arc<Mutex<HashSet<String>>> = Arc::default();
    let provider_jobs = Arc::default();
    let mut worker: Option<SampleWorker> = None;
    let mut last_sys: Option<Instant> = None;
    let mut last_stats: Option<Instant> = None;
    loop {
        let viewed = state.viewers() > 0;
        state.feed_media.expire_idle(viewed, Instant::now());
        if !viewed {
            if worker.as_ref().is_some_and(|w| w.pending.is_none()) {
                worker = None; // Return the idle worker's stack to the OS.
            }
            // Park. Wake when a viewer connects (or every minute, harmlessly).
            let _ = tokio::time::timeout(Duration::from_secs(60), state.wake.notified()).await;
            continue;
        }
        let cfg = state.config.current();
        let now = Instant::now();

        let system_due =
            cfg.system.enabled && last_sys.is_none_or(|t| now - t >= cfg.system.refresh.0);
        let stats_due = cfg.page.show_stats && last_stats.is_none_or(|t| now - t >= STATS_EVERY);
        if system_due || stats_due {
            let sampler = worker.get_or_insert_with(SampleWorker::new);
            let st = state.clone();
            if sampler
                .submit(move || {
                    if system_due {
                        refresh_system(&st);
                    }
                    if stats_due {
                        refresh_container_stats(&st);
                    }
                })
                .await
            {
                if system_due {
                    last_sys = Some(now);
                }
                if stats_due {
                    last_stats = Some(now);
                }
            }
        }

        for w in cfg.widgets.iter().filter(|_| state.widget_viewers() > 0) {
            let due = {
                let cache = state.widgets.lock().unwrap();
                cache
                    .deadline(&w.id, w.refresh.0)
                    .is_none_or(|deadline| deadline <= now)
            };
            if !due || !in_flight.lock().unwrap().insert(w.id.clone()) {
                continue;
            }
            let Some(attempt) = state.begin_widget(&cfg, &w.id) else {
                in_flight.lock().unwrap().remove(&w.id);
                continue;
            };
            let (st, w, fl, run_config) =
                (state.clone(), w.clone(), in_flight.clone(), cfg.clone());
            tokio::spawn(async move {
                let out = crate::widgets::run(&w, &run_config.http).await;
                st.record_widget(&run_config, &w.id, attempt, Instant::now(), out);
                fl.lock().unwrap().remove(&w.id);
            });
        }
        crate::api::provider_widgets::poll(&state, &cfg, &provider_jobs, now);
        tokio::time::sleep(TICK).await;
    }
}

pub fn refresh_system(state: &AppState) {
    let cfg = state.config.current();
    // Never hold a lock used by response builders during filesystem I/O.
    let Some(mut sampler) = state.system.lock().unwrap().0.take() else {
        return;
    };
    let sample = sampler.sample(&cfg.system);
    {
        let mut g = state.system.lock().unwrap();
        g.0 = Some(sampler);
        g.1 = Some(sample);
    }
    state.changed("sys");
}

pub fn refresh_container_stats(state: &AppState) {
    let snap = state.snapshot();
    let Some(mut sampler) = state.container_stats.lock().unwrap().0.take() else {
        return;
    };
    let sample = sampler.sample(&snap.containers);
    {
        let mut g = state.container_stats.lock().unwrap();
        g.0 = Some(sampler);
        g.1 = sample;
    }
    state.changed("groups");
}

// One lazy, fixed-size worker rather than occupying Tokio's two-thread pool.
// A timed-out syscall cannot be cancelled, so retain its completion receiver:
// subsequent ticks skip it until it finishes, never queue more work behind it.
const SAMPLE_TIMEOUT: Duration = Duration::from_secs(2);
type SampleJob = Box<dyn FnOnce() + Send>;
struct SampleWorker {
    tx: std::sync::mpsc::SyncSender<SampleJob>,
    pending: Option<tokio::sync::oneshot::Receiver<()>>,
}

impl SampleWorker {
    fn new() -> Self {
        let (tx, rx) = std::sync::mpsc::sync_channel::<SampleJob>(1);
        std::thread::Builder::new()
            .name("live-sampler".into())
            .stack_size(256 * 1024)
            .spawn(move || {
                while let Ok(job) = rx.recv() {
                    job();
                }
            })
            .expect("start live sampler");
        Self { tx, pending: None }
    }

    async fn submit(&mut self, job: impl FnOnce() + Send + 'static) -> bool {
        if let Some(pending) = &mut self.pending {
            match pending.try_recv() {
                Err(tokio::sync::oneshot::error::TryRecvError::Empty) => return false,
                _ => self.pending = None,
            }
        }
        let (done, mut pending) = tokio::sync::oneshot::channel();
        if self
            .tx
            .try_send(Box::new(move || {
                job();
                let _ = done.send(());
            }))
            .is_err()
        {
            return false;
        }
        if tokio::time::timeout(SAMPLE_TIMEOUT, &mut pending)
            .await
            .is_err()
        {
            self.pending = Some(pending);
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[tokio::test(start_paused = true)]
    async fn blocked_sample_times_out_and_never_queues_another() {
        let mut worker = SampleWorker::new();
        let calls = Arc::new(AtomicUsize::new(0));
        let (release, blocked) = std::sync::mpsc::channel();
        let count = calls.clone();
        assert!(
            worker
                .submit(move || {
                    count.fetch_add(1, Ordering::SeqCst);
                    let _ = blocked.recv();
                })
                .await
        );
        assert!(worker.pending.is_some());
        for _ in 0..100 {
            let count = calls.clone();
            assert!(
                !worker
                    .submit(move || {
                        count.fetch_add(1, Ordering::SeqCst);
                    })
                    .await
            );
        }
        release.send(()).unwrap();
        // Wait asynchronously for the one dedicated worker to leave its syscall.
        worker.pending.take().unwrap().await.unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        let count = calls.clone();
        assert!(
            worker
                .submit(move || {
                    count.fetch_add(1, Ordering::SeqCst);
                })
                .await
        );
        if let Some(done) = worker.pending.take() {
            done.await.unwrap();
        }
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }
}
