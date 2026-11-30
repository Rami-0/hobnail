import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowUpRightIcon, BoxIcon, ClockIcon, CpuIcon, InfoIcon, MemoryStickIcon, PlugIcon, RotateCwIcon } from "lucide-react";
import { api } from "../../api/session.ts";
import { useRoute } from "../../app/router.ts";
import { useFeedAccent } from "../../ui/accent.ts";
import { Button } from "../../ui/Button.tsx";
import { FeedAvatar } from "../../ui/FeedAvatar.tsx";
import { widgetLink } from "../../ui/widgetLink.ts";
import type { BoardItem } from "../../api/gen/BoardItem.ts";
import type { ContainerRow } from "../../api/gen/ContainerRow.ts";
import type { IntegrationView } from "../../api/gen/IntegrationView.ts";
import type { ResolvedItem } from "../../api/gen/ResolvedItem.ts";
import { containerHref } from "../../app/router.ts";
import { ACCENTS } from "./look.ts";
import { brandColor, useBrand } from "../../ui/brand.ts";
import { bytes, duration, imageLabel, pct, rowLink, viewerHost } from "../../format/index.ts";
import { stats, useBootstrap, useContainers, useLiveStatus, useNow, useStat, useStrips } from "../../live/index.ts";
import { RelativeTime } from "../../ui/RelativeTime.tsx";
import { ServiceIcon } from "../../ui/ServiceIcon.tsx";
import { HealthStrip } from "../../ui/Sparkline.tsx";
import { Trend } from "../../ui/trend.ts";
import { StatusPill, type StatusTone } from "../../ui/StatusPill.tsx";
import { WidgetContent, widgetStatus } from "../../ui/WidgetContent.tsx";
import { HobnailWidget, VIEW_GLYPH } from "../../boards/HobnailWidget.tsx";
import { viewMeta } from "../../boards/hobnail.ts";

const FeedView = lazy(() => import("../../ui/FeedWidget.tsx"));

const containerTone = (dot: string): StatusTone => dot === "ok" ? "ok" : dot === "warn" ? "warn" : dot === "bad" ? "bad" : "off";
const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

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

