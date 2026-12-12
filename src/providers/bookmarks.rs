use super::*;
use crate::http::icons::valid_slug;
use widgets::{BodyItem, StructuredBody};

const LINKS: Field = Field {
    required: true,
    max: Some(16),
    max_length: Some(1152),
    ..Field::new(
        "links",
        "Links",
        Kind::List,
        "Up to 16 links per tile. Each link has a name, an HTTP or HTTPS address and an optional icon name.",
    )
};

pub(super) const BOOKMARKS: Provider = Provider {
    id: "bookmarks",
    name: "Link list",
    category: "Utilities",
    icon: "bookmark",
    color: "#8b5cf6",
    detect: None,
    description: "A tile of links to the sites you use, in the order you enter them.",
    docs: "https://github.com/Rami-0/hobnail/blob/main/docs/features/integrations.md#bookmarks",
    public_internet: false,
    widget_only: true,
    contacts: "None. Hobnail does not contact the saved URLs.",
    fields: &[ENABLED],
    test: local_test,
    widgets: &[Widget {
        id: "links",
        name: "Link list",
        description: "Your links in the order entered, with their icons.",
        recommended: true,
        default_size: size(4, 3),
        min_size: size(2, 2),
        sample: r#"{"kind":"item_list","items":[{"title":"Router","secondary":"router.example.lan","link":null,"time":null},{"title":"Wiki","secondary":"wiki.example.lan","link":null,"time":null}]}"#,
        fields: &[LINKS],
        validate,
        fetch,
    }],
};

pub(super) fn row_error(options: &Values) -> Option<(String, &'static str)> {
    links(options).err()
}

fn link_address(address: &str) -> Option<String> {
    if address.is_empty() || address.starts_with('/') {
        return None;
    }
    let url = if address.contains("://") {
        address.to_owned()
    } else {
        if !address.starts_with('[') {
            if let Some((_, port)) = address.split_once(':') {
                let port = port.split(['/', '?', '#']).next().unwrap_or_default();
                if port.is_empty() || !port.bytes().all(|byte| byte.is_ascii_digit()) {
                    return None;
                }
            }
        }
        format!("http://{address}")
    };
    (url.len() <= 960 && navigation_link(&url)).then_some(url)
}

fn link_row(line: &str, index: usize) -> Result<BodyItem, (String, &'static str)> {
    let error = |field, message| (format!("links.{index}.{field}"), message);
    let mut parts = line.split('|').map(str::trim);
    let title = parts.next().unwrap_or_default();
    let address = parts.next().unwrap_or_default();
    let icon = parts.next().filter(|icon| !icon.is_empty());
    if title.is_empty() || title.len() > 80 || title.chars().any(char::is_control) {
        return Err(error(
            "name",
            "Enter a name up to 80 bytes without control characters.",
        ));
    }
    // Keep saved lines unchanged; normalize only the navigation read model.
    let url = link_address(address).ok_or_else(|| {
        error(
            "url",
            "Enter an HTTP or HTTPS address without credentials (up to 960 bytes).",
        )
    })?;
    if parts.next().is_some() || icon.is_some_and(|icon| !valid_slug(icon)) {
        return Err(error(
            "icon",
            "Use an icon name up to 96 characters, with letters, digits, underscores or hyphens.",
        ));
    }
    Ok(BodyItem {
        title: title.into(),
        secondary: None,
        link: Some(url),
        icon: icon.map(str::to_owned),
        time: None,
    })
}

fn links(options: &Values) -> Result<Vec<BodyItem>, (String, &'static str)> {
    let value = options
        .get("links")
        .filter(|value| LINKS.accepts(value))
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| ("links".into(), "Add from 1 to 16 links."))?;
    value
        .iter()
        .enumerate()
        .map(|(index, line)| link_row(line.as_str().unwrap_or_default(), index))
        .collect()
}

fn validate(options: &Values) -> Result<(), &'static str> {
    links(options).map(|_| ()).map_err(|_| "links")
}

/// Bookmarks come from their options alone, so boards show them at once.
pub(super) fn body(options: &Values) -> Option<StructuredBody> {
    Some(StructuredBody::ItemList {
        items: links(options).ok()?,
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
    fn bare_addresses_and_old_options_round_trip_without_rewriting() {
        let options = Values::from_iter([(
            "links".into(),
            json!([
                "  Router | router.example.lan:8080/path?q=1#top  | Router_Icon ",
                "Docs|https://example.test/path|",
            ]),
        )]);
        let before = serde_json::to_string(&options).unwrap();
        let items = links(&options).unwrap();
        assert_eq!(
            items[0].link.as_deref(),
            Some("http://router.example.lan:8080/path?q=1#top")
        );
        assert_eq!(items[1].link.as_deref(), Some("https://example.test/path"));
        assert_eq!(serde_json::to_string(&options).unwrap(), before);
        let invalid = Values::from_iter([(
            "links".into(),
            json!(["Docs | https://example.test", "Bad | javascript:alert(1)"]),
        )]);
        assert_eq!(row_error(&invalid).unwrap().0, "links.1.url");
    }

    #[test]
    fn validates_navigation_icon_and_group_size_without_probing() {
        let values = |value| Values::from_iter([("links".into(), value)]);
        let group = links(&values(json!([
            "A | https://example.test/?x=1#two | github",
            "B | http://router.local/"
        ])))
        .unwrap();
        assert_eq!(group[0].icon.as_deref(), Some("github"));
        assert_eq!(
            group[0].link.as_deref(),
            Some("https://example.test/?x=1#two")
        );
        assert!(group[1].secondary.is_none());
        for invalid in [
            json!(["A | javascript:alert(1)"]),
            json!(["A | javascript:"]),
            json!(["A | //example.test"]),
            json!(["A | https://a@example.test"]),
            json!(["A | https://example.test | ../github"]),
            json!(vec!["A | https://example.test"; 17]),
        ] {
            assert!(validate(&values(invalid)).is_err());
        }
    }
}
