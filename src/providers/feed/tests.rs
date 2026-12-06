use super::super::batch_test::{exercise, Exchange};
use super::*;

const RSS: &str = r#"<?xml version="1.0"?><rss version="2.0"><channel><item><title>RSS &amp; &#x2605;</title><link>https://example.test/item?a=1&amp;b=2</link><description><![CDATA[One <b>story</b>]]></description><pubDate>Sun, 22 Nov 2026 12:00:00 GMT</pubDate></item></channel></rss>"#;

/// A hand-written feed in the shape of a large news site's: channel image,
/// `media:thumbnail` per item, categories and creators. No network.
const NEWS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/" xmlns:atom="http://www.w3.org/2005/Atom" version="2.0">
  <channel>
    <title><![CDATA[Example News - World]]></title>
    <description><![CDATA[Example News - World]]></description>
    <link>https://news.example.test/world</link>
    <image><url>https://static.example.test/img/logo.png</url><title>Example News</title><link>https://news.example.test/world</link></image>
    <atom:link href="https://feeds.example.test/world/rss.xml" rel="self" type="application/rss+xml"/>
    <item>
      <title><![CDATA[Leaders meet for talks]]></title>
      <description><![CDATA[Talks begin in the capital as delegations arrive.]]></description>
      <link>https://news.example.test/world-1</link>
      <pubDate>Wed, 25 Nov 2026 09:30:00 GMT</pubDate>
      <category>Europe</category>
      <dc:creator>Jo Reporter</dc:creator>
      <media:thumbnail width="240" height="135" url="https://images.example.test/240/one.jpg"/>
    </item>
    <item>
      <title>Storm reaches the coast</title>
      <description>Residents prepare.</description>
      <link>https://news.example.test/world-2</link>
      <pubDate>Wed, 25 Nov 2026 08:00:00 +0100</pubDate>
      <media:group><media:content medium="image" url="https://images.example.test/two.jpg"/></media:group>
    </item>
    <item>
      <title>Market update</title>
      <link>https://news.example.test/world-3</link>
      <enclosure url="https://images.example.test/three.png" type="image/png" length="1"/>
      <author>desk@example.test (Market Desk)</author>
    </item>
    <item>
      <title>A story with an inline picture</title>
      <description>&lt;p&gt;&lt;img src="https://track.example.test/p.gif" width="1" height="1"&gt;&lt;img alt="" src="https://images.example.test/four.jpg?w=320&amp;amp;q=80"&gt;Text&lt;/p&gt;</description>
    </item>
  </channel>
</rss>"#;

/// Atom with an icon, a logo and HTML content holding an image.
const ATOM_RICH: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title type="text">A Blog</title>
  <link rel="self" href="https://blog.example.test/feed.atom"/>
  <link rel="alternate" type="text/html" href="https://blog.example.test/"/>
  <icon>/favicon.png</icon>
  <logo>https://blog.example.test/logo.png</logo>
  <updated>2026-11-24T10:00:00Z</updated>
  <entry>
    <title>Post one</title>
    <link href="https://blog.example.test/one"/>
    <published>2026-11-24T10:00:00+02:00</published>
    <author><name>Ann Author</name><email>ann@example.test</email></author>
    <category term="rust" label="Rust"/>
    <content type="html">&lt;p&gt;Hello &lt;img src="https://blog.example.test/one.webp"&gt; world&lt;/p&gt;</content>
  </entry>
  <entry>
    <title>Post two</title>
    <link href="https://blog.example.test/two"/>
    <updated>2026-11-23T08:00:00Z</updated>
    <summary>Plain words.</summary>
  </entry>
</feed>"#;

/// A text-only Atom feed: no media at all.
const ATOM_TEXT: &str = r#"<feed xmlns="http://www.w3.org/2005/Atom"><title>Notes</title><link href="https://notes.example.test/"/><entry><title>First</title><link href="https://notes.example.test/1"/><updated>2026-11-20T00:00:00Z</updated><summary>One.</summary></entry><entry><title>Second</title><updated>2026-11-19T00:00:00Z</updated></entry></feed>"#;

const URL: &str = "https://feeds.example.test/world/rss.xml";

fn read(xml: &str) -> FeedBody {
    parse(xml.as_bytes(), true, true, &none(), URL).unwrap()
}

