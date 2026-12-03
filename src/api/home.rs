//! The Home board: the board the Home page (the sidebar's first entry) shows.
//! Every install gets one, seeded once at startup from Hobnail's own widgets,
//! the `[[widgets]]` and the `[[bookmarks]]` of config.toml. After that it is
//! an ordinary board: people edit, restyle or delete it like any other.
//!
//! `settings.home_board` names it; `settings.home_seeded` records that the
//! seed ran, so a deleted Home board is not created again. The default board
//! (what `/app` opens) is a separate setting; the seed sets it to the Home
//! board only when no default is set yet.

use rusqlite::{Connection, OptionalExtension};
use serde_json::json;

use super::{
    boards::{self, BoardAppearance, BoardDocument, BoardItem, BoardPayload, BoardSection},
    dashboard_settings,
    error::ApiError,
    integrations::{self, IntegrationInput},
};
use crate::{config::Config, providers::Values, state::AppState};

/// The name of a seeded Home board; `FALLBACK_NAME` when a board is already
/// called that (an older guided setup made one), which is left as it is.
const NAME: &str = "Home";
const FALLBACK_NAME: &str = "Overview";

/// Hobnail widget, tile title, options and rectangle (x, y, w, h) of the
/// seeded layout.
type Spec = (&'static str, &'static str, fn() -> Values, [u16; 4]);

fn none() -> Values {
    Values::new()
}
fn top_cpu() -> Values {
    object(json!({"sort": "cpu", "count": 5}))
}
fn object(value: serde_json::Value) -> Values {
    value.as_object().cloned().unwrap_or_default()
}

/// Sections of the seeded board. Phones read each section top to bottom,
/// left to right: what changed and what needs you first, then the host and
/// its last day, then the containers.
const LAYOUT: &[(&str, &[Spec])] = &[
    (
        "Now",
        &[
            ("pulse", "Containers at a glance", none, [0, 0, 12, 3]),
            ("activity", "Since you last looked", none, [0, 3, 4, 4]),
            ("attention", "Needs attention", none, [4, 3, 8, 4]),
        ],
    ),
    (
        "This host",
        &[
            ("host", "Host", none, [0, 0, 7, 3]),
            ("memory", "Memory by container", none, [7, 0, 5, 7]),
            ("strips", "Stack health, last 24 h", none, [0, 3, 7, 4]),
            ("charts", "Host charts, last hour", none, [0, 7, 12, 4]),
        ],
    ),
    (
        "Containers",
        &[
            ("containers", "Top containers", top_cpu, [0, 0, 4, 4]),
            ("stacks", "Stacks", none, [4, 0, 4, 4]),
            ("events", "Recent events", none, [8, 0, 4, 4]),
        ],
    ),
];

pub(super) const HOME_BOARD: &str = "home_board";
const SEEDED: &str = "home_seeded";

/// Seed the Home board once, then move config-file bookmarks onto it once;
/// logs instead of failing the start.
pub fn seed(state: &AppState) {
    let config = state.config.current();
    match state
        .db
        .dashboard(|conn| seed_in(conn, &config, crate::auth::now_s()))
    {
        Ok(Some(id)) => crate::info!("created the Home board", id = id),
        Ok(None) => {}
        Err(e) => crate::warn!("could not create the Home board", error = e.message),
    }
    match state
        .db
        .dashboard(|conn| migrate_bookmarks_in(conn, &config, crate::auth::now_s()))
    {
        Ok(0) => {}
        Ok(tiles) => crate::info!("moved config bookmarks onto the Home board", tiles = tiles),
        Err(e) => crate::warn!("could not move config bookmarks", error = e.message),
    }
}

/// Settings key: config-file bookmarks were moved onto a board.
const BOOKMARKS_MOVED: &str = "bookmarks_migrated";
/// The Link list provider (formerly Bookmarks) and its widget.
const LINK_LIST: (&str, &str) = ("bookmarks", "links");

