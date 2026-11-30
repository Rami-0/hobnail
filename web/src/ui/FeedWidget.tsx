// The feed tile's body (StructuredBody "feed"), a lazy chunk. Its layout
// follows the size the tile gives it (ui/feedTier.ts): the latest headline,
// compact rows, rows with thumbnails, a lead story over its image, or two
// columns and cards on a wide tile. Rows are real links; only whole rows
// show, the rest behind "+N more". Images come through the media proxy by
// id; one that fails becomes the feed's letter. Which entries were opened
// is kept in this browser only (ui/feedRead.ts).
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { ArrowUpRightIcon, ChevronDownIcon, InboxIcon, RotateCwIcon } from "lucide-react";
import type { FeedBody } from "../api/gen/FeedBody.ts";
import type { FeedItem } from "../api/gen/FeedItem.ts";
import { useNow } from "../live/index.ts";
import { Button } from "./Button.tsx";
import { mediaSrc } from "./accent.ts";
import { key, markRead, readSet } from "./feedRead.ts";
import { age, cards, feedTier, fitted, heroIndex, host, keyMove, rowLook, showImages, type FeedTier, type RowLook } from "./feedTier.ts";
import { widgetLink } from "./widgetLink.ts";
import "./feed.css";

const FOOT = 22;

export interface FeedViewProps {
  body: FeedBody | null;
  /** The widget's status (`waiting`, `ready`, `stale`, `error`). */
  status?: string;
  error?: string | null;
  /** When the shown data was fetched, for a stale tile. */
  lastGood?: number | null;
  /** The feed's resolved name: its letter stands in for a missing image. */
  name?: string;
  onRetry?: () => void;
  busy?: boolean;
}

/** An image by media id: its space reserved, a shimmer while it loads, the
 * feed's letter when it fails. */
function Picture({ id, letter, className }: { id: string; letter: string; className: string }) {
  const [state, setState] = useState<"load" | "ok" | "bad">("load");
  return <span className={`feed-img ${className}`} data-state={state} aria-hidden="true">
    {state === "bad" ? <b>{letter}</b>
      : <img src={mediaSrc(id)} alt="" loading="lazy" decoding="async" onLoad={() => setState("ok")} onError={() => setState("bad")} />}
  </span>;
}

function When({ at, now }: { at: number | null; now: number }) {
  if (at === null) return null;
  const date = new Date(at * 1000);
  return <time dateTime={date.toISOString()} title={date.toLocaleString()}>{age(at, now)}</time>;
}

function Meta({ item, look, now }: { item: FeedItem; look: RowLook; now: number }) {
  const source = look.meta === "source" ? item.category ?? item.author : null;
  return <span className="feed-meta">
    {look.meta === "full" && item.category && <span className="feed-chip">{item.category}</span>}
    {look.meta === "full" && item.author && <span className="feed-by">{item.author}</span>}
    {source && <span className="feed-by">{source}</span>}
    <When at={item.time} now={now} />
    {look.meta !== "time" && <ArrowUpRightIcon className="feed-go" aria-hidden="true" />}
  </span>;
}

/** A focusable entry: a link when it has one, otherwise still reachable. */
function Entry({ item, className, index, active, onOpen, children }: {
  item: FeedItem; className: string; index: number; active: boolean; onOpen: () => void; children: ReactNode;
}) {
  const link = widgetLink(item.link);
  const props = { className, "data-i": index, tabIndex: active ? 0 : -1 };
  if (!link) return <div {...props}>{children}</div>;
  const open = (e: MouseEvent) => { if (e.type === "click" || e.button === 1) onOpen(); };
  return <a {...props} href={link} target="_blank" rel="noopener noreferrer" onClick={open} onAuxClick={open}>{children}</a>;
}

function Unread({ read }: { read: boolean }) {
  return read ? null : <i className="feed-dot"><span className="sr">unread, </span></i>;
}