fn url_of<'a>(feed: &'a FeedBody, id: &Option<String>) -> Option<&'a str> {
    let id = id.as_deref()?;
    feed.media
        .iter()
        .find(|(known, _)| known == id)
        .map(|(_, url)| url.as_str())
}

#[tokio::test]
async fn fetches_a_local_rss_feed_with_safe_links() {
    exercise(
        &FEED,
        &[],
        Values::new(),
        &[Exchange {
            request: "GET /prefix HTTP/1.1",
            status: 200,
            body: RSS,
        }],
        |_, _| "",
        async |conn| {
            let feed = feed(conn, true).await.unwrap();
            let item = &feed.items[0];
            assert_eq!(item.title, "RSS & ★");
            assert_eq!(
                item.link.as_deref(),
                Some("https://example.test/item?a=1&b=2")
            );
            assert_eq!(item.summary.as_deref(), Some("One story"));
            assert_eq!(item.time, Some(1_795_348_800));
            // No channel fields: the icon guess is the feed host's favicon.
            assert_eq!(feed.title, None);
            assert!(url_of(&feed, &feed.icon).unwrap().ends_with("/favicon.ico"));
        },
    )
    .await;
}

#[test]
fn a_news_feed_names_itself_and_every_image_by_an_opaque_id() {
    let feed = read(NEWS);
    assert_eq!(feed.title.as_deref(), Some("Example News - World"));
    assert_eq!(
        feed.site_link.as_deref(),
        Some("https://news.example.test/world")
    );
    assert_eq!(
        url_of(&feed, &feed.icon),
        Some("https://static.example.test/img/logo.png")
    );
    let images: Vec<_> = feed.items.iter().map(|i| url_of(&feed, &i.image)).collect();
    assert_eq!(
        images,
        [
            Some("https://images.example.test/240/one.jpg"),
            Some("https://images.example.test/two.jpg"),
            Some("https://images.example.test/three.png"),
            // The 1×1 pixel is skipped and the entity decoded.
            Some("https://images.example.test/four.jpg?w=320&q=80"),
        ]
    );
    let first = &feed.items[0];
    assert_eq!(first.category.as_deref(), Some("Europe"));
    assert_eq!(first.author.as_deref(), Some("Jo Reporter"));
    assert_eq!(first.time, Some(1_795_599_000));
    assert_eq!(feed.items[1].time, Some(1_795_590_000), "+0100");
    assert_eq!(feed.items[2].author.as_deref(), Some("Market Desk"));
    assert_eq!(feed.items[3].summary.as_deref(), Some("Text"));
    // Ids are opaque: 32 hex digits, nothing of the URL.
    for (id, url) in &feed.media {
        assert_eq!(id.len(), 32);
        assert!(id.bytes().all(|b| b.is_ascii_hexdigit()));
        assert!(!url.contains(id.as_str()));
        assert_eq!(*id, media_id(url));
    }
    // The body the browser gets has no URL but the links.
    let json = serde_json::to_string(&StructuredBody::Feed(Box::new(feed))).unwrap();
    assert!(!json.contains("images.example.test") && !json.contains("static.example.test"));
    assert!(!json.contains("\"media\""));
}

#[test]
fn atom_reads_icon_logo_authors_categories_and_images_in_content() {
    let feed = read(ATOM_RICH);
    assert_eq!(feed.title.as_deref(), Some("A Blog"));
    assert_eq!(
        feed.site_link.as_deref(),
        Some("https://blog.example.test/")
    );
    // The icon wins over the logo; a root-relative one resolves on the site.
    assert_eq!(
        url_of(&feed, &feed.icon),
        Some("https://blog.example.test/favicon.png")
    );
    let one = &feed.items[0];
    assert_eq!(one.author.as_deref(), Some("Ann Author"));
    assert_eq!(one.category.as_deref(), Some("Rust"));
    assert_eq!(
        url_of(&feed, &one.image),
        Some("https://blog.example.test/one.webp")
    );
    // Content stands in for a missing summary.
    assert_eq!(one.summary.as_deref(), Some("Hello world"));
    assert_eq!(one.time, Some(1_795_507_200));
    assert_eq!(feed.items[1].summary.as_deref(), Some("Plain words."));
    assert_eq!(feed.items[1].image, None);
}

