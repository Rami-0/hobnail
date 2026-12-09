//! Hobnail's own widgets: drawn by the browser from data Hobnail already
//! collects and streams (host vitals, the container list, the history
//! database and container logs). The server only validates the options and
//! names the view; nothing is contacted and nothing extra is kept in memory.

use super::*;
use widgets::{HobnailOptions, StructuredBody};

const SORT: Field = Field {
    default: Some("cpu"),
    choices: &["cpu", "memory"],
    ..Field::new("sort", "Sort by", Kind::Select, "")
};
const COUNT: Field = Field {
    default: Some("6"),
    min: Some(3),
    max: Some(12),
    ..Field::new("count", "Containers", Kind::Number, "How many to list.")
};
const CONTAINER: Field = Field {
    max_length: Some(128),
    ..Field::new(
        "container",
        "Container",
        Kind::Text,
        "The container name. Leave empty for the busiest running container.",
    )
};
const LINES: Field = Field {
    default: Some("12"),
    min: Some(5),
    max: Some(30),
    ..Field::new("lines", "Lines", Kind::Number, "")
};
const METRIC: Field = Field {
    default: Some("cpu"),
    choices: &[
        "cpu", "mem", "disk", "load1", "net_rx", "net_tx", "temp", "swap",
    ],
    ..Field::new("metric", "Metric", Kind::Select, "")
};
const RANGE: Field = Field {
    default: Some("6h"),
    choices: &["1h", "6h", "24h"],
    ..Field::new("range", "Range", Kind::Select, "")
};
const EVENTS: Field = Field {
    default: Some("8"),
    min: Some(5),
    max: Some(20),
    ..Field::new("count", "Events", Kind::Number, "How many to list.")
};
const CLEAN: Field = Field {
    default: Some("true"),
    ..Field::new(
        "clean",
        "Include clean starts and stops",
        Kind::Bool,
        "Off: only crashes, kills, out-of-memory and health changes.",
    )
};