/** CPU and memory now, the uptime and the last 24 hours, from the live stores. */
function ContainerStats({ row }: { row: ContainerRow }) {
  const stat = useStat(row.name);
  const now = useNow();
  const strips = useStrips();
  const cpu = stat.cpu_pct ?? row.cpu_pct;
  const mem = stat.mem_bytes ?? row.mem_bytes;
  const up = row.started_at && row.state === "running" ? Math.max(0, now - row.started_at) : null;
  const strip = strips?.containers[row.name];
  const running = row.state === "running";
  return <div className="tile-stats">
    {running ? <dl className="tile-metrics">
      <div><dt><CpuIcon aria-hidden="true" />CPU</dt><dd>{pct(cpu)}<Trend className="tile-trend" values={stats.trail(row.name).cpu} label="" color="--ch-cpu" /></dd></div>
      <div><dt><MemoryStickIcon aria-hidden="true" />Memory</dt><dd>{mem === null ? "—" : bytes(mem)}</dd></div>
      <div><dt><ClockIcon aria-hidden="true" />Up</dt><dd>{up === null ? "—" : duration(up)}</dd></div>
    </dl> : <p className="tile-note">{row.exit_code ? `Exited with code ${row.exit_code}` : "Not running"}</p>}
    {strip && strips && <HealthStrip className="tile-strip" codes={strip} step={strips.step} label={`${row.title}, last 24 hours`} />}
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

/** `inert` while editing: the tile is a picture of itself, its links and
 * controls out of the tab order and the accessibility tree. */
/** A feed tile's "refresh now": the placement becomes due at once and the
 * new result arrives on the stream. Spins until `fetched_at` moves (10 s at
 * most); a refusal (fetched moments ago) just stops it. */
function useRefresh(placement: string | undefined, fetched: number | null | undefined) {
  const { route } = useRoute();
  const board = route.name === "board" ? route.id : "";
  const [pending, setPending] = useState<number | null>(null);
  const busy = pending !== null && (fetched ?? 0) === pending;
  const refresh = async () => {
    if (!board || !placement || busy) return;
    const at = fetched ?? 0;
    setPending(at);
    const result = await api.post("/api/v1/providers/refresh", { board, placement });
    if (result.kind !== "ok") setPending(null);
    else window.setTimeout(() => setPending((was) => was === at ? null : was), 10_000);
  };
  return { refresh, busy, can: !!board && !!placement };
}

export function Tile({ item, resolved, inert }: { item: BoardItem; resolved?: ResolvedItem; inert?: boolean }) {
  const b = useBootstrap();
  const live = useContainers();
  const p = item.payload;
  const look = item.look;
  const matched = resolved?.container;
  const container = matched ? live.data ? live.data.groups.flatMap((g) => g.containers).find((c) => c.name === matched.name) ?? null : matched : null;
  const targetMissing = resolved?.missing || (p.kind === "container" && !!matched && !!live.data && !container);
  const integration = resolved?.integration;
  const widget = resolved?.widget;
  // Hobnail's own views: a caption, a glyph and a page with the full data.
  const native = p.kind === "widget" && widget?.structured?.kind === "hobnail" ? widget.structured : null;
  const meta = native ? viewMeta(native.view, native.options) : null;
  const title = p.kind === "link" ? p.title : p.kind === "container" ? p.title ?? container?.title ?? (p.target.by === "name" ? p.target.name : `${p.target.project}/${p.target.service}`) : p.kind === "widget" ? p.title ?? widget?.title ?? p.widget_id : p.title ?? integration?.display_name ?? integration?.name ?? "Integration";
  const icon = look?.icon ?? (p.kind === "link" ? p.icon : p.kind === "container" ? p.icon ?? container?.icon : p.kind === "widget" ? widget?.icon : integration?.admin?.icon);
  // A feed is drawn from its own response: its icon, accent, site and entries.
  const feedBody = p.kind === "widget" && widget?.structured?.kind === "feed" ? widget.structured : null;
  const feed = p.kind === "widget" && !native && (widget?.provider === "feed" || !!feedBody);
  const feedAccent = useFeedAccent(feed ? feedBody?.icon : null, feed ? title : "");
  const { refresh, busy, can } = useRefresh(feed ? widget?.id : undefined, widget?.fetched_at);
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
  const details = p.kind === "container" && container && href !== containerHref(container.name) ? containerHref(container.name) : null;

  let subtitle: ReactNode = null;
  let pill: ReactNode = null;
  let body: ReactNode = null;
  if (targetMissing) {
    pill = <StatusPill tone="bad">Missing</StatusPill>;
    body = <p className="tile-note">This target is no longer available. Edit the board to remove or replace it.</p>;
  } else if (p.kind === "container") {
    subtitle = container ? imageLabel(container.image) : "Container";
    pill = container ? <StatusPill tone={containerTone(container.dot)}>{capitalize(container.label)}</StatusPill> : <StatusPill tone="off">Unknown</StatusPill>;
    body = container ? <ContainerStats row={container} /> : <p className="tile-note">Status unavailable</p>;
  } else if (p.kind === "link") {
    // A saved link is never health evidence: no status, only where it goes.
    subtitle = hostOf(p.url);
    pill = <span className="tile-kind"><ArrowUpRightIcon aria-hidden="true" /><span className="sr">Link</span></span>;
  } else if (p.kind === "integration") {
    subtitle = hostOf(integration?.admin?.base_url ?? integration?.origin);
    const status = integrationStatus(integration);
    pill = <StatusPill tone={status.tone} title={integration?.check?.verdict.message}>{status.label}</StatusPill>;
    const check = integration?.check;
    body = <div className="tile-stats" data-testid="integration-verdict">
      {check && !check.verdict.ok && <p className="tile-note" role="status">{check.verdict.message}</p>}
      {check && check.last_good_at !== null ? <p className="tile-foot"><PlugIcon aria-hidden="true" />Last success <RelativeTime at={check.last_good_at} /> · {check.last_good_latency_ms} ms</p>
        : <p className="tile-foot"><InfoIcon aria-hidden="true" />{integration?.enabled === false ? "Disabled" : "No connection test recorded"}</p>}
    </div>;
  } else {
    subtitle = meta?.caption ?? (widget?.link ? hostOf(widget.link) : null);
    if (widget) {
      const status = widgetStatus(widget.status);
      // Drawn from its own options (clock, note, bookmarks): nothing is
      // fetched, so a status would say nothing.
      const local = !native && widget.status === "ready" && widget.fetched_at === null;
      // A forecast read every 15 minutes is never "live": it says so only when something is wrong.
      const calm = widget.structured?.kind === "weather" && (widget.status === "ok" || widget.status === "ready");
      pill = local || calm ? null : <LivePill tone={status.tone} label={status.label} title={widget.error ?? undefined} />;
      body = native ? <HobnailWidget view={native.view} options={native.options} />
        : feed ? <div className="widget-content" data-bleed=""><Suspense fallback={<div className="sk-rows"><span className="sk" /><span className="sk" /><span className="sk" /></div>}>
          <FeedView body={feedBody} status={widget.status} error={widget.error} lastGood={widget.last_good_at} name={title} onRetry={can ? () => void refresh() : undefined} busy={busy} />
        </Suspense></div>
        : <WidgetContent widget={widget} remoteIcons={b?.remote_icons} />;
    } else {
      pill = <StatusPill tone="off">Waiting</StatusPill>;
      body = <p className="tile-note">Waiting for widget data…</p>;
    }
  }

  if (look?.hide_status && !targetMissing && p.kind !== "link") pill = null;
  if (look?.hide_metrics && !targetMissing && (p.kind === "container" || p.kind === "integration")) body = null;
  // An explicit accent wins; otherwise the service's brand colour, softer.
  const brand = brandColor(useBrand(icon)?.color);
  const Glyph = native && !look?.icon ? VIEW_GLYPH[native.view] : undefined;
  const accent = look?.accent ? { "--tile-accent": ACCENTS[look.accent].color, ...(feed ? { "--feed-accent": feedAccent } : {}) } as CSSProperties
    : feed ? { "--tile-accent": feedAccent, "--feed-accent": feedAccent } as CSSProperties
    : brand ? { "--tile-accent": brand } as CSSProperties : undefined;
  const updated = widget?.fetched_at ? `Updated ${new Date(widget.fetched_at * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "Not fetched yet";
  return <article className="board-tile" data-testid="board-tile" data-kind={p.kind} data-feed={feed ? "" : undefined} data-missing={targetMissing || undefined} data-linked={href ? "" : undefined} data-accent={look?.accent ?? (brand || feed ? "brand" : undefined)} style={accent} inert={inert} ref={tile}>
    <header className="board-tile-head">
      {Glyph ? <span className="board-avatar tile-glyph" aria-hidden="true"><Glyph /></span>
        : feed && !look?.icon ? <FeedAvatar className="board-avatar" icon={feedBody?.icon} name={title} />
        : <ServiceIcon className="board-avatar" tint name={icon} title={title} enabled={b?.remote_icons ?? false} />}
      <div className="board-tile-id">
        <h3>{href ? <a className="tile-link" href={href} {...(href === site ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{title}</a> : title}</h3>
        {subtitle && <p className="tile-sub">{subtitle}</p>}
      </div>
      {pill}
      {feed && can && <Button variant="ghost" size="icon" className="tile-refresh" data-busy={busy ? "" : undefined} aria-label={busy ? "Refreshing the feed" : `Refresh the feed (r). ${updated}`} title={`${updated} · Refresh (r)`} onClick={() => void refresh()}><RotateCwIcon aria-hidden="true" /></Button>}
    </header>
    {body}
    {details && <a className="tile-details" href={details} aria-label={`${title}: container details`} title="Container details"><BoxIcon aria-hidden="true" /></a>}
  </article>;
}