/// Put the `[[bookmarks]]` of config.toml on the Home board (else the first
/// board) as Link list tiles, one per bookmark group in a "Bookmarks"
/// section, once. Bookmarks that a Link list cannot show (unsafe URLs,
/// names with `|`) are left out, and so are bookmarks whose URL is already
/// a link tile on that board (an install seeded before this migration).
/// Nothing is recorded while the config has no bookmarks or there is no
/// board, so a later config is moved once too.
/// Returns the number of tiles added. The config file is not changed.
pub(super) fn migrate_bookmarks_in(
    conn: &Connection,
    config: &Config,
    now: i64,
) -> Result<usize, ApiError> {
    let moved = conn
        .query_row(
            "SELECT 1 FROM settings WHERE key=?1",
            [BOOKMARKS_MOVED],
            |_| Ok(()),
        )
        .optional()?
        .is_some();
    if moved || config.bookmarks.is_empty() {
        return Ok(0);
    }
    let (provider, widget) = crate::providers::get(LINK_LIST.0)
        .and_then(|p| {
            p.widgets
                .iter()
                .find(|w| w.id == LINK_LIST.1)
                .map(|w| (p, w))
        })
        .expect("the Link list widget");
    let line = |bookmark: &crate::config::Bookmark| {
        let icon = bookmark
            .icon
            .as_deref()
            .filter(|icon| super::validate_icon(Some(icon)).is_ok());
        let text = match icon {
            Some(icon) => format!(
                "{} | {} | {icon}",
                bookmark.name.trim(),
                bookmark.url.trim()
            ),
            None => format!("{} | {}", bookmark.name.trim(), bookmark.url.trim()),
        };
        let mut one = object(json!({ "links": [text] }));
        let fits = !bookmark.name.contains('|')
            && !bookmark.url.contains('|')
            && crate::providers::validate(widget.fields, &mut one).is_ok()
            && (widget.validate)(&one).is_ok();
        fits.then_some(text)
    };
    let board = board(conn, |_| true)?.or(conn
        .query_row(
            "SELECT id FROM boards ORDER BY position, rowid LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()?);
    let Some(board) = board else {
        return Ok(0);
    };
    let summary = boards::get(conn, &board)?;
    let mut doc = boards::document(conn, &summary)?;
    // An install from before this migration has its bookmarks on Home
    // already, as link tiles (the old seed): those stay as they are.
    let on_board: Vec<String> = doc
        .sections
        .iter()
        .flat_map(|s| &s.items)
        .filter_map(|item| match &item.payload {
            BoardPayload::Link { url, .. } => Some(url.trim().to_owned()),
            _ => None,
        })
        .collect();
    // Groups in first-seen order, each split into tiles of at most 16.
    let mut groups: Vec<(String, Vec<String>)> = Vec::new();
    for bookmark in config.bookmarks.iter().take(256) {
        if on_board.iter().any(|url| url == bookmark.url.trim()) {
            continue;
        }
        let Some(text) = line(bookmark) else { continue };
        let group = bookmark
            .group
            .as_deref()
            .map(str::trim)
            .filter(|g| !g.is_empty() && super::validate_label(g, "group").is_ok())
            .unwrap_or("Bookmarks");
        match groups.iter_mut().find(|(name, _)| name == group) {
            Some((_, lines)) if !lines.contains(&text) => lines.push(text),
            Some(_) => {}
            None => groups.push((group.to_owned(), vec![text])),
        }
    }
    let done = |conn: &Connection| {
        conn.execute(
            "INSERT INTO settings (key,value) VALUES (?1,'true')",
            [BOOKMARKS_MOVED],
        )
    };
    if groups.is_empty() {
        done(conn)?;
        return Ok(0);
    }
    if doc.sections.len() >= 32 {
        return Ok(0);
    }
    let integration = super::provider_widgets::local_connection(conn, provider, "", true)?.id;
    let mut section = BoardSection::new("Bookmarks", doc.sections.len() as u32);
    let (w, h) = widget
        .default_size
        .map_or((4, 3), |size| (u16::from(size.w), u16::from(size.h)));
    for (group, lines) in &groups {
        for chunk in lines.chunks(16) {
            let item = boards::next_id(conn, None)?;
            let widget_id = format!("provider:{item}");
            conn.execute(
                "INSERT INTO provider_widgets (id,integration_id,board_id,widget,options)
                 VALUES (?1,?2,?3,?4,?5)",
                (
                    &widget_id,
                    &integration,
                    &board,
                    widget.id,
                    json!({ "links": chunk }).to_string(),
                ),
            )?;
            section.append_sized(
                BoardPayload::Widget {
                    widget_id,
                    title: Some(group.clone()),
                },
                w,
                h,
            );
            if let Some(last) = section.items.last_mut() {
                last.id = Some(item);
            }
        }
    }
    let tiles = section.items.len();
    doc.sections.push(section);
    boards::store(conn, &board, doc, now)?;
    done(conn)?;
    Ok(tiles)
}

/// Create the Home board unless it was created before. Returns its ID.
pub(super) fn seed_in(
    conn: &Connection,
    config: &Config,
    now: i64,
) -> Result<Option<String>, ApiError> {
    let seeded = conn
        .query_row("SELECT 1 FROM settings WHERE key=?1", [SEEDED], |_| Ok(()))
        .optional()?
        .is_some();
    if seeded {
        return Ok(None);
    }
    let integration = hobnail_integration(conn)?;
    let taken: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM boards WHERE lower(trim(name))=lower(?1))",
        [NAME],
        |r| r.get(0),
    )?;
    let board = boards::create(conn, if taken { FALLBACK_NAME } else { NAME }, None, now)?;
    let mut sections = Vec::new();
    for (title, specs) in LAYOUT {
        let mut section = BoardSection::new(*title, sections.len() as u32);
        for (widget, title, options, [x, y, w, h]) in *specs {
            let item = boards::next_id(conn, None)?;
            let widget_id = format!("provider:{item}");
            conn.execute(
                "INSERT INTO provider_widgets (id,integration_id,board_id,widget,options)
                 VALUES (?1,?2,?3,?4,?5)",
                (
                    &widget_id,
                    &integration,
                    &board.id,
                    widget,
                    serde_json::to_string(&options()).expect("widget options"),
                ),
            )?;
            section.items.push(BoardItem {
                id: Some(item),
                x: *x,
                y: *y,
                w: *w,
                h: *h,
                look: None,
                payload: BoardPayload::Widget {
                    widget_id,
                    title: Some((*title).to_owned()),
                },
            });
        }
        sections.push(section);
    }
    // What the old Overview page listed from config.toml.
    let mut widgets = BoardSection::new("Widgets", sections.len() as u32);
    for widget in config.widgets.iter().take(64) {
        if super::validate_label(&widget.id, "widget_id").is_ok() {
            widgets.append(BoardPayload::Widget {
                widget_id: widget.id.clone(),
                title: None,
            });
        }
    }
    if !widgets.items.is_empty() {
        sections.push(widgets);
    }
    // Config-file bookmarks become Link list tiles: see `migrate_bookmarks_in`.
    let doc = BoardDocument {
        version: board.version,
        name: None,
        icon: None,
        appearance: BoardAppearance::default(),
        sections,
    };
    boards::store(conn, &board.id, doc, now)?;
    dashboard_settings::set(conn, HOME_BOARD, Some(&board.id))?;
    conn.execute(
        "INSERT INTO settings (key,value) VALUES (?1,'true')",
        [SEEDED],
    )?;
    let default_set: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM settings s JOIN boards b ON b.id=json_extract(s.value,'$')
         WHERE s.key='default_board')",
        [],
        |r| r.get(0),
    )?;
    if !default_set {
        dashboard_settings::set_default_board(conn, Some(&board.id))?;
    }
    Ok(Some(board.id))
}