pub(super) const HOBNAIL: Provider = Provider {
    id: "hobnail",
    name: "Hobnail",
    category: "This host",
    icon: "hobnail",
    color: "#f77848",
    detect: None,
    description: "Live widgets from what Hobnail already watches: host vitals, containers, stacks, events, logs and history.",
    docs: "https://github.com/Rami-0/hobnail/blob/main/docs/features/boards.md#hobnail-widgets",
    public_internet: false,
    widget_only: true,
    contacts: "None. Drawn from Hobnail's own host, container, history and log data, and Docker's disk use read from the local socket.",
    fields: &[ENABLED],
    test: super::local_test,
    widgets: &[
        Widget {
            id: "pulse",
            name: "Containers at a glance",
            description: "What needs you, in a sentence, over a ribbon of every container: one block each, wider for more memory, grouped into needs you, running fine and stopped.",
            recommended: false,
            default_size: size(12, 3),
            min_size: size(6, 2),
            sample: r#"{"kind":"rows","rows":[{"title":"database and worker need you","secondary":"Everything else is fine · 17 of 20 running","status":"warn"}]}"#,
            fields: &[],
            fetch: pulse,
            validate: no_widget_options,
        },
        Widget {
            id: "activity",
            name: "Since you last looked",
            description: "Today's date and time (or the configured greeting), and the starts, crashes and alerts since your last visit (the last 24 hours on a first visit).",
            recommended: false,
            default_size: size(4, 3),
            min_size: size(3, 2),
            sample: r#"{"kind":"stat_grid","rows":[["Starts","4"],["Crashes","1"],["Alerts","0"]]}"#,
            fields: &[],
            fetch: activity,
            validate: no_widget_options,
        },
        Widget {
            id: "attention",
            name: "Needs attention",
            description: "Running, stopped and problem counts, the containers that need you (unhealthy, restarting, exited) and the alerts firing now.",
            recommended: false,
            default_size: size(8, 4),
            min_size: size(4, 2),
            sample: r#"{"kind":"rows","rows":[{"title":"database","secondary":"Unhealthy · health check failed","status":"down"},{"title":"worker","secondary":"Restarting · exited with code 1","status":"warn"},{"title":"Disk /srv","secondary":"Alert firing · disk above 90%","status":"down"}]}"#,
            fields: &[],
            fetch: attention,
            validate: no_widget_options,
        },
        Widget {
            id: "host",
            name: "Host overview",
            description: "CPU, memory, swap, network, load, uptime, temperature and the fullest disk, with live trends.",
            recommended: true,
            default_size: size(6, 3),
            min_size: size(3, 2),
            sample: r#"{"kind":"meters","rows":[{"label":"CPU","percent":18,"detail":"4 cores · load 0.84"},{"label":"Memory","percent":42,"detail":"6.7 of 16 GiB"},{"label":"/","percent":54,"detail":"507 of 935 GiB"},{"label":"/srv","percent":81,"detail":"3.2 of 4 TiB"}]}"#,
            fields: &[],
            fetch: host,
            validate: no_widget_options,
        },
        Widget {
            id: "strips",
            name: "Stack health, last 24 h",
            description: "One row per stack: how many of its containers run, and a strip of the last 24 hours in 15-minute cells (running, restarted, problem, stopped).",
            recommended: false,
            default_size: size(12, 4),
            min_size: size(4, 2),
            sample: r#"{"kind":"rows","rows":[{"title":"media","value":"4/4","bars":["up","up","up","warn","up","up"]},{"title":"apps","value":"2/3","bars":["up","up","down","down","up","up"]}]}"#,
            fields: &[],
            fetch: strips,
            validate: no_widget_options,
        },
        Widget {
            id: "memory",
            name: "Memory by container",
            description: "A treemap of the memory every running container uses now, coloured by stack; small ones fold into \"others\".",
            recommended: false,
            default_size: size(6, 4),
            min_size: size(3, 2),
            sample: r#"{"kind":"meters","rows":[{"label":"media-server","percent":46,"detail":"1.2 GiB"},{"label":"database","percent":24,"detail":"640 MiB"},{"label":"proxy","percent":2,"detail":"48 MiB"}]}"#,
            fields: &[],
            fetch: memory,
            validate: no_widget_options,
        },
        Widget {
            id: "charts",
            name: "Host charts, last hour",
            description: "CPU, memory and network over the last hour with container events marked; drag across a chart to open that window in History.",
            recommended: false,
            default_size: size(12, 4),
            min_size: size(6, 3),
            sample: r#"{"kind":"tiles","tiles":[{"label":"CPU, last hour","value":"18%","glyph":"cpu","series":[12,15,22,18,31,24,19,64,21,18,16,20,22,19]},{"label":"Memory, last hour","value":"6.7 GiB","glyph":"memory","series":[40,41,41,42,42,43,42,42,44,43,42,42,42,42]}]}"#,
            fields: &[],
            fetch: charts,
            validate: no_widget_options,
        },
        Widget {
            id: "containers",
            name: "Top containers",
            description: "The busiest running containers by CPU or memory, with their status.",
            recommended: false,
            default_size: size(4, 4),
            min_size: size(3, 2),
            sample: r#"{"kind":"rows","rows":[{"title":"media-server","secondary":"media · 1.2 GiB","value":"23%","status":"up","progress":23},{"title":"database","secondary":"apps · 640 MiB","value":"9%","status":"up","progress":9},{"title":"proxy","secondary":"edge · 48 MiB","value":"2%","status":"up","progress":2}]}"#,
            fields: &[SORT, COUNT],
            fetch: containers,
            validate: no_widget_options,
        },
        Widget {
            id: "stacks",
            name: "Stacks",
            description: "Each compose stack with how many of its containers run.",
            recommended: false,
            default_size: size(4, 4),
            min_size: size(3, 2),
            sample: r#"{"kind":"rows","rows":[{"title":"media","secondary":"4 of 4 running","status":"up","progress":100},{"title":"apps","secondary":"2 of 3 running","status":"warn","progress":66},{"title":"backup","secondary":"0 of 1 running","status":"down","progress":0}]}"#,
            fields: &[],
            fetch: stacks,
            validate: no_widget_options,
        },
        Widget {
            id: "events",
            name: "Recent events",
            description: "What happened to your containers in the last 24 hours, newest first: started, exited with its code, stopped, health changes and out of memory.",
            recommended: false,
            default_size: size(4, 4),
            min_size: size(3, 2),
            sample: r#"{"kind":"rows","rows":[{"title":"worker","secondary":"exited (code 1)","value":"5 min ago","status":"down"},{"title":"database","secondary":"health: unhealthy","value":"1 h ago","status":"warn"},{"title":"proxy","secondary":"started","value":"3 h ago"}]}"#,
            fields: &[EVENTS, CLEAN],
            fetch: events,
            validate: no_widget_options,
        },
        Widget {
            id: "logs",
            name: "Log tail",
            description: "The latest lines of one container's log, refreshed every 20 seconds.",
            recommended: false,
            default_size: size(6, 4),
            min_size: size(3, 2),
            sample: r#"{"kind":"rich_text","blocks":[{"kind":"code","text":"12:04:01 GET /api/health 200 3ms\n12:04:09 GET /api/items 200 18ms\n12:04:15 worker: job 4411 done"}]}"#,
            fields: &[CONTAINER, LINES],
            fetch: logs,
            validate: no_widget_options,
        },
        Widget {
            id: "history",
            name: "History chart",
            description: "One host metric over the last hour, 6 or 24 hours, from Hobnail's history, with its peak marked.",
            recommended: false,
            default_size: size(6, 3),
            min_size: size(3, 2),
            sample: r#"{"kind":"tiles","tiles":[{"label":"CPU, last 6 h","value":"18%","glyph":"cpu","delta":"peak 64%","series":[12,15,22,18,31,24,19,64,21,18,16,20,22,19]}]}"#,
            fields: &[METRIC, RANGE],
            fetch: history,
            validate: no_widget_options,
        },
        Widget {
            id: "docker_disk",
            name: "Docker disk",
            description: "What Docker's images, containers, volumes and build cache take, and how much of it could be reclaimed. Measured when the tile is shown (kept 10 minutes); Hobnail never removes anything.",
            recommended: false,
            default_size: size(4, 3),
            min_size: size(3, 2),
            sample: r#"{"kind":"stat_grid","rows":[["Reclaimable","1.6 GiB"],["Build cache","668 MiB"],["Volumes","573 MiB"],["Images","401 MiB"]]}"#,
            fields: &[],
            fetch: docker_disk,
            validate: no_widget_options,
        },
    ],
};

