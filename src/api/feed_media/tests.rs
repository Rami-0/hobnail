use super::*;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

pub(crate) const PNG: &[u8] =
    b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x01\0\0\0\x01\x08\x06\0\0\0\x1f\x15\xc4\x89";
const SVG: &[u8] = br#"<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>"#;

/// A fake image host: answers each request by its path, `{base}` in an
/// answer replaced by the host's own base URL. Unknown paths are 404.
pub(crate) async fn host(routes: Vec<(&'static str, Vec<u8>)>) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let own = base.clone();
    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            let routes = routes.clone();
            let base = own.clone();
            tokio::spawn(async move {
                let mut head = Vec::new();
                while !head.ends_with(b"\r\n\r\n") {
                    match socket.read_u8().await {
                        Ok(byte) => head.push(byte),
                        Err(_) => return,
                    }
                }
                let head = String::from_utf8_lossy(&head).into_owned();
                let path = head.split_whitespace().nth(1).unwrap_or("/").to_owned();
                let mut answer = routes
                    .iter()
                    .find(|(route, _)| *route == path)
                    .map(|(_, answer)| answer.clone())
                    .unwrap_or_else(|| {
                        b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n".to_vec()
                    });
                if answer.is_empty() {
                    // Never answer: the deadline has to end it.
                    tokio::time::sleep(Duration::from_secs(30)).await;
                    return;
                }
                let text = String::from_utf8_lossy(&answer).into_owned();
                if let Some((head, body)) = text
                    .split_once("\r\n\r\n")
                    .filter(|_| text.contains("{base}"))
                {
                    // Fill in the host and keep the length right.
                    let body = body.replace("{base}", &base);
                    let head: String = head
                        .replace("{base}", &base)
                        .lines()
                        .map(|line| {
                            if line.to_ascii_lowercase().starts_with("content-length:") {
                                format!("Content-Length: {}\r\n", body.len())
                            } else {
                                format!("{line}\r\n")
                            }
                        })
                        .collect();
                    answer = format!("{head}\r\n{body}").into_bytes();
                }
                let _ = socket.write_all(&answer).await;
            });
        }
    });
    base
}

pub(crate) fn ok(content_type: &str, body: &[u8]) -> Vec<u8> {
    let mut out = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    )
    .into_bytes();
    out.extend_from_slice(body);
    out
}

fn moved(to: &str) -> Vec<u8> {
    format!(
        "HTTP/1.1 302 Found\r\nLocation: {to}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    )
    .into_bytes()
}

fn local() -> HttpPolicy {
    HttpPolicy {
        allow_hosts: vec!["127.0.0.1".into(), "203.0.113.1".into()],
    }
}

fn target(base: &str, internet: bool) -> Target {
    Target::new(format!("{base}/feed.xml"), Default::default(), internet)
}

#[test]
fn only_image_signatures_are_served_and_never_svg() {
    assert_eq!(sniff(PNG), Some("image/png"));
    assert_eq!(sniff(b"\xff\xd8\xff\xe0\0\x10JFIF"), Some("image/jpeg"));
    assert_eq!(sniff(b"GIF89a\x01\0\x01\0"), Some("image/gif"));
    assert_eq!(sniff(b"RIFF\x24\0\0\0WEBPVP8 "), Some("image/webp"));
    let mut ico = vec![0, 0, 1, 0, 1, 0];
    ico.extend([16, 16, 0, 0, 1, 0, 32, 0, 0, 0, 0, 0, 22, 0, 0, 0]);
    assert_eq!(sniff(&ico), Some("image/x-icon"));
    for bad in [
        SVG,
        b"<?xml version=\"1.0\"?><svg/>".as_slice(),
        b"<html><body>hi</body></html>",
        b"",
        b"\0\0\x01\0\0\0", // an icon directory with no images
        b"RIFF\x24\0\0\0WAVEfmt ",
    ] {
        assert_eq!(sniff(bad), None, "{:?}", String::from_utf8_lossy(bad));
    }
}

#[tokio::test]
async fn a_valid_image_comes_back_byte_for_byte_with_its_sniffed_type() {
    let base = host(vec![
        // The header lies; the bytes decide.
        ("/a.png", ok("text/html", PNG)),
        ("/moved", moved("/a.png")),
    ])
    .await;
    for path in ["/a.png", "/moved"] {
        let image = fetch(&format!("{base}{path}"), &target(&base, false), &local())
            .await
            .unwrap();
        assert_eq!(image.kind, "image/png");
        assert_eq!(&image.bytes[..], PNG);
        assert!(!image.public);
    }
}

#[tokio::test]
async fn svg_html_errors_and_oversized_files_are_refused() {
    let mut big = PNG.to_vec();
    big.resize(MAX_IMAGE + 1, 0);
    let mut chunked = b"HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n".to_vec();
    for _ in 0..5 {
        chunked.extend(format!("{:x}\r\n", 64 * 1024).as_bytes());
        chunked.extend(vec![0x89; 64 * 1024]);
        chunked.extend(b"\r\n");
    }
    chunked.extend(b"0\r\n\r\n");
    let base = host(vec![
        ("/svg", ok("image/png", SVG)),
        ("/svg2", ok("image/svg+xml", SVG)),
        ("/html", ok("image/png", b"<html></html>")),
        ("/big", ok("image/png", &big)),
        ("/chunked", chunked),
        (
            "/gone",
            b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n".to_vec(),
        ),
        (
            "/error",
            b"HTTP/1.1 500 Oops\r\nContent-Length: 0\r\n\r\n".to_vec(),
        ),
    ])
    .await;
    let target = target(&base, false);
    let refused = |path: &'static str| {
        let (base, target) = (base.clone(), &target);
        async move {
            fetch(&format!("{base}{path}"), target, &local())
                .await
                .err()
        }
    };
    assert_eq!(refused("/svg").await, Some(Refused::NotAnImage));
    assert_eq!(refused("/svg2").await, Some(Refused::NotAnImage));
    assert_eq!(refused("/html").await, Some(Refused::NotAnImage));
    assert_eq!(refused("/big").await, Some(Refused::TooLarge));
    assert_eq!(
        refused("/chunked").await,
        Some(Refused::TooLarge),
        "capped while streaming"
    );
    assert_eq!(refused("/gone").await, Some(Refused::Status));
    assert_eq!(refused("/error").await, Some(Refused::Status));
}

