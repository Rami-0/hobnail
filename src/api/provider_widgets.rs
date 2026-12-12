//! Registry install API, board widget instances, and viewer-gated refreshes.

use std::{
    collections::{HashMap, HashSet},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

use hyper::{body::Incoming, Request, Response, StatusCode};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tokio::sync::watch;

use super::{
    access::{Handler, Principal},
    boards, dashboard_settings,
    error::ApiError,
    integrations::{self, IntegrationInput, IntegrationView},
    widgets::{self, WidgetView},
};
use crate::{
    http::server::Body,
    providers::{self, Target, Values},
    state::AppState,
    widgets::WidgetOutput,
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Draft {
    integration: IntegrationInput,
    integration_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Install {
    /// The connection to save. Omitted with `integration_id`: place tiles
    /// of that saved connection as it is (the picker's "Your services").
    #[serde(default)]
    integration: Option<IntegrationInput>,
    integration_id: Option<String>,
    board_id: Option<String>,
    #[serde(default)]
    widgets: Vec<Selection>,
    /// Saved placement IDs of this integration on `board_id` to take off the
    /// board, in the same board revision as the selection.
    #[serde(default)]
    remove: Vec<String>,
    /// Index of an existing section to add the new widgets to; without it
    /// they go in a new "Widgets" section.
    #[serde(default)]
    section: Option<usize>,
    /// Always add new tiles (the board picker's Add), instead of updating
    /// this integration's saved placement of the same widget.
    #[serde(default)]
    add: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Selection {
    id: String,
    placement: Option<String>,
    #[serde(default)]
    options: Values,
}

/// A viewer's "refresh now" for one placement on a board.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RefreshRequest {
    board: String,
    placement: String,
}

/// Least time between a fetch and one a viewer asks for.
const MANUAL_REFRESH: Duration = Duration::from_secs(30);

#[derive(Serialize)]
struct PlacementOptions {
    id: String,
    options: Values,
}

fn forbidden() -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, "forbidden", "insufficient role")
}

fn check_integration(user: &Principal, id: Option<&str>) -> Result<(), ApiError> {
    if user.is_scoped() && !id.is_some_and(|id| user.can_see_integration(id)) {
        return Err(forbidden());
    }
    Ok(())
}

pub(super) async fn route(
    state: &AppState,
    req: Request<Incoming>,
    handler: Handler,
    user: &Principal,
) -> Result<Response<Body>, ApiError> {
    if handler == Handler::ProviderWidgetOptions {
        let query = crate::http::query::parse_query(req.uri().query().unwrap_or_default());
        let id =
            crate::http::query::query_get(&query, "integration").ok_or_else(ApiError::not_found)?;
        let board =
            crate::http::query::query_get(&query, "board").ok_or_else(ApiError::not_found)?;
        check_integration(user, Some(id))?;
        if !user.can_see_board(board) {
            return Err(ApiError::not_found());
        }
        let options = state.db.dashboard(|conn| {
            let mut stmt = conn.prepare(
                "SELECT pw.widget, pw.id, pw.options, i.kind FROM provider_widgets pw
                 JOIN integrations i ON i.id=pw.integration_id
                 WHERE pw.integration_id=?1 AND pw.board_id=?2 AND EXISTS (
                   SELECT 1 FROM board_items item WHERE item.board_id=?2 AND item.kind='widget'
                   AND json_extract(item.config,'$.widget_id')=pw.id
                 ) ORDER BY pw.id",
            )?;
            let rows = stmt.query_map([id, board], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                ))
            })?;
            let mut options = HashMap::<_, Vec<_>>::new();
            for row in rows {
                let (widget, id, value, kind) = row?;
                if let Ok(mut value) = serde_json::from_slice::<Values>(value.as_bytes()) {
                    if let Some((provider, spec)) = providers::get(&kind)
                        .and_then(|provider| {
                            provider
                                .widgets
                                .iter()
                                .find(|spec| spec.id == widget)
                                .map(|spec| (provider, spec))
                        })
                        .filter(|(provider, _)| provider.public_internet)
                    {
                        let seconds = spec.refresh(&value, provider.public_internet).as_secs();
                        value.insert("refresh".into(), seconds.into());
                    }
                    options
                        .entry(widget)
                        .or_default()
                        .push(PlacementOptions { id, options: value });
                }
            }
            Ok::<_, rusqlite::Error>(options)
        })?;
        return Ok(super::json(StatusCode::OK, &options));
    }
    if handler == Handler::ProviderPlacement {
        return placement(state, req, user).await;
    }
    if handler == Handler::ProviderRefresh {
        let input: RefreshRequest = super::read_json(req, 1024).await?;
        return refresh(state, user, &input);
    }
    if handler == Handler::ProviderTest {
        let input: Draft = super::read_json(req, 16384).await?;
        check_integration(user, input.integration_id.as_deref())?;
        let digest =
            integrations::draft_digest(&input.integration, input.integration_id.as_deref());
        let (provider, target) = state.db.dashboard(|conn| {
            integrations::draft_target(
                state,
                conn,
                input.integration_id.as_deref(),
                input.integration,
            )
        })?;
        integrations::limit_test(state, user.id)?;
        let verdict = integrations::test_connection(state, Some(provider), target).await;
        integrations::note_draft_check(state, user.id, digest, &verdict);
        return Ok(super::json(StatusCode::OK, &verdict));
    }
    let input: Install = super::read_json(req, 32768).await?;
    let kind = match (&input.integration, &input.integration_id) {
        (Some(integration), _) => integration.kind.clone(),
        (None, Some(id)) => {
            check_integration(user, Some(id))?;
            state
                .db
                .dashboard(|conn| integrations::get(conn, id, true))?
                .kind
        }
        (None, None) => {
            return Err(ApiError::bad_request(
                "Choose a connection.",
                Some("integration"),
            ))
        }
    };
    let widget_only = integrations::provider(&kind)?.widget_only;
    if !widget_only {
        // A widget-only provider's connection is found below, then checked.
        check_integration(user, input.integration_id.as_deref())?;
    }
    let (integration, board) = state
        .db
        .dashboard(|conn| install(state, conn, &kind, input, user))?;
    if let Some((id, version)) = board {
        boards::publish(state, &id, version);
    }
    placements_changed(state);
    state.changed("reload");
    Ok(super::json(StatusCode::CREATED, &integration))
}

