// One board tile (the sketch's `tileHTML`): a quiet title, an expand control
// for tiles with something to read, and the body. Container, link and
// integration tiles draw their own bodies; widgets draw the structured read
// model, Hobnail's own views or a feed. `expanded` draws the body alone, with
// room, inside the expanded view (BoardFocus in index.tsx).
import { memo, lazy, Suspense, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowUpRightIcon, InfoIcon, Maximize2Icon, PanelRightIcon, PlugIcon, RotateCwIcon } from "lucide-react";
import { api } from "../../api/session.ts";
import { useRoute } from "../../app/router.ts";
import { useFeedAccent } from "../../ui/accent.ts";
import { Button } from "../../ui/Button.tsx";
import { FeedAvatar } from "../../ui/FeedAvatar.tsx";
import { LoadBoundary } from "../../ui/LoadBoundary.tsx";
import { widgetFailed } from "../../ui/widget-state.ts";
import { widgetLink } from "../../ui/widgetLink.ts";
import type { BoardItem } from "../../api/gen/BoardItem.ts";
import type { ContainerRow } from "../../api/gen/ContainerRow.ts";
import type { IntegrationView } from "../../api/gen/IntegrationView.ts";
import type { ResolvedItem } from "../../api/gen/ResolvedItem.ts";
import { containerHref } from "../../app/router.ts";
import { ACCENTS } from "./look.ts";
import { brandColor, useBrand } from "../../ui/brand.ts";
import { bytes, duration, imageLabel, pct, rowLink, viewerHost } from "../../format/index.ts";
import { stats, useBootstrap, useContainerRow, useLiveStatus, useNow, useStat, useStrips } from "../../live/index.ts";
import { RelativeTime } from "../../ui/RelativeTime.tsx";
import { ServiceIcon } from "../../ui/ServiceIcon.tsx";
import { HealthStrip } from "../../ui/Sparkline.tsx";
import { Trend } from "../../ui/trend.ts";
import { StatusPill, type StatusTone } from "../../ui/StatusPill.tsx";
import { WidgetContent, widgetStatus } from "../../ui/WidgetContent.tsx";
import { HobnailWidget } from "../../boards/HobnailWidget.tsx";
import { expands, viewMeta } from "../../boards/hobnail.ts";
import { openPeek } from "../../boards/peek.ts";

const FeedView = lazy(() => import("../../ui/FeedWidget.tsx"));

const containerTone = (dot: string): StatusTone => dot === "ok" ? "ok" : dot === "warn" ? "warn" : dot === "bad" ? "bad" : "off";
const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
/** Widgets drawn from their own options or a forecast: no service icon in the head (the sketch's quiet title). */
const LOCAL_ICONS = new Set(["bookmark", "clock", "markdown", "open-meteo", "hobnail"]);

function hostOf(url: string | null | undefined): string {
  if (!url) return "";
  try { const u = new URL(url, window.location.href); return u.port ? `${u.hostname}:${u.port}` : u.hostname; } catch { return url; }
}

function integrationStatus(integration?: IntegrationView | null): { tone: StatusTone; label: string } {
  if (!integration) return { tone: "off", label: "Unknown" };
  if (!integration.enabled) return { tone: "off", label: "Disabled" };
  const check = integration.check;
  if (!check) return { tone: "off", label: "Not tested" };
  if (check.verdict.ok) return { tone: "ok", label: "Connected" };
  return check.last_good_at !== null ? { tone: "warn", label: "Failing" } : { tone: "bad", label: "Unreachable" };
}

