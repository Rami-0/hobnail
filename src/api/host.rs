use std::sync::Arc;

use hyper::{Response, StatusCode};
use serde::Serialize;

use super::containers::{
    event_row, excluded_subject, internal, parse_window_with_default, EventRow,
};
use super::error::ApiError;
use super::history::HistoryMetric;
use crate::db::{accounts::Role, Agg, EventFilter, Range};
use crate::host::{collect::Host, parse::SensorKind};
use crate::http::server::Body;
use crate::state::AppState;

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(super) struct HostValue {
    label: String,
    unit: &'static str,
    value: Option<f64>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(super) struct HostGroup {
    name: String,
    values: Vec<HostValue>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(super) struct HostProcess {
    pid: u32,
    command: String,
    container: Option<String>,
    uid: Option<u32>,
    cpu_pct: f64,
    rss_bytes: u64,
    threads: u64,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(super) struct HostProcessGroup {
    container: Option<String>,
    cpu_pct: f64,
    rss_bytes: u64,
    count: usize,
}

/// One battery (`/sys/class/power_supply`). Energy in watt-hours.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(super) struct HostBattery {
    name: String,
    /// The kernel's word: Charging, Discharging, Full, Not charging, Unknown.
    status: String,
    charge_pct: Option<f64>,
    /// Full now in percent of full when new.
    health_pct: Option<f64>,
    full_wh: Option<f64>,
    design_wh: Option<f64>,
    now_wh: Option<f64>,
    /// Watts in or out, always positive.
    power_w: Option<f64>,
    cycles: Option<u64>,
    technology: Option<String>,
    vendor: Option<String>,
    model: Option<String>,
    /// Seconds to empty (discharging) or to full (charging) at this rate.
    time_left_secs: Option<u64>,
}

/// Mains power and batteries. `batteries` is empty on a machine without one.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(super) struct HostPower {
    ac_online: Option<bool>,
    batteries: Vec<HostBattery>,
}

fn power(host: &Host) -> HostPower {
    HostPower {
        ac_online: host.ac_online,
        batteries: host
            .batteries
            .iter()
            .map(|b| {
                let rate = b.power_w.filter(|w| *w > 0.05);
                let left = match b.status.as_str() {
                    "Discharging" => b.now_wh,
                    "Charging" => b.full_wh.zip(b.now_wh).map(|(f, n)| (f - n).max(0.0)),
                    _ => None,
                };
                HostBattery {
                    name: b.name.clone(),
                    status: b.status.clone(),
                    charge_pct: b.charge_pct,
                    health_pct: b.health_pct,
                    full_wh: b.full_wh,
                    design_wh: b.design_wh,
                    now_wh: b.now_wh,
                    power_w: b.power_w,
                    cycles: b.cycles,
                    technology: b.technology.clone(),
                    vendor: b.vendor.clone(),
                    model: b.model.clone(),
                    time_left_secs: left
                        .zip(rate)
                        .map(|(wh, w)| (wh / w * 3600.0) as u64)
                        .filter(|s| *s < 7 * 86400),
                }
            })
            .collect(),
    }
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(super) struct HostGpu {
    card: String,
    driver: String,
    model: Option<String>,
    pci_id: Option<String>,
    busy_pct: Option<f64>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(super) struct HostDrive {
    name: String,
    model: Option<String>,
    size_bytes: Option<u64>,
    rotational: Option<bool>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(super) struct HostHardware {
    system_model: Option<String>,
    cpu_model: Option<String>,
    physical_cores: Option<usize>,
    graphics: Vec<HostGpu>,
    drives: Vec<HostDrive>,
}

fn hardware(host: &Host) -> HostHardware {
    HostHardware {
        system_model: host.machine.model.clone(),
        cpu_model: host.machine.cpu.clone(),
        physical_cores: host.machine.physical_cores.filter(|&n| n <= host.ncores),
        graphics: host
            .gpus
            .iter()
            .map(|g| HostGpu {
                card: g.card.clone(),
                driver: g.driver.clone(),
                model: g.model.clone(),
                pci_id: g.pci_id.clone(),
                busy_pct: g.busy,
            })
            .collect(),
        drives: host
            .disks
            .iter()
            .map(|d| HostDrive {
                name: d.name.clone(),
                model: d.model.clone(),
                size_bytes: d.size,
                rotational: d.rotational,
            })
            .collect(),
    }
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(super) struct HostView {
    at: u64,
    hostname: String,
    uptime_secs: u64,
    window_secs: f64,
    cpu_cores: usize,
    cpu_pct: Option<f64>,
    load: [f64; 3],
    groups: Vec<HostGroup>,
    processes: Option<Vec<HostProcess>>,
    process_groups: Option<Vec<HostProcessGroup>>,
    process_lifetime: Option<bool>,
    power: HostPower,
    hardware: HostHardware,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(super) struct HostHistory {
    from: i64,
    to: i64,
    metrics: Vec<HistoryMetric>,
    markers: Vec<EventRow>,
}

fn facts(host: &Host, admin: bool) -> Vec<HostGroup> {
    let mut out = Vec::new();
    let mut group = |name: &str, values: Vec<HostValue>| {
        if !values.is_empty() {
            out.push(HostGroup {
                name: name.into(),
                values,
            });
        }
    };
    let val = |label: &str, unit, value| HostValue {
        label: label.into(),
        unit,
        value,
    };
    group(
        "CPU time",
        [
            ("User", host.cpu.map(|c| c.user)),
            ("System", host.cpu.map(|c| c.system)),
            ("I/O wait", host.cpu.map(|c| c.iowait)),
            ("Interrupts", host.cpu.map(|c| c.irq)),
            ("Steal", host.cpu.map(|c| c.steal)),
        ]
        .into_iter()
        .map(|(label, value)| val(label, "pct", value))
        .collect(),
    );
    group(
        "CPU cores",
        host.cores
            .iter()
            .map(|(n, c)| val(&format!("Core {n}"), "pct", c.map(|c| c.busy)))
            .collect(),
    );
    if let Some(psi) = &host.psi {
        group(
            "Pressure",
            crate::host::collect::PSI_RES
                .iter()
                .enumerate()
                .flat_map(|(i, resource)| {
                    let p = psi[i].as_ref();
                    [
                        val(&format!("{resource} some now"), "pct", host.psi_now[i].0),
                        val(
                            &format!("{resource} some 10 s"),
                            "pct",
                            p.map(|p| p.some.avg[0]),
                        ),
                        val(
                            &format!("{resource} some 1 min"),
                            "pct",
                            p.map(|p| p.some.avg[1]),
                        ),
                        val(
                            &format!("{resource} some 5 min"),
                            "pct",
                            p.map(|p| p.some.avg[2]),
                        ),
                        val(
                            &format!("{resource} full 10 s"),
                            "pct",
                            p.and_then(|p| p.full)
                                .filter(|_| *resource != "cpu")
                                .map(|p| p.avg[0]),
                        ),
                    ]
                })
                .collect(),
        );
    }
    if host.mem_ok {
        let m = &host.mem;
        group(
            "Memory",
            [
                ("Total", m.total),
                ("Used", m.used()),
                ("Available", m.available),
                ("Buffers", m.buffers),
                ("Page cache", m.cache()),
                ("Slab", m.slab),
                ("Shared", m.shmem),
                ("Dirty", m.dirty),
                ("Swap total", m.swap_total),
                ("Swap used", m.swap_used()),
            ]
            .into_iter()
            .map(|(label, value)| val(label, "bytes", Some(value as f64)))
            .collect(),
        );
        group(
            "Paging activity",
            [
                ("Swap in", host.swap_in),
                ("Swap out", host.swap_out),
                ("Major faults", host.majflt),
            ]
            .into_iter()
            .map(|(label, value)| val(label, "per_sec", value))
            .collect(),
        );
    }
    group(
        "Disks",
        host.disks
            .iter()
            .flat_map(|d| {
                [
                    val(
                        &format!("{} capacity", d.name),
                        "bytes",
                        d.size.map(|n| n as f64),
                    ),
                    val(&format!("{} read", d.name), "rate", d.rd_bps),
                    val(&format!("{} write", d.name), "rate", d.wr_bps),
                    val(&format!("{} busy", d.name), "pct", d.util),
                    val(&format!("{} I/O operations", d.name), "per_sec", d.iops),
                ]
            })
            .collect(),
    );
    if admin {
        group(
            "Mounts",
            host.mounts
                .iter()
                .flat_map(|m| {
                    [
                        val(
                            &format!("{} used", m.mnt),
                            "bytes",
                            m.usage.map(|(_, used, _)| used as f64),
                        ),
                        val(
                            &format!("{} available", m.mnt),
                            "bytes",
                            m.usage.map(|(_, _, avail)| avail as f64),
                        ),
                    ]
                })
                .collect(),
        );
    }
    group(
        "Network",
        host.nets
            .iter()
            .flat_map(|n| {
                [
                    val(&format!("{} received", n.name), "rate", n.rx_bps),
                    val(&format!("{} sent", n.name), "rate", n.tx_bps),
                    val(
                        &format!("{} link speed", n.name),
                        "mbps",
                        n.speed_mbps.map(|s| s as f64),
                    ),
                    val(
                        &format!("{} received total", n.name),
                        "bytes",
                        Some(n.cur.rx_bytes as f64),
                    ),
                    val(
                        &format!("{} sent total", n.name),
                        "bytes",
                        Some(n.cur.tx_bytes as f64),
                    ),
                    val(
                        &format!("{} errors / drops", n.name),
                        "count",
                        Some(n.new_errs as f64),
                    ),
                ]
            })
            .collect(),
    );
    group(
        "Sensors",
        host.sensors
            .iter()
            .flat_map(|s| {
                let unit = if s.kind == SensorKind::Temp {
                    "temp"
                } else {
                    "rpm"
                };
                let label = format!("{} {}", s.chip, s.label);
                [
                    val(&label, unit, Some(s.value)),
                    val(&format!("{label} high"), unit, s.max),
                    val(
                        &format!("{label} critical"),
                        unit,
                        if s.kind == SensorKind::Temp {
                            s.crit
                        } else {
                            None
                        },
                    ),
                ]
            })
            .collect(),
    );
    group(
        "GPU",
        host.gpus
            .iter()
            .map(|gpu| val(&format!("{} ({})", gpu.card, gpu.driver), "pct", gpu.busy))
            .collect(),
    );
    out
}

fn process_command(
    p: &crate::host::collect::ProcRow,
    own: Option<&crate::model::Container>,
    self_pid: Option<u32>,
) -> String {
    let own_process = Some(p.pid) == self_pid
        || own.is_some_and(|c| {
            p.cid
                .as_ref()
                .is_some_and(|id| id.len() >= 12 && (c.id.starts_with(id) || id.starts_with(&c.id)))
        });
    if own_process {
        p.comm.clone()
    } else {
        p.cmd.clone()
    }
}

pub(super) fn live(state: &AppState, admin: bool, subscribed: bool) -> HostView {
    let (host, processes) = crate::host::live_sample(state, admin && subscribed);
    let config = state.config.current();
    let snapshot = state.snapshot();
    let own = state.env.own_container.find(&snapshot.containers);
    let container = |id: Option<&String>| match id {
        None => Some(None),
        Some(id) => snapshot
            .containers
            .iter()
            .find(|c| c.id.starts_with(id) || id.starts_with(&c.id))
            .filter(|c| !crate::read_model::is_excluded(&config, c))
            .map(|c| Some(c.name.clone())),
    };
    let report = processes.filter(|_| admin);
    let processes = report.as_ref().map(|report| {
        // Read our PID in the sampled procfs, which may use the host's
        // namespace rather than this container's namespace.
        let self_pid = std::fs::read_link(std::path::Path::new(&state.env.host_proc).join("self"))
            .ok()
            .and_then(|path| path.to_str()?.parse().ok());
        report
            .top
            .iter()
            .filter_map(|p| {
                Some(HostProcess {
                    pid: p.pid,
                    command: process_command(p, own, self_pid),
                    container: container(p.cid.as_ref())?,
                    uid: p.uid,
                    cpu_pct: p.cpu,
                    rss_bytes: p.rss,
                    threads: p.threads,
                })
            })
            .collect()
    });
    let process_groups = report.as_ref().map(|report| {
        report
            .groups
            .iter()
            .filter_map(|(id, cpu, rss, count)| {
                Some(HostProcessGroup {
                    container: container(id.as_ref())?,
                    cpu_pct: *cpu,
                    rss_bytes: *rss,
                    count: *count,
                })
            })
            .collect()
    });
    HostView {
        at: crate::util::unix_now(),
        hostname: state.env.hostname.clone(),
        uptime_secs: host.uptime,
        window_secs: host.window,
        cpu_cores: host.ncores,
        cpu_pct: host.cpu.map(|c| c.busy),
        load: host.load,
        groups: facts(&host, admin),
        processes,
        process_groups,
        process_lifetime: report.map(|r| r.lifetime),
        power: power(&host),
        hardware: hardware(&host),
    }
}

fn history(state: &AppState, query: &str, admin: bool) -> Result<HostHistory, ApiError> {
    let now = crate::util::unix_now() as i64;
    let window = parse_window_with_default(query, now, Range::H1)?;
    let from = window.from();
    let to = window.to;
    let db = &state.db;
    let config = state.config.current();
    let snapshot = state.snapshot();
    let markers = db
        .window_events(
            &EventFilter {
                since: Some(from),
                until: Some(to),
                ..Default::default()
            }
            .for_admin(admin),
            1000,
        )
        .iter()
        .filter(|e| !excluded_subject(&config, &snapshot, &e.subject))
        .take(200)
        .map(event_row)
        .collect();
    // `group`: space-separated key prefixes ("cpu", "disk mount"); the page
    // shows one group at a time, so it reads and sends only that one.
    let q = crate::http::query::parse_query(query);
    let group: Vec<String> = crate::http::query::query_get(&q, "group")
        .map(|g| g.split_whitespace().map(|p| format!("{p}.")).collect())
        .unwrap_or_default();
    let metrics = db
        .hostx_keys("")
        .into_iter()
        .filter(|key| admin || !key.starts_with("mount."))
        .filter(|key| group.is_empty() || group.iter().any(|p| key.starts_with(p.as_str())))
        .map(|key| {
            let read = |agg| db.hostx_series(&key, window.range, to, agg);
            let clip =
                |s: crate::db::Series| s.points.into_iter().filter(|p| p.0 >= from).collect();
            let series = read(Agg::Avg);
            let step = series.step;
            let points = clip(series);
            let max = (window.range.secs() >= 86400).then(|| clip(read(Agg::Max)));
            HistoryMetric {
                key,
                step,
                points,
                max,
                yesterday: None,
            }
        })
        .collect();
    Ok(HostHistory {
        from,
        to,
        metrics,
        markers,
    })
}

pub(super) async fn get(
    state: &Arc<AppState>,
    query: &str,
    role: Role,
    series: bool,
) -> Response<Body> {
    let (state, query) = (state.clone(), query.to_owned());
    let admin = role >= Role::Admin;
    match tokio::task::spawn_blocking(move || {
        if series {
            history(&state, &query, admin).map(|v| super::json(StatusCode::OK, &v))
        } else {
            Ok(super::json(StatusCode::OK, &live(&state, admin, false)))
        }
    })
    .await
    {
        Ok(Ok(response)) => response,
        Ok(Err(error)) => error.response(),
        Err(_) => internal(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn own_process_arguments_are_withheld_in_host_data_too() {
        let own = crate::testutil::ctr("dashboard", None, "running");
        let mut row = crate::host::collect::ProcRow {
            pid: u32::MAX,
            comm: "server".into(),
            cmd: "server --token test-value".into(),
            uid: None,
            cpu: 0.0,
            rss: 0,
            threads: 1,
            cid: Some(own.id[..12].into()),
        };
        assert_eq!(process_command(&row, Some(&own), None), "server");
        assert_eq!(process_command(&row, None, None), row.cmd);
        row.cid = Some("f".repeat(64));
        assert_eq!(process_command(&row, Some(&own), None), row.cmd);
        row.pid = std::process::id();
        row.cid = None;
        assert_eq!(process_command(&row, None, Some(u32::MAX)), row.cmd);
        row.pid = u32::MAX;
        assert_eq!(process_command(&row, None, Some(u32::MAX)), "server");
    }
}