fn install(
    state: &AppState,
    conn: &Connection,
    kind: &str,
    input: Install,
    user: &Principal,
) -> Result<(IntegrationView, Option<(String, u32)>), ApiError> {
    let provider = integrations::provider(kind)?;
    let placing = !input.widgets.is_empty() || !input.remove.is_empty();
    if input.widgets.len() > 512 || input.remove.len() > 512 || placing && input.board_id.is_none()
    {
        return Err(ApiError::bad_request(
            "Choose a board and supported widgets.",
            Some("widgets"),
        ));
    }
    if placing
        && input
            .board_id
            .as_ref()
            .is_some_and(|id| !user.can_see_board(id))
    {
        return Err(ApiError::not_found());
    }
    let mut seen = HashSet::new();
    let mut options = Vec::new();
    for (index, mut selection) in input.widgets.into_iter().enumerate() {
        let widget = provider
            .widgets
            .iter()
            .find(|w| w.id == selection.id)
            .filter(|widget| seen.insert((widget.id, selection.placement.clone())))
            .ok_or_else(|| {
                ApiError::bad_request("Choose a supported widget once.", Some("widgets"))
            })?;
        validate_options(widget, &mut selection.options).map_err(|mut error| {
            error.field = error.field.map(|field| format!("widgets.{index}.{field}"));
            error
        })?;
        options.push((widget.id, selection.placement, selection.options));
    }
    let (integration, changed) = if provider.widget_only {
        // Nothing to connect: the tile uses the provider's internal
        // connection (a feed's, for its URL), made the first time.
        let url = options
            .iter()
            .find_map(|(_, _, values)| values.get(providers::URL_OPTION))
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default()
            .to_owned();
        if options.iter().any(|(_, _, values)| {
            values
                .get(providers::URL_OPTION)
                .and_then(serde_json::Value::as_str)
                .is_some_and(|other| other != url)
        }) {
            return Err(ApiError::bad_request(
                "Add one feed at a time.",
                Some("widgets"),
            ));
        }
        // A scoped account adds one only onto a board it was granted; the
        // board's grant covers the connection, but not making or turning on
        // one (a feed names an address the server will fetch).
        if user.is_scoped()
            && !input
                .board_id
                .as_ref()
                .is_some_and(|id| user.can_see_board(id))
        {
            return Err(forbidden());
        }
        let local = local_connection(conn, provider, &url, !user.is_scoped())?;
        (local, false)
    } else if let (None, Some(id)) = (&input.integration, &input.integration_id) {
        let saved = integrations::get(conn, id, true)?;
        if saved.kind != kind {
            return Err(ApiError::not_found());
        }
        (saved, false)
    } else {
        let integration = input.integration.expect("a connection to save");
        let changed = if let Some(id) = &input.integration_id {
            integrations::connection_changed(conn, id, &integration)?
        } else {
            false
        };
        let digest = integrations::draft_digest(&integration, input.integration_id.as_deref());
        let saved = integrations::save_audited(
            conn,
            input.integration_id.as_deref(),
            integration,
            &user.name,
        )?;
        if changed {
            state.integration_checks.lock().unwrap().remove(&saved.id);
        }
        integrations::adopt_draft_check(state, user.id, &digest, &saved.id);
        (saved, changed)
    };
    if let Some(index) = options.iter().position(|(widget, _, values)| {
        providers::requires_paths(provider.id, widget, integration.has_secret, values)
    }) {
        return Err(ApiError::bad_request(
            "Choose specific JSON paths for a connection with saved credentials.",
            Some(&format!("widgets.{index}.paths")),
        ));
    }
    let remove: HashSet<String> = input.remove.into_iter().collect();
    if options
        .iter()
        .any(|(_, placement, _)| placement.as_ref().is_some_and(|id| remove.contains(id)))
    {
        return Err(ApiError::bad_request(
            "Choose a widget placement once.",
            Some("widgets"),
        ));
    }
    let board = if let Some(id) = input.board_id.filter(|_| placing) {
        let board = boards::get(conn, &id)?;
        let previous = boards::document(conn, &board)?;
        let mut doc = previous.clone();
        for widget_id in &remove {
            let owned = conn
                .query_row(
                    "SELECT 1 FROM provider_widgets WHERE id=?1 AND integration_id=?2 AND board_id=?3",
                    (widget_id, &integration.id, &id),
                    |_| Ok(()),
                )
                .optional()?;
            if owned.is_none() {
                return Err(ApiError::bad_request(
                    "The widget placement has changed. Reload the board and try again.",
                    Some("widgets"),
                ));
            }
        }
        let mut removed = false;
        for section in &mut doc.sections {
            section.items.retain(|item| {
                let gone = matches!(&item.payload, boards::BoardPayload::Widget { widget_id, .. } if remove.contains(widget_id));
                removed |= gone;
                !gone
            });
        }
        let target = input.section.filter(|index| *index < doc.sections.len());
        let mut section = match target {
            Some(index) => doc.sections.remove(index),
            None => boards::BoardSection::new("Widgets", doc.sections.len() as u32),
        };
        let kept = section.items.len();
        let mut placements = Vec::new();
        let mut updated = HashSet::new();
        for (widget, placement, options) in options {
            let existing = if input.add {
                None
            } else {
                conn.query_row(
                    "SELECT id FROM provider_widgets pw
                 WHERE integration_id=?1 AND board_id=?2 AND widget=?3 AND (?4 IS NULL OR id=?4)
                 AND EXISTS (
                   SELECT 1 FROM board_items item WHERE item.board_id=?2 AND item.kind='widget'
                   AND json_extract(item.config,'$.widget_id')=pw.id
                 ) ORDER BY id LIMIT 1",
                    (&integration.id, &id, widget, &placement),
                    |row| row.get::<_, String>(0),
                )
                .optional()?
            };
            if let Some(widget_id) = existing {
                if !updated.insert(widget_id.clone()) {
                    return Err(ApiError::bad_request(
                        "Choose a widget placement once.",
                        Some("widgets"),
                    ));
                }
                conn.execute(
                    "UPDATE provider_widgets SET options=?2 WHERE id=?1",
                    (&widget_id, options_to_json(&options)),
                )?;
                continue;
            }
            if placement.is_some() {
                return Err(ApiError::bad_request(
                    "The widget placement has changed. Reload the board and try again.",
                    Some("widgets"),
                ));
            }
            let item_id = boards::next_id(conn, None)?;
            let widget_id = format!("provider:{item_id}");
            conn.execute(
                "INSERT INTO provider_widgets (id,integration_id,board_id,widget,options) VALUES (?1,?2,?3,?4,?5)",
                (&widget_id, &integration.id, &id, widget, options_to_json(&options)),
            )?;
            placements.push(item_id);
            // The widget's own default size when it declares one.
            let payload = boards::BoardPayload::Widget {
                widget_id,
                title: None,
            };
            match provider
                .widgets
                .iter()
                .find(|w| w.id == widget)
                .and_then(|w| w.default_size)
            {
                Some(size) => section.append_sized(payload, size.w.into(), size.h.into()),
                None => section.append(payload),
            }
        }
        let added = section.items.len() > kept;
        let at = target.unwrap_or(doc.sections.len());
        if target.is_some() || added {
            doc.sections.insert(at, section);
        }
        if !added && !removed {
            None
        } else {
            boards::validate(&doc, &previous, user, conn, &state.config.current())?;
            if added {
                for (item, placement) in doc.sections[at].items[kept..].iter_mut().zip(placements) {
                    item.id = Some(placement);
                }
            }
            boards::store(conn, &id, doc, crate::auth::now_s())?;
            Some((id, board.version.saturating_add(1)))
        }
    } else {
        None
    };
    if changed {
        invalidate(state, Some(&integration.id));
    }
    Ok((integration, board))
}

