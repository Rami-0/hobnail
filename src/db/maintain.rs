//! Hourly housekeeping: roll raw samples up into 1-minute and 10-minute
//! buckets (average and maximum), prune what is past retention, `PRAGMA
//! optimize`, and a weekly `incremental_vacuum`. Each phase takes the
//! connection lock on its own, so a request never waits behind the whole job.

use std::sync::Arc;
use std::time::Duration;

use super::{
    params, Db, Inner, EVENTS_KEEP_SECS, RAW_KEEP_SECS, ROLL600_KEEP_SECS, ROLL60_KEEP_SECS,
    SYS_COLS,
};

pub(crate) const HOUR: i64 = 3600;
const WEEK: i64 = 7 * 86_400;
/// How long credentials staged in the owner-setup draft outlive the draft's
/// last save (docs/api.md, onboarding).
const SETUP_CREDENTIALS_KEEP: i64 = WEEK;

/// Background task: runs `maintain` a minute after start, then checks every
/// ten minutes (`maintain` itself does the work at most hourly). The work
/// runs on the blocking pool.
pub async fn run(state: Arc<crate::state::AppState>) {
    if !state.db.is_enabled() {
        return;
    }
    tokio::time::sleep(Duration::from_secs(60)).await;
    loop {
        let now = crate::util::unix_now() as i64;
        if state.db.maintain_due(now) {
            let db = state.db.clone();
            let _ = tokio::task::spawn_blocking(move || db.maintain(now)).await;
        }
        tokio::time::sleep(Duration::from_secs(600)).await;
    }
}

fn sys_cols(f: impl Fn(&str) -> String) -> String {
    SYS_COLS.iter().map(|c| f(c)).collect::<Vec<_>>().join(", ")
}

/// Raw samples -> 1-minute rows in `[?1, ?2)`.
fn sql_sys_60() -> String {
    format!(
        "INSERT OR REPLACE INTO sys_roll (res, ts, n, {cols})
         SELECT 60, ts / 60 * 60, COUNT(*), {sel} FROM sys_samples
         WHERE ts >= ?1 AND ts < ?2 GROUP BY ts / 60 * 60",
        cols = sys_cols(|c| format!("{c}, {c}_x")),
        sel = sys_cols(|c| format!("CAST(ROUND(AVG({c})) AS INTEGER), MAX({c})")),
    )
}

/// 1-minute rows -> 10-minute rows in `[?1, ?2)`, averages weighted by the
/// number of samples behind each 1-minute row.
fn sql_sys_600() -> String {
    format!(
        "INSERT OR REPLACE INTO sys_roll (res, ts, n, {cols})
         SELECT 600, ts / 600 * 600, SUM(n), {sel} FROM sys_roll
         WHERE res = 60 AND ts >= ?1 AND ts < ?2 GROUP BY ts / 600 * 600",
        cols = sys_cols(|c| format!("{c}, {c}_x")),
        sel = sys_cols(|c| format!("{}, MAX({c}_x)", wavg(c))),
    )
}

/// Sample-weighted average of a rollup column (NULLs carry no weight).
fn wavg(c: &str) -> String {
    format!(
        "CAST(ROUND(SUM({c} * n) * 1.0 / SUM(CASE WHEN {c} IS NOT NULL THEN n END)) AS INTEGER)"
    )
}

const SQL_CTR_60: &str = "
INSERT OR REPLACE INTO ctr_roll (cid, res, ts, n, cpu, cpu_x, mem, mem_x)
SELECT cid, 60, ts / 60 * 60, COUNT(*),
       CAST(ROUND(AVG(cpu)) AS INTEGER), MAX(cpu),
       CAST(ROUND(AVG(mem)) AS INTEGER), MAX(mem)
FROM ctr_samples WHERE ts >= ?1 AND ts < ?2 GROUP BY cid, ts / 60 * 60";

