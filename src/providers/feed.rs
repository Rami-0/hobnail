use super::*;
use widgets::{FeedBody, FeedItem, StructuredBody};

mod xml;
use xml::{Event, Scanner, Tag};

const ATOM: &str = "http://www.w3.org/2005/Atom";
const MAX_ITEMS: usize = 20;
const MAX_DEPTH: usize = 24;
/// Longest entry or site link kept. Twenty entries at every cap stay well
/// inside the 32 KiB widget budget (see the worst-case test).
const LINK: usize = 512;
/// Longest image URL the media proxy may be asked to follow.
const MEDIA_URL: usize = 1024;

pub(super) const FEED: Provider = Provider {
    id: "feed",
    name: "RSS / Atom",
    category: "Utilities",
    icon: "rss",
    color: "#f97316",
    detect: None,
    description: "Read a feed's entries with its own title, icon and images.",
    docs: "https://www.rssboard.org/rss-specification",
    public_internet: false,
    widget_only: true,
    contacts: "The configured feed URL, and the hosts of the icon and images the feed names (through Hobnail, never from the browser). Public feeds require internet access.",
    fields: &[
        Field {
            label: "Feed URL",
            ..SERVICE_URL
        },
        ENABLED,
    ],
    test,
    widgets: &[Widget {
        id: "items",
        name: "Feed items",
        description: "The latest entries, laid out for the tile's size: a headline, rows, thumbnails, or a lead story with an image.",
        recommended: true,
        default_size: size(4, 4),
        min_size: size(2, 2),
        sample: r#"{"kind":"feed","title":"Example News","site_link":null,"icon":null,"items":[{"title":"An example headline about the day's main story","link":null,"time":null,"summary":"A short summary of the story, as the feed gives it.","image":null,"category":"World","author":null},{"title":"Another story from the same feed","link":null,"time":null,"summary":null,"image":null,"category":null,"author":null},{"title":"A third headline","link":null,"time":null,"summary":null,"image":null,"category":null,"author":null}]}"#,
        // The feed's address is the tile's own option. The server keeps one
        // internal connection per address (see provider_widgets).
        fields: &[
            Field {
                label: "Feed URL",
                help: "The RSS or Atom address. Public feeds need provider internet access.",
                ..SERVICE_URL_OPTION
            },
            Field {
                default: Some("true"),
                ..Field::new("summaries", "Show summaries", Kind::Bool, "")
            },
            Field {
                default: Some("900"),
                ..REFRESH
            },
        ],
        fetch,
        validate: no_widget_options,
    }],
};

/// Decoded bytes captured per text field, as large as the largest secret
/// the redactor takes. Redaction sees the whole field before anything is
/// shortened for display, so no cut can leave the start of a secret in the
/// text. A field longer than this is not shown at all: its cut might.
/// One entry is held at a time, so this bounds the extra memory to a few
/// fields of an entry.
const FIELD_RAW: usize = 16 * 1024;
/// Visible bytes per field after redaction.
const TITLE: usize = 160;
const FEED_TITLE: usize = 120;
/// Visible summary bytes after markup is stripped.
const SUMMARY: usize = 240;
const CATEGORY: usize = 40;
const AUTHOR: usize = 60;

/// The text fields captured from a feed and its entries.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum FieldName {
    Title,
    Link,
    Published,
    Updated,
    Summary,
    /// `content:encoded` (RSS) or `content` (Atom): read for an image, and
    /// as the summary when there is none.
    Content,
    Category,
    Author,
    FeedTitle,
    FeedLink,
    /// RSS `channel/image/url`.
    FeedImage,
    /// RSS `itunes:image/@href`.
    FeedItunes,
    FeedIcon,
    FeedLogo,
}
const FIELDS: usize = 14;

impl FieldName {
    fn channel(self) -> bool {
        matches!(
            self,
            Self::FeedTitle
                | Self::FeedLink
                | Self::FeedImage
                | Self::FeedItunes
                | Self::FeedIcon
                | Self::FeedLogo
        )
    }

    /// Bytes captured before the field counts as too long to show.
    fn capture(self) -> usize {
        match self {
            Self::Link | Self::FeedLink => LINK + 8,
            Self::FeedImage | Self::FeedItunes | Self::FeedIcon | Self::FeedLogo => MEDIA_URL + 8,
            _ => FIELD_RAW,
        }
    }

