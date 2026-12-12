//! The feed media proxy: `GET /api/v1/feed-media/{id}`.
//!
//! The page's CSP is `img-src 'self' data:`, and a browser loading a feed's
//! images itself would tell every feed host who reads it. So Hobnail fetches
//! a feed's icon and entry images itself and serves them from its own
//! origin. The browser only ever names an opaque id; the id resolves only
//! through the map built from the integration's last good fetch, so the
//! route is never an open fetcher.
//!
//! Every fetch follows the feed connection's own rules: the outbound host
//! policy (`[http] allow_hosts`), the restricted-address check, the provider
//! internet switch (public addresses refused while it is off), at most three
//! redirects each re-checked from scratch, and a 5 s deadline. The bytes are
//! capped at 256 KiB while they stream and must sniff as PNG, JPEG, GIF,
//! WebP or ICO (never SVG, whatever the response claims). A small LRU (64
//! images, 1 MiB) keeps what was served until ten minutes without viewers;
//! failures are remembered for ten minutes so a broken image is not
//! refetched by every viewer.

use std::{
    collections::{HashMap, VecDeque},
    sync::{atomic::AtomicBool, Arc, Mutex},
    time::{Duration, Instant},
};

use bytes::Bytes;
use hyper::{
    header::{
        CACHE_CONTROL, CONTENT_SECURITY_POLICY, CONTENT_TYPE, LOCATION, X_CONTENT_TYPE_OPTIONS,
    },
    Response, StatusCode,
};
use rusqlite::Connection;

use super::{access::Principal, error::ApiError, integrations};
use crate::{
    config::HttpPolicy,
    http::{
        client::{self, BodyMode, BoundPolicy},
        server::{full, set, Body},
    },
    providers::Target,
    state::AppState,
    widgets::FeedBody,
};

/// Integrations whose media map is kept (the most recently fetched).
const FEEDS: usize = 64;
/// Media ids per feed: its icon and one image per entry.
const PER_FEED: usize = 32;
const IMAGES: usize = 64;
const IMAGE_BYTES: usize = 1024 * 1024;
const IDLE_FOR: Duration = Duration::from_secs(600);
/// Largest image served. A larger one is dropped and the tile falls back.
pub(crate) const MAX_IMAGE: usize = 256 * 1024;
const MISSES: usize = 256;
const MISS_FOR: Duration = Duration::from_secs(600);
const REDIRECTS: usize = 3;
const TIMEOUT: Duration = Duration::from_secs(5);
/// Image fetches in flight at once, across all viewers.
const FETCHES: usize = 4;
const ACCEPT: &str = "image/webp,image/png,image/jpeg,image/gif,image/x-icon;q=0.9,*/*;q=0.1";

struct Feed {
    title: Option<String>,
    icon: Option<String>,
    urls: HashMap<String, String>,
    used: u64,
}

struct Cached {
    id: String,
    integration: String,
    image: Image,
}

#[derive(Clone)]
pub(crate) struct Image {
    pub kind: &'static str,
    pub bytes: Bytes,
    /// Some hop resolved to a public address: served only while the
    /// internet switch is on.
    pub public: bool,
}

#[derive(Default)]
struct Inner {
    feeds: HashMap<String, Feed>,
    images: VecDeque<Cached>,
    bytes: usize,
    misses: HashMap<String, Instant>,
    tick: u64,
    idle_since: Option<Instant>,
}

pub(crate) struct Registry {
    inner: Mutex<Inner>,
    fetches: Arc<tokio::sync::Semaphore>,
}

impl Default for Registry {
    fn default() -> Self {
        Self {
            inner: Mutex::default(),
            fetches: Arc::new(tokio::sync::Semaphore::new(FETCHES)),
        }
    }
}