#[test]
fn a_text_only_feed_has_no_media_but_its_favicon_guess() {
    let feed = read(ATOM_TEXT);
    assert_eq!(feed.title.as_deref(), Some("Notes"));
    assert!(feed.items.iter().all(|item| item.image.is_none()));
    assert_eq!(feed.media.len(), 1);
    assert_eq!(
        url_of(&feed, &feed.icon),
        Some("https://notes.example.test/favicon.ico")
    );
    assert_eq!(feed.items[1].link, None);
    assert_eq!(feed.items[1].summary, None);
}

#[test]
fn media_urls_are_absolute_http_without_credentials() {
    for bad in [
        "javascript:alert(1)",
        "data:image/png;base64,AAAA",
        "//cdn.example.test/x.png",
        "https://user:pw@example.test/x.png",
        "ftp://example.test/x.png",
        "https://example.test/a\\b.png",
    ] {
        assert_eq!(
            media_url(bad, Some("https://site.example.test")),
            None,
            "{bad}"
        );
    }
    assert_eq!(
        media_url("https://example.test/x.png#frag", None).as_deref(),
        Some("https://example.test/x.png")
    );
    assert_eq!(media_url("/x.png", None), None);
    assert_eq!(
        media_url(&format!("https://example.test/{}", "a".repeat(1100)), None),
        None
    );
}

#[test]
fn rfc822_dates_with_zones_and_two_digit_years() {
    assert_eq!(rfc822("Sun, 22 Nov 2026 12:00:00 GMT"), Some(1_795_348_800));
    assert_eq!(rfc822("22 Nov 26 13:00 +0100"), Some(1_795_348_800));
    assert_eq!(rfc822("Sun, 22 Nov 2026 07:00:00 EST"), Some(1_795_348_800));
    for bad in [
        "",
        "yesterday",
        "32 Nov 2026 00:00 GMT",
        "22 Foo 2026 00:00",
        "22 Nov 2026 25:00",
        // Five bytes, not five characters: the zone's digits do not sit on
        // character boundaries.
        "22 Nov 2026 12:00 +1é1",
        "22 Nov 2026 12:00 -é12",
        "22 Nov 99999999999999 12:00 GMT",
        "22 Nov -9223372036854775808 12:00 GMT",
        "22 éNov 2026 12:00 GMT",
        "22 Né 2026 12:00 GMT",
    ] {
        assert_eq!(rfc822(bad), None, "{bad}");
    }
}

#[test]
fn the_redactor_covers_every_new_field() {
    let secret = "SECRET-0123456789";
    let redactor = OutputRedactor::new([secret].into_iter());
    let rss = format!(
        "<rss version='2.0' xmlns:media='m' xmlns:dc='d'><channel><title>T {secret}</title><link>https://site.example.test/?k={secret}</link>\
         <image><url>https://img.example.test/{secret}.png</url></image>\
         <item><title>I</title><category>c {secret}</category><dc:creator>a {secret}</dc:creator>\
         <media:thumbnail url='https://img.example.test/t.png?k={secret}'/><link>https://site.example.test/{secret}</link></item></channel></rss>"
    );
    let mut body = StructuredBody::Feed(Box::new(
        parse(rss.as_bytes(), true, true, &redactor, URL).unwrap(),
    ));
    redactor.body(&mut body);
    let StructuredBody::Feed(feed) = &body else {
        unreachable!()
    };
    assert_eq!(feed.title.as_deref(), Some("<redacted>"));
    assert_eq!(feed.site_link, None);
    let item = &feed.items[0];
    assert_eq!(item.category.as_deref(), Some("<redacted>"));
    assert_eq!(item.author.as_deref(), Some("<redacted>"));
    assert_eq!(item.link, None);
    assert_eq!(item.image, None);
    assert!(feed.media.iter().all(|(_, url)| !url.contains(secret)));
    // The icon's URL named the secret, so its id no longer resolves either.
    assert!(feed
        .icon
        .as_ref()
        .is_none_or(|id| feed.media.iter().any(|(m, _)| m == id)));
    assert!(!serde_json::to_string(&body).unwrap().contains("SECR"));
}