fn text(options: &Values, field: &Field) -> Option<String> {
    options
        .get(field.id)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or(field.default)
        .map(str::to_owned)
}

fn number(options: &Values, field: &Field) -> Option<u8> {
    options
        .get(field.id)
        .and_then(Value::as_u64)
        .or_else(|| field.default.and_then(|d| d.parse().ok()))
        .map(|n| {
            n.clamp(
                u64::from(field.min.unwrap_or(0)),
                u64::from(field.max.unwrap_or(255)),
            ) as u8
        })
}

fn flag(options: &Values, field: &Field) -> Option<bool> {
    options
        .get(field.id)
        .and_then(Value::as_bool)
        .or_else(|| field.default.and_then(|d| d.parse().ok()))
}

/// The body a Hobnail widget draws from: its view and validated options.
/// Nothing is fetched, so boards show it at once.
pub(super) fn body(widget: &str, options: &Values) -> Option<StructuredBody> {
    let options = match widget {
        "pulse" | "activity" | "attention" | "host" | "strips" | "memory" | "charts" | "stacks"
        | "docker_disk" => HobnailOptions::default(),
        "containers" => HobnailOptions {
            sort: text(options, &SORT),
            count: number(options, &COUNT),
            ..Default::default()
        },
        "events" => HobnailOptions {
            count: number(options, &EVENTS),
            clean: flag(options, &CLEAN),
            ..Default::default()
        },
        "logs" => HobnailOptions {
            container: text(options, &CONTAINER),
            count: number(options, &LINES),
            ..Default::default()
        },
        "history" => HobnailOptions {
            metric: text(options, &METRIC),
            range: text(options, &RANGE),
            ..Default::default()
        },
        _ => return None,
    };
    Some(StructuredBody::Hobnail {
        view: widget.to_owned(),
        options,
    })
}