impl Registry {
    /// Called by the live loop even while parked, so bytes are returned with
    /// no subsequent image request. Active viewers never trigger expiry.
    pub(crate) fn expire_idle(&self, viewed: bool, now: Instant) {
        let mut inner = self.inner.lock().unwrap();
        if viewed {
            inner.idle_since = None;
        } else {
            let since = *inner.idle_since.get_or_insert(now);
            if now.saturating_duration_since(since) >= IDLE_FOR {
                inner.images.clear();
                inner.bytes = 0;
                inner.misses.clear();
            }
        }
    }

    /// A good fetch of `integration`: its media ids replace the last map
    /// (the body keeps the ids; the URLs leave it here).
    pub(crate) fn record(&self, integration: &str, feed: &mut FeedBody) {
        let media = std::mem::take(&mut feed.media);
        let mut inner = self.inner.lock().unwrap();
        inner.tick += 1;
        let used = inner.tick;
        if !inner.feeds.contains_key(integration) && inner.feeds.len() >= FEEDS {
            if let Some(oldest) = inner
                .feeds
                .iter()
                .min_by_key(|(_, feed)| feed.used)
                .map(|(id, _)| id.clone())
            {
                inner.feeds.remove(&oldest);
            }
        }
        inner.feeds.insert(
            integration.into(),
            Feed {
                title: feed.title.clone(),
                icon: feed.icon.clone(),
                urls: media.into_iter().take(PER_FEED).collect(),
                used,
            },
        );
    }

    /// The feed's own title from its last good fetch.
    pub(crate) fn title(&self, integration: &str) -> Option<String> {
        self.inner
            .lock()
            .unwrap()
            .feeds
            .get(integration)
            .and_then(|feed| feed.title.clone())
    }

    /// The media id of the feed's icon from its last good fetch.
    pub(crate) fn icon(&self, integration: &str) -> Option<String> {
        self.inner
            .lock()
            .unwrap()
            .feeds
            .get(integration)
            .and_then(|feed| feed.icon.clone())
    }

    /// Forget an integration's map and images (its URL changed or it was
    /// deleted), or with `None` everything (the policy or switch changed).
    pub(crate) fn forget(&self, integration: Option<&str>) {
        let mut inner = self.inner.lock().unwrap();
        match integration {
            Some(id) => {
                inner.feeds.remove(id);
                inner.images.retain(|cached| cached.integration != id);
            }
            None => {
                inner.feeds.clear();
                inner.images.clear();
            }
        }
        inner.bytes = inner.images.iter().map(|c| c.image.bytes.len()).sum();
        inner.misses.clear();
    }

    fn lookup(&self, id: &str) -> Option<(String, String)> {
        self.inner
            .lock()
            .unwrap()
            .feeds
            .iter()
            .find_map(|(integration, feed)| {
                feed.urls
                    .get(id)
                    .map(|url| (integration.clone(), url.clone()))
            })
    }

    fn cached(&self, id: &str) -> Option<Image> {
        let mut inner = self.inner.lock().unwrap();
        let at = inner.images.iter().position(|cached| cached.id == id)?;
        let hit = inner.images.remove(at)?;
        let image = hit.image.clone();
        inner.images.push_back(hit);
        Some(image)
    }

    fn missed(&self, id: &str) -> bool {
        let mut inner = self.inner.lock().unwrap();
        let now = Instant::now();
        inner
            .misses
            .retain(|_, at| now.duration_since(*at) < MISS_FOR);
        inner.misses.contains_key(id)
    }

    fn miss(&self, id: &str) {
        let mut inner = self.inner.lock().unwrap();
        if inner.misses.len() >= MISSES {
            if let Some(oldest) = inner
                .misses
                .iter()
                .min_by_key(|(_, at)| **at)
                .map(|(id, _)| id.clone())
            {
                inner.misses.remove(&oldest);
            }
        }
        inner.misses.insert(id.into(), Instant::now());
    }