#[test]
fn twenty_worst_case_entries_fit_the_widget_budget() {
    let long = |n: usize| "x".repeat(n);
    let item = |i: usize| {
        format!(
            "<item><title>{}</title><link>https://example.test/{i}/{}</link><description>{}</description>\
             <category>{}</category><dc:creator>{}</dc:creator><pubDate>Sun, 22 Nov 2026 12:00:00 GMT</pubDate>\
             <media:thumbnail url='https://img.example.test/{i}/{}'/></item>",
            long(TITLE + 40),
            long(LINK - 30),
            long(SUMMARY + 400),
            long(CATEGORY + 20),
            long(AUTHOR + 20),
            long(MEDIA_URL - 40),
        )
    };
    let rss = format!(
        "<rss version='2.0' xmlns:media='m' xmlns:dc='d'><channel><title>{}</title><link>https://example.test/{}</link>\
         <image><url>https://img.example.test/{}</url></image>{}</channel></rss>",
        long(FEED_TITLE + 40),
        long(LINK - 30),
        long(MEDIA_URL - 40),
        (0..30).map(item).collect::<String>()
    );
    let mut feed = parse(rss.as_bytes(), true, true, &none(), URL).unwrap();
    assert_eq!(feed.items.len(), MAX_ITEMS);
    assert!(feed
        .items
        .iter()
        .all(|i| i.image.is_some() && i.link.is_some()));
    assert_eq!(feed.title.as_ref().unwrap().len(), FEED_TITLE);
    // The fetch hands the URLs to the proxy; the cache keeps the rest.
    let media = std::mem::take(&mut feed.media);
    assert_eq!(media.len(), MAX_ITEMS + 1);
    let body = StructuredBody::Feed(Box::new(feed));
    let json = serde_json::to_vec(&body).unwrap().len();
    let output = crate::widgets::WidgetOutput {
        structured: Some(std::sync::Arc::new(body)),
        ..Default::default()
    };
    let retained = output.retained_bytes();
    let room = crate::widgets::WIDGET_OUTPUT_BYTES - crate::widgets::WIDGET_ERROR_BYTES;
    assert!(retained < room * 9 / 10, "{retained} of {room}");
    assert!(json < 24 * 1024, "{json} bytes of JSON");
}

#[tokio::test]
async fn reads_the_entries_that_close_within_the_capped_prefix() {
    let item = |i: usize| {
        format!(
            "<item><title>Story {i}</title><link>https://example.test/{i}</link><description>{}</description></item>",
            "&lt;p&gt;long&lt;/p&gt; ".repeat(500)
        )
    };
    let long = format!(
        "<?xml version=\"1.0\"?><rss version=\"2.0\"><channel><title>Big</title>{}</channel></rss>",
        (0..30).map(item).collect::<String>()
    );
    assert!(long.len() > 2 * MAX_RESPONSE);
    let huge_first = format!(
        "<rss version=\"2.0\"><channel><item><title>Only</title><description>{}</description></item></channel></rss>",
        "x".repeat(MAX_RESPONSE)
    );
    let exchange = |body| Exchange {
        request: "GET /prefix HTTP/1.1",
        status: 200,
        body,
    };
    exercise(
        &FEED,
        &[],
        Values::new(),
        &[exchange(&long), exchange(&huge_first)],
        |_, _| "",
        async |conn| {
            let body = feed(conn, true).await.unwrap();
            let items = &body.items;
            // About 12 KB per entry: the entries wholly inside 128 KiB.
            assert_eq!(items.len(), MAX_RESPONSE / item(0).len());
            assert_eq!(body.title.as_deref(), Some("Big"));
            assert_eq!(items[0].title, "Story 0");
            assert_eq!(items[0].link.as_deref(), Some("https://example.test/0"));
            let summary = items[0].summary.as_deref().unwrap();
            assert!(summary.starts_with("long long") && summary.len() <= SUMMARY);
            // No entry closes within the prefix.
            assert!(matches!(
                feed(conn, true).await.unwrap_err().class,
                Class::Protocol
            ));
        },
    )
    .await;
    // A complete body must still be a whole document.
    assert!(parse(&long.as_bytes()[..MAX_RESPONSE], true, true, &none(), URL).is_none());
    assert!(parse(
        "<rss version='2.0'><chan".as_bytes(),
        true,
        false,
        &none(),
        URL
    )
    .is_none());
}