fn job<'a>(widget: &'static str, options: &Values) -> Job<'a, StructuredBody> {
    let body = body(widget, options).ok_or(Class::Protocol);
    Box::pin(async move { Ok(body?) })
}

fn pulse<'a>(_: &'a Conn<'_>, options: &'a Values) -> Job<'a, StructuredBody> {
    job("pulse", options)
}
fn activity<'a>(_: &'a Conn<'_>, options: &'a Values) -> Job<'a, StructuredBody> {
    job("activity", options)
}
fn attention<'a>(_: &'a Conn<'_>, options: &'a Values) -> Job<'a, StructuredBody> {
    job("attention", options)
}
fn host<'a>(_: &'a Conn<'_>, options: &'a Values) -> Job<'a, StructuredBody> {
    job("host", options)
}
fn strips<'a>(_: &'a Conn<'_>, options: &'a Values) -> Job<'a, StructuredBody> {
    job("strips", options)
}
fn memory<'a>(_: &'a Conn<'_>, options: &'a Values) -> Job<'a, StructuredBody> {
    job("memory", options)
}
fn charts<'a>(_: &'a Conn<'_>, options: &'a Values) -> Job<'a, StructuredBody> {
    job("charts", options)
}
fn containers<'a>(_: &'a Conn<'_>, options: &'a Values) -> Job<'a, StructuredBody> {
    job("containers", options)
}
fn stacks<'a>(_: &'a Conn<'_>, options: &'a Values) -> Job<'a, StructuredBody> {
    job("stacks", options)
}
fn events<'a>(_: &'a Conn<'_>, options: &'a Values) -> Job<'a, StructuredBody> {
    job("events", options)
}
fn logs<'a>(_: &'a Conn<'_>, options: &'a Values) -> Job<'a, StructuredBody> {
    job("logs", options)
}
fn history<'a>(_: &'a Conn<'_>, options: &'a Values) -> Job<'a, StructuredBody> {
    job("history", options)
}
/// Metadata only, like the others: the tile asks `GET /api/v1/docker/disk`
/// when it is drawn, so nothing on the server ever schedules `/system/df`.
fn docker_disk<'a>(_: &'a Conn<'_>, options: &'a Values) -> Job<'a, StructuredBody> {
    job("docker_disk", options)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn names_the_view_with_validated_defaults() {
        super::super::batch_test::exercise(
            &HOBNAIL,
            &[],
            Values::new(),
            &[],
            |_, _| "",
            async |conn| {
                let get = async |id: &str, options: Value| {
                    let widget = HOBNAIL.widgets.iter().find(|w| w.id == id).unwrap();
                    let options = options.as_object().unwrap().clone();
                    serde_json::to_value(super::super::fetch(conn, widget, &options).await.unwrap())
                        .unwrap()
                };
                assert_eq!(
                    get("host", json!({})).await,
                    json!({"kind":"hobnail","view":"host","options":{}})
                );
                assert_eq!(
                    get("containers", json!({"sort":"memory"})).await,
                    json!({"kind":"hobnail","view":"containers","options":{"sort":"memory","count":6}})
                );
                assert_eq!(
                    get("logs", json!({"container":" dozzle ","lines":99})).await,
                    json!({"kind":"hobnail","view":"logs","options":{"container":"dozzle","count":30}})
                );
                assert_eq!(
                    get("history", json!({})).await,
                    json!({"kind":"hobnail","view":"history","options":{"metric":"cpu","range":"6h"}})
                );
                assert_eq!(
                    get("events", json!({"count":40,"clean":false})).await,
                    json!({"kind":"hobnail","view":"events","options":{"count":20,"clean":false}})
                );
                assert_eq!(
                    get("events", json!({})).await,
                    json!({"kind":"hobnail","view":"events","options":{"count":8,"clean":true}})
                );
                for view in ["pulse", "activity", "strips", "memory", "charts", "docker_disk"] {
                    assert_eq!(
                        get(view, json!({})).await,
                        json!({"kind":"hobnail","view":view,"options":{}})
                    );
                }
            },
        )
        .await;
    }
}
