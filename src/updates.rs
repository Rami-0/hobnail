//! "A new version is available": the server asks GitHub for the latest
//! release twice a day, at 00:00 and 12:00 server time (the owner's choice:
//! no other checks, not even at start), and remembers the answer in the
//! database. The Owner and Admins see a newer release at the foot of the
//! sidebar. `[updates] check = false` (Settings › General) turns it off: no
//! request is made and nothing is shown.
//!
//! GitHub sees the server's address and Hobnail's User-Agent; nothing else
//! is sent.

use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::state::AppState;

/// The latest published release (drafts and pre-releases are not "latest").
const LATEST_URL: &str = "https://api.github.com/repos/Rami-0/hobnail/releases/latest";
/// Where a user reads how to upgrade.
pub const UPGRADE_DOCS: &str =
    "https://github.com/Rami-0/hobnail/blob/main/docs/install.md#upgrading";
/// The database key holding the last answer (`Latest` as JSON).
const KV_KEY: &str = "updates.latest";
const HALF_DAY: i64 = 12 * 3600;

/// The last answer from GitHub.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Latest {
    /// The release's version, without the leading "v" ("0.1.3").
    pub version: String,
    /// Its release notes page.
    pub url: String,
    /// When the server asked (unix seconds).
    pub checked_at: i64,
}

/// What the app shows: a release newer than the running one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct UpdateNotice {
    /// "0.1.3".
    pub version: String,
    /// The release notes.
    pub url: String,
    /// How to upgrade (docs/install.md).
    pub docs: String,
}

/// `a.b.c` as numbers; a pre-release or anything else unparsable is None.
fn parse(version: &str) -> Option<(u64, u64, u64)> {
    let mut parts = version.trim().trim_start_matches('v').split('.');
    let mut next = || parts.next()?.parse::<u64>().ok();
    let v = (next()?, next()?, next()?);
    parts.next().is_none().then_some(v)
}

/// `candidate` is a newer release than `running`.
pub fn newer(candidate: &str, running: &str) -> bool {
    matches!((parse(candidate), parse(running)), (Some(c), Some(r)) if c > r)
}

/// Seconds from `now` until the next 00:00 or 12:00, local time being
/// `now + offset` (the zone's offset from UTC, east positive). Never 0: at
/// exactly 12:00 the next check is at 00:00.
pub fn until_next_check(now: i64, offset: i64) -> i64 {
    let into = (now + offset).rem_euclid(HALF_DAY);
    HALF_DAY - into
}

/// The server's offset from UTC at `now` (TZ, /etc/localtime; UTC in a
/// container without either).
fn local_offset(now: i64) -> i64 {
    #[cfg(unix)]
    {
        // time_t is 64-bit on every target the release builds (glibc and
        // musl >= 1.2), which libc's deprecation note is about.
        #[allow(deprecated)]
        let t = now as libc::time_t;
        // SAFETY: localtime_r writes only into `tm`, which outlives the call.
        let mut tm: libc::tm = unsafe { std::mem::zeroed() };
        if !unsafe { libc::localtime_r(&t, &mut tm) }.is_null() {
            return tm.tm_gmtoff as i64;
        }
    }
    let _ = now;
    0
}

/// The release in GitHub's answer (`tag_name`, `html_url`).
pub fn from_github(body: &str, checked_at: i64) -> Result<Latest, String> {
    #[derive(Deserialize)]
    struct Release {
        tag_name: String,
        html_url: String,
        #[serde(default)]
        draft: bool,
        #[serde(default)]
        prerelease: bool,
    }
    let r: Release = serde_json::from_str(body).map_err(|e| format!("unexpected answer: {e}"))?;
    if r.draft || r.prerelease {
        return Err("the latest release is a draft or pre-release".into());
    }
    let version = r.tag_name.trim_start_matches('v').to_owned();
    if parse(&version).is_none() {
        return Err(format!("unexpected version {:?}", r.tag_name));
    }
    if !r.html_url.starts_with("https://github.com/") {
        return Err("unexpected release URL".into());
    }
    Ok(Latest {
        version,
        url: r.html_url,
        checked_at,
    })
}

/// The last answer, if any.
pub fn latest(state: &AppState) -> Option<Latest> {
    serde_json::from_str(&state.db.kv_get(KV_KEY)?).ok()
}

/// The notice to show, when checking is on and a newer release is known.
pub fn notice(state: &AppState) -> Option<UpdateNotice> {
    if !state.config.current().updates.check {
        return None;
    }
    let l = latest(state)?;
    newer(&l.version, env!("CARGO_PKG_VERSION")).then(|| UpdateNotice {
        version: l.version,
        url: l.url,
        docs: UPGRADE_DOCS.into(),
    })
}