#[test]
fn summaries_show_html_as_text_and_long_attributes_are_skipped() {
    let rss = format!(
        "<rss version='2.0' data-blob='{}'><channel><item><title>T</title><description>&lt;p&gt;Hello &amp;amp;&amp;nbsp;&lt;a href=\"https://example.test\"&gt;world&lt;/a&gt;&amp;#8230;&lt;/p&gt;&lt;!-- c --&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;style&gt;p{{}}&lt;/style&gt; 1 &lt; 2 &amp;unknown;</description></item></channel></rss>",
        "a".repeat(4096)
    );
    let entry = read(&rss).items.pop().unwrap();
    assert_eq!(
        entry.summary.as_deref(),
        Some("Hello & world… 1 < 2 &unknown;")
    );
    let atom = r#"<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>A</title><summary type="text">a &lt;b&gt; c</summary></entry><entry><title>B</title><summary type="html">&lt;i&gt;x&lt;/i&gt;</summary><link href="https://example.test/b" title=""/></entry></feed>"#;
    let entries = read(atom).items;
    assert_eq!(entries[0].summary.as_deref(), Some("a <b> c"));
    assert_eq!(entries[1].summary.as_deref(), Some("x"));
    // A skipped attribute cannot stand in for a link.
    let skipped = format!(
        r#"<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>C</title><link href="https://example.test/{}"/></entry></feed>"#,
        "p".repeat(1100)
    );
    assert!(read(&skipped).items[0].link.is_none());
    // Summaries switched off.
    let off = parse(RSS.as_bytes(), false, true, &none(), URL).unwrap();
    assert_eq!(off.items[0].summary, None);
}

#[test]
fn secrets_reshaped_by_stripping_decoding_or_folding_are_withheld() {
    // Each secret is hidden by a transform: tag stripping joins "pa<i>ss"
    // into "pass", entity decoding turns "a&amp;b" into "a&b", and
    // whitespace folding turns "two  spaces" into "two spaces".
    let redactor = OutputRedactor::new(["pa<i>ss", "a&amp;b", "two  spaces"].into_iter());
    let rss = "<rss version='2.0'><channel>\
        <item><title>One</title><description>x pa&lt;i&gt;ss y</description></item>\
        <item><title>Two</title><description>&lt;p&gt;a&amp;amp;b&lt;/p&gt;</description></item>\
        <item><title>two  spaces</title></item></channel></rss>";
    let items = parse(rss.as_bytes(), true, true, &redactor, URL)
        .unwrap()
        .items;
    assert_eq!(items[0].summary.as_deref(), Some("<redacted>"));
    assert_eq!(items[1].summary.as_deref(), Some("<redacted>"));
    assert_eq!(items[2].title, "<redacted>");
    // Without the secrets the same text is shown.
    let items = read(rss).items;
    assert_eq!(items[0].summary.as_deref(), Some("x pass y"));
    assert_eq!(items[1].summary.as_deref(), Some("a&b"));
    // Redaction runs before the summary is clipped, so a cut cannot
    // leave the start of a secret.
    let secret = "SECRET-0123456789";
    let redactor = OutputRedactor::new([secret].into_iter());
    let atom = format!(
        r#"<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>T</title><summary>{} {secret}</summary></entry></feed>"#,
        "x".repeat(SUMMARY - 6)
    );
    let entry = parse(atom.as_bytes(), true, true, &redactor, URL)
        .unwrap()
        .items
        .pop()
        .unwrap();
    assert!(!entry.summary.unwrap().contains("SECR"));
}

#[test]
fn a_secret_across_a_display_cap_is_redacted_whole() {
    let secret = "SECRET-0123456789";
    let redactor = OutputRedactor::new([secret].into_iter());
    let rss = format!(
        "<rss version='2.0'><channel>\
         <item><title>{} {secret}</title></item>\
         <item><title>Tagged</title><description>{}{secret}</description></item>\
         <item><title>Filed</title><category>{} {secret}</category></item>\
         </channel></rss>",
        "t".repeat(150),
        "&lt;b&gt;&lt;/b&gt;".repeat(290),
        "c".repeat(CATEGORY - 4),
    );
    let items = parse(rss.as_bytes(), true, true, &redactor, URL)
        .unwrap()
        .items;
    for item in &items {
        let text = format!("{} {:?} {:?}", item.title, item.summary, item.category);
        assert!(!text.contains("SECR"), "{text}");
    }
    assert_eq!(items[0].title, "<redacted>");
    assert_eq!(items[1].summary.as_deref(), Some("<redacted>"));
    assert_eq!(items[2].category.as_deref(), Some("<redacted>"));
    // Without the secret the fields are clipped for display afterwards.
    let items = read(&rss).items;
    assert!(items[0].title.len() <= TITLE && items[0].title.starts_with("ttt"));
    assert_eq!(items[1].summary.as_deref(), Some(secret));
    assert!(items[2].category.as_ref().unwrap().len() <= CATEGORY);
}