    /// A direct child of an entry.
    fn of_entry(local: &str, raw: &str, atom: bool) -> Option<Self> {
        Some(match (local, atom) {
            ("title", _) => Self::Title,
            ("link", false) => Self::Link,
            ("pubDate", false) | ("published", true) => Self::Published,
            ("updated", true) => Self::Updated,
            ("description", false) | ("summary", true) => Self::Summary,
            ("content", true) => Self::Content,
            ("category", false) => Self::Category,
            ("author", false) => Self::Author,
            _ => match raw {
                "content:encoded" => Self::Content,
                "dc:creator" => Self::Author,
                "dc:date" => Self::Updated,
                _ => return None,
            },
        })
    }

    /// A direct child of the RSS channel or the Atom feed.
    fn of_channel(local: &str, atom: bool) -> Option<Self> {
        Some(match (local, atom) {
            ("title", _) => Self::FeedTitle,
            ("link", false) => Self::FeedLink,
            ("icon", true) => Self::FeedIcon,
            ("logo", true) => Self::FeedLogo,
            _ => return None,
        })
    }
}

#[derive(Default)]
struct Fields {
    text: [String; FIELDS],
    /// The field was longer than it may be captured.
    overflow: [bool; FIELDS],
}

impl Fields {
    fn slot(&mut self, name: FieldName) -> (&mut String, &mut bool) {
        let i = name as usize;
        (&mut self.text[i], &mut self.overflow[i])
    }

    /// The captured text, unless it was too long or blank.
    fn shown(&self, name: FieldName) -> Option<&str> {
        let i = name as usize;
        (!self.overflow[i] && !self.text[i].trim().is_empty()).then_some(self.text[i].as_str())
    }

    /// Set an attribute value as the field, once.
    fn set(&mut self, name: FieldName, value: &str) {
        let (text, overflow) = self.slot(name);
        if text.is_empty() && !*overflow {
            if value.len() > name.capture() {
                *overflow = true;
            } else {
                text.push_str(value);
            }
        }
    }
}

#[derive(Default)]
struct Entry {
    fields: Fields,
    summary_html: bool,
    content_html: bool,
    /// The best image named by markup so far: (rank, URL). Lower ranks win:
    /// `media:thumbnail`, image `media:content`, an image enclosure, an
    /// `<img>` element.
    image: Option<(u8, String)>,
}

/// The parsed feed: its own fields and its entries.
#[derive(Default)]
struct Parsed {
    channel: Fields,
    items: Vec<FeedItem>,
    media: Vec<(String, String)>,
}

/// A media URL the proxy may follow: absolute http(s) (or root-relative to
/// `base`, an origin), no credentials, fragment removed, bounded.
pub(super) fn media_url(raw: &str, base: Option<&str>) -> Option<String> {
    let raw = raw.trim();
    let raw = raw.split_once('#').map_or(raw, |(url, _)| url);
    let url = match (raw.strip_prefix('/'), base) {
        (Some(path), Some(base)) if !path.starts_with('/') => format!("{base}/{path}"),
        _ => raw.to_owned(),
    };
    (url.len() <= MEDIA_URL
        && navigation_link(&url)
        && client::origin(url.split('?').next().unwrap_or_default()).is_some())
    .then_some(url)
}

