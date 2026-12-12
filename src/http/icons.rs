//! Icons: local files, a small built-in set, and dashboard-icons names with an
//! on-disk cache.
//!
//! Resolution of an icon name (from config, a label, or auto-detection):
//! - `foo.svg` / `foo.png`  → `data/icons/foo.svg` (your own files)
//! - `builtin:database`     → inline SVG from the built-in set (no request)
//! - `beszel` (plain name)  → `/icons/di/beszel.svg`: served from
//!   `data/icons/di/` if cached; otherwise fetched once from the
//!   dashboard-icons CDN **only if** `[icons] remote = true`, then cached, so
//!   the page keeps working with no internet. A miss serves a generated
//!   letter-avatar SVG (never a broken image).
//!
//! Containers without an icon get one guessed from their image: a
//! dashboard-icons name when remote fetching is on, else a
//! built-in glyph by category (database, mail, logs, metrics …), else a
//! letter avatar.

use hyper::{Response, StatusCode};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::http::server::{full, set, text, Body};
use crate::state::AppState;

/// A vendored brand icon: an optimised SVG built into the binary, served
/// without any remote fetch (see `src/http/brand/NOTICE.md` for sources and
/// licences). `mono` marks a single dark colour the client inverts on dark
/// themes; `color` tints the icon's plate.
pub struct Brand {
    pub name: &'static str,
    pub color: &'static str,
    pub mono: bool,
    svg: &'static [u8],
}

macro_rules! brand {
    ($name:literal, $color:literal) => {
        brand!($name, $color, false)
    };
    ($name:literal, $color:literal, $mono:literal) => {
        Brand {
            name: $name,
            color: $color,
            mono: $mono,
            svg: include_bytes!(concat!("brand/", $name, ".svg")),
        }
    };
}

pub const BRANDS: &[Brand] = &[
    brand!("adguard-home", "#5fb36b"),
    brand!("beszel", "#747bff"),
    brand!("bookmark", "#8b5cf6"),
    brand!("caddy", "#1f88c0"),
    brand!("clock", "#6366f1"),
    brand!("docker", "#2396ed"),
    brand!("dockge", "#74c2ff"),
    brand!("dozzle", "#f2a51a"),
    brand!("duplicati", "#336697"),
    brand!("gitea", "#609926"),
    brand!("github", "#6e7681", true),
    brand!("glances", "#4cb860"),
    brand!("grafana", "#f05a28"),
    brand!("home-assistant", "#18a8e0"),
    brand!("hobnail", "#f77848"),
    brand!("http", "#64748b"),
    brand!("immich", "#4250af"),
    brand!("jellyfin", "#9b5bd0"),
    brand!("jellyseerr", "#7c4ddb"),
    brand!("mailpit", "#00b786"),
    brand!("mariadb", "#c49a6c"),
    brand!("markdown", "#64748b"),
    brand!("minio", "#f05a28"),
    brand!("mongodb", "#10aa50"),
    brand!("mysql", "#00618a"),
    brand!("network", "#0ea5e9"),
    brand!("nextcloud", "#2f7fc8"),
    brand!("nginx-proxy-manager", "#f15933"),
    brand!("nginx", "#019639"),
    brand!("nodejs", "#3e863d"),
    brand!("odoo", "#714b67"),
    brand!("open-meteo", "#f59e0b"),
    brand!("paperless-ngx", "#2e8b3c"),
    brand!("pi-hole", "#e0382b"),
    brand!("plex", "#e5a00d"),
    brand!("postgres", "#336791"),
    brand!("prometheus", "#e6522c"),
    brand!("prowlarr", "#d4541e"),
    brand!("proxmox", "#e57000"),
    brand!("qbittorrent", "#3a72c4"),
    brand!("radarr", "#e8b322"),
    brand!("redis", "#c6302b"),
    brand!("rss", "#f97316"),
    brand!("sabnzbd", "#f2a900"),
    brand!("sonarr", "#2fb6e6"),
    brand!("ssl", "#16a34a"),
    brand!("syncthing", "#0b8ac9"),
    brand!("tailscale", "#6b7280", true),
    brand!("technitium", "#4a7fe8"),
    brand!("traefik", "#24a1c1"),
    brand!("transmission", "#c0392b"),
    brand!("truenas", "#0095d5"),
    brand!("uptime-kuma", "#3cc07a"),
    brand!("wireguard", "#b0262b"),
];