/// The internal connection a widget-only provider's tiles hang off: for a
/// provider whose tiles name an address (a feed), the one reading `url`;
/// otherwise the oldest of its kind, an enabled one first. Made when there
/// is none. It is never listed under Settings › Integrations, so several
/// weather connections saved before the location moved onto the tile keep
/// their tiles working and the next tile reuses the first.
///
/// `may_change` is for unscoped accounts only: making a connection (a new
/// address for the server to fetch) or turning a disabled one back on is
/// shared state. Without it, only an existing, enabled connection is used.
pub(super) fn local_connection(
    conn: &Connection,
    provider: &'static providers::Provider,
    url: &str,
    may_change: bool,
) -> Result<IntegrationView, ApiError> {
    let by_url = provider.url_per_tile();
    if by_url && url.is_empty() {
        return Err(ApiError::bad_request(
            "Enter the feed's URL.",
            Some(providers::URL_OPTION),
        ));
    }
    let existing = conn
        .query_row(
            "SELECT id FROM integrations WHERE kind=?1
             AND (?2 = '' OR json_extract(config,'$.base_url')=?2)
             ORDER BY coalesce(json_extract(config,'$.enabled'),1) DESC, rowid LIMIT 1",
            (provider.id, if by_url { url } else { "" }),
            |row| row.get::<_, String>(0),
        )
        .optional()?;
    if !may_change {
        let id = existing.ok_or_else(forbidden)?;
        let saved = integrations::get(conn, &id, true)?;
        if !saved.enabled {
            return Err(forbidden());
        }
        return Ok(saved);
    }
    if let Some(id) = existing {
        // Settings no longer lists widget-only connections, so a disabled
        // one could not be turned back on: the tile being added uses it, on.
        conn.execute(
            "UPDATE integrations SET config=json_set(config,'$.enabled',json('true'))
             WHERE id=?1 AND coalesce(json_extract(config,'$.enabled'),1) != 1",
            [&id],
        )?;
        return integrations::get(conn, &id, true);
    }
    integrations::save(
        conn,
        None,
        IntegrationInput {
            name: provider.name.into(),
            kind: provider.id.into(),
            base_url: if by_url { url } else { provider.default_url() }.into(),
            icon: None,
            enabled: true,
            secret: None,
            clear_secret: false,
            credentials: Default::default(),
            fingerprint: None,
            options: Values::new(),
        },
    )
}

/// A feed tile's URL changed: move the placement to the connection that
/// reads the new URL, and drop the old connection once no tile uses it.
/// Returns the connection it left.
fn rehome(
    conn: &Connection,
    provider: &'static providers::Provider,
    placement: &str,
    current: &str,
    options: &Values,
    may_change: bool,
) -> Result<Option<String>, ApiError> {
    let Some(url) = options
        .get(providers::URL_OPTION)
        .and_then(serde_json::Value::as_str)
        .filter(|_| provider.url_per_tile())
    else {
        return Ok(None);
    };
    let reads = integrations::get(conn, current, true)?.base_url() == Some(url);
    if reads {
        return Ok(None);
    }
    // Another address means another connection, of a widget-only provider:
    // the board's grant covers it (the caller checked the board).
    let target = local_connection(conn, provider, url, may_change)?;
    if target.id == current {
        return Ok(None);
    }
    conn.execute(
        "UPDATE provider_widgets SET integration_id=?2 WHERE id=?1",
        (placement, &target.id),
    )?;
    conn.execute(
        "DELETE FROM integrations WHERE id=?1 AND kind=?2
         AND NOT EXISTS (SELECT 1 FROM provider_widgets WHERE integration_id=?1)",
        (current, provider.id),
    )?;
    Ok(Some(current.into()))
}