function States({ status, error, onRetry, busy }: Pick<FeedViewProps, "status" | "error" | "onRetry" | "busy">) {
  if (status === "error" || status === "bad") {
    return <div className="feed-state" role="status">
      <p><strong>Could not read this feed.</strong> {error}</p>
      {onRetry && <Button size="sm" busy={busy} icon={<RotateCwIcon aria-hidden="true" />} onClick={onRetry}>Retry</Button>}
    </div>;
  }
  if (status === "disabled") return <div className="feed-state"><p>This integration is disabled.</p></div>;
  return <div className="feed-loading" role="status" aria-label="Loading the feed">
    {[0, 1, 2, 3].map((i) => <span key={i} className="feed-sk"><i /><i /></span>)}
  </div>;
}

export default function FeedView({ body, status, error, lastGood, name = "", onRetry, busy }: FeedViewProps) {
  const now = useNow();
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0, fit: false });
  const [shown, setShown] = useState(Infinity);
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const [active, setActive] = useState(0);
  // The list's keys and focus, as native listeners on the body (a roving tabindex).
  const handler = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    const box = root.current;
    if (!box) return;
    const onKey = (e: KeyboardEvent) => handler.current(e);
    const focus = (e: FocusEvent) => {
      const at = Number((e.target as HTMLElement).getAttribute("data-i"));
      if (Number.isFinite(at) && (e.target as HTMLElement).hasAttribute("data-i")) setActive(at);
    };
    box.addEventListener("keydown", onKey);
    box.addEventListener("focusin", focus);
    return () => { box.removeEventListener("keydown", onKey); box.removeEventListener("focusin", focus); };
  }, []);
  const items = body?.items ?? [];
  const feed = key(body?.site_link ?? body?.title ?? name);
  // Read entries, per feed (the key changes when the first body arrives).
  const [reads, setReads] = useState(() => ({ feed, set: readSet(feed) }));
  const read = reads.feed === feed ? reads.set : readSet(feed);
  const tier: FeedTier = feedTier(size.w, size.fit ? size.h : 0);
  const images = showImages(items);
  const grid = cards(tier, images, size.h);
  const hero = heroIndex(tier, images, items);
  const rows = tier === "xs" ? [] : items.map((item, i) => ({ item, i })).filter(({ i }) => i !== hero);
  const letter = Array.from(name.trim() || host(body?.site_link) || "?")[0]?.toUpperCase() ?? "?";

  // The body's size picks the tier; the rows' measured bottoms pick how
  // many show whole (only where the tile has a fixed height: `--fit: 1`).
  const measure = useCallback(() => {
    const box = root.current, ul = list.current;
    if (!box) return;
    const fit = getComputedStyle(box).getPropertyValue("--fit").trim() === "1";
    setSize((was) => was.w === box.clientWidth && was.h === box.clientHeight && was.fit === fit ? was : { w: box.clientWidth, h: box.clientHeight, fit });
    if (!ul) return;
    if (!fit) { setShown(Infinity); return; }
    const top = ul.getBoundingClientRect().top;
    const bottoms = [...ul.children].map((row) => row.getBoundingClientRect().bottom - top);
    setShown(fitted(bottoms, ul.clientHeight, FOOT));
  }, []);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(measure);
    if (root.current) observer.observe(root.current);
    return () => observer.disconnect();
  }, [measure]);
  // Every render can change the rows (a new body, a tier, an open summary).
  useLayoutEffect(measure);

  const visible = rows.slice(0, shown);
  const focusable = (hero >= 0 ? 1 : 0) + (tier === "xs" ? Math.min(1, items.length) : visible.length);
  const opened = (item: FeedItem) => () => setReads({ feed, set: markRead(feed, key(item.link ?? item.title)) });
  const isRead = (item: FeedItem) => read.has(key(item.link ?? item.title));
  const toggle = (i: number, to?: boolean) => setOpen((was) => {
    const next = new Set(was);
    if (to ?? !next.has(i)) next.add(i); else next.delete(i);
    return next;
  });
  const keys = (e: KeyboardEvent) => {
    const at = Number((e.target as HTMLElement).closest("[data-i]")?.getAttribute("data-i"));
    if (!Number.isFinite(at) || e.altKey || e.ctrlKey || e.metaKey) return;
    const move = keyMove(e.key, at, focusable);
    if (!move || ("action" in move && move.action === "refresh")) return;
    e.preventDefault();
    if ("focus" in move) {
      setActive(move.focus);
      root.current?.querySelector<HTMLElement>(`[data-i="${move.focus}"]`)?.focus();
    } else {
      const entry = (hero >= 0 ? [hero] : []).concat(visible.map((row) => row.i))[at];
      if (entry !== undefined && rowLook(tier, images, items[entry] ?? { image: null, summary: null }).summary === "toggle") toggle(entry, move.action === "expand");
    }
  };
  useLayoutEffect(() => { handler.current = keys; });

  if (!body) return <div className="feed fit" ref={root}><States status={status} error={error} onRetry={onRetry} busy={busy} /></div>;

  const rest = rows.length - visible.length;
  const stale = status === "stale";
  return <div className="feed fit" ref={root} data-tier={tier} data-cards={grid ? "" : undefined} data-images={images ? "" : undefined}>
    {stale && <p className="feed-stale" role="status" title={error ?? undefined}>
      {error === "Refreshing" ? "Refreshing…" : <>Showing last update{lastGood ? <> from <When at={lastGood} now={now} /></> : null}</>}
    </p>}
    {items.length === 0 ? <div className="feed-state"><InboxIcon aria-hidden="true" /><p>No entries</p></div>
      : tier === "xs" && items[0] ? <Entry item={items[0]} className="feed-lead" index={0} active onOpen={opened(items[0])}>
        <span className="feed-title"><Unread read={isRead(items[0])} />{items[0].title}</span>
        <When at={items[0].time} now={now} />
      </Entry> : <>
        {hero >= 0 && items[hero] && <Entry item={items[hero]} className="feed-hero" index={0} active={active === 0} onOpen={opened(items[hero])}>
          {items[hero].image && <Picture id={items[hero].image} letter={letter} className="feed-hero-img" />}
          <span className="feed-hero-text">
            <span className="feed-title"><Unread read={isRead(items[hero])} />{items[hero].title}</span>
            <Meta item={items[hero]} look={{ thumb: "none", summary: "none", meta: "source" }} now={now} />
          </span>
        </Entry>}
        <ul className="feed-list" ref={list}>{rows.map(({ item, i }, n) => {
          const look = rowLook(tier, images, item);
          const index = n + (hero >= 0 ? 1 : 0);
          const cut = n >= shown;
          const expanded = look.summary === "shown" || (look.summary === "toggle" && open.has(i));
          return <li key={i} className="feed-row" data-row={cut ? undefined : ""} data-cut={cut ? "" : undefined} data-read={isRead(item) ? "" : undefined}>
            <Entry item={item} className="feed-link" index={index} active={!cut && active === index} onOpen={opened(item)}>
              {grid ? item.image ? <Picture id={item.image} letter={letter} className="feed-card-img" />
                : <span className="feed-img feed-card-img" aria-hidden="true"><b>{letter}</b></span>
                : look.thumb !== "none" && item.image && <Picture id={item.image} letter={letter} className={look.thumb === "wide" ? "feed-thumb-wide" : "feed-thumb"} />}
              <span className="feed-text">
                <span className="feed-title"><Unread read={isRead(item)} />{item.title}</span>
                {expanded && item.summary && <span className="feed-sum">{item.summary}</span>}
                <Meta item={item} look={look} now={now} />
              </span>
            </Entry>
            {look.summary === "toggle" && !grid && <button type="button" className="feed-more" tabIndex={-1} aria-expanded={open.has(i)}
              aria-label={`${open.has(i) ? "Hide" : "Show"} summary: ${item.title}`} onClick={() => toggle(i)}><ChevronDownIcon aria-hidden="true" /></button>}
          </li>;
        })}</ul>
        {rest > 0 && Number.isFinite(shown) && (body.site_link
          ? <a className="hw-more feed-foot" href={widgetLink(body.site_link) ?? undefined} target="_blank" rel="noopener noreferrer">+{rest} more</a>
          : <span className="hw-more feed-foot">+{rest} more</span>)}
      </>}
  </div>;
}