/// The vendored icon of this name, if any.
pub fn brand(name: &str) -> Option<&'static Brand> {
    BRANDS.iter().find(|brand| brand.name == name)
}

/// Cache lifetime of a vendored icon: it changes only with a release.
pub const BRAND_CACHE: &str = "public, max-age=2592000";

/// Image substring → (dashboard-icons name, built-in fallback glyph).
/// The first match wins, so longer names come before their prefixes.
const AUTO: &[(&str, &str, &str)] = &[
    ("nginx-proxy-manager", "nginx-proxy-manager", "globe"),
    ("pihole", "pi-hole", "shield"),
    ("adguard", "adguard-home", "shield"),
    ("technitium", "technitium", "globe"),
    ("jellyseerr", "jellyseerr", "film"),
    ("overseerr", "jellyseerr", "film"),
    ("jellyfin", "jellyfin", "film"),
    ("plex", "plex", "film"),
    ("sonarr", "sonarr", "film"),
    ("radarr", "radarr", "film"),
    ("prowlarr", "prowlarr", "search"),
    ("qbittorrent", "qbittorrent", "download"),
    ("transmission", "transmission", "download"),
    ("sabnzbd", "sabnzbd", "download"),
    ("immich", "immich", "image"),
    ("home-assistant", "home-assistant", "home"),
    ("homeassistant", "home-assistant", "home"),
    ("nextcloud", "nextcloud", "storage"),
    ("syncthing", "syncthing", "storage"),
    ("duplicati", "duplicati", "storage"),
    ("uptime-kuma", "uptime-kuma", "chart"),
    ("glances", "glances", "chart"),
    ("paperless", "paperless-ngx", "storage"),
    ("gitea", "gitea", "box"),
    ("wg-easy", "wireguard", "globe"),
    ("wireguard", "wireguard", "globe"),
    ("tailscale", "tailscale", "globe"),
    ("pgvector", "postgres", "database"),
    ("postgres", "postgres", "database"),
    ("pgbouncer", "postgres", "database"),
    ("mysql", "mysql", "database"),
    ("mariadb", "mariadb", "database"),
    ("redis", "redis", "database"),
    ("mongo", "mongodb", "database"),
    ("minio", "minio", "storage"),
    ("mailpit", "mailpit", "mail"),
    ("dozzle", "dozzle", "terminal"),
    ("beszel", "beszel", "chart"),
    ("dockge", "dockge", "box"),
    ("homepage", "homepage", "globe"),
    ("odoo", "odoo", "globe"),
    ("nginx", "nginx", "globe"),
    ("caddy", "caddy", "globe"),
    ("traefik", "traefik", "globe"),
    ("grafana", "grafana", "chart"),
    ("prometheus", "prometheus", "chart"),
    ("node", "nodejs", "server"),
    ("llm", "", "bot"),
];

/// Guess an icon name for a container image, e.g. `postgres:16-alpine`.
/// Returns a dashboard-icons name or `builtin:<glyph>`. A vendored brand
/// icon needs no remote fetch, so it is returned either way.
pub fn auto_icon(image: &str, remote: bool) -> Option<String> {
    let img = image.to_ascii_lowercase();
    let repo = img.rsplit('/').next().unwrap_or(&img);
    let repo = repo.split([':', '@']).next().unwrap_or(repo);
    for (needle, di, glyph) in AUTO {
        if repo.contains(needle) || img.contains(needle) {
            if !di.is_empty() && (remote || brand(di).is_some()) {
                return Some(di.to_string());
            }
            return Some(format!("builtin:{glyph}"));
        }
    }
    None
}

