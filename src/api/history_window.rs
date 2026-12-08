//! History range selection.

use crate::db::{Range, RAW_KEEP_SECS, ROLL60_KEEP_SECS};
use crate::http::query::query_get;

/// The narrowest window the charts show (five minutes).
const MIN_WINDOW: i64 = 300;

/// The time window the charts show: a preset range ending now, or a zoomed
/// `from`/`to` (unix seconds, from a drag on a chart or a toolbar step)
/// read at the smallest preset resolution that covers it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Window {
    /// The preset whose tables and bucket size the series use.
    pub range: Range,
    pub to: i64,
    pub secs: i64,
    pub zoomed: bool,
}

impl Window {
    pub fn parse(q: &[(String, String)], preset: Range, now: i64) -> Self {
        let num = |k| query_get(q, k).and_then(|v| v.parse::<i64>().ok());
        if let (Some(f), Some(t)) = (num("from"), num("to")) {
            let t = t.min(now);
            let f = f.max(now - Range::D30.secs());
            // A window under five minutes (a short drag) snaps to five
            // minutes around its middle instead of doing nothing (LG-50).
            let (f, t) = if t > f && t - f < MIN_WINDOW {
                let t = ((f + t) / 2 + MIN_WINDOW / 2).min(now);
                (t - MIN_WINDOW, t)
            } else {
                (f, t)
            };
            if t - f >= MIN_WINDOW {
                let secs = t - f;
                // The smallest preset covering the window whose table still
                // holds its start: raw samples are kept 6 h and the 1-minute
                // rollup 7 days, so an older zoom reads a coarser rollup
                // instead of a pruned table (an empty chart).
                let kept = |r: Range| match r {
                    Range::H1 | Range::H6 => f >= now - RAW_KEEP_SECS,
                    Range::H24 | Range::D7 => f >= now - ROLL60_KEEP_SECS,
                    Range::D30 => true,
                };
                let range = Range::ALL
                    .into_iter()
                    .find(|&r| r.secs() >= secs && kept(r))
                    .unwrap_or(Range::D30);
                return Window {
                    range,
                    to: t,
                    secs,
                    zoomed: true,
                };
            }
        }
        Window {
            range: preset,
            to: now,
            secs: preset.secs(),
            zoomed: false,
        }
    }

    pub fn from(&self) -> i64 {
        self.to - self.secs
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::http::query::parse_query;

    #[test]
    fn zoom_window() {
        let q = |s: &str| parse_query(s);
        let now = 1_800_000_000;
        let w = Window::parse(&q(""), Range::H6, now);
        assert_eq!(
            (w.range, w.to, w.secs, w.zoomed),
            (Range::H6, now, 6 * 3600, false)
        );
        // Two hours ending an hour ago: read at 6 h resolution.
        let w = Window::parse(
            &q(&format!("from={}&to={}", now - 3 * 3600, now - 3600)),
            Range::H24,
            now,
        );
        assert_eq!((w.range, w.secs, w.zoomed), (Range::H6, 7200, true));
        assert_eq!(w.from(), now - 3 * 3600);
        // Future end is clamped; garbage windows fall back.
        let w = Window::parse(
            &q(&format!("from={}&to={}", now - 600, now + 9999)),
            Range::H1,
            now,
        );
        assert_eq!((w.to, w.secs), (now, 600));
        assert!(!Window::parse(&q("from=10&to=20"), Range::H1, now).zoomed);
        assert!(!Window::parse(&q("from=x&to=1"), Range::H1, now).zoomed);
        // Older than the raw samples: the 1-minute rollup; older than that
        // (pruned after 7 days): the 10-minute one.
        let w = Window::parse(
            &q(&format!("from={}&to={}", now - 9 * 3600, now - 8 * 3600)),
            Range::H1,
            now,
        );
        assert_eq!((w.range, w.secs), (Range::H24, 3600));
        let w = Window::parse(
            &q(&format!(
                "from={}&to={}",
                now - 16 * 86400,
                now - 14 * 86400
            )),
            Range::H1,
            now,
        );
        assert_eq!((w.range, w.secs), (Range::D30, 2 * 86400));
        // Older than 30 days is cut to 30 days.
        let w = Window::parse(&q(&format!("from=0&to={now}")), Range::H1, now);
        assert_eq!((w.range, w.secs), (Range::D30, Range::D30.secs()));
    }

    /// A drag under five minutes snaps to five minutes around its middle
    /// (LG-50); at the right edge it ends now.
    #[test]
    fn short_windows_snap_to_five_minutes() {
        let now = 1_800_000_000;
        let q = |f: i64, t: i64| parse_query(&format!("from={f}&to={t}"));
        let w = Window::parse(&q(now - 4000, now - 3940), Range::H1, now);
        assert_eq!((w.zoomed, w.secs, w.from()), (true, 300, now - 4120));
        let w = Window::parse(&q(now - 30, now), Range::H1, now);
        assert_eq!((w.to, w.secs), (now, 300));
        assert!(!Window::parse(&q(now - 10, now - 20), Range::H1, now).zoomed);
    }
}