fn sql_ctr_600() -> String {
    format!(
        "INSERT OR REPLACE INTO ctr_roll (cid, res, ts, n, cpu, cpu_x, mem, mem_x)
         SELECT cid, 600, ts / 600 * 600, SUM(n), {}, MAX(cpu_x), {}, MAX(mem_x)
         FROM ctr_roll WHERE res = 60 AND ts >= ?1 AND ts < ?2
         GROUP BY cid, ts / 600 * 600",
        wavg("cpu"),
        wavg("mem")
    )
}

pub(super) fn run_once(db: &Db, now: i64) {
    // At most once an hour, however often this is called.
    let go = db.with(false, |i| {
        if i.last_maintain.is_some_and(|l| (now - l).abs() < HOUR) {
            return Ok(false);
        }
        i.last_maintain = Some(now);
        i.maintain_runs += 1;
        Ok(true)
    });
    if !go {
        return;
    }
    let t0 = std::time::Instant::now();
    db.with((), |i| rollup_60(i, now));
    db.with((), |i| rollup_600(i, now));
    db.with((), |i| prune(i, now));
    db.with((), |i| optimize(i, now));
    let ms = t0.elapsed().as_millis();
    if ms >= 500 {
        crate::info!("history maintenance was slow", ms = ms);
    }
}

/// Raw -> 1 minute, for every complete minute not rolled up yet.
fn rollup_60(i: &mut Inner, now: i64) -> rusqlite::Result<()> {
    let end = now / 60 * 60;
    if end <= i.w60 {
        return Ok(());
    }
    let tx = i.conn.transaction()?;
    tx.execute(&sql_sys_60(), [i.w60, end])?;
    tx.execute(SQL_CTR_60, [i.w60, end])?;
    Inner::kv_set(&tx, "hist.w60", &end.to_string())?;
    tx.commit()?;
    i.w60 = end;
    Ok(())
}

/// 1 minute -> 10 minutes, for every complete 10 minutes that the 1-minute
/// rollup already covers.
fn rollup_600(i: &mut Inner, now: i64) -> rusqlite::Result<()> {
    let end = (now / 600 * 600).min(i.w60 / 600 * 600);
    if end <= i.w600 {
        return Ok(());
    }
    let tx = i.conn.transaction()?;
    tx.execute(&sql_sys_600(), [i.w600, end])?;
    tx.execute(&sql_ctr_600(), [i.w600, end])?;
    Inner::kv_set(&tx, "hist.w600", &end.to_string())?;
    tx.commit()?;
    i.w600 = end;
    Ok(())
}

/// Drop placements with neither a saved board item nor an unexpired draft
/// reference. Run after board rewrites and with periodic draft expiry.
pub(crate) fn prune_provider_placements(
    conn: &rusqlite::Connection,
    board: Option<&str>,
    now: i64,
) -> rusqlite::Result<()> {
    let board_filter = if board.is_some() {
        "AND pw.board_id=:board"
    } else {
        ""
    };
    let sql = format!(
        "DELETE FROM provider_widgets AS pw
           WHERE NOT EXISTS (
             SELECT 1 FROM board_items item WHERE item.board_id=pw.board_id AND item.kind='widget'
             AND json_extract(item.config,'$.widget_id')=pw.id)
           AND NOT EXISTS (
             SELECT 1 FROM drafts draft
             CROSS JOIN json_each(draft.value,'$.sections') section
             CROSS JOIN json_each(section.value,'$.items') item
             WHERE draft.key='board:' || pw.board_id AND draft.updated>=:cutoff
               AND json_extract(item.value,'$.payload.kind')='widget'
               AND json_extract(item.value,'$.payload.widget_id')=pw.id
           ) {board_filter}"
    );
    let cutoff = now - WEEK;
    if let Some(board) = board {
        conn.execute(
            &sql,
            rusqlite::named_params! {":board": board, ":cutoff": cutoff},
        )?;
    } else {
        conn.execute(&sql, rusqlite::named_params! {":cutoff": cutoff})?;
    }
    Ok(())
}