/// For Settings › General.
pub fn status_json(state: &AppState) -> serde_json::Value {
    let l = latest(state);
    let now = crate::util::unix_now() as i64;
    let next_at = now + until_next_check(now, local_offset(now));
    serde_json::json!({
        "running": env!("CARGO_PKG_VERSION"),
        "latest": l.as_ref().map(|l| &l.version),
        "url": l.as_ref().map(|l| &l.url),
        "checked_at": l.as_ref().map(|l| l.checked_at),
        "available": notice(state).is_some(),
        "next_at": next_at,
    })
}

async fn check(state: &AppState) -> Result<Latest, String> {
    let policy = state.config.current().http.clone();
    let req = crate::http::client::Request::get(LATEST_URL)
        .header("Accept", "application/vnd.github+json")
        .timeout(Duration::from_secs(20));
    let resp = crate::http::client::send_fixed(req, &policy).await?;
    if !resp.is_success() {
        return Err(format!("GitHub answered HTTP {}", resp.status));
    }
    from_github(&resp.text(), crate::util::unix_now() as i64)
}

/// Sleep until 00:00 or 12:00, check, repeat.
pub async fn run(state: Arc<AppState>) {
    loop {
        let now = crate::util::unix_now() as i64;
        let wait = until_next_check(now, local_offset(now));
        tokio::time::sleep(Duration::from_secs(wait as u64)).await;
        if !state.config.current().updates.check {
            continue;
        }
        match check(&state).await {
            Ok(l) => {
                if newer(&l.version, env!("CARGO_PKG_VERSION")) {
                    crate::info!("a newer release is available", version = l.version.as_str());
                }
                if let Ok(json) = serde_json::to_string(&l) {
                    state.db.kv_set(KV_KEY, &json);
                }
            }
            Err(e) => crate::warn!("update check failed", error = e.as_str()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare_as_numbers() {
        assert!(newer("0.1.10", "0.1.9"));
        assert!(newer("v0.2.0", "0.1.9"));
        assert!(newer("1.0.0", "0.99.99"));
        assert!(!newer("0.1.2", "0.1.2"));
        assert!(!newer("0.1.1", "0.1.2"), "older is never offered");
        assert!(
            !newer("0.1.3-rc.1", "0.1.2"),
            "a pre-release is not offered"
        );
        assert!(!newer("garbage", "0.1.2"));
        assert!(!newer("0.1.3.4", "0.1.2"));
    }

    #[test]
    fn checks_at_midnight_and_noon_local_time() {
        let midnight = 1_800_000_000 / 86_400 * 86_400; // 00:00 UTC
        assert_eq!(
            until_next_check(midnight, 0),
            HALF_DAY,
            "at 00:00 exactly: noon next"
        );
        assert_eq!(until_next_check(midnight + 1, 0), HALF_DAY - 1);
        assert_eq!(
            until_next_check(midnight + 11 * 3600, 0),
            3600,
            "11:00 -> noon"
        );
        assert_eq!(
            until_next_check(midnight + 13 * 3600, 0),
            11 * 3600,
            "13:00 -> midnight"
        );
        // UTC+3: 21:00 UTC is 00:00 local.
        assert_eq!(until_next_check(midnight + 20 * 3600, 3 * 3600), 3600);
        // UTC-5: 05:00 UTC is 00:00 local.
        assert_eq!(until_next_check(midnight + 4 * 3600, -5 * 3600), 3600);
    }

    #[test]
    fn reads_githubs_latest_release() {
        let body = r#"{"tag_name":"v0.1.3","html_url":"https://github.com/Rami-0/hobnail/releases/tag/v0.1.3","draft":false,"prerelease":false,"assets":[]}"#;
        let l = from_github(body, 42).unwrap();
        assert_eq!(
            l,
            Latest {
                version: "0.1.3".into(),
                url: "https://github.com/Rami-0/hobnail/releases/tag/v0.1.3".into(),
                checked_at: 42
            }
        );
        assert!(from_github(
            r#"{"tag_name":"v0.2.0","html_url":"https://github.com/x","prerelease":true}"#,
            0
        )
        .is_err());
        assert!(from_github(
            r#"{"tag_name":"nightly","html_url":"https://github.com/x"}"#,
            0
        )
        .is_err());
        assert!(from_github(
            r#"{"tag_name":"v1.0.0","html_url":"https://evil.example/"}"#,
            0
        )
        .is_err());
        assert!(from_github("not json", 0).is_err());
    }
}
