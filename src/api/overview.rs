use std::sync::Arc;

use hyper::{Response, StatusCode};
use serde::Serialize;

use super::containers::{current_view, event_row, excluded_subject, internal, EventRow};
use super::history::HistoryMetric;
use crate::db::{accounts::Role, EventFilter, Range, SysMetric};
use crate::http::server::Body;
use crate::state::AppState;

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(super) struct OverviewAttention {
    name: String,
    title: String,
    href: String,
    container: bool,
    reason: String,
    severity: String,
    detail: String,
    since: Option<i64>,
    probe: Option<String>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(super) struct OverviewConsumer {
    name: String,
    title: String,
    cpu_pct: Option<f64>,
    mem_bytes: Option<u64>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(super) struct OverviewView {
    /// The configured greeting; null lets the client greet by its own
    /// clock (the server cannot know the viewer's time of day).
    greeting: Option<String>,
    now: i64,
    known: bool,
    running: u32,
    stopped: u32,
    problems: usize,
    firing: usize,
    attention: Vec<OverviewAttention>,
    consumers: Vec<OverviewConsumer>,
    events: Vec<EventRow>,
    markers: Vec<EventRow>,
    hour: Vec<HistoryMetric>,
    starts_since: usize,
    crashes_since: usize,
    alerts_since: usize,
}

fn read(state: &AppState, role: Role, since: Option<i64>, probes: bool) -> OverviewView {
    use crate::api::container_facts::{probe_line, unhealthy_since};
    let now = crate::util::unix_now() as i64;
    let config = state.config.current();
    let snapshot = state.snapshot();
    let containers = current_view(state, now);
    let firing = super::alerts::firing(state);
    let rows: Vec<_> = containers
        .groups
        .iter()
        .flat_map(|g| &g.containers)
        .collect();
    let mut attention: Vec<_> = rows
        .iter()
        .filter_map(|row| {
            let incident = firing
                .iter()
                .find(|incident| incident.container && incident.subject == row.name);
            let status = row.attention.as_ref();
            let detail = status
                .map(|a| a.reason.clone())
                .or_else(|| incident.map(|i| i.state.clone()))?;
            Some(OverviewAttention {
                name: row.name.clone(),
                title: row.title.clone(),
                href: format!(
                    "/app/containers/{}",
                    crate::http::query::url_encode(&row.name)
                ),
                container: true,
                reason: if row.exit_code.is_some() {
                    "exit"
                } else if row.restarts > 1 {
                    "repeated_exits"
                } else {
                    &row.label
                }
                .to_owned(),
                severity: if incident.is_some() {
                    "bad"
                } else {
                    status.map_or("warn", |a| &a.severity)
                }
                .to_owned(),
                detail,
                since: incident.map(|i| i.since as i64),
                probe: None,
            })
        })
        .collect();
    attention.extend(
        firing
            .iter()
            .filter(|i| !i.container)
            .map(|i| OverviewAttention {
                name: i.subject.clone(),
                title: i.subject.clone(),
                href: i.href.clone(),
                container: false,
                reason: "alert".into(),
                severity: "bad".into(),
                detail: format!("{} · {}", i.state, i.rule),
                since: Some(i.since as i64),
                probe: None,
            }),
    );
    // The last scheduled backup failed (admins: the detail names paths).
    if role >= Role::Admin {
        if let Some((ts, error)) = state.backup.lock().unwrap().failure() {
            attention.push(OverviewAttention {
                name: "backup".into(),
                title: "Database backup".into(),
                href: "/app/settings/history".into(),
                container: false,
                reason: "backup".into(),
                severity: "bad".into(),
                detail: format!("Last backup failed: {error}"),
                since: Some(ts as i64),
                probe: None,
            });
        }
    }
    if attention.len() < 8 {
        let strips = crate::read_model::strips(state, now);
        for row in rows
            .iter()
            .filter(|row| row.state == "running" && row.attention.is_none())
        {
            if attention.iter().any(|entry| entry.name == row.name) {
                continue;
            }
            let Some(strip) = strips.by_name.get(&row.name) else {
                continue;
            };
            let Some(index) = (strip.cells.len().saturating_sub(4)..strip.cells.len())
                .rev()
                .find(|&i| strip.cells[i] == crate::db::strips::Cell::Bad)
            else {
                continue;
            };
            attention.push(OverviewAttention {
                name: row.name.clone(),
                title: row.title.clone(),
                href: format!(
                    "/app/containers/{}",
                    crate::http::query::url_encode(&row.name)
                ),
                container: true,
                reason: "recovered".into(),
                severity: "warn".into(),
                detail: format!(
                    "Recovered after: {}",
                    strip.why.get(&index).map_or("problem", String::as_str)
                ),
                since: None,
                probe: None,
            });
            if attention.len() >= 8 {
                break;
            }
        }
    }
    attention.sort_by_key(|row| row.severity != "bad");
    attention.truncate(8);
    const PROBES_MAX: usize = 5;
    let mut remaining_probes = PROBES_MAX;
    for row in attention.iter_mut().filter(|r| r.reason == "unhealthy") {
        let Some(container) = snapshot.containers.iter().find(|c| c.name == row.name) else {
            continue;
        };
        row.since = unhealthy_since(&state.db, container, None).or(row.since);
        if role >= Role::Admin && probes && remaining_probes > 0 {
            remaining_probes -= 1;
            row.probe = crate::docker::inspect_blocking(&state.env.docker_socket, &container.id)
                .ok()
                .as_ref()
                .and_then(probe_line);
        }
    }
    let scan = state.db.events(
        &EventFilter {
            since: since
                .filter(|t| *t > 0)
                .map(|t| t.saturating_add(1).min(now - 3600)),
            limit: 200,
            ..Default::default()
        }
        .for_admin(role >= Role::Admin),
    );
    let filtered: Vec<_> = scan
        .into_iter()
        .filter(|e| !excluded_subject(&config, &snapshot, &e.subject))
        .collect();
    let unseen = || filtered.iter().filter(|e| since.is_some_and(|t| e.ts > t));
    OverviewView {
        greeting: config.page.greeting.clone(),
        now,
        known: snapshot.fetched_at > 0 && snapshot.error.is_none(),
        running: containers.groups.iter().map(|g| g.running).sum(),
        stopped: containers.groups.iter().map(|g| g.stopped).sum(),
        problems: rows.iter().filter(|r| r.attention.is_some()).count(),
        firing: firing.len(),
        attention,
        consumers: rows
            .into_iter()
            .filter(|r| r.cpu_pct.is_some() || r.mem_bytes.is_some())
            .map(|r| OverviewConsumer {
                name: r.name.clone(),
                title: r.title.clone(),
                cpu_pct: r.cpu_pct,
                mem_bytes: r.mem_bytes,
            })
            .collect(),
        events: filtered.iter().take(15).map(event_row).collect(),
        markers: filtered
            .iter()
            .filter(|e| e.ts >= now - 3600)
            .map(event_row)
            .collect(),
        hour: if config.system.enabled {
            [
                SysMetric::Cpu,
                SysMetric::Mem,
                SysMetric::NetRx,
                SysMetric::NetTx,
            ]
            .into_iter()
            .map(|metric| {
                let series = state.db.system_series(metric, Range::H1, now);
                HistoryMetric {
                    key: metric.as_str().into(),
                    step: series.step,
                    points: series.points,
                    max: None,
                    yesterday: None,
                }
            })
            .collect()
        } else {
            Vec::new()
        },
        starts_since: unseen().filter(|e| e.kind == "container.start").count(),
        crashes_since: unseen()
            .filter(|e| {
                e.kind == "container.oom" || (e.kind == "container.die" && e.level != "info")
            })
            .count(),
        alerts_since: unseen()
            .filter(|e| e.kind.starts_with("alert.fired"))
            .count(),
    }
}

pub(super) async fn get(state: &Arc<AppState>, query: &str, role: Role) -> Response<Body> {
    let q = crate::http::query::parse_query(query);
    let since = crate::http::query::query_get(&q, "since").and_then(|t| t.parse::<i64>().ok());
    let probes = crate::http::query::query_get(&q, "probes") == Some("1");
    let state = state.clone();
    match tokio::task::spawn_blocking(move || read(&state, role, since, probes)).await {
        Ok(data) => super::json(StatusCode::OK, &data),
        Err(_) => internal(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A failed scheduled backup is in Needs attention for admins only.
    #[test]
    fn a_failed_backup_needs_the_admin() {
        let st = crate::testutil::state_with(vec![], "");
        let has = |role| {
            read(&st, role, None, false)
                .attention
                .iter()
                .any(|a| a.reason == "backup")
        };
        assert!(!has(Role::Owner));
        st.backup.lock().unwrap().last = Some(crate::db::backup::Attempt {
            ts: 5,
            result: Err("disk full".into()),
        });
        assert!(has(Role::Owner) && has(Role::Admin));
        assert!(!has(Role::Viewer));
        let row = read(&st, Role::Owner, None, false).attention.remove(0);
        assert_eq!(row.detail, "Last backup failed: disk full");
        assert_eq!(row.href, "/app/settings/history");
        let _ = std::fs::remove_dir_all(&st.env.data_dir);
    }
}