pub(super) fn prune(i: &mut Inner, now: i64) -> rusqlite::Result<()> {
    // Never drop data that has not been rolled up yet.
    let raw_cut = (now - RAW_KEEP_SECS).min(i.w60);
    let r60_cut = (now - ROLL60_KEEP_SECS).min(i.w600);
    let r600_cut = now - ROLL600_KEEP_SECS;
    {
        let tx = i.conn.transaction()?;
        tx.execute("DELETE FROM sys_samples WHERE ts < ?1", [raw_cut])?;
        tx.execute("DELETE FROM sys_roll WHERE res = 60 AND ts < ?1", [r60_cut])?;
        tx.execute(
            "DELETE FROM sys_roll WHERE res = 600 AND ts < ?1",
            [r600_cut],
        )?;
        // Container tables are keyed by (cid, ...): one tight range each.
        let ids: Vec<i64> = {
            let mut st = tx.prepare("SELECT id FROM ctr_names")?;
            let rows = st.query_map([], |r| r.get(0))?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        {
            let mut raw = tx.prepare("DELETE FROM ctr_samples WHERE cid = ?1 AND ts < ?2")?;
            let mut roll =
                tx.prepare("DELETE FROM ctr_roll WHERE cid = ?1 AND res = ?2 AND ts < ?3")?;
            for cid in &ids {
                raw.execute(params![cid, raw_cut])?;
                roll.execute(params![cid, 60, r60_cut])?;
                roll.execute(params![cid, 600, r600_cut])?;
            }
        }
        // Containers that no longer have any data.
        tx.execute(
            "DELETE FROM ctr_names WHERE
               NOT EXISTS (SELECT 1 FROM ctr_samples s WHERE s.cid = ctr_names.id)
               AND NOT EXISTS (SELECT 1 FROM ctr_roll r WHERE r.cid = ctr_names.id)",
            [],
        )?;
        tx.execute("DELETE FROM events WHERE ts < ?1", [now - EVENTS_KEEP_SECS])?;
        tx.execute(
            "DELETE FROM drafts WHERE updated < ?1 AND key != ?2",
            params![now - WEEK, super::accounts::SETUP_DRAFT_KEY],
        )?;
        // The setup draft itself is kept (it is the owner's progress), but
        // credentials staged for it expire after SETUP_CREDENTIALS_KEEP of
        // inactivity, so an abandoned setup does not hold secrets forever.
        tx.execute(
            "DELETE FROM setup_credentials WHERE NOT EXISTS (
               SELECT 1 FROM drafts d WHERE d.user_id = setup_credentials.user_id
                 AND d.key = ?2 AND d.updated >= ?1)",
            params![
                now - SETUP_CREDENTIALS_KEEP,
                super::accounts::SETUP_DRAFT_KEY
            ],
        )?;
        prune_provider_placements(&tx, None, now)?;
        tx.execute("DELETE FROM sessions WHERE expires <= ?1", [now])?;
        tx.commit()?;
    }
    i.names.clear();
    i.cap_events()?;
    Ok(())
}

fn optimize(i: &mut Inner, now: i64) -> rusqlite::Result<()> {
    i.conn.execute_batch("PRAGMA optimize;")?;
    let last: i64 = i
        .kv_get("hist.vacuum")?
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    if now - last >= WEEK {
        // Gives the pages freed by pruning back to the file system.
        i.conn.execute_batch("PRAGMA incremental_vacuum;")?;
        Inner::kv_set(&i.conn, "hist.vacuum", &now.to_string())?;
    }
    Ok(())
}

