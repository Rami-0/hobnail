use super::*;
use widgets::StructuredBody;

const ZONES: Field = Field {
    required: true,
    max: Some(8),
    max_length: Some(120),
    default: Some(r#"["local"]"#),
    ..Field::new("zones", "Time zones", Kind::List, "Up to eight lines; the first is shown large. local is your browser's own zone; otherwise an IANA zone such as Europe/Paris or UTC, optionally followed by | and a label, e.g. Europe/Paris | Paris.")
};

pub(super) const CLOCK: Provider = Provider {
    id: "clock",
    name: "Clock and calendar",
    category: "Utilities",
    icon: "clock",
    color: "#6366f1",
    detect: None,
    description: "Show local times for multiple zones and an optional month calendar.",
    docs: "https://www.iana.org/time-zones",
    public_internet: false,
    widget_only: true,
    contacts: "None. Times and calendar are computed by your browser.",
    fields: &[ENABLED],
    test: super::local_test,
    widgets: &[Widget {
        id: "clock",
        name: "Clock",
        description: "Your local time large, with the date; further zones as rows with their offset. The optional month calendar follows the first zone and shows when the tile is tall enough.",
        recommended: true,
        default_size: size(4, 2),
        min_size: size(2, 2),
        sample: r#"{"kind":"clock","zones":[["local","local"],["UTC","UTC"]],"hour12":false,"calendar":false}"#,
        fields: &[
            ZONES,
            Field {
                default: Some("false"),
                ..Field::new("hour12", "12-hour clock", Kind::Bool, "")
            },
            Field {
                default: Some("false"),
                ..Field::new("calendar", "Month calendar", Kind::Bool, "")
            },
        ],
        validate,
        fetch,
    }],
};

fn zones(options: &Values) -> Result<Vec<(String, String)>, &'static str> {
    let Some(value) = options.get(ZONES.id) else {
        return Ok(vec![("local".into(), "local".into())]);
    };
    if !ZONES.accepts(value) {
        return Err(ZONES.id);
    }
    value
        .as_array()
        .ok_or(ZONES.id)?
        .iter()
        .map(|line| {
            let line = line.as_str().ok_or(ZONES.id)?;
            let (zone, label) = line.split_once('|').unwrap_or((line, line));
            let (zone, label) = (zone.trim(), label.trim());
            if zone.len() > 64
                || !zone.split('/').all(|part| {
                    part.starts_with(|c: char| c.is_ascii_alphabetic())
                        && part
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b"_+-".contains(&b))
                })
                || label.is_empty()
                || label.len() > 48
                || label.chars().any(char::is_control)
            {
                return Err(ZONES.id);
            }
            Ok((zone.into(), label.into()))
        })
        .collect()
}

fn validate(options: &Values) -> Result<(), &'static str> {
    zones(options).map(|_| ())
}

/// The clock is computed by the browser from these options alone.
pub(super) fn body(options: &Values) -> Option<StructuredBody> {
    Some(StructuredBody::Clock {
        zones: zones(options).ok()?,
        hour12: options
            .get("hour12")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        calendar: options
            .get("calendar")
            .and_then(Value::as_bool)
            .unwrap_or(false),
    })
}

fn fetch<'a>(_: &'a Conn<'_>, options: &'a Values) -> Job<'a, StructuredBody> {
    let body = body(options).ok_or(Class::Protocol);
    Box::pin(async move { Ok(body?) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn validates_zone_paths_labels_and_count() {
        let options = |value| Values::from_iter([("zones".into(), value)]);
        assert_eq!(
            zones(&options(json!([
                "America/New_York | Home",
                "Etc/GMT+1",
                "local"
            ])))
            .unwrap(),
            [
                ("America/New_York".into(), "Home".into()),
                ("Etc/GMT+1".into(), "Etc/GMT+1".into()),
                ("local".into(), "local".into())
            ]
        );
        assert_eq!(
            zones(&Values::new()).unwrap(),
            [("local".into(), "local".into())]
        );
        let mut defaults = Values::new();
        crate::providers::validate(CLOCK.widgets[0].fields, &mut defaults).unwrap();
        assert_eq!(defaults["zones"], json!(["local"]));
        for invalid in [
            json!(["../UTC"]),
            json!(["UTC | "]),
            json!(["Europe//Paris"]),
            json!(vec!["UTC"; 9]),
        ] {
            assert_eq!(validate(&options(invalid)), Err("zones"));
        }
    }
}