    fn store(&self, id: &str, integration: &str, image: &Image) {
        let mut inner = self.inner.lock().unwrap();
        // The map may have moved on while the image was in flight.
        if !inner
            .feeds
            .get(integration)
            .is_some_and(|feed| feed.urls.contains_key(id))
        {
            return;
        }
        inner.images.retain(|cached| cached.id != id);
        inner.images.push_back(Cached {
            id: id.into(),
            integration: integration.into(),
            image: image.clone(),
        });
        inner.bytes = inner.images.iter().map(|c| c.image.bytes.len()).sum();
        while inner.images.len() > IMAGES || inner.bytes > IMAGE_BYTES {
            let Some(oldest) = inner.images.pop_front() else {
                break;
            };
            inner.bytes -= oldest.image.bytes.len();
        }
    }

    #[cfg(test)]
    fn held(&self) -> (usize, usize) {
        let inner = self.inner.lock().unwrap();
        (inner.images.len(), inner.bytes)
    }
}

/// What the bytes are, from their own signature: the only types served.
pub(crate) fn sniff(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else if bytes.len() >= 22
        && bytes[..4] == [0, 0, 1, 0]
        && u16::from_le_bytes([bytes[4], bytes[5]]) > 0
    {
        Some("image/x-icon")
    } else {
        None
    }
}

/// The URL a redirect names, resolved against the one that sent it and held
/// to the same rules as the feed's own media URLs.
fn redirect(from: &str, location: &str) -> Option<String> {
    let location = location.trim();
    let origin = client::origin(from.split('?').next()?)?;
    // Another scheme ("javascript:", "data:", "ftp:") is never a path.
    let scheme = location.split_once(':').is_some_and(|(scheme, _)| {
        scheme.starts_with(|c: char| c.is_ascii_alphabetic())
            && scheme
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"+-.".contains(&b))
    });
    let absolute = if location.starts_with("http://") || location.starts_with("https://") {
        location.to_owned()
    } else if scheme {
        return None;
    } else if let Some(rest) = location.strip_prefix("//") {
        format!("{}://{rest}", from.split_once("://")?.0)
    } else if location.starts_with('/') {
        format!("{origin}{location}")
    } else {
        let path = from.split('?').next()?;
        let dir = &path[..path.rfind('/')? + 1];
        format!("{dir}{location}")
    };
    crate::providers::feed_media_url(&absolute)
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Refused {
    Blocked,
    Status,
    TooLarge,
    NotAnImage,
    Redirects,
    Timeout,
}

/// Fetch one image under the feed connection's rules (see the module docs).
pub(crate) async fn fetch(
    url: &str,
    target: &Target,
    policy: &HttpPolicy,
) -> Result<Image, Refused> {
    let feed_origin = client::origin(&target.url);
    let reached = AtomicBool::new(false);
    let job = async {
        let mut url = url.to_owned();
        for hop in 0..=REDIRECTS {
            let origin = client::origin(url.split('?').next().unwrap_or_default())
                .ok_or(Refused::Blocked)?;
            // A pinned certificate is the feed origin's; other hosts use the public roots.
            let pin = target
                .fingerprint
                .filter(|_| feed_origin.as_deref() == Some(origin.as_str()));
            let mut bytes = Vec::new();
            let mut sink = |chunk: &[u8]| {
                if bytes.len() + chunk.len() > MAX_IMAGE {
                    return Err(());
                }
                bytes.extend_from_slice(chunk);
                Ok(true)
            };
            let response = client::send_step(
                client::Request::get(url.clone()).header("accept", ACCEPT),
                &origin,
                policy,
                BoundPolicy {
                    pin,
                    local_only: !target.internet_enabled,
                    max_body: Some(16 * 1024),
                    headers: vec![LOCATION],
                    revision: target.revision.clone(),
                    body: BodyMode::Scan {
                        sink: &mut sink,
                        limit: MAX_IMAGE,
                    },
                    reached_public: Some(&reached),
                    status_only: false,
                },
            )
            .await
            .map_err(|error| {
                if error.message.starts_with("timed out") {
                    Refused::Timeout
                } else if error.message.starts_with("response too large")
                    || error.message == "unexpected streamed body"
                {
                    Refused::TooLarge
                } else {
                    Refused::Blocked
                }
            })?;
            match response.status {
                200 => {
                    let kind = sniff(&bytes).ok_or(Refused::NotAnImage)?;
                    return Ok(Image {
                        kind,
                        bytes: bytes.into(),
                        public: reached.load(std::sync::atomic::Ordering::Relaxed),
                    });
                }
                301 | 302 | 303 | 307 | 308 if hop < REDIRECTS => {
                    url = response
                        .headers
                        .get(LOCATION)
                        .and_then(|value| value.to_str().ok())
                        .and_then(|location| redirect(&url, location))
                        .ok_or(Refused::Blocked)?;
                }
                301 | 302 | 303 | 307 | 308 => return Err(Refused::Redirects),
                _ => return Err(Refused::Status),
            }
        }
        Err(Refused::Redirects)
    };
    tokio::time::timeout(TIMEOUT, job)
        .await
        .unwrap_or(Err(Refused::Timeout))
}

fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// Whether `user` sees a board where a widget of `integration` is placed.
fn placed_for(conn: &Connection, user: &Principal, integration: &str) -> rusqlite::Result<bool> {
    let mut stmt = conn.prepare(
        "SELECT DISTINCT pw.board_id FROM provider_widgets pw
         WHERE pw.integration_id=?1 AND EXISTS (
           SELECT 1 FROM board_items item WHERE item.board_id=pw.board_id AND item.kind='widget'
           AND json_extract(item.config,'$.widget_id')=pw.id)",
    )?;
    let boards = stmt.query_map([integration], |row| row.get::<_, String>(0))?;
    for board in boards {
        if user.can_see_board(&board?) {
            return Ok(true);
        }
    }
    Ok(false)
}

fn image_response(image: &Image) -> Response<Body> {
    let mut response = full(StatusCode::OK, image.bytes.clone());
    set(&mut response, CONTENT_TYPE, image.kind);
    set(&mut response, X_CONTENT_TYPE_OPTIONS, "nosniff");
    set(&mut response, CONTENT_SECURITY_POLICY, "default-src 'none'");
    set(&mut response, CACHE_CONTROL, "private, max-age=86400");
    set(
        &mut response,
        hyper::header::HeaderName::from_static("cross-origin-resource-policy"),
        "same-origin",
    );
    response
}

/// `GET /api/v1/feed-media/{id}`: same session and scope rules as the
/// widget's own data. Anything that does not resolve, is not visible or does
/// not fetch is a plain 404; the tile then shows its fallback.
pub(super) async fn get(state: &AppState, user: &Principal, id: &str) -> Response<Body> {
    let not_found = || ApiError::not_found().response();
    let media = &state.feed_media;
    if !valid_id(id) {
        return not_found();
    }
    let Some((integration, url)) = media.lookup(id) else {
        return not_found();
    };
    let target = state.db.dashboard(|conn| -> Result<_, ApiError> {
        if !placed_for(conn, user, &integration)? {
            return Err(ApiError::not_found());
        }
        let (provider, target) = integrations::target(state, conn, &integration)?;
        // A feed is widget-only: a granted board with its tile is enough.
        if provider.id != "feed" || !user.can_use_connection(&integration, provider.id) {
            return Err(ApiError::not_found());
        }
        Ok(target)
    });
    let Ok(target) = target else {
        return not_found();
    };
    if let Some(image) = media.cached(id) {
        return if !image.public || target.internet_enabled {
            image_response(&image)
        } else {
            not_found()
        };
    }
    if media.missed(id) {
        return not_found();
    }
    let Ok(Ok(_permit)) =
        tokio::time::timeout(TIMEOUT, media.fetches.clone().acquire_owned()).await
    else {
        return not_found();
    };
    let policy = state.config.current();
    match fetch(&url, &target, &policy.http).await {
        Ok(image) => {
            media.store(id, &integration, &image);
            image_response(&image)
        }
        Err(_) => {
            media.miss(id);
            not_found()
        }
    }
}

#[cfg(test)]
pub(crate) mod tests;