fn options_to_json(options: &Values) -> String {
    serde_json::to_string(options).expect("serializable widget options")
}

fn validate_options(widget: &providers::Widget, options: &mut Values) -> Result<(), ApiError> {
    providers::validate(widget.fields, options)
        .map_err(|field| ApiError::bad_request("Enter a valid widget option.", Some(&field)))?;
    if widget.fields.iter().any(|field| field.id == "links") {
        if let Some((field, message)) = providers::link_rows_error(options) {
            return Err(ApiError::bad_request(message, Some(&field)));
        }
    }
    (widget.validate)(options)
        .map_err(|field| ApiError::bad_request("Enter a valid widget option.", Some(field)))
}

/// A placement's board, connection and the connection's provider kind.
pub(super) fn placement_scope(
    conn: &Connection,
    id: &str,
) -> rusqlite::Result<Option<(String, String, String)>> {
    conn.query_row(
        "SELECT pw.board_id, pw.integration_id, i.kind FROM provider_widgets pw
         JOIN integrations i ON i.id=pw.integration_id WHERE pw.id=?1",
        [id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )
    .optional()
}

pub(super) struct PlacementSource {
    integration: String,
    widget: String,
    options: String,
}

pub(super) fn placement_source(
    conn: &Connection,
    board: &str,
    widget_id: &str,
) -> rusqlite::Result<Option<PlacementSource>> {
    conn.query_row(
        "SELECT integration_id,widget,options FROM provider_widgets WHERE board_id=?1 AND id=?2",
        (board, widget_id),
        |row| {
            Ok(PlacementSource {
                integration: row.get(0)?,
                widget: row.get(1)?,
                options: row.get(2)?,
            })
        },
    )
    .optional()
}

/// Copy from the pre-save snapshot. Another item may already have overwritten
/// the original placement while saving this document.
pub(super) fn place(
    conn: &Connection,
    board: &str,
    item: &str,
    widget_id: &mut String,
    source: &PlacementSource,
) -> rusqlite::Result<()> {
    let id = format!("provider:{item}");
    if *widget_id != id {
        conn.execute(
            "INSERT INTO provider_widgets (id,integration_id,board_id,widget,options)
             VALUES (?1,?2,?3,?4,?5)
             ON CONFLICT(id) DO UPDATE SET integration_id=excluded.integration_id,widget=excluded.widget,options=excluded.options",
            (&id, &source.integration, board, &source.widget, &source.options),
        )?;
        *widget_id = id;
    }
    Ok(())
}

pub(super) fn placements_changed(state: &AppState) {
    let _ = state.db.dashboard(|conn| -> rusqlite::Result<()> {
        let mut cache = state.widgets.lock().unwrap();
        let attempts = cache.provider_attempts();
        if attempts.is_empty() {
            return Ok(());
        }
        let mut stmt = conn.prepare(
            "SELECT i.kind, pw.integration_id, pw.widget, pw.options
             FROM board_items item JOIN provider_widgets pw
               ON item.board_id=pw.board_id AND json_extract(item.config,'$.widget_id')=pw.id
             JOIN integrations i ON pw.integration_id=i.id WHERE item.kind='widget'",
        )?;
        let mut rows = stmt.query([])?;
        let mut live = HashSet::new();
        while let Some(row) = rows.next()? {
            let raw: String = row.get(3)?;
            if let Ok(options) = serde_json::from_slice::<Values>(raw.as_bytes()) {
                let key = cache_key(
                    &row.get::<_, String>(0)?,
                    &row.get::<_, String>(1)?,
                    &row.get::<_, String>(2)?,
                    &options,
                );
                if attempts.contains_key(&key) {
                    live.insert(key);
                }
            }
        }
        attempts.retain(|key, _| live.contains(key));
        attempts.shrink_to_fit();
        Ok(())
    });
    state.provider_viewers.reschedule();
    state.provider_viewers.changed.send_replace(());
    state.wake.notify_one();
}

pub(super) fn cache_key(
    provider: &str,
    integration: &str,
    widget: &str,
    options: &Values,
) -> String {
    let mut inputs = options.clone();
    inputs.remove("refresh");
    let material =
        serde_json::to_vec(&(provider, integration, widget, inputs)).expect("fetch inputs");
    format!(
        "provider-fetch:{integration}:{}",
        crate::auth::sha256_hex(&material)
    )
}

pub(super) fn view(
    state: &AppState,
    user: &Principal,
    board: &str,
    id: &str,
) -> Option<WidgetView> {
    if !id.starts_with("provider:") || !user.can_see_board(board) {
        return None;
    }
    state
        .db
        .dashboard(|conn| {
            let entry = conn
                .query_row(
                    "SELECT i.name, i.kind, json_extract(i.config,'$.icon'), pw.widget,
                    coalesce(json_extract(i.config,'$.enabled'),1), pw.integration_id, pw.options, i.origin
             FROM provider_widgets pw JOIN integrations i ON i.id=pw.integration_id
             WHERE pw.id=?1 AND pw.board_id=?2 AND EXISTS (
                SELECT 1 FROM board_items item WHERE item.board_id=?2 AND item.kind='widget'
                AND json_extract(item.config,'$.widget_id')=pw.id
             )",
                    [id, board],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, Option<String>>(2)?,
                            row.get::<_, String>(3)?,
                            row.get::<_, bool>(4)?,
                            row.get::<_, String>(5)?,
                            row.get::<_, String>(6)?,
                            row.get::<_, String>(7)?,
                        ))
                    },
                )
                .optional()?;
            let Some((name, provider, icon, widget, enabled, integration, options, origin)) = entry
            else {
                return Ok(None);
            };
            if !user.can_use_connection(&integration, &provider) {
                return Ok(None);
            }
            let Some(provider) = providers::get(&provider) else {
                return Ok(None);
            };
            let Some(spec) = provider.widgets.iter().find(|w| w.id == widget) else {
                return Ok(None);
            };
            let enabled =
                enabled && (!provider.public_internet || dashboard_settings::internet(conn)?);
            let options = serde_json::from_slice::<Values>(options.as_bytes())
                .map_err(|_| rusqlite::Error::InvalidQuery)?;
            let title = display_name(state, provider, &integration, &name, &origin)
                .unwrap_or_else(|| tile_title(provider, &name, spec.name));
            let icon = icon.or_else(|| Some(provider.icon.into()));
            // Drawn from the options alone: nothing to wait for.
            if let Some(body) =
                providers::instant(provider.id, spec.id, &options).filter(|_| enabled)
            {
                return Ok(Some(
                    widgets::instant_view(id, title, icon, spec.min_size, body)
                        .with_provider(provider),
                ));
            }
            let key = cache_key(provider.id, &integration, spec.id, &options);
            Ok::<_, rusqlite::Error>(Some(
                widgets::provider_view(state, id, &key, title, icon, enabled, spec.min_size)
                    .with_provider(provider),
            ))
        })
        .ok()
        .flatten()
}