#[tokio::test]
async fn redirects_are_capped_and_each_hop_is_checked_again() {
    let base = host(vec![
        ("/1", moved("/2")),
        ("/2", moved("{base}/3")),
        ("/3", moved("4")),
        ("/4", moved("/a.png")),
        ("/a.png", ok("image/png", PNG)),
        (
            "/metadata",
            moved("http://169.254.169.254/latest/meta-data"),
        ),
        ("/loopback", moved("http://[::1]/x.png")),
        ("/public", moved("http://203.0.113.1/x.png")),
        ("/script", moved("javascript:alert(1)")),
        ("/creds", moved("http://user:pw@127.0.0.1/x.png")),
    ])
    .await;
    let off = target(&base, false);
    // Three redirects are followed; a fourth is refused.
    assert!(fetch(&format!("{base}/2"), &off, &local()).await.is_ok());
    assert_eq!(
        fetch(&format!("{base}/1"), &off, &local()).await.err(),
        Some(Refused::Redirects)
    );
    for hop in ["/metadata", "/loopback", "/script", "/creds"] {
        assert_eq!(
            fetch(&format!("{base}{hop}"), &off, &local()).await.err(),
            Some(Refused::Blocked),
            "{hop}"
        );
    }
    // A public address while the internet switch is off, even after a redirect.
    assert_eq!(
        fetch(&format!("{base}/public"), &off, &local()).await.err(),
        Some(Refused::Blocked)
    );
    assert_eq!(
        fetch("http://203.0.113.1/x.png", &off, &local())
            .await
            .err(),
        Some(Refused::Blocked)
    );
}

#[tokio::test]
async fn private_address_rules_are_the_feed_connections_own() {
    // No allow-list: the restricted addresses are refused before any
    // connection, exactly as for the feed itself (loopback, link-local,
    // cloud metadata), whatever the internet switch says.
    let open = HttpPolicy::default();
    for url in [
        "http://127.0.0.1:9/x.png",
        "http://169.254.169.254/x.png",
        "http://[::1]/x.png",
        "http://100.100.100.200/x.png",
        "http://0.0.0.0/x.png",
    ] {
        for internet in [false, true] {
            let target = Target::new(
                "http://192.168.1.10/feed".into(),
                Default::default(),
                internet,
            );
            assert_eq!(
                fetch(url, &target, &open).await.err(),
                Some(Refused::Blocked),
                "{url}"
            );
        }
    }
    // The outbound allow-list applies to every hop's host.
    let strict = HttpPolicy {
        allow_hosts: vec!["feeds.example.test".into()],
    };
    let target = Target::new(
        "https://feeds.example.test/rss".into(),
        Default::default(),
        true,
    );
    assert_eq!(
        fetch("http://192.168.1.10/x.png", &target, &strict)
            .await
            .err(),
        Some(Refused::Blocked)
    );
}

#[tokio::test]
async fn a_silent_host_hits_the_five_second_deadline() {
    let base = host(vec![("/slow", Vec::new())]).await;
    let started = Instant::now();
    assert_eq!(
        fetch(&format!("{base}/slow"), &target(&base, false), &local())
            .await
            .err(),
        Some(Refused::Timeout)
    );
    assert!(started.elapsed() < Duration::from_secs(7));
}