fn cached_path(data_dir: &std::path::Path, name: &str) -> std::path::PathBuf {
    data_dir
        .join("icons")
        .join("di")
        .join(format!("{name}.svg"))
}

/// Recently failed fetches, so a missing icon is not re-fetched per request.
static MISSES: Mutex<Option<HashMap<String, Instant>>> = Mutex::new(None);
const MAX_MISSES: usize = 512;
const MISS_TTL: Duration = Duration::from_secs(3600);

fn cache_miss(misses: &mut HashMap<String, Instant>, name: &str) {
    misses.retain(|_, time| time.elapsed() < MISS_TTL);
    if misses.len() >= MAX_MISSES && !misses.contains_key(name) {
        if let Some(oldest) = misses
            .iter()
            .min_by_key(|(_, time)| *time)
            .map(|(name, _)| name.clone())
        {
            misses.remove(&oldest);
        }
    }
    misses.insert(name.to_string(), Instant::now());
}

/// `GET /icons/di/<name>.svg?l=X`
pub async fn dashboard_icon(state: &AppState, file: &str, letter: Option<char>) -> Response<Body> {
    let Some(name) = file.strip_suffix(".svg") else {
        return text(StatusCode::NOT_FOUND, "not found\n");
    };
    if !is_safe_name(name) || name.contains('.') {
        return text(StatusCode::BAD_REQUEST, "bad icon name\n");
    }
    if let Some(brand) = brand(name) {
        return svg_response(brand.svg, BRAND_CACHE);
    }
    let path = cached_path(&state.env.data_dir, name);
    if let Ok(b) = std::fs::read(&path) {
        return svg_response(b, "public, max-age=86400");
    }
    let cfg = state.config.current();
    let recently_missed = MISSES
        .lock()
        .unwrap()
        .as_ref()
        .and_then(|m| m.get(name))
        .is_some_and(|t| t.elapsed() < MISS_TTL);
    if cfg.icons.remote && !recently_missed {
        let url = format!("{}/svg/{name}.svg", cfg.icons.cdn.trim_end_matches('/'));
        let req = crate::http::client::Request::get(url).timeout(Duration::from_secs(5));
        match crate::http::client::send(req, &cfg.http).await {
            Ok(r) if r.is_success() && looks_like_svg(&r.body) && r.body.len() < 512 * 1024 => {
                if let Some(dir) = path.parent() {
                    let _ = std::fs::create_dir_all(dir);
                }
                let tmp = path.with_extension("svg.tmp");
                if std::fs::write(&tmp, &r.body).is_ok() {
                    let _ = std::fs::rename(&tmp, &path);
                }
                crate::info!("icon cached", name = name);
                return svg_response(r.body.to_vec(), "public, max-age=86400");
            }
            Ok(r) => crate::info!("icon not found", name = name, status = r.status),
            Err(e) => crate::warn!("icon fetch failed", name = name, error = e),
        }
        cache_miss(
            MISSES.lock().unwrap().get_or_insert_with(HashMap::new),
            name,
        );
    }
    let l = letter.filter(|c| c.is_ascii_alphanumeric()).unwrap_or('?');
    svg_response(avatar_svg(name, l).into_bytes(), "no-cache")
}

fn looks_like_svg(b: &[u8]) -> bool {
    let head = String::from_utf8_lossy(&b[..b.len().min(512)]).to_ascii_lowercase();
    head.contains("<svg")
}

fn avatar_svg(seed: &str, letter: char) -> String {
    let hue = seed
        .bytes()
        .fold(7u32, |h, b| h.wrapping_mul(31).wrapping_add(b as u32))
        % 360;
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" rx="8" fill="hsl({hue} 45% 42%)"/><text x="18" y="24" font-family="system-ui,sans-serif" font-size="17" font-weight="700" fill="#fff" text-anchor="middle">{letter}</text></svg>"##
    )
}