/// The name a feed integration goes by when it was not renamed: the feed's
/// own title from its last good fetch, else its host. `None` for any other
/// provider, or a feed the user named.
pub(super) fn display_name(
    state: &AppState,
    provider: &providers::Provider,
    integration: &str,
    name: &str,
    origin: &str,
) -> Option<String> {
    (provider.id == "feed" && name.trim() == provider.name).then(|| {
        state.feed_media.title(integration).unwrap_or_else(|| {
            let host = origin.split_once("://").map_or(origin, |(_, host)| host);
            host.strip_prefix("www.").unwrap_or(host).into()
        })
    })
}

/// A provider widget's tile title: the widget's name, prefixed with the
/// integration's when that tells tiles apart (a renamed integration, or a
/// service with several widget kinds). Hobnail's own widgets and
/// single-widget providers (clock, note…) are named by the widget alone.
fn tile_title(provider: &providers::Provider, name: &str, widget: &str) -> String {
    let renamed = name.trim() != provider.name;
    let several = provider.widgets.len() > 1 && provider.id != "hobnail";
    match (renamed, several) {
        (_, true) => format!("{name} · {widget}"),
        (true, false) => name.trim().into(),
        (false, false) => widget.into(),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PlacementUpdate {
    board: String,
    placement: String,
    options: Values,
}

/// A board widget placement as the editor's Customize panel reads it.
#[derive(Serialize)]
struct Placement {
    id: String,
    integration: String,
    provider: String,
    widget: String,
    options: Values,
}

/// The placement `id` saved on `board`, when the user may see its integration.
fn saved_placement(
    conn: &Connection,
    user: &Principal,
    board: &str,
    id: &str,
) -> Result<(Placement, &'static providers::Widget), ApiError> {
    if !user.can_see_board(board) {
        return Err(ApiError::not_found());
    }
    let row = conn
        .query_row(
            "SELECT pw.integration_id, pw.widget, i.kind, pw.options FROM provider_widgets pw
             JOIN integrations i ON i.id=pw.integration_id
             WHERE pw.id=?1 AND pw.board_id=?2 AND EXISTS (
               SELECT 1 FROM board_items item WHERE item.board_id=?2 AND item.kind='widget'
               AND json_extract(item.config,'$.widget_id')=pw.id
             )",
            (id, board),
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                ))
            },
        )
        .optional()?;
    let Some((integration, widget, kind, options)) = row else {
        return Err(ApiError::bad_request(
            "This widget is not saved on the board yet. Save the board, then change its options.",
            Some("placement"),
        ));
    };
    if !user.can_use_connection(&integration, &kind) {
        return Err(forbidden());
    }
    let spec = providers::get(&kind)
        .and_then(|provider| provider.widgets.iter().find(|w| w.id == widget))
        .ok_or_else(ApiError::not_found)?;
    Ok((
        Placement {
            id: id.into(),
            integration,
            provider: kind,
            widget,
            options: serde_json::from_slice(options.as_bytes()).unwrap_or_default(),
        },
        spec,
    ))
}

/// Read or change one board widget's options in place, as the board
/// editor's Customize panel does. The board document is unchanged.
async fn placement(
    state: &AppState,
    req: Request<Incoming>,
    user: &Principal,
) -> Result<Response<Body>, ApiError> {
    if req.method() == hyper::Method::GET {
        let query = crate::http::query::parse_query(req.uri().query().unwrap_or_default());
        let board =
            crate::http::query::query_get(&query, "board").ok_or_else(ApiError::not_found)?;
        let id =
            crate::http::query::query_get(&query, "placement").ok_or_else(ApiError::not_found)?;
        let (placement, _) = state
            .db
            .dashboard(|conn| saved_placement(conn, user, board, id))?;
        return Ok(super::json(StatusCode::OK, &placement));
    }
    let mut input: PlacementUpdate = super::read_json(req, 16384).await?;
    let left = state.db.dashboard(|conn| {
        let (saved, spec) = saved_placement(conn, user, &input.board, &input.placement)?;
        validate_options(spec, &mut input.options)?;
        conn.execute(
            "UPDATE provider_widgets SET options=?2 WHERE id=?1",
            (&input.placement, options_to_json(&input.options)),
        )?;
        let provider = integrations::provider(&saved.provider)?;
        rehome(
            conn,
            provider,
            &input.placement,
            &saved.integration,
            &input.options,
            !user.is_scoped(),
        )
    })?;
    if let Some(old) = left {
        forget(state, &old);
    }
    placements_changed(state);
    state.changed(&format!("w-{}", input.placement));
    Ok(super::json(
        StatusCode::OK,
        &PlacementOptions {
            id: input.placement,
            options: input.options,
        },
    ))
}