/** CPU, memory and uptime as stat cells, the last 24 hours as a strip, and Details (the peek). */
function ContainerStats({ row, metrics }: { row: ContainerRow; metrics: boolean }) {
  const stat = useStat(row.name);
  const now = useNow();
  const strips = useStrips();
  const cpu = stat.cpu_pct ?? row.cpu_pct;
  const mem = stat.mem_bytes ?? row.mem_bytes;
  const up = row.started_at && row.state === "running" ? Math.max(0, now - row.started_at) : null;
  const strip = strips?.containers[row.name];
  const running = row.state === "running";
  return <div className="tile-stats">
    {metrics && (running ? <dl className="statg">
      <div><dd className="num">{pct(cpu)}<Trend className="tile-trend" values={stats.trail(row.name).cpu} label="" color="--ch-cpu" /></dd><dt>CPU</dt></div>
      <div><dd className="num">{mem === null ? "—" : bytes(mem)}</dd><dt>Memory</dt></div>
      <div><dd className="num">{up === null ? "—" : duration(up)}</dd><dt>Up</dt></div>
    </dl> : <p className="tile-note">{row.exit_code ? `Exited with code ${row.exit_code}` : "Not running"}</p>)}
    {metrics && strip && strips && <HealthStrip className="tile-strip" codes={strip} step={strips.step} label={`${row.title}, last 24 hours`} />}
    <div className="tile-foot">{metrics && strip && <span>Last 24 hours</span>}
      <Button size="sm" className="tile-peek" data-testid="tile-peek" aria-label={`${row.title}: details`} onClick={() => openPeek(row.name)}>Details</Button></div>
  </div>;
}

const STREAM: Record<string, { tone: StatusTone; label: string; title: string }> = {
  connecting: { tone: "off", label: "Connecting", title: "Opening the live connection" },
  reconnecting: { tone: "warn", label: "Reconnecting", title: "The live connection dropped; showing the last data" },
  stopped: { tone: "off", label: "Paused", title: "Live updates are paused; showing the last data" },
};

/** Nothing while all is well: a healthy tile needs no badge. A badge appears
 * only for a problem, or when the live connection is not delivering. */
function LivePill({ tone, label, title }: { tone: StatusTone; label: string; title?: string }) {
  const stream = STREAM[useLiveStatus()];
  if (label === "Live") return stream ? <StatusPill tone={stream.tone} title={stream.title}>{stream.label}</StatusPill> : null;
  return <StatusPill tone={tone} title={title}>{label}</StatusPill>;
}

/** A feed tile's "refresh now": the placement becomes due at once and the
 * new result arrives on the stream. Spins until `fetched_at` moves (10 s at
 * most); a refusal (fetched moments ago) just stops it. */
function useRefresh(placement: string | undefined, fetched: number | null | undefined) {
  const { route } = useRoute();
  const board = route.name === "board" ? route.id : "";
  const [error, setError] = useState("");
  const [pending, setPending] = useState<number | null>(null);
  const busy = pending !== null && (fetched ?? 0) === pending;
  const refresh = async () => {
    if (!board || !placement || busy) return;
    const at = fetched ?? 0;
    setPending(at); setError("");
    const result = await api.post("/api/v1/providers/refresh", { board, placement });
    if (result.kind !== "ok") { setPending(null); setError(result.message); }
    else window.setTimeout(() => setPending((was) => was === at ? null : was), 10_000);
  };
  return { refresh, busy, error, can: !!board && !!placement };
}

export interface TileProps {
  item: BoardItem;
  resolved?: ResolvedItem;
  /** In the editor: the tile is a picture of itself, its links and controls
   * out of the tab order and the accessibility tree. */
  inert?: boolean;
  /** Drawn inside the expanded view: the body alone, with room. */
  expanded?: boolean;
  /** Open the expanded view from this tile (the read page). */
  onExpand?: (title: string) => void;
}

/**
 * One tile, contained: a tile that throws while drawing (a provider's
 * unexpected shape, say) shows a quiet note in its own cell and the board
 * stays. It is drawn again from Retry, when its widget has new data, and
 * when the live stream comes back.
 */
export const Tile = memo(function Tile(props: TileProps) {
  const [tries, setTries] = useState(0);
  const failed = <article className="board-tile" data-testid="board-tile" data-failed="" inert={props.inert}>
    <div className="wstate tile-failed" role="status">
      <p>This tile could not be drawn.</p>
      <Button size="sm" icon={<RotateCwIcon aria-hidden="true" />} onClick={() => setTries((n) => n + 1)}>Retry</Button>
    </div>
  </article>;
  return <LoadBoundary key={tries} fallback={null} failed={failed} resetKey={props.resolved?.widget?.fetched_at}><TileView {...props} /></LoadBoundary>;
});