/// The Hobnail connection the widgets belong to: an existing one (enabled
/// first), else a new one.
fn hobnail_integration(conn: &Connection) -> Result<String, ApiError> {
    let existing = conn
        .query_row(
            "SELECT id FROM integrations WHERE kind='hobnail'
             ORDER BY json_extract(config,'$.enabled') DESC, rowid LIMIT 1",
            [],
            |r| r.get::<_, String>(0),
        )
        .optional()?;
    if let Some(id) = existing {
        return Ok(id);
    }
    let input = IntegrationInput {
        name: "Hobnail".into(),
        kind: "hobnail".into(),
        base_url: String::new(),
        icon: None,
        enabled: true,
        secret: None,
        clear_secret: false,
        credentials: Default::default(),
        fingerprint: None,
        options: Values::new(),
    };
    Ok(integrations::save(conn, None, input)?.id)
}

/// The Home board's ID, when it exists and `visible` allows it.
pub(super) fn board(
    conn: &Connection,
    visible: impl Fn(&str) -> bool,
) -> rusqlite::Result<Option<String>> {
    Ok(conn
        .query_row(
            "SELECT b.id FROM settings s JOIN boards b ON b.id=json_extract(s.value,'$')
             WHERE s.key=?1",
            [HOME_BOARD],
            |r| r.get::<_, String>(0),
        )
        .optional()?
        .filter(|id| visible(id)))
}