/// Make a viewed placement due now, as its tile's refresh button asks. The
/// fetch runs on the scheduler's next tick and its result arrives on the
/// stream like any other; a placement fetched in the last
/// [`MANUAL_REFRESH`] is refused with 429.
fn refresh(
    state: &AppState,
    user: &Principal,
    input: &RefreshRequest,
) -> Result<Response<Body>, ApiError> {
    if !user.can_see_board(&input.board) {
        return Err(ApiError::not_found());
    }
    let key = if !input.placement.starts_with("provider:") {
        let on_board = state.db.dashboard(|conn| {
            let board = boards::get(conn, &input.board)?;
            let document = boards::document(conn, &board)?;
            Ok::<_, ApiError>(document.sections.iter().flat_map(|section| &section.items).any(|item| {
                matches!(&item.payload, boards::BoardPayload::Widget { widget_id, .. } if widget_id == &input.placement)
            }))
        })?;
        if !on_board
            || !state
                .config
                .current()
                .widgets
                .iter()
                .any(|widget| widget.id == input.placement && widget.is_enabled())
        {
            return Err(ApiError::not_found());
        }
        input.placement.clone()
    } else {
        state.db.dashboard(|conn| -> Result<String, ApiError> {
            let (integration, widget, kind, options) = conn
            .query_row(
                "SELECT pw.integration_id, pw.widget, i.kind, pw.options FROM provider_widgets pw
                 JOIN integrations i ON i.id=pw.integration_id
                 WHERE pw.id=?1 AND pw.board_id=?2 AND EXISTS (
                   SELECT 1 FROM board_items item WHERE item.board_id=?2 AND item.kind='widget'
                   AND json_extract(item.config,'$.widget_id')=pw.id
                 )",
                (&input.placement, &input.board),
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                    ))
                },
            )
            .optional()?
            .ok_or_else(ApiError::not_found)?;
            if !user.can_use_connection(&integration, &kind) {
                return Err(ApiError::not_found());
            }
            let spec = providers::get(&kind)
                .and_then(|provider| provider.widgets.iter().find(|w| w.id == widget))
                .ok_or_else(ApiError::not_found)?;
            let options = serde_json::from_slice::<Values>(options.as_bytes())
                .map_err(|_| ApiError::not_found())?;
            if providers::instant(&kind, spec.id, &options).is_some() {
                return Err(ApiError::not_found());
            }
            Ok(cache_key(&kind, &integration, spec.id, &options))
        })?
    };
    let queued = state
        .widgets
        .lock()
        .unwrap()
        .expedite(&key, Instant::now(), MANUAL_REFRESH);
    if !queued {
        return Err(ApiError::new(
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "This widget was refreshed moments ago.",
        ));
    }
    state.provider_viewers.reschedule();
    state.wake.notify_one();
    Ok(super::json(
        StatusCode::ACCEPTED,
        &serde_json::json!({ "queued": true }),
    ))
}

pub(super) fn board_targets(
    state: &AppState,
    user: &Principal,
    board: Option<&str>,
) -> HashSet<String> {
    let Some(board) = board.filter(|id| user.can_see_board(id)) else {
        return HashSet::new();
    };
    state
        .db
        .dashboard(|conn| {
            let mut stmt = conn.prepare(
                "SELECT DISTINCT pw.id, pw.integration_id, i.kind FROM board_items item
             JOIN provider_widgets pw ON pw.id=json_extract(item.config,'$.widget_id')
             JOIN integrations i ON i.id=pw.integration_id
             WHERE item.board_id=?1 AND pw.board_id=?1 AND item.kind='widget'",
            )?;
            let rows = stmt.query_map([board], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })?;
            let mut targets = HashSet::new();
            for row in rows {
                let (id, integration, kind) = row?;
                if user.can_use_connection(&integration, &kind) {
                    targets.insert(id);
                }
            }
            Ok::<_, rusqlite::Error>(targets)
        })
        .unwrap_or_default()
}

fn fetch_prefix(integration: Option<&str>) -> String {
    integration.map_or_else(
        || "provider-fetch:".into(),
        |id| format!("provider-fetch:{id}:"),
    )
}

/// An integration's connection inputs changed (or, with `None`, a setting
/// every provider reads). Its widgets keep their last data, marked stale,
/// and non-public ones refetch on the next tick.
pub(crate) fn invalidate(state: &AppState, integration: Option<&str>) {
    state.provider_connections.invalidate(integration);
    state.feed_media.forget(integration);
    state.provider_viewers.reschedule();
    state
        .widgets
        .lock()
        .unwrap()
        .invalidate_providers(&fetch_prefix(integration));
}

/// The integration was deleted: drop its widgets' data.
pub(super) fn forget(state: &AppState, integration: &str) {
    state.provider_connections.invalidate(Some(integration));
    state.feed_media.forget(Some(integration));
    state.provider_viewers.reschedule();
    state
        .widgets
        .lock()
        .unwrap()
        .remove_providers(&fetch_prefix(Some(integration)));
}

pub(crate) struct Viewers {
    ids: Mutex<HashMap<String, usize>>,
    changed: watch::Sender<()>,
    /// Per viewed placement, what the last [`due`] found, so a placement
    /// that is not yet due costs no database read on the per-second tick.
    /// Cleared whenever placements, integrations or the policy change.
    schedule: Mutex<HashMap<String, Scheduled>>,
    /// Where the next tick starts in the viewed placements, so placements
    /// late in the order are not starved when request slots run out.
    cursor: AtomicUsize,
}

#[derive(Clone)]
enum Scheduled {
    Fetch { key: String, refresh: Duration },
    InternetOff,
}

impl Default for Viewers {
    fn default() -> Self {
        Self {
            ids: Mutex::default(),
            changed: watch::channel(()).0,
            schedule: Mutex::default(),
            cursor: AtomicUsize::new(0),
        }
    }
}

impl Viewers {
    /// The viewed placements in a stable order, rotated by one each call.
    fn active(&self) -> Vec<String> {
        let mut ids: Vec<String> = self.ids.lock().unwrap().keys().cloned().collect();
        ids.sort_unstable();
        self.schedule
            .lock()
            .unwrap()
            .retain(|id, _| ids.binary_search(id).is_ok());
        if !ids.is_empty() {
            let start = self.cursor.fetch_add(1, Ordering::Relaxed) % ids.len();
            ids.rotate_left(start);
        }
        ids
    }

