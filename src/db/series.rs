//! Chart series: which tables a range reads, and downsampling to at most
//! `MAX_POINTS` buckets.
//!
//! Ranges up to 6 h read raw samples, 24 h and 7 d the 1-minute rollup, 30 d
//! the 10-minute rollup. Rollups run hourly, so the newest part of a range is
//! not rolled up yet: it is stitched on from the finer table, after the
//! coarser table's watermark, so no time is counted twice. Each bucket is one
//! point (average, or maximum); a bucket with no data gives no point, so a
//! gap (the app was down) stays a gap.

use std::fmt::Write as _;

use rusqlite::Connection;

use super::{Range, SysMetric};

/// Nominal raw sampling step; bucket sizes are multiples of it.
pub(crate) const RAW_STEP: i64 = 15;
/// A series has at most about this many points.
pub(crate) const MAX_POINTS: i64 = 400;

/// Which aggregate of a bucket a series shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Agg {
    Avg,
    Max,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Src {
    Raw,
    /// A rollup at this resolution (seconds).
    Roll(i64),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Seg {
    pub src: Src,
    pub lo: i64,
    pub hi: i64,
}

pub(crate) struct MetricHistory {
    pub avg: Vec<(i64, f64)>,
    pub max: Option<Vec<(i64, f64)>>,
}

#[derive(Clone, Copy, Default)]
struct MetricBucket {
    sum: i64,
    weight: i64,
    max: Option<i64>,
}

impl MetricBucket {
    fn add(&mut self, value: i64, weight: i64) -> Option<()> {
        self.sum = self.sum.checked_add(value.checked_mul(weight)?)?;
        self.weight = self.weight.checked_add(weight)?;
        Some(())
    }
}

fn finish_bucket(
    ts: i64,
    buckets: &mut [MetricBucket],
    scales: &[f64],
    history: &mut [MetricHistory],
) {
    for ((bucket, &scale), series) in buckets.iter_mut().zip(scales).zip(history) {
        let bucket = std::mem::take(bucket);
        if bucket.weight != 0 {
            let avg = (bucket.sum as f64 / bucket.weight as f64) / scale;
            series.avg.push((ts, avg));
        }
        if let (Some(points), Some(max)) = (&mut series.max, bucket.max) {
            points.push((ts, max as f64 / scale));
        }
    }
}

/// Stream samples in timestamp order and aggregate one bucket at a time.
/// The SELECTs use the existing timestamp indexes and SQLite merges them
/// in index order, avoiding a temporary GROUP BY B-tree of wide sample rows.
pub(super) fn system_history(
    conn: &Connection,
    segs: &[Seg],
    step: i64,
    metrics: &[SysMetric],
    with_max: bool,
) -> rusqlite::Result<Option<Vec<MetricHistory>>> {
    let mut history: Vec<_> = metrics
        .iter()
        .map(|_| MetricHistory {
            avg: Vec::new(),
            max: with_max.then(Vec::new),
        })
        .collect();
    if segs.is_empty() || metrics.is_empty() {
        return Ok(Some(history));
    }

    let mut sql = String::new();
    let mut args = Vec::with_capacity(3 * segs.len());
    for (index, seg) in segs.iter().enumerate() {
        if index > 0 {
            sql.push_str(" UNION ALL ");
        }
        let raw = seg.src == Src::Raw;
        sql.push_str(if raw { "SELECT ts, 1" } else { "SELECT ts, n" });
        for metric in metrics {
            let col = metric.as_str();
            write!(sql, ", {col}").unwrap();
            if with_max {
                if raw {
                    write!(sql, ", {col}").unwrap();
                } else {
                    write!(sql, ", {col}_x").unwrap();
                }
            }
        }
        match seg.src {
            Src::Raw => sql.push_str(" FROM sys_samples WHERE"),
            Src::Roll(res) => {
                sql.push_str(" FROM sys_roll WHERE res = ? AND");
                args.push(res);
            }
        }
        sql.push_str(" ts >= ? AND ts < ?");
        args.extend([seg.lo, seg.hi]);
    }
    sql.push_str(" ORDER BY ts");

    let mut statement = conn.prepare(&sql)?;
    let mut rows = statement.query(rusqlite::params_from_iter(args))?;
    let mut current = None;
    let mut buckets = vec![MetricBucket::default(); metrics.len()];
    let scales: Vec<_> = metrics.iter().map(|m| m.scale()).collect();
    while let Some(row) = rows.next()? {
        let ts = row.get::<_, i64>(0)? / step * step;
        if current != Some(ts) {
            if let Some(previous) = current.replace(ts) {
                finish_bucket(previous, &mut buckets, &scales, &mut history);
            }
        }
        let weight = row.get(1)?;
        let mut col = 2;
        for bucket in &mut buckets {
            // A NULL contributes neither a value nor sample weight. The
            // rollup peak is independent of its average.
            if let Some(value) = row.get(col)? {
                if bucket.add(value, weight).is_none() {
                    // Let the single-metric SQL path handle arithmetic it may
                    // promote to REAL, or isolate a SUM overflow to one metric.
                    return Ok(None);
                }
            }
            col += 1;
            if with_max {
                bucket.max = bucket.max.max(row.get(col)?);
                col += 1;
            }
        }
    }
    if let Some(ts) = current {
        finish_bucket(ts, &mut buckets, &scales, &mut history);
    }
    Ok(Some(history))
}

/// `(base resolution, bucket)`: the resolution the range reads from and the
/// bucket size in seconds, a multiple of it giving at most `MAX_POINTS`.
pub(crate) fn bucket_for(r: Range) -> (i64, i64) {
    let base = match r {
        Range::H1 | Range::H6 => RAW_STEP,
        Range::H24 | Range::D7 => 60,
        Range::D30 => 600,
    };
    let want = (r.secs() + MAX_POINTS - 1) / MAX_POINTS;
    (base, ((want + base - 1) / base).max(1) * base)
}

/// The table segments to read for `[now - range, now]`, given the rollup
/// watermarks (everything before `w60` is in the 1-minute rollup, before
/// `w600` in the 10-minute one). `now` is the window's end: a zoomed window
/// that ended in the past reads no bucket labelled after it (but the whole
/// bucket labelled at its end, as `Db::system_history` does).
pub(crate) fn segments(r: Range, now: i64, w60: i64, w600: i64) -> Vec<Seg> {
    let from = now - r.secs();
    let (base, step) = bucket_for(r);
    let end = (now.div_euclid(step) * step).saturating_add(step);
    let mut segs = Vec::with_capacity(3);
    let mut push = |src, lo: i64, hi: i64| {
        if lo < hi {
            segs.push(Seg { src, lo, hi });
        }
    };
    match base {
        600 => {
            push(Src::Roll(600), from, w600.min(end));
            push(Src::Roll(60), from.max(w600), w60.min(end));
            push(Src::Raw, from.max(w60), end);
        }
        60 => {
            push(Src::Roll(60), from, w60.min(end));
            push(Src::Raw, from.max(w60), end);
        }
        _ => push(Src::Raw, from, end),
    }
    segs
}

/// Run the bucketed query. `col` is a metric column name from the metric
/// enums (never user text); `cid` selects a container (else host tables).
/// Every value is a bound parameter.
pub(crate) fn query(
    conn: &Connection,
    segs: &[Seg],
    bucket: i64,
    agg: Agg,
    col: &str,
    cid: Option<i64>,
    scale: f64,
) -> rusqlite::Result<Vec<(i64, f64)>> {
    debug_assert!(col
        .bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_'));
    let mut args: Vec<i64> = vec![bucket];
    let mut p = |v: i64| {
        args.push(v);
        format!("?{}", args.len())
    };
    let roll_col = if agg == Agg::Max {
        format!("{col}_x")
    } else {
        col.to_string()
    };
    let mut parts = Vec::with_capacity(segs.len());
    for s in segs {
        let part = match (s.src, cid) {
            (Src::Raw, None) => format!(
                "SELECT ts, {col} AS v, 1 AS w FROM sys_samples WHERE ts >= {} AND ts < {}",
                p(s.lo),
                p(s.hi)
            ),
            (Src::Roll(res), None) => format!(
                "SELECT ts, {roll_col} AS v, n AS w FROM sys_roll WHERE res = {} AND ts >= {} AND ts < {}",
                p(res),
                p(s.lo),
                p(s.hi)
            ),
            (Src::Raw, Some(c)) => format!(
                "SELECT ts, {col} AS v, 1 AS w FROM ctr_samples WHERE cid = {} AND ts >= {} AND ts < {}",
                p(c),
                p(s.lo),
                p(s.hi)
            ),
            (Src::Roll(res), Some(c)) => format!(
                "SELECT ts, {roll_col} AS v, n AS w FROM ctr_roll
                 WHERE cid = {} AND res = {} AND ts >= {} AND ts < {}",
                p(c),
                p(res),
                p(s.lo),
                p(s.hi)
            ),
        };
        parts.push(part);
    }
    if parts.is_empty() {
        return Ok(Vec::new());
    }
    // A bucket can mix rows of different resolution (raw 15 s rows next to
    // 1-minute rollups at a watermark): weight each by its sample count.
    let f = if agg == Agg::Max {
        "MAX(v)"
    } else {
        "SUM(v * w) * 1.0 / SUM(w)"
    };
    let sql = format!(
        "SELECT ts / ?1 * ?1 AS t, {f} FROM ({}) WHERE v IS NOT NULL GROUP BY t ORDER BY t",
        parts.join(" UNION ALL ")
    );
    let mut st = conn.prepare(&sql)?;
    let rows = st.query_map(rusqlite::params_from_iter(args), |r| {
        Ok((r.get::<_, i64>(0)?, r.get::<_, f64>(1)?))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (t, v) = row?;
        let v = v / scale;
        if v.is_finite() {
            out.push((t, v));
        }
    }
    Ok(out)
}