fn svg_response(body: impl Into<bytes::Bytes>, cache: &str) -> Response<Body> {
    let mut r = full(StatusCode::OK, body);
    set(&mut r, hyper::header::CONTENT_TYPE, "image/svg+xml");
    set(&mut r, hyper::header::CACHE_CONTROL, cache);
    // Third-party SVG on our origin: never let it run script if opened directly.
    set(
        &mut r,
        hyper::header::CONTENT_SECURITY_POLICY,
        "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox; frame-ancestors 'none'",
    );
    set(&mut r, hyper::header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    r
}

pub(crate) fn valid_slug(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 96
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

fn is_safe_name(n: &str) -> bool {
    !n.is_empty()
        && n.len() < 100
        && !n.starts_with('.')
        && n.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// `GET /icons/<name>`: serve from `data/icons/`.
pub fn icon_response(state: &AppState, name: &str) -> Response<Body> {
    if !is_safe_name(name) {
        return text(StatusCode::BAD_REQUEST, "bad icon name\n");
    }
    let ctype = if name.ends_with(".svg") {
        "image/svg+xml"
    } else if name.ends_with(".png") {
        "image/png"
    } else {
        return text(StatusCode::NOT_FOUND, "not found\n");
    };
    match std::fs::read(state.env.data_dir.join("icons").join(name)) {
        Ok(b) if ctype == "image/svg+xml" => svg_response(b, "public, max-age=86400"),
        Ok(b) => {
            let mut r = full(StatusCode::OK, b);
            set(&mut r, hyper::header::X_CONTENT_TYPE_OPTIONS, "nosniff");
            set(&mut r, hyper::header::CONTENT_TYPE, ctype);
            set(
                &mut r,
                hyper::header::CACHE_CONTROL,
                "public, max-age=86400",
            );
            r
        }
        Err(_) => text(StatusCode::NOT_FOUND, "not found\n"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn remote_icons_refuse_restricted_addresses_unless_listed() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let cdn = format!("http://{}", listener.local_addr().unwrap());
        let served = std::sync::Arc::new(AtomicUsize::new(0));
        let count = served.clone();
        tokio::spawn(async move {
            const SVG: &str = "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>";
            while let Ok((mut socket, _)) = listener.accept().await {
                count.fetch_add(1, Ordering::SeqCst);
                let _ = socket.read(&mut [0; 1024]).await;
                let reply = format!(
                    "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{SVG}",
                    SVG.len()
                );
                let _ = socket.write_all(reply.as_bytes()).await;
            }
        });
        for (http, name, cache) in [
            ("", "rh-test-restricted", "no-cache"),
            (
                "[http]\nallow_hosts = [\"*\", \"localhost\"]\n",
                "rh-test-wildcard",
                "no-cache",
            ),
            (
                "[http]\nallow_hosts = [\"127.0.0.1\"]\n",
                "rh-test-listed",
                "public, max-age=86400",
            ),
        ] {
            let dir = std::env::temp_dir().join(format!("{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            let config_path = dir.join("config.toml");
            std::fs::write(
                &config_path,
                format!("{http}[icons]\nremote = true\ncdn = \"{cdn}\"\n"),
            )
            .unwrap();
            let state = AppState::new(crate::state::Env {
                listen: vec![],
                data_dir: dir.clone(),
                config_path,
                docker_socket: "/nonexistent.sock".into(),
                host_proc: "/proc".into(),
                host_sys: "/sys".into(),
                hostname: "testhost".into(),
                allowed_hosts: vec![],
                trusted_proxies: vec![],
                max_connections: 64,
                max_connections_per_peer: 16,
                own_container: Default::default(),
            });
            assert!(state.config.snapshot().error.is_none());
            let r = dashboard_icon(&state, &format!("{name}.svg"), Some('a')).await;
            assert_eq!(r.headers()[hyper::header::CACHE_CONTROL], cache, "{name}");
            let _ = std::fs::remove_dir_all(&dir);
        }
        assert_eq!(
            served.load(Ordering::SeqCst),
            1,
            "only the listed host was contacted"
        );
    }

    #[test]
    fn miss_cache_expires_entries_and_limits_size() {
        let mut misses = HashMap::from([("expired".into(), Instant::now() - MISS_TTL)]);
        for i in 0..MAX_MISSES + 1 {
            cache_miss(&mut misses, &i.to_string());
        }
        assert_eq!(misses.len(), MAX_MISSES);
        assert!(!misses.contains_key("expired"));
        assert!(misses.contains_key(&MAX_MISSES.to_string()));
    }

    #[test]
    fn local_svg_uses_the_restricted_image_response() {
        let st = crate::testutil::state_with(vec![], "");
        let dir = st.env.data_dir.join("icons");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("sample.svg"), avatar_svg("sample", 'S')).unwrap();
        let r = icon_response(&st, "sample.svg");
        assert_eq!(r.status(), StatusCode::OK);
        assert_eq!(r.headers()[hyper::header::CONTENT_TYPE], "image/svg+xml");
        assert_eq!(
            r.headers()[hyper::header::X_CONTENT_TYPE_OPTIONS],
            "nosniff"
        );
        assert_eq!(r.headers()[hyper::header::CONTENT_SECURITY_POLICY],
            "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox; frame-ancestors 'none'");
        assert_eq!(
            r.headers()[hyper::header::CACHE_CONTROL],
            "public, max-age=86400"
        );
        let _ = std::fs::remove_dir_all(&st.env.data_dir);
    }

    #[test]
    fn auto_icons() {
        assert_eq!(
            auto_icon("postgres:16-alpine", false).as_deref(),
            Some("postgres")
        );
        assert_eq!(
            auto_icon("ghcr.io/gethomepage/homepage:v1", false).as_deref(),
            Some("builtin:globe")
        );
        assert_eq!(
            auto_icon("postgres:16-alpine", true).as_deref(),
            Some("postgres")
        );
        assert_eq!(
            auto_icon("axllent/mailpit:v1.31.6", false).as_deref(),
            Some("mailpit")
        );
        assert_eq!(
            auto_icon("henrygd/beszel-agent:latest", true).as_deref(),
            Some("beszel")
        );
        assert_eq!(auto_icon("webshop-platform:dev", true), None);
        // Vendored icons need no remote fetch.
        assert_eq!(
            auto_icon("jc21/nginx-proxy-manager:latest", false).as_deref(),
            Some("nginx-proxy-manager")
        );
        assert_eq!(
            auto_icon("pihole/pihole:2025.11.0", false).as_deref(),
            Some("pi-hole")
        );
    }

    #[test]
    fn vendored_icons_are_small_safe_svgs_with_unique_names() {
        let mut names = std::collections::HashSet::new();
        let mut total = 0;
        for brand in BRANDS {
            assert!(names.insert(brand.name) && valid_slug(brand.name));
            let svg = std::str::from_utf8(brand.svg).unwrap();
            assert!(svg.starts_with("<svg") && svg.ends_with("</svg>"));
            assert!(
                !svg.contains("<script") && !svg.contains("javascript:") && !svg.contains(" on")
            );
            assert!(brand.svg.len() <= 10 * 1024, "{} is too large", brand.name);
            let color = brand.color.strip_prefix('#').unwrap();
            assert!(color.len() == 6 && color.bytes().all(|b| b.is_ascii_hexdigit()));
            total += brand.svg.len();
        }
        assert!(total <= 100 * 1024);
        for (_, di, _) in AUTO {
            assert!(di.is_empty() || brand(di).is_some() || ["homepage"].contains(di));
        }
        // Every provider's icon is vendored, in the provider's own colour.
        for provider in crate::providers::REGISTRY {
            let brand = brand(provider.icon).expect(provider.icon);
            assert_eq!(brand.color, provider.color, "{}", provider.id);
        }
    }
}