/// An opaque, unguessable id for a media URL: a keyed hash, the key drawn
/// once per process. The id says nothing about the URL.
pub(crate) fn media_id(url: &str) -> String {
    use std::sync::OnceLock;
    static KEY: OnceLock<ring::hmac::Key> = OnceLock::new();
    let key = KEY.get_or_init(|| {
        let rng = ring::rand::SystemRandom::new();
        ring::hmac::Key::generate(ring::hmac::HMAC_SHA256, &rng).expect("random media key")
    });
    let tag = ring::hmac::sign(key, url.as_bytes());
    tag.as_ref()[..16]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

impl Parsed {
    /// The media id of `url`, recorded for the proxy once.
    fn register(&mut self, url: String) -> String {
        if let Some((id, _)) = self.media.iter().find(|(_, known)| *known == url) {
            return id.clone();
        }
        let id = media_id(&url);
        self.media.push((id.clone(), url));
        id
    }
}

fn clip(mut text: String, max: usize) -> String {
    if text.len() > max {
        text.truncate(text.floor_char_boundary(max));
    }
    text.shrink_to_fit();
    text
}

fn fold(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// "jo@example.com (Jo Bloggs)" → "Jo Bloggs": an RSS author is an address.
fn author_name(text: &str) -> &str {
    text.trim()
        .strip_suffix(')')
        .and_then(|rest| rest.split_once('('))
        .map_or(text.trim(), |(_, name)| name.trim())
}

impl Entry {
    /// Attributes of any element inside the entry that name an image or,
    /// in Atom, the category.
    fn attributes(&mut self, tag: &Tag<'_>, local: &str, atom: bool, base: Option<&str>) {
        if atom && local == "category" {
            if let Some(term) = tag.attr("label").or_else(|| tag.attr("term")) {
                self.fields.set(FieldName::Category, term);
            }
            return;
        }
        // A pixel, not a picture.
        let pixel = |name: &str| {
            tag.attr(name)
                .is_some_and(|v| matches!(v.trim(), "0" | "1"))
        };
        if pixel("width") || pixel("height") {
            return;
        }
        let image_type = tag.attr("type").is_some_and(|t| t.starts_with("image/"));
        let (rank, url) = match tag.name {
            "media:thumbnail" => (0, tag.attr("url")),
            "media:content" if image_type || tag.attr("medium") == Some("image") => {
                (1, tag.attr("url"))
            }
            "enclosure" if !atom && image_type => (2, tag.attr("url")),
            _ if atom && local == "link" && tag.attr("rel") == Some("enclosure") && image_type => {
                (2, tag.attr("href"))
            }
            "img" => (3, tag.attr("src")),
            _ => return,
        };
        if self.image.as_ref().is_some_and(|(best, _)| *best <= rank) {
            return;
        }
        if let Some(url) = url.and_then(|url| media_url(url, base)) {
            self.image = Some((rank, url));
        }
    }

    /// Folding, tag stripping and entity decoding can hide a secret from the
    /// final output pass, so each field is checked before and after them.
    fn item(
        self,
        summaries: bool,
        redactor: &OutputRedactor,
        base: Option<&str>,
        parsed: &mut Parsed,
    ) -> FeedItem {
        let f = &self.fields;
        let compact = |s: &str| redactor.transformed(&[s], fold(s));
        let text = |name: FieldName, max: usize| {
            f.shown(name)
                .map(|s| clip(compact(s), max))
                .filter(|s| !s.is_empty())
        };
        let date = |name: FieldName| f.shown(name).and_then(|s| parse_date(s.trim()));
        let html = |name: FieldName, is_html: bool| {
            f.shown(name).map(|raw| {
                let plain = if is_html {
                    html_text(raw)
                } else {
                    raw.to_owned()
                };
                clip(redactor.transformed(&[raw], fold(&plain)), SUMMARY)
            })
        };
        let summary = summaries
            .then(|| {
                html(FieldName::Summary, self.summary_html)
                    .or_else(|| html(FieldName::Content, self.content_html))
            })
            .flatten()
            .filter(|s| !s.is_empty());
        // A captured prefix is enough to find the first image.
        let in_html = || {
            [
                (FieldName::Summary, self.summary_html),
                (FieldName::Content, self.content_html),
            ]
            .into_iter()
            .filter(|(_, is_html)| *is_html)
            .find_map(|(name, _)| first_image(&f.text[name as usize], base))
        };
        let image = self
            .image
            .clone()
            .map(|(_, url)| url)
            .or_else(in_html)
            .map(|url| parsed.register(url));
        let link = f.text[FieldName::Link as usize].trim();
        FeedItem {
            title: text(FieldName::Title, TITLE).unwrap_or_else(|| "Untitled entry".into()),
            link: (!f.overflow[FieldName::Link as usize]
                && link.len() <= LINK
                && navigation_link(link))
            .then(|| link.into()),
            time: date(FieldName::Published)
                .or_else(|| date(FieldName::Updated))
                .and_then(|t| u64::try_from(t).ok()),
            summary,
            image,
            category: text(FieldName::Category, CATEGORY),
            author: f
                .shown(FieldName::Author)
                .map(|s| clip(compact(author_name(s)), AUTHOR))
                .filter(|s| !s.is_empty()),
        }
    }
}

/// The first `<img src>` of an HTML fragment that is not a tracking pixel
/// and is an http(s) URL. Only the attribute is read; the markup is never
/// rendered.
fn first_image(html: &str, base: Option<&str>) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let mut from = 0;
    for _ in 0..8 {
        let start = from + lower[from..].find("<img")?;
        let end = start + lower[start..].find('>')?;
        from = end;
        let tag = &html[start + 4..end];
        let attr = |name: &str| {
            let lower = tag.to_ascii_lowercase();
            let mut at = 0;
            while let Some(found) = lower[at..].find(name) {
                let i = at + found;
                at = i + name.len();
                let before = lower[..i].chars().next_back();
                let rest = lower[at..].trim_start();
                if !before.is_some_and(char::is_whitespace) || !rest.starts_with('=') {
                    continue;
                }
                let value = tag[tag.len() - rest.len() + 1..].trim_start();
                return Some(match value.chars().next() {
                    Some(q @ ('"' | '\'')) => value[1..].split(q).next().unwrap_or_default(),
                    _ => value
                        .split(|c: char| c.is_whitespace() || c == '/')
                        .next()
                        .unwrap_or_default(),
                });
            }
            None
        };
        let pixel = |name| attr(name).is_some_and(|v: &str| matches!(v.trim(), "0" | "1"));
        if pixel("width") || pixel("height") {
            continue;
        }
        if let Some(url) = attr("src").and_then(|src| media_url(&decode_html_entities(src), base)) {
            return Some(url);
        }
    }
    None
}

/// Plain text of an HTML fragment (RSS descriptions, Atom `type="html"`).
/// Tags, comments and script or style content are dropped and common
/// entities decoded. The result is only ever displayed as text, so this is
/// for legibility, not sanitizing.
fn html_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        if !after.starts_with(|c: char| c.is_ascii_alphabetic() || matches!(c, '/' | '!' | '?')) {
            out.push('<');
            rest = after;
            continue;
        }
        let end = if let Some(comment) = after.strip_prefix("!--") {
            comment.find("-->").map(|end| 3 + end + 3)
        } else {
            after.find('>').map(|end| end + 1)
        };
        let Some(end) = end else {
            rest = ""; // An unterminated tag hides the rest.
            break;
        };
        let name = after[..end]
            .trim_start_matches('/')
            .split(|c: char| !c.is_ascii_alphanumeric())
            .next()
            .unwrap_or_default();
        rest = &after[end..];
        let opening = !after.starts_with('/');
        for raw in ["script", "style"] {
            if opening && name.eq_ignore_ascii_case(raw) {
                let close = rest.to_ascii_lowercase().find(&format!("</{raw}"));
                rest = close.map_or("", |close| &rest[close..]);
            }
        }
        // Block-level markup separates words; inline markup does not.
        const INLINE: &[&str] = &[
            "a", "abbr", "b", "code", "em", "i", "mark", "s", "small", "span", "strong", "sub",
            "sup", "u",
        ];
        if !INLINE.iter().any(|tag| name.eq_ignore_ascii_case(tag)) {
            out.push(' ');
        }
    }
    out.push_str(rest);
    decode_html_entities(&out)
}