#[test]
fn redirect_targets_resolve_like_a_browser_and_keep_the_media_rules() {
    let from = "https://img.example.test/a/b.png?x=1";
    assert_eq!(
        redirect(from, "/c.png").as_deref(),
        Some("https://img.example.test/c.png")
    );
    assert_eq!(
        redirect(from, "c.png").as_deref(),
        Some("https://img.example.test/a/c.png")
    );
    assert_eq!(
        redirect(from, "//cdn.example.test/d.png").as_deref(),
        Some("https://cdn.example.test/d.png")
    );
    assert_eq!(
        redirect(from, "http://other.example.test/e.png#f").as_deref(),
        Some("http://other.example.test/e.png")
    );
    for bad in [
        "javascript:alert(1)",
        "data:image/png;base64,AA",
        "ftp://x.test/y",
        "http://u:p@x.test/y",
    ] {
        assert_eq!(redirect(from, bad), None, "{bad}");
    }
}

#[test]
fn the_map_resolves_only_ids_from_the_last_good_fetch_and_stays_bounded() {
    let registry = Registry::default();
    let mut feed = FeedBody {
        title: Some("Example".into()),
        media: vec![("a".repeat(32), "https://img.example.test/a.png".into())],
        ..Default::default()
    };
    registry.record("integration-1", &mut feed);
    assert!(feed.media.is_empty(), "the URLs leave the body");
    assert_eq!(registry.title("integration-1").as_deref(), Some("Example"));
    assert_eq!(
        registry.lookup(&"a".repeat(32)),
        Some((
            "integration-1".into(),
            "https://img.example.test/a.png".into()
        ))
    );
    assert_eq!(registry.lookup(&"b".repeat(32)), None);
    // The next fetch replaces the map.
    let mut next = FeedBody {
        media: vec![("c".repeat(32), "https://img.example.test/c.png".into())],
        ..Default::default()
    };
    registry.record("integration-1", &mut next);
    assert_eq!(registry.lookup(&"a".repeat(32)), None);
    // An image for an id no longer in the map is not kept.
    let image = Image {
        kind: "image/png",
        bytes: Bytes::from_static(PNG),
        public: false,
    };
    registry.store(&"a".repeat(32), "integration-1", &image);
    assert_eq!(registry.held().0, 0);
    // At most 64 feeds are mapped; at most 64 images and 1 MiB are held.
    for n in 0..100 {
        let id = format!("{n:032x}");
        let mut feed = FeedBody {
            media: vec![(id.clone(), format!("https://img.example.test/{n}"))],
            ..Default::default()
        };
        registry.record(&format!("feed-{n}"), &mut feed);
        let big = Image {
            kind: "image/png",
            bytes: Bytes::from(vec![0u8; 200 * 1024]),
            public: false,
        };
        registry.store(&id, &format!("feed-{n}"), &big);
    }
    assert!(registry.inner.lock().unwrap().feeds.len() <= FEEDS);
    let (images, bytes) = registry.held();
    assert_eq!((images, bytes), (5, 1000 * 1024));
    assert!(
        images <= IMAGES && bytes <= IMAGE_BYTES,
        "{images} images, {bytes} bytes"
    );
    // Forgetting an integration drops its map and its images.
    registry.forget(Some("feed-99"));
    assert_eq!(registry.lookup(&format!("{:032x}", 99)), None);
    assert!(registry.cached(&format!("{:032x}", 99)).is_none());
    registry.forget(None);
    assert_eq!(registry.held(), (0, 0));
}

#[test]
fn ids_are_32_lowercase_hex_digits_and_nothing_else() {
    assert!(valid_id(&"0a".repeat(16)));
    for bad in [
        "",
        "abc",
        &"A".repeat(32),
        &"g".repeat(32),
        "http://example.test/x.png",
        &"a".repeat(33),
    ] {
        assert!(!valid_id(bad), "{bad}");
    }
}

#[test]
fn idle_expiry_releases_bytes_without_expiring_active_viewers() {
    let registry = Registry::default();
    let mut feed = FeedBody {
        media: vec![("a".repeat(32), "https://img.example.test/a.png".into())],
        ..Default::default()
    };
    registry.record("feed", &mut feed);
    let image = Image {
        kind: "image/png",
        bytes: Bytes::from_static(PNG),
        public: false,
    };
    registry.store(&"a".repeat(32), "feed", &image);
    let now = Instant::now();
    registry.expire_idle(false, now);
    registry.expire_idle(false, now + IDLE_FOR - Duration::from_secs(1));
    assert_eq!(registry.held(), (1, PNG.len()));
    registry.expire_idle(true, now + IDLE_FOR);
    registry.expire_idle(true, now + IDLE_FOR * 10);
    assert!(registry.cached(&"a".repeat(32)).is_some());
    registry.expire_idle(false, now + IDLE_FOR * 11);
    registry.expire_idle(false, now + IDLE_FOR * 12);
    assert_eq!(registry.held(), (0, 0));
    assert!(
        registry.lookup(&"a".repeat(32)).is_some(),
        "expiry retains the URL map"
    );
}