pub(super) fn clear(db: &Db) {
    db.with((), |i| {
        let tx = i.conn.transaction()?;
        for t in [
            "hostx_roll",
            "hostx_samples",
            "hostx_keys",
            "ctrx_roll",
            "ctrx_samples",
            "ctr_roll",
            "ctr_samples",
            "log_counts", // references ctr_names
            "ctr_names",
            "sys_roll",
            "sys_samples",
        ] {
            tx.execute(&format!("DELETE FROM {t}"), [])?;
        }
        tx.execute("DELETE FROM events WHERE kind NOT GLOB 'auth.*'", [])?;
        tx.execute(
            "DELETE FROM kv WHERE key IN ('hist.w60', 'hist.w600', 'hostx.w60', 'hostx.w600', 'ctrx.w60', 'ctrx.w600')",
            [],
        )?;
        tx.commit()?;
        i.w60 = 0;
        i.w600 = 0;
        i.names.clear();
        // Shrink the file; best effort.
        let _ = i.conn.execute_batch("PRAGMA incremental_vacuum;");
        Ok(())
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maintenance_prunes_expired_draft_only_provider_placements() {
        let db = Db::open_in_memory().unwrap();
        db.dashboard(|conn| {
            conn.execute_batch(r#"
                INSERT INTO users(id,name,password_hash,role,created,updated)
                    VALUES (1,'owner','fixture','owner',0,0);
                INSERT INTO boards(id,name,created,updated) VALUES ('fixture','Fixture',0,0);
                INSERT INTO integrations(id,name,kind,origin,config)
                    VALUES ('fixture','Fixture','http','http://fixture.test','{}');
                INSERT INTO provider_widgets(id,integration_id,board_id,widget,options) VALUES
                    ('provider:saved','fixture','fixture','json','{}'),
                    ('provider:draft','fixture','fixture','json','{}'),
                    ('provider:orphan','fixture','fixture','json','{}');
                INSERT INTO board_items(id,board_id,kind,config)
                    VALUES ('saved','fixture','widget','{"widget_id":"provider:saved"}');
                INSERT INTO drafts(user_id,key,value,updated) VALUES
                    (1,'board:fixture','{"sections":[{"items":[{"payload":{"kind":"widget","widget_id":"provider:draft"}}]}]}',1);
            "#)
        }).unwrap();
        run_once(&db, WEEK);
        let count = || {
            db.dashboard(|conn| {
                conn.query_row("SELECT count(*) FROM provider_widgets", [], |row| {
                    row.get::<_, i64>(0)
                })
            })
            .unwrap()
        };
        assert_eq!(count(), 2);
        run_once(&db, WEEK + HOUR);
        assert_eq!(count(), 1);
    }

    #[test]
    fn maintenance_expires_staged_setup_credentials_after_a_week_idle() {
        let db = Db::open_in_memory().unwrap();
        let key = crate::db::accounts::SETUP_DRAFT_KEY;
        db.dashboard(|conn| {
            conn.execute_batch(
                "INSERT INTO users(id,name,password_hash,role,created,updated) VALUES
                    (1,'active','fixture','owner',0,0),
                    (2,'abandoned','fixture','admin',0,0),
                    (3,'draftless','fixture','admin',0,0);
                 INSERT INTO setup_credentials(user_id,item_id,field,origin,secret) VALUES
                    (1,'item','secret','http://a.test','one'),
                    (2,'item','secret','http://a.test','two'),
                    (3,'item','secret','http://a.test','three');",
            )?;
            conn.execute(
                "INSERT INTO drafts(user_id,key,value,updated) VALUES (1,?1,'{}',?2),(2,?1,'{}',?3)",
                params![key, 2 * WEEK, WEEK - 1],
            )
        })
        .unwrap();
        run_once(&db, 2 * WEEK);
        let kept = db
            .dashboard(|conn| {
                let mut st = conn.prepare("SELECT user_id FROM setup_credentials ORDER BY 1")?;
                let rows = st.query_map([], |row| row.get::<_, i64>(0))?;
                rows.collect::<rusqlite::Result<Vec<_>>>()
            })
            .unwrap();
        assert_eq!(kept, vec![1]);
    }
}