fn decode_html_entities(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find('&') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        let decoded = after[..after.floor_char_boundary(after.len().min(12))]
            .split_once(';')
            .and_then(|(name, _)| {
                let c = match name {
                    "amp" => '&',
                    "lt" => '<',
                    "gt" => '>',
                    "quot" => '"',
                    "apos" => '\'',
                    "nbsp" => ' ',
                    "hellip" => '…',
                    "mdash" => '—',
                    "ndash" => '–',
                    "lsquo" => '‘',
                    "rsquo" => '’',
                    "ldquo" => '“',
                    "rdquo" => '”',
                    "copy" => '©',
                    _ => {
                        let (digits, radix) = name
                            .strip_prefix("#x")
                            .or_else(|| name.strip_prefix("#X"))
                            .map(|digits| (digits, 16))
                            .or_else(|| name.strip_prefix('#').map(|digits| (digits, 10)))?;
                        char::from_u32(u32::from_str_radix(digits, radix).ok()?)
                            .filter(|c| !c.is_control() || c.is_whitespace())?
                    }
                };
                Some((c, name.len() + 1))
            });
        match decoded {
            Some((c, used)) => {
                out.push(c);
                rest = &after[used..];
            }
            None => {
                out.push('&');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

/// Days since 1970-01-01 (proleptic Gregorian), H. Hinnant's algorithm.
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// An RSS (RFC 822) or Atom (RFC 3339) date as unix seconds.
fn parse_date(text: &str) -> Option<i64> {
    crate::docker::parse_rfc3339(text).or_else(|| rfc822(text))
}

/// "Sun, 22 Nov 2026 12:00:00 GMT", "22 Nov 26 12:00 +0100", "… EST".
fn rfc822(text: &str) -> Option<i64> {
    const MONTHS: [&str; 12] = [
        "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
    ];
    let text = text.split_once(',').map_or(text, |(_, rest)| rest);
    let mut parts = text.split_whitespace();
    let day: i64 = parts.next()?.parse().ok()?;
    let month = parts.next()?.get(..3)?.to_ascii_lowercase();
    let month = MONTHS.iter().position(|m| *m == month)? as i64 + 1;
    let year: i64 = match parts.next()?.parse::<i64>().ok()? {
        y @ 0..=49 => 2000 + y,
        y @ 50..=99 => 1900 + y,
        y => y,
    };
    let mut clock = parts.next()?.split(':');
    let mut number = |max: i64| {
        clock
            .next()
            .map(|n| n.parse::<i64>().ok().filter(|n| (0..=max).contains(n)))
    };
    let (hour, minute) = (number(23)??, number(59)??);
    let second = number(60).unwrap_or(Some(0))?;
    let offset = match parts.next().unwrap_or("GMT") {
        zone if zone.len() == 5 && zone.starts_with(['+', '-']) => {
            // `get`: five bytes need not be five characters ("+1é1").
            let hours: i64 = zone.get(1..3)?.parse().ok()?;
            let minutes: i64 = zone.get(3..5)?.parse().ok()?;
            let total = hours * 3600 + minutes * 60;
            if zone.starts_with('-') {
                -total
            } else {
                total
            }
        }
        "EDT" => -4 * 3600,
        "EST" | "CDT" => -5 * 3600,
        "CST" | "MDT" => -6 * 3600,
        "MST" | "PDT" => -7 * 3600,
        "PST" => -8 * 3600,
        _ => 0,
    };
    // A four-digit year keeps the arithmetic below far from overflow.
    if !(1..=31).contains(&day) || !(1971..=9999).contains(&year) {
        return None;
    }
    Some(days_from_civil(year, month, day) * 86_400 + hour * 3600 + minute * 60 + second - offset)
}

#[cfg(test)]
fn none() -> OutputRedactor {
    OutputRedactor::new(std::iter::empty::<&str>())
}

fn atom_name<'a>(tag: &Tag<'a>, parents: &[Tag<'_>]) -> Option<&'a str> {
    let (prefix, local) = tag.name.split_once(':').unwrap_or(("", tag.name));
    let mut tags = std::iter::once(tag).chain(parents.iter().rev());
    let matches = if prefix.is_empty() {
        tags.find_map(|t| t.attr("xmlns"))? == ATOM
    } else {
        let key = format!("xmlns:{prefix}");
        tags.find_map(|t| t.attr(&key))? == ATOM
    };
    matches.then_some(local)
}

/// The origin of an absolute http(s) URL.
fn origin_of(url: &str) -> Option<String> {
    client::origin(url.split(['?', '#']).next().unwrap_or_default()).or_else(|| {
        // A page path the strict origin check refuses still names its site.
        let uri: hyper::Uri = url.parse().ok()?;
        client::origin(&format!("{}://{}", uri.scheme_str()?, uri.authority()?))
    })
}

/// Parse a feed fetched from `url`. When `complete` is false the body is
/// only the leading [`MAX_RESPONSE`] bytes of a longer feed: the entries
/// that closed before the cut are returned and the unfinished remainder is
/// ignored.
fn parse(
    body: &[u8],
    summaries: bool,
    complete: bool,
    redactor: &OutputRedactor,
    url: &str,
) -> Option<FeedBody> {
    if body.len() > MAX_RESPONSE {
        return None;
    }
    let input = match std::str::from_utf8(body) {
        Ok(input) => input,
        // The cut can split a character.
        Err(error) if !complete => std::str::from_utf8(&body[..error.valid_up_to()]).ok()?,
        Err(_) => return None,
    };
    let mut parsed = Parsed::default();
    let whole = entries(input, summaries, redactor, url, &mut parsed).is_some();
    if !(if complete {
        whole
    } else {
        !parsed.items.is_empty()
    }) {
        return None;
    }
    let channel = &parsed.channel;
    let title = channel
        .shown(FieldName::FeedTitle)
        .map(|s| clip(redactor.transformed(&[s], fold(s)), FEED_TITLE))
        .filter(|s| !s.is_empty());
    let site_link = channel
        .shown(FieldName::FeedLink)
        .map(str::trim)
        .filter(|link| link.len() <= LINK && navigation_link(link))
        .map(str::to_owned);
    let site = site_link
        .as_deref()
        .and_then(origin_of)
        .or_else(|| origin_of(url));
    let icon = [
        FieldName::FeedImage,
        FieldName::FeedItunes,
        FieldName::FeedIcon,
        FieldName::FeedLogo,
    ]
    .into_iter()
    .find_map(|name| {
        channel
            .shown(name)
            .and_then(|u| media_url(u, site.as_deref()))
    })
    // The site's favicon: a guess that the lettered tile covers.
    .or_else(|| site.as_ref().map(|origin| format!("{origin}/favicon.ico")));
    let icon = icon.map(|url| parsed.register(url));
    Some(FeedBody {
        title,
        site_link,
        icon,
        items: std::mem::take(&mut parsed.items),
        media: parsed.media,
    })
}

fn entries(
    input: &str,
    summaries: bool,
    redactor: &OutputRedactor,
    url: &str,
    parsed: &mut Parsed,
) -> Option<()> {
    let mut scanner = Scanner(input.strip_prefix('\u{feff}').unwrap_or(input));
    let mut stack: Vec<Tag<'_>> = Vec::new();
    let mut root = None;
    let mut entry: Option<Entry> = None;
    // The field being read, and the depth of its element once open.
    let mut field: Option<(FieldName, usize)> = None;
    let base = origin_of(url);
    let base = base.as_deref();
    while !scanner.0.is_empty() {
        let depth = stack.len();
        match scanner.next()? {
            Event::Skip => {}
            Event::Text(text, entities) => {
                if depth == 0 && (!entities || !text.trim().is_empty()) {
                    return None;
                }
                let slot = match field {
                    Some((name, _)) if name.channel() => Some((parsed.channel.slot(name), name)),
                    Some((name, _)) => entry.as_mut().map(|e| (e.fields.slot(name), name)),
                    None => None,
                };
                if let Some(((out, overflow), name)) = slot {
                    if xml::append(text, entities, out, name.capture())? {
                        *overflow = true;
                    }
                } else {
                    xml::append(text, entities, &mut String::new(), 0)?;
                }
            }
            Event::Open(tag) => {
                if depth == MAX_DEPTH {
                    return None;
                }
                if depth == 0 {
                    if root.is_some() {
                        return None;
                    }
                    root = Some(match tag.name {
                        "rss" if tag.attr("version") == Some("2.0") => false,
                        _ if atom_name(&tag, &stack) == Some("feed") => true,
                        _ => return None,
                    });
                }
                let atom = root?;
                let item_depth = if atom { 2 } else { 3 };
                let local = if atom {
                    atom_name(&tag, &stack).unwrap_or("")
                } else {
                    tag.name
                };
                let in_channel = atom || stack.get(1).is_some_and(|t| t.name == "channel");
                if depth + 1 == item_depth
                    && parsed.items.len() < MAX_ITEMS
                    && in_channel
                    && local == if atom { "entry" } else { "item" }
                {
                    entry = Some(Entry::default());
                } else if let Some(item) = entry.as_mut().filter(|_| depth >= item_depth) {
                    item.attributes(&tag, local, atom, base);
                    if depth == item_depth && field.is_none() {
                        let name = FieldName::of_entry(local, tag.name, atom);
                        match name {
                            Some(FieldName::Summary) => {
                                item.summary_html = !atom || tag.attr("type") == Some("html");
                            }
                            Some(FieldName::Content) => {
                                item.content_html = !atom || tag.attr("type") == Some("html");
                            }
                            _ => {}
                        }
                        if atom
                            && local == "link"
                            && item.fields.text[FieldName::Link as usize].is_empty()
                            && matches!(tag.attr("rel"), None | Some("alternate"))
                        {
                            if let Some(href) = tag
                                .attr("href")
                                .filter(|href| href.len() <= LINK && navigation_link(href))
                            {
                                item.fields.set(FieldName::Link, href);
                            }
                        }
                        field = name.map(|name| (name, depth + 1));
                    } else if atom
                        && depth == item_depth + 1
                        && field.is_none()
                        && local == "name"
                        && stack
                            .last()
                            .is_some_and(|parent| atom_name(parent, &stack) == Some("author"))
                    {
                        field = Some((FieldName::Author, depth + 1));
                    }
                } else if entry.is_none()
                    && in_channel
                    && depth + 1 == item_depth
                    && field.is_none()
                {
                    let name = FieldName::of_channel(local, atom);
                    if atom
                        && local == "link"
                        && matches!(tag.attr("rel"), None | Some("alternate"))
                    {
                        if let Some(href) = tag.attr("href") {
                            parsed.channel.set(FieldName::FeedLink, href);
                        }
                    }
                    if !atom && tag.name == "itunes:image" {
                        if let Some(href) = tag.attr("href") {
                            parsed.channel.set(FieldName::FeedItunes, href);
                        }
                    }
                    field = name.map(|name| (name, depth + 1));
                } else if !atom
                    && entry.is_none()
                    && depth == 3
                    && in_channel
                    && stack[2].name == "image"
                    && local == "url"
                    && field.is_none()
                {
                    field = Some((FieldName::FeedImage, depth + 1));
                }
                if tag.empty {
                    if depth + 1 == item_depth {
                        if let Some(item) = entry.take() {
                            let item = item.item(summaries, redactor, base, parsed);
                            parsed.items.push(item);
                        }
                    }
                    if field.is_some_and(|(_, at)| at == depth + 1) {
                        field = None;
                    }
                } else {
                    stack.push(tag);
                }
            }
            Event::Close(name) => {
                if stack.pop()?.name != name {
                    return None;
                }
                let item_depth = if root? { 2 } else { 3 };
                if field.is_some_and(|(_, at)| at == depth) {
                    field = None;
                }
                if depth == item_depth {
                    if let Some(item) = entry.take() {
                        let item = item.item(summaries, redactor, base, parsed);
                        parsed.items.push(item);
                    }
                }
            }
        }
    }
    (root.is_some() && stack.is_empty()).then_some(())
}

async fn feed(conn: &Conn<'_>, summaries: bool) -> Result<FeedBody, Fault> {
    // Keep at most the leading MAX_RESPONSE bytes and stop reading there.
    let mut body = Vec::new();
    let mut complete = true;
    let mut sink = |chunk: &[u8]| {
        let room = MAX_RESPONSE - body.len();
        if chunk.len() > room {
            body.extend_from_slice(&chunk[..room]);
            complete = false;
            return Ok(false);
        }
        body.extend_from_slice(chunk);
        Ok(true)
    };
    success(conn.scan(Step::get(""), &mut sink).await?)?;
    parse(
        &body,
        summaries,
        complete,
        &conn.output_redactor(),
        conn.url(),
    )
    .ok_or_else(|| Class::Protocol.into())
}

fn test<'a>(conn: &'a Conn<'_>) -> Job<'a, ()> {
    Box::pin(async move { feed(conn, false).await.map(|_| ()) })
}

fn fetch<'a>(conn: &'a Conn<'_>, options: &'a Values) -> Job<'a, StructuredBody> {
    Box::pin(async move {
        let summaries = options
            .get("summaries")
            .and_then(Value::as_bool)
            .unwrap_or(true);
        Ok(StructuredBody::Feed(Box::new(feed(conn, summaries).await?)))
    })
}

#[cfg(test)]
mod tests;