    fn reschedule(&self) {
        self.schedule.lock().unwrap().clear();
    }

    fn remember(&self, id: &str, scheduled: Scheduled) {
        self.schedule.lock().unwrap().insert(id.into(), scheduled);
    }

    /// Whether the last check of `id` says it is not due yet.
    fn waiting(&self, state: &AppState, id: &str, now: Instant) -> bool {
        let scheduled = self.schedule.lock().unwrap().get(id).cloned();
        match scheduled {
            Some(Scheduled::InternetOff) => true,
            Some(Scheduled::Fetch { key, refresh }) => state
                .widgets
                .lock()
                .unwrap()
                .deadline(&key, refresh)
                .is_some_and(|at| now < at),
            None => false,
        }
    }
}

pub(super) struct Subscription {
    state: Arc<AppState>,
    ids: HashSet<String>,
}

impl Subscription {
    pub(super) fn new(state: &Arc<AppState>) -> Self {
        Self {
            state: state.clone(),
            ids: HashSet::new(),
        }
    }

    pub(super) fn set(&mut self, ids: HashSet<String>) {
        if ids == self.ids {
            return;
        }
        let viewers = &self.state.provider_viewers;
        let mut counts = viewers.ids.lock().unwrap();
        for id in ids.difference(&self.ids) {
            *counts.entry(id.clone()).or_default() += 1;
        }
        for id in self.ids.difference(&ids) {
            let count = counts.get_mut(id).expect("subscribed placement");
            *count -= 1;
            if *count == 0 {
                counts.remove(id);
            }
        }
        viewers.changed.send_replace(());
        self.ids = ids;
        self.state.wake.notify_one();
    }

    pub(super) fn ids(&self) -> impl Iterator<Item = &String> {
        self.ids.iter()
    }

    pub(super) fn includes(&self, id: &str) -> bool {
        self.ids.contains(id)
    }
}

impl Drop for Subscription {
    fn drop(&mut self) {
        self.set(HashSet::new());
    }
}

struct Poll {
    key: String,
    provider: &'static str,
    public: bool,
    integration: String,
    target: Target,
    widget: &'static providers::Widget,
    options: Values,
}

fn due(state: &AppState, id: &str, now: Instant) -> Option<Poll> {
    state
        .db
        .dashboard(|conn| -> Result<_, ApiError> {
            let Some((integration, widget, options)) = conn
                .query_row(
                    "SELECT integration_id,widget,options FROM provider_widgets WHERE id=?1",
                    [id],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?,
                        ))
                    },
                )
                .optional()?
            else {
                return Ok(None);
            };
            let Ok((provider, target)) = integrations::target(state, conn, &integration) else {
                return Ok(None);
            };
            if provider.public_internet && !target.internet_enabled {
                state.provider_viewers.remember(id, Scheduled::InternetOff);
                return Ok(None);
            }
            let Some(widget) = provider.widgets.iter().find(|w| w.id == widget) else {
                return Ok(None);
            };
            let Ok(mut options) = serde_json::from_slice::<Values>(options.as_bytes()) else {
                return Ok(None);
            };
            let key = cache_key(provider.id, &integration, widget.id, &options);
            // A user-URL provider (feed, HTTP check) aimed at a public host
            // gets the public floor once a fetch has resolved it publicly.
            let public =
                provider.public_internet || state.widgets.lock().unwrap().attempt_public(&key);
            let refresh = widget.refresh(&options, public);
            state.provider_viewers.remember(
                id,
                Scheduled::Fetch {
                    key: key.clone(),
                    refresh,
                },
            );
            if state
                .widgets
                .lock()
                .unwrap()
                .deadline(&key, refresh)
                .is_some_and(|at| now < at)
            {
                return Ok(None);
            }
            options.remove("refresh");
            Ok(Some(Poll {
                key,
                provider: provider.id,
                public: provider.public_internet,
                integration,
                target,
                widget,
                options,
            }))
        })
        .ok()
        .flatten()
}

fn matching_placements(conn: &Connection, poll: &Poll) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT id,options FROM provider_widgets pw WHERE integration_id=?1 AND widget=?2
             AND EXISTS (SELECT 1 FROM board_items item
                 WHERE item.board_id=pw.board_id AND item.kind='widget'
                 AND json_extract(item.config,'$.widget_id')=pw.id)",
    )?;
    let rows = stmt.query_map((&poll.integration, poll.widget.id), |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut ids = Vec::new();
    for row in rows {
        let (id, options) = row?;
        if serde_json::from_slice(options.as_bytes()).is_ok_and(|options| {
            cache_key(poll.provider, &poll.integration, poll.widget.id, &options) == poll.key
        }) {
            ids.push(id);
        }
    }
    Ok(ids)
}

async fn unviewed(state: &AppState, poll: &Poll, mut changed: watch::Receiver<()>) {
    loop {
        let placements = state
            .db
            .dashboard(|conn| matching_placements(conn, poll))
            .unwrap_or_default();
        let viewed = {
            let active = state.provider_viewers.ids.lock().unwrap();
            placements.iter().any(|id| active.contains_key(id))
        };
        if !viewed {
            return;
        }
        if changed.changed().await.is_err() {
            return;
        }
    }
}