#[test]
fn a_field_longer_than_its_capture_is_not_shown() {
    let secret = "SECRET-0123456789";
    let redactor = OutputRedactor::new([secret].into_iter());
    let rss = format!(
        "<rss version='2.0'><channel><item><title>{}{secret}</title><description>{}{secret}</description><pubDate>Sun, 22 Nov 2026 12:00:00 GMT</pubDate></item></channel></rss>",
        "t".repeat(FIELD_RAW - 8),
        " ".repeat(FIELD_RAW - 8),
    );
    for redactor in [&redactor, &none()] {
        let entry = parse(rss.as_bytes(), true, true, redactor, URL)
            .unwrap()
            .items
            .pop()
            .unwrap();
        assert_eq!(entry.title, "Untitled entry");
        assert_eq!(entry.summary, None);
        assert_eq!(entry.time, Some(1_795_348_800));
    }
}

#[test]
fn atom_resolves_prefixes_and_keeps_only_alternate_http_links() {
    let feed = br#"<a:feed xmlns:a="http://www.w3.org/2005/Atom"><a:entry xmlns:b="http://www.w3.org/2005/Atom"><b:title>Atom</b:title><a:link href="javascript:alert(1)"/><b:link rel="self" href="https://example.test/feed"/><b:link href="https://example.test/story"/><a:updated>2026-11-22T00:00:00Z</a:updated></a:entry></a:feed>"#;
    let entry = parse(feed, true, true, &none(), URL)
        .unwrap()
        .items
        .pop()
        .unwrap();
    assert_eq!(entry.title, "Atom");
    assert_eq!(entry.link.as_deref(), Some("https://example.test/story"));
    assert_eq!(entry.time, Some(1_795_305_600));
}

#[test]
fn bounds_items_and_rejects_hostile_or_malformed_xml() {
    let hostile = [
        "<!DOCTYPE rss [<!ENTITY a 'lol'><!ENTITY b '&a;&a;&a;'>]><rss version='2.0'>&b;</rss>"
            .into(),
        "<!DOCTYPE rss SYSTEM 'file:///etc/passwd'><rss version='2.0'/>".into(),
        "<rss version='2.0'><channel attr='unterminated".into(),
        "<rss version='2.0'><channel></rss>".into(),
        "<rss version='2.0'>&unknown;</rss>".into(),
        "<rss version='2.0'>&#0;</rss>".into(),
        format!(
            "<rss version='2.0'>{}{}</rss>",
            "<x>".repeat(24),
            "</x>".repeat(24)
        ),
    ];
    for xml in hostile {
        assert!(parse(xml.as_bytes(), true, true, &none(), URL).is_none());
    }
    for offset in 0..RSS.len() {
        assert!(parse(&RSS.as_bytes()[..offset], true, true, &none(), URL).is_none());
    }
    let many = format!(
        "<rss version='2.0'><channel>{}</channel></rss>",
        "<item><title>hello</title></item>".repeat(60)
    );
    assert_eq!(
        parse(many.as_bytes(), false, true, &none(), URL)
            .unwrap()
            .items
            .len(),
        MAX_ITEMS
    );
}

#[test]
fn omits_rss_link_when_truncated_tail_hides_after_whitespace() {
    let feed = format!(
        "<rss version=\"2.0\"><channel><item><title>Story</title><link>https://example.test/story{}<![CDATA[hidden]]></link></item></channel></rss>",
        " ".repeat(LINK + 16),
    );
    let entries = parse(feed.as_bytes(), false, true, &none(), URL)
        .unwrap()
        .items;
    assert_eq!(entries[0].title, "Story");
    assert!(entries[0].link.is_none());
}