function TileView({ item, resolved, inert, expanded = false, onExpand }: TileProps) {
  const b = useBootstrap();
  const p = item.payload;
  const look = item.look;
  const matched = resolved?.container;
  const liveRow = useContainerRow(matched?.name ?? null);
  const container = liveRow === undefined ? matched : liveRow;
  const targetMissing = resolved?.missing || (p.kind === "container" && !!matched && liveRow !== undefined && !container);
  const integration = resolved?.integration;
  const widget = resolved?.widget;
  // Hobnail's own views: drawn from the live stores, with a page behind the title.
  const native = p.kind === "widget" && widget?.structured?.kind === "hobnail" ? widget.structured : null;
  const meta = native ? viewMeta(native.view, native.options) : null;
  // A detail body names what it shows; a title the user set still wins.
  const detail = p.kind === "widget" && widget?.structured?.kind === "detail" ? widget.structured : null;
  const aside = detail?.aside ? <span className="tile-aside num">{detail.aside}</span> : null;
  const title = p.kind === "link" ? p.title : p.kind === "container" ? p.title ?? container?.title ?? (p.target.by === "name" ? p.target.name : `${p.target.project}/${p.target.service}`) : p.kind === "widget" ? p.title ?? (detail?.title || widget?.title) ?? p.widget_id : p.title ?? integration?.display_name ?? integration?.name ?? "Integration";
  const icon = look?.icon ?? (p.kind === "link" ? p.icon : p.kind === "container" ? p.icon ?? container?.icon : p.kind === "widget" ? widget?.icon : integration?.admin?.icon);
  // A feed is drawn from its own response: its icon, accent, site and entries.
  const feedBody = p.kind === "widget" && widget?.structured?.kind === "feed" ? widget.structured : null;
  const feed = p.kind === "widget" && !native && (widget?.provider === "feed" || !!feedBody);
  const feedAccent = useFeedAccent(feed ? feedBody?.icon : null, feed ? title : "");
  const { refresh, busy, can, error: refreshError } = useRefresh(!native ? widget?.id : undefined, widget?.fetched_at);
  const failed = !!widget && widgetFailed(widget.status);
  const site = feed ? widgetLink(feedBody?.site_link ?? null) : null;
  // `r` refreshes a feed while focus is in its tile.
  const tile = useRef<HTMLElement>(null);
  const latest = useRef(refresh);
  useEffect(() => { latest.current = refresh; });
  useEffect(() => {
    const el = tile.current;
    if (!feed || !can || !el) return;
    const key = (e: KeyboardEvent) => {
      if ((e.key === "r" || e.key === "R") && !e.altKey && !e.ctrlKey && !e.metaKey && !(e.target as HTMLElement).closest("input,textarea,select")) { e.preventDefault(); void latest.current(); }
    };
    el.addEventListener("keydown", key);
    return () => el.removeEventListener("keydown", key);
  }, [feed, can]);
  const service = container ? rowLink(container, viewerHost(window.location.hostname)) : null;
  const href = look?.link ?? (p.kind === "link" ? p.url : p.kind === "container" ? p.link ?? service ?? (container ? containerHref(container.name) : null) : p.kind === "widget" ? widget?.link ?? meta?.href ?? site : (integration?.admin?.base_url ?? integration?.origin));
  // A tile's look: the weather's sky, a note's paper, a link list's dock.
  const shape = widget?.structured?.kind;
  const local = !native && !!widget && widget.status === "ready" && widget.fetched_at === null;
  const tileLook = shape === "weather" ? "sky" : shape === "rich_text" && local ? "paper" : shape === "item_list" && widget?.icon === "bookmark" ? "dock" : undefined;

  let pill: ReactNode = null;
  let body: ReactNode = null;
  let lead: ReactNode = null;
  if (targetMissing) {
    pill = <StatusPill tone="warn">Missing</StatusPill>;
    body = <div className="wstate"><p>This target is no longer available. Edit the board to remove or replace it.</p></div>;
  } else if (p.kind === "container") {
    const status = container ? <StatusPill tone={containerTone(container.dot)}>{capitalize(container.label)}</StatusPill> : <StatusPill tone="off">Unknown</StatusPill>;
    const shown = !look?.hide_status;
    lead = <div className="ent">
      <ServiceIcon className="board-avatar" tint name={icon} title={title} enabled={b?.remote_icons ?? false} />
      <span className="ent-id">{container ? imageLabel(container.image) : "Container"}</span>
      {shown && status}
    </div>;
    body = container ? <ContainerStats row={container} metrics={!look?.hide_metrics} /> : <p className="tile-note">Status unavailable</p>;
  } else if (p.kind === "link") {
    // A saved link is never health evidence: no status, only where it goes.
    body = null;
  } else if (p.kind === "integration") {
    const status = integrationStatus(integration);
    const check = integration?.check;
    lead = <div className="ent">
      <ServiceIcon className="board-avatar" tint name={icon} title={title} enabled={b?.remote_icons ?? false} />
      <span className="ent-id">{hostOf(integration?.admin?.base_url ?? integration?.origin)}</span>
      {!look?.hide_status && <StatusPill tone={status.tone} title={check?.verdict.message}>{status.label}</StatusPill>}
    </div>;
    body = look?.hide_metrics ? null : <div className="tile-stats" data-testid="integration-verdict">
      {check && !check.verdict.ok && <p className="tile-note" role="status">{check.verdict.message}</p>}
      {check && check.last_good_at !== null ? <p className="tile-foot"><PlugIcon aria-hidden="true" />Last success <RelativeTime at={check.last_good_at} /> · {check.last_good_latency_ms} ms</p>
        : <p className="tile-foot"><InfoIcon aria-hidden="true" />{integration?.enabled === false ? "Disabled" : "No connection test recorded"}</p>}
    </div>;
  } else if (widget) {
    const status = widgetStatus(widget.status);
    // A forecast read every 15 minutes is never "live": it says so only when something is wrong.
    const calm = shape === "weather" && (widget.status === "ok" || widget.status === "ready");
    pill = local || calm ? null : <LivePill tone={status.tone} label={status.label} title={widget.error ?? undefined} />;
    body = native ? <HobnailWidget view={native.view} options={native.options} expanded={expanded} />
      : feed ? <div className="widget-content" data-bleed=""><Suspense fallback={<div className="sk-rows"><span className="sk" /><span className="sk" /><span className="sk" /></div>}>
        <FeedView body={feedBody} status={widget.status} error={widget.error} lastGood={widget.last_good_at} name={title} onRetry={can ? () => void refresh() : undefined} busy={busy} />
      </Suspense></div>
      : <WidgetContent widget={widget} remoteIcons={b?.remote_icons} />;
  } else {
    pill = <StatusPill tone="off">Waiting</StatusPill>;
    body = <div className="wstate"><span className="skel" aria-hidden="true"><i /><i /><i /></span><p>Waiting for the widget's first answer…</p></div>;
  }
  if (failed && widget) body = <>{body}<WidgetRecovery retry={!feed} placement={widget.id} onRetry={() => void refresh()} busy={busy} error={refreshError} /></>;
  if (look?.hide_status && !targetMissing && !failed) pill = null;

  // An explicit accent wins; otherwise the service's brand colour.
  const brand = brandColor(useBrand(icon)?.color);
  const accent = look?.accent ? { "--tile-accent": ACCENTS[look.accent].color, ...(feed ? { "--feed-accent": feedAccent } : {}) } as CSSProperties
    : feed ? { "--tile-accent": feedAccent, "--feed-accent": feedAccent } as CSSProperties
    : brand ? { "--tile-accent": brand } as CSSProperties : undefined;
  const kind = p.kind;
  const attrs = { "data-kind": kind, "data-error": failed || undefined, "data-feed": feed ? "" : undefined, "data-missing": targetMissing || undefined, "data-look": tileLook, style: accent };
  if (expanded) return <div className="board-tile" data-expanded="" {...attrs}>{aside}{lead}{body}</div>;

  const updated = widget?.fetched_at ? `Updated ${new Date(widget.fetched_at * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "Not fetched yet";
  const external = href === site;
  const name = href ? <a className="tile-link" href={href} {...(external && href ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{title}</a> : title;
  // Something to read with more room: widgets and containers with a body.
  const canExpand = !!onExpand && !inert && !targetMissing && (p.kind === "widget" || p.kind === "container") && body !== null && (!native || expands(native.view));
  const glyph = p.kind === "widget" && !native && (feed ? !look?.icon : !LOCAL_ICONS.has(widget?.icon ?? "") || !!look?.icon);
  if (p.kind === "link") {
    return <article className="board-tile" data-testid="board-tile" {...attrs} data-linked="" data-accent={look?.accent ? look.accent : undefined} inert={inert} ref={tile}>
      <div className="bigl">
        <ServiceIcon className="board-avatar bigl-icon" tint name={icon} title={title} enabled={b?.remote_icons ?? false} />
        <h3>{name}</h3>
        <span className="bigl-host">{hostOf(p.url)}</span>
        <ArrowUpRightIcon className="bigl-go" aria-hidden="true" />
      </div>
    </article>;
  }
  return <article className="board-tile" data-testid="board-tile" {...attrs} data-linked={href ? "" : undefined} data-accent={look?.accent ? look.accent : undefined} inert={inert} ref={tile}>
    <header className="board-tile-head">
      {glyph && (feed ? <FeedAvatar className="board-avatar tile-glyph" icon={feedBody?.icon} name={title} />
        : <ServiceIcon className="board-avatar tile-glyph" tint name={icon} title={title} enabled={b?.remote_icons ?? false} />)}
      <h3 title={meta?.caption ?? (detail ? title : undefined)}>{name}</h3>
      {aside}
      {pill}
      {feed && can && <Button variant="ghost" size="icon" className="tile-refresh" data-busy={busy ? "" : undefined} aria-label={busy ? "Refreshing the feed" : `Refresh the feed (r). ${updated}`} title={`${updated} · Refresh (r)`} onClick={() => void refresh()}><RotateCwIcon aria-hidden="true" /></Button>}
      {p.kind === "container" && container && !targetMissing && <Button variant="ghost" size="icon" className="tile-expand tile-peek-head" data-testid="tile-peek-head" aria-label={`${title}: details`} title="Details" aria-haspopup="dialog" onClick={() => openPeek(container.name)}><PanelRightIcon aria-hidden="true" /></Button>}
      {canExpand && <Button variant="ghost" size="icon" className="tile-expand" data-testid="tile-expand" aria-label={`Expand ${title}`} title="Expand" aria-haspopup="dialog" onClick={() => onExpand(title)}><Maximize2Icon aria-hidden="true" /></Button>}
    </header>
    {lead}
    {body}
  </article>;
}

function WidgetRecovery({ placement, onRetry, busy, error, retry }: { retry: boolean; placement: string; onRetry: () => void; busy: boolean; error: string }) {
  const { route } = useRoute();
  const boot = useBootstrap();
  const board = route.name === "board" ? route.id : "";
  const admin = boot?.role === "owner" || boot?.role === "admin";
  const [connection, setConnection] = useState("");
  useEffect(() => {
    if (!admin || !board || !placement.startsWith("provider:")) return;
    const controller = new AbortController();
    void api.get<{ integration: string; provider: string }>(`/api/v1/providers/placement?board=${encodeURIComponent(board)}&placement=${encodeURIComponent(placement)}`, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted && result.kind === "ok") setConnection(result.data.integration);
    });
    return () => controller.abort();
  }, [admin, board, placement]);
  return <div className="widget-recovery" data-testid="widget-recovery">
    <div className="page-actions">{retry && <Button size="sm" busy={busy} onClick={onRetry}>Retry</Button>}
      {admin && <a href={placement.startsWith("provider:") ? `/app/settings/integrations${connection ? `#connection-${encodeURIComponent(connection)}` : ""}` : `/app/settings/integrations?edit=${encodeURIComponent(placement)}`}>{placement.startsWith("provider:") ? "Connection" : "Widget settings"}</a>}
    </div>
    {error && <p role="status">{error}</p>}
  </div>;
}