/// Runs from the existing live tick. A dropped last subscription cancels the
/// request, and idle boards never enter the scheduler.
pub(crate) fn poll(
    state: &Arc<AppState>,
    config: &Arc<crate::config::Config>,
    running: &Arc<Mutex<HashSet<String>>>,
    now: Instant,
) {
    let (current, revision) = state.config.provider_http();
    if !Arc::ptr_eq(config, &current) {
        return;
    }
    let visible = state.provider_viewers.changed.subscribe();
    for id in state.provider_viewers.active() {
        if state.provider_viewers.waiting(state, &id, now) {
            continue;
        }
        let Ok(permit) = state.provider_requests.clone().try_acquire_owned() else {
            break;
        };
        let Some(poll) = due(state, &id, now) else {
            continue;
        };
        let mut running_ids = running.lock().unwrap();
        if running_ids.contains(&poll.key) {
            continue;
        }
        let attempt = state.db.dashboard(|conn| -> rusqlite::Result<_> {
            if poll.target.revision.check().is_err() || matching_placements(conn, &poll)?.is_empty()
            {
                return Ok(None);
            }
            let mut cache = state.widgets.lock().unwrap();
            Ok(Arc::ptr_eq(config, &state.config.current())
                .then(|| cache.begin_provider(&poll.key, now, poll.public)))
        });
        let Ok(Some(attempt)) = attempt else {
            continue;
        };
        running_ids.insert(poll.key.clone());
        let (state, config, running) = (state.clone(), config.clone(), running.clone());
        let revision = revision.clone();
        let visible = visible.clone();
        tokio::spawn(async move {
            let start = Instant::now();
            let reached_public = std::sync::atomic::AtomicBool::new(false);
            let result = tokio::select! {
                biased;
                _ = unviewed(&state, &poll, visible) => None,
                result = async {
                    let conn = providers::Conn::new(&poll.target, &config.http, &state.provider_connections, permit)?
                        .with_http_revision(revision);
                    let result = providers::fetch(&conn, poll.widget, &poll.options).await;
                    if conn.reached_public() {
                        reached_public.store(true, std::sync::atomic::Ordering::Relaxed);
                    }
                    result
                } => Some(result),
            };
            if reached_public.into_inner() {
                state.widgets.lock().unwrap().mark_public(&poll.key);
            }
            let cancelled = result.is_none();
            if let Some(result) = result.filter(|_| poll.target.revision.check().is_ok()) {
                let mut output = WidgetOutput {
                    fetched_at: crate::util::unix_now(),
                    duration_ms: start.elapsed().as_millis() as u64,
                    ..Default::default()
                };
                match result {
                    Ok(mut body) => {
                        // The feed's image URLs go to the media proxy's map,
                        // not into the cached body.
                        if let crate::widgets::StructuredBody::Feed(feed) = &mut body {
                            state.feed_media.record(&poll.integration, feed);
                        }
                        output.structured = Some(Arc::new(body));
                    }
                    Err(error) => output.error = Some(error.class.message().into()),
                }
                let _ = state.db.dashboard(|conn| -> rusqlite::Result<()> {
                    if poll.target.revision.check().is_err() {
                        return Ok(());
                    }
                    let ids = matching_placements(conn, &poll)?;
                    let active = state.provider_viewers.ids.lock().unwrap();
                    let mut viewed = ids
                        .into_iter()
                        .filter(|id| active.contains_key(id))
                        .peekable();
                    if viewed.peek().is_some()
                        && state.record_widget(&config, &poll.key, attempt, Instant::now(), output)
                    {
                        for id in viewed {
                            state.changed(&format!("w-{id}"));
                        }
                    }
                    Ok(())
                });
            }
            running.lock().unwrap().remove(&poll.key);
            if cancelled {
                state.wake.notify_one();
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn link_options_validate_and_round_trip_without_rewriting_saved_lines() {
        let widget = &providers::get("bookmarks").unwrap().widgets[0];
        let mut options = Values::from_iter([(
            "links".into(),
            serde_json::json!([
                " Router | https://router.example.test/@user?q=1#top | Router_Icon ",
                "Docs|docs.example.test:8080|",
            ]),
        )]);
        let before = options_to_json(&options);
        validate_options(widget, &mut options).unwrap();
        assert_eq!(options_to_json(&options), before);
        let decoded: Values = serde_json::from_str(&before).unwrap();
        assert_eq!(decoded, options);
        options.insert(
            "links".into(),
            serde_json::json!(["Docs | https://example.test", "Bad | javascript:alert(1)"]),
        );
        let error = validate_options(widget, &mut options).unwrap_err();
        assert_eq!(error.field.as_deref(), Some("links.1.url"));
    }

    #[test]
    fn each_tick_starts_one_placement_later() {
        let viewers = Viewers::default();
        viewers
            .ids
            .lock()
            .unwrap()
            .extend(["c", "a", "b"].map(|id| (id.to_string(), 1)));
        let firsts: Vec<_> = (0..4).map(|_| viewers.active()[0].clone()).collect();
        assert_eq!(firsts, ["a", "b", "c", "a"]);
        assert_eq!(viewers.active(), ["b", "c", "a"]);
    }

    #[test]
    fn a_placement_that_is_not_due_skips_the_database() {
        let state = crate::testutil::state_with(vec![], "");
        let viewers = &state.provider_viewers;
        let now = Instant::now();
        let key = "provider-fetch:fixture:key";
        let refresh = Duration::from_secs(60);
        assert!(
            !viewers.waiting(&state, "provider:one", now),
            "unknown: check it"
        );
        viewers.remember(
            "provider:one",
            Scheduled::Fetch {
                key: key.into(),
                refresh,
            },
        );
        assert!(
            !viewers.waiting(&state, "provider:one", now),
            "never fetched"
        );
        state
            .widgets
            .lock()
            .unwrap()
            .begin_provider(key, now, false);
        assert!(viewers.waiting(&state, "provider:one", now));
        assert!(!viewers.waiting(&state, "provider:one", now + refresh));
        viewers.remember("provider:two", Scheduled::InternetOff);
        assert!(viewers.waiting(&state, "provider:two", now));
        // Placement, integration or policy changes force a fresh check.
        viewers.reschedule();
        assert!(!viewers.waiting(&state, "provider:one", now));
        assert!(!viewers.waiting(&state, "provider:two", now));
        // Placements nobody views any more are forgotten.
        viewers.remember("provider:gone", Scheduled::InternetOff);
        viewers.active();
        assert!(viewers.schedule.lock().unwrap().is_empty());
    }
}
