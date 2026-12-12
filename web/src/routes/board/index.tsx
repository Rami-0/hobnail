import { memo, useMemo, lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { ChevronDownIcon, HouseIcon, LayoutGridIcon, Maximize2Icon, PencilIcon, PlusIcon } from "lucide-react";
import { itemCount as countItems, rectOf, reduceDocument } from "../../boards/document.ts";
import { BoardVersions } from "../../boards/versions.ts";
import { readingOrder, rows as rowCount } from "../../boards/grid.ts";
import type { BoardSection } from "../../api/gen/BoardSection.ts";
import { api, refreshSession, useSession } from "../../api/session.ts";
import type { BoardDocument } from "../../api/gen/BoardDocument.ts";
import type { BoardDraft } from "../../api/gen/BoardDraft.ts";
import { Dialog } from "../../ui/Dialog.tsx";
import { refocus } from "../../ui/refocus.ts";
import type { BoardView } from "../../api/gen/BoardView.ts";
import type { WidgetView } from "../../api/gen/WidgetView.ts";
import { fetchBootstrap, useBootstrap, useContainersSelect, onConfigChange, watchBoards, watchReadTopic } from "../../live/index.ts";
import { navigate, useRoute } from "../../app/router.ts";
import { toast } from "../../ui/toast.ts";
import { enterWall } from "../../app/wall.ts";
import { boardHref } from "../../app/paths.ts";
import { holdView, nextBoard, takeView } from "../../boards/wall.ts";
import { Button } from "../../ui/Button.tsx";
import { TopTools } from "../../app/TopTools.tsx";
import { daysAway, greet, inSlot } from "../../boards/greeting.ts";
import type { Look } from "../../boards/hobnail.ts";
import { useReturn } from "../../boards/visit.ts";
import { Peek } from "../../boards/Peek.tsx";
import type { BoardItem } from "../../api/gen/BoardItem.ts";
import type { ResolvedItem } from "../../api/gen/ResolvedItem.ts";
import { EmptyState, Note } from "../../ui/Note.tsx";
import { NotFound } from "../NotFound.tsx";
import { Tile } from "./Tile.tsx";
import { boardLook, canvasVars, cellVars } from "./look.ts";
import "./board.css";
import { CardButton } from "../../ui/CardButton.tsx";

import { containerNames as selectNames } from "../../live/selectors.ts";

const Editor = lazy(() => import("./Editor.tsx"));

/** "6 running · 1 stopped" for a section's containers. */
function sectionSummary(view: BoardView, ids: (string | null | undefined)[]): string {
  const rows = ids.map((id) => view.resolved.find((r) => r.id === id)?.container).filter((c) => !!c);
  if (!rows.length) return "";
  const up = rows.filter((c) => c.state === "running").length;
  return up === rows.length ? `${up} running` : `${up} running · ${rows.length - up} stopped`;
}

type Focus = { item: BoardItem; resolved?: ResolvedItem; from: DOMRect; title: string };

// Each memo boundary receives only this item's update and stable source props.
const BoardTile = memo(function BoardTile({ item, resolved, update, onExpand }: { item: BoardItem; resolved?: ResolvedItem; update?: WidgetView; onExpand: (focus: Focus) => void }) {
  const shown = useMemo(() => resolved && update ? { ...resolved, widget: update } : resolved, [resolved, update]);
  const expand = useCallback((from: DOMRect, title: string) => onExpand({ item, resolved: shown, from, title }), [item, shown, onExpand]);
  return <Tile item={item} resolved={shown} onExpand={expand} />;
});

/** A section on the read page: a heading that folds it smoothly and its
 * canvas, tiles in reading order (the phone layout is that order, one
 * column). A section folded at load draws its tiles the first time it opens. */
function BoardGroup({ section, view, updates, onExpand, wall, added }: { added: Set<string>; section: BoardSection; view: BoardView; updates: Record<string, WidgetView>; onExpand: (focus: Focus) => void; wall: boolean }) {
  const [open, setOpen] = useState(!section.collapsed);
  const [drawn, setDrawn] = useState(open);
  const isAdded = section.items.some((item) => !!item.id && added.has(item.id));
  useEffect(() => { if (isAdded) { setOpen(true); setDrawn(true); } }, [isAdded]);
  const rects = section.items.map(rectOf);
  const id = `section-${section.id}`;
  const summary = sectionSummary(view, section.items.map((item) => item.id));
  const heading = <>
    {wall && <i className="sec-bar" aria-hidden="true" />}<h2>{section.title}</h2>
    <span className="section-count" aria-label={`${section.items.length} items`}>{section.items.length}</span>
    {summary && <span className="section-summary">{summary}</span>}
  </>;
  // Not a landmark: two sections may share a title.
  return <section className="board-section" data-collapsed={open ? undefined : ""}>
    <header className="board-section-head">
      {/* On a wall the heading is only a heading: nothing there to fold. */}
      {wall ? <div className="section-toggle" data-static="">{heading}</div>
        : <CardButton type="button" className="section-toggle" aria-expanded={open} aria-controls={id} onClick={() => { setOpen(!open); setDrawn(true); }}>
          <i className="sec-bar" aria-hidden="true" /><ChevronDownIcon aria-hidden="true" className="section-chevron" />{heading}
        </CardButton>}
    </header>
    <div className="fold" id={id}><div>{drawn && <div className="canvas" style={canvasVars(rowCount(rects))}>{readingOrder(rects).map((index) => {
      const item = section.items[index];
      if (!item) return null;
      const resolved = view.resolved.find((r) => r.id === item.id);
      const update = resolved?.widget ? updates[resolved.widget.id] : undefined;
      return <div key={item.id} data-board-item={item.id} data-added={item.id && added.has(item.id) ? "" : undefined} className="canvas-item" style={cellVars(rectOf(item))}>
        <BoardTile item={item} resolved={resolved} update={update} onExpand={onExpand} />
      </div>;
    })}</div>}</div></div>
  </section>;
}

/** The expanded tile: grows out of the tile into a large view and returns to it. */
function BoardFocus({ focus, onClose }: { focus: Focus | null; onClose: () => void }) {
  return <Dialog open={!!focus} layout="focus" title={focus?.title ?? ""} onClose={onClose} testId="tile-focus" className="tile-focus"
    from={() => { const r = focus?.from; return r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null; }}>
    {focus && <Tile item={focus.item} resolved={focus.resolved} expanded />}
  </Dialog>;
}

export { Tile } from "./Tile.tsx";
export default function BoardPage() {
  const { route, search, setSearch } = useRoute();
  const { session } = useSession();
  const id = route.name === "board" ? route.id : "";
  // Wall mode: read only (no editing, no drafts), and the boards in turn
  // every `cycle` seconds when it is set.
  const wall = route.name === "board" ? route.wall : undefined;
  const cycle = wall?.cycle ?? null;
  const b = useBootstrap();
  const containerNames = useContainersSelect(selectNames);
  const admin = !wall && (b?.role === "admin" || b?.role === "owner");
  // Asked alongside the board, so the greeting usually knows before it is first drawn.
  const back = useReturn(!!b && b.home_board === id);
  const [savingHome, setSavingHome] = useState(false);
  const [editing, setEditing] = useState<BoardDocument | null>(null);
  const [picker, setPicker] = useState<"add" | "discover" | "widgets" | "links">();
  /** The editor was opened only to add one thing (Add widget, `?add=`). */
  const [quick, setQuick] = useState(false);
  /** Add widget keeps the read page under its tray; the editor shows only
   * the picker until something needs the whole editor (R-07). */
  const [lite, setLite] = useState(false);
  const fullEditor = !!editing && !lite;
  const hasEditor = !!editing;
  const full = useCallback(() => setLite(false), []);
  const [draft, setDraft] = useState<BoardDraft | null>(null);
  const [changed, setChanged] = useState(false);
  const versions = useRef(new BoardVersions(0));
  const [added, setAdded] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!added.size) return;
    const frame = requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-board-item][data-added]')?.scrollIntoView({ block: "center", behavior: "instant" }));
    const timer = setTimeout(() => setAdded(new Set()), 1800);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [added]);
  // A wall's next board arrives with its view already read: drawn at once.
  const [view, setView] = useState<BoardView | null>(() => takeView<BoardView>(id));
  const seeded = useRef(view !== null);
  const [widgetUpdates, setWidgetUpdates] = useState<Record<string, WidgetView>>({});
  const [error, setError] = useState("");
  const [missing, setMissing] = useState(false);
  const [focus, setFocus] = useState<Focus | null>(null);
  const load = useCallback(async () => {
    const result = await api.get<BoardView>(`/api/v1/boards/${id}`);
    if (result.kind === "ok") { setView(result.data); setWidgetUpdates({}); setError(""); }
    else if (result.kind === "error" && result.status === 404) setMissing(true);
    else {
      setError(result.message);
      // An ended session: read it again, and App sends this page to sign-in.
      if (result.kind === "sign_in") void refreshSession();
    }
  }, [id]);
  // load updates state only after the asynchronous server response.
  // eslint-disable-next-line react/set-state-in-effect
  useEffect(() => { if (!seeded.current) void load(); }, [load]);
  // A changed container-name set can resolve a replacement compose target.
  useEffect(() => {
    if (containerNames === undefined || fullEditor) return;
    // A view read just before a wall's swap is current already.
    if (seeded.current) { seeded.current = false; return; }
    void load();
  }, [load, containerNames, fullEditor]);
  // The wall's cycle: read the next board, then swap to it (replacing this
  // history entry). A failed read stays here and tries again next turn.
  const boardIds = b?.boards.map((board) => board.id).join(",") ?? "";
  useEffect(() => {
    if (!cycle) return;
    const next = nextBoard(boardIds ? boardIds.split(",") : [], id);
    if (!next || next === id) return;
    const controller = new AbortController();
    let timer = 0;
    const turn = async () => {
      if (document.hidden) { timer = window.setTimeout(() => void turn(), cycle * 1000); return; }
      const result = await api.get<BoardView>(`/api/v1/boards/${next}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (result.kind === "ok") {
        holdView(next, result.data);
        navigate(boardHref(next, { cycle }), { replace: true });
        return;
      }
      if (result.kind === "sign_in") void refreshSession();
      timer = window.setTimeout(() => void turn(), cycle * 1000);
    };
    timer = window.setTimeout(() => void turn(), cycle * 1000);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [cycle, boardIds, id]);
  useEffect(() => onConfigChange(() => { if (!hasEditor) void load(); }), [load, hasEditor]);
  const hasWidgets = view?.resolved.some((item) => item.widget !== null);
  useEffect(() => {
    if (!b || !hasWidgets || fullEditor) return;
    return watchReadTopic("widget", (data) => {
      const widget = data as WidgetView;
      setWidgetUpdates((previous) => ({ ...previous, [widget.id]: widget }));
    }, id);
  }, [b, hasWidgets, fullEditor, id]);
  useEffect(() => watchBoards((event) => { if (event.id === id) { if (editing) { versions.current.observe(event.version); setChanged(versions.current.conflict); } else void load(); } }), [id, load, editing]);
  useEffect(() => {
    if (!admin) return;
    const controller = new AbortController();
    void api.get<BoardDraft | null>(`/api/v1/boards/${id}/draft`, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted && result.kind === "ok") setDraft(result.data);
    });
    return () => controller.abort();
  }, [admin, id]);
  /** Open the editor, with the picker on `mode`'s tab. A board without
   * sections gets one to add into; otherwise tiles go to the first.
   * `quick`: save the one addition and close again (Add widget). */
  async function openEditor(mode?: "add" | "discover" | "widgets" | "links", once = false) {
    if (!view) return;
    const result = await api.get<BoardDraft | null>(`/api/v1/boards/${id}/draft`);
    if (result.kind !== "ok") { setError(result.message); return; }
    if (result.data) setDraft(result.data);
    else {
      versions.current = new BoardVersions(view.document.version);
      setPicker(mode); setQuick(once); setLite(once);
      setEditing(mode && view.document.sections.length === 0 ? reduceDocument(view.document, { type: "section", title: "Services" }) : view.document);
      setChanged(false);
    }
  }
  // `?add=widget` / `?add=link` (the palette): the picker over this board.
  const addParam = search.get("add");
  const openFromUrl = admin && !!view && !editing && (addParam === "widget" || addParam === "link");
  useEffect(() => {
    if (!openFromUrl) return;
    setSearch({ add: null }, { replace: true });
    void openEditor(addParam === "link" ? "links" : "widgets", true);
    // openEditor reads the current view; it runs once per request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openFromUrl]);
  const itemCount = view ? countItems(view.document) : 0;
  // The read page leaves out sections with nothing in them; the editor keeps them.
  const shown = view?.document.sections.filter((section) => section.items.length > 0) ?? [];
  if (missing) return <NotFound path={`/app/boards/${id}`} />;
  if (!view) return <div className="page">{error || "Loading board…"}</div>;
  // One place for the editor, whether it shows only its picker over the
  // read page or the whole editor instead of it: switching keeps its state.
  const editor = editing && <div className={lite ? "board-lite" : "page board-page board-editing"} {...(lite ? {} : boardLook(editing.appearance))}><Suspense fallback={lite ? null : <p>Opening editor…</p>}><Editor view={view} initial={editing} initialPicker={picker} quick={quick} lite={lite} onFull={full} onView={setView} scoped={!!b?.scoped} changed={changed} onWriteStart={() => versions.current.begin()} onWriteEnd={(accepted, observed) => { const conflict = versions.current.finish(accepted, observed); setChanged(conflict); return conflict; }} onRebase={(version) => { versions.current.accept(version); setChanged(versions.current.conflict); setEditing((current) => current && { ...current, version }); }} onSave={(next) => { if (quick) { const old = new Set(view.document.sections.flatMap((section) => section.items.map((item) => item.id))); setAdded(new Set(next.document.sections.flatMap((section) => section.items.flatMap((item) => item.id && !old.has(item.id) ? [item.id] : [])))); } setView(next); setEditing(null); setChanged(false); setDraft(null); if (!lite) refocus('[data-testid="board-edit"]'); }} onCancel={() => { setEditing(null); setChanged(false); setDraft(null); void load(); if (!lite) refocus('[data-testid="board-edit"]'); }} /></Suspense></div>;
  if (fullEditor) return <>{null}{editor}</>;
  const home = !!b && b.home_board === id;
  const sub = itemCount > 0 ? `${itemCount} ${itemCount === 1 ? "tile" : "tiles"} in ${shown.length} ${shown.length === 1 ? "section" : "sections"}` : "";
  return <><div className="page board-page" data-testid="board" {...boardLook(view.document.appearance)}>
    {!wall && <TopTools>
      <Button variant="ghost" data-testid="board-wall" icon={<Maximize2Icon aria-hidden="true" />} title="Wall mode" onClick={() => enterWall(id, null)}><span className="bar-label">Wall mode</span></Button>
      {admin && !b?.scoped && !home && <Button variant="ghost" data-testid="board-set-home" icon={<HouseIcon aria-hidden="true" />} title="Set as home" disabled={savingHome} onClick={async () => {
        setSavingHome(true);
        const result = await api.request("PATCH", "/api/v1/settings", { body: { home_board: id } });
        if (result.kind === "ok") { await fetchBootstrap(); toast(`${view.board.name} is now your home board`, { kind: "ok" }); }
        else setError(result.message);
        setSavingHome(false);
      }}><span className="bar-label">Set as home</span></Button>}
      {admin && <>
      <Button variant="ghost" data-testid="board-add-widget" icon={<PlusIcon aria-hidden="true" />} aria-label="Add widget" title="Add widget" onClick={() => void openEditor("widgets", true)}><span className="bar-label">Add widget</span></Button>
      <Button variant="ghost" data-testid="board-edit" icon={<PencilIcon aria-hidden="true" />} aria-label="Edit board" title="Edit board" onClick={() => void openEditor()}><span className="bar-label">Edit board</span></Button>
      </>}
    </TopTools>}
    {home ? <HomeHead name={session?.user?.name} board={view.board.name} sub={sub} look={back.look} crashes={back.crashes} />
      : <header className="board-head"><h1>{view.board.name}</h1>{sub && <p className="board-sub">{sub}</p>}</header>}
    <Dialog open={!!draft} title="Resume your board draft?" onClose={() => setDraft(null)} testId="board-draft" footer={<><Button data-testid="draft-discard" onClick={async () => { const result = await api.request("DELETE", `/api/v1/boards/${id}/draft`); if (result.kind === "ok") setDraft(null); else setError(result.message); }}>Discard draft</Button><Button data-testid="draft-resume" variant="default" onClick={() => { if (draft) { setPicker(undefined); setLite(false); versions.current = new BoardVersions(draft.document.version); setEditing(draft.document); } setDraft(null); }}>Resume draft</Button></>}><p>An unfinished edit is saved for your account. Resume it or discard it.</p></Dialog>
    {error && <Note kind="bad">{error}</Note>}
    {shown.length === 0 ? <div className="board-empty-card"><EmptyState icon={<LayoutGridIcon aria-hidden="true" />} title={admin ? "Add your first service" : "This board is empty"} testId="board-empty"
      actions={admin && <>
        <Button variant="default" data-testid="board-empty-add" icon={<PlusIcon aria-hidden="true" />} onClick={() => void openEditor("widgets", true)}>Add widget</Button>
        <Button data-testid="board-empty-discover" onClick={() => void openEditor("discover", true)}>Browse containers</Button>
      </>}>
      {admin ? "Add live widgets, containers and links here: what this host shows, your services such as Pi-hole, or a clock or the weather." : "No sections or items have been added to this board yet."}
    </EmptyState></div> : <div className="board-sections" inert={!!wall}>{shown.map((section) => <BoardGroup key={section.id} section={section} view={view} updates={widgetUpdates} onExpand={setFocus} wall={!!wall} added={added} />)}</div>}
    <BoardFocus focus={focus} onClose={() => setFocus(null)} />
    <Peek />
  </div>{editor}</>;
}

/** The Home board greets the viewer by their own clock; the line moves on
 * with the time of day (checked each minute, it changes at most per slot).
 * Coming back after days, or to crashes, is said in the slot it happened in. */
function HomeHead({ name, board, sub, look, crashes }: { name?: string | null; board: string; sub: string; look: Look; crashes: number }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => { if (!document.hidden) setNow(new Date()); };
    const timer = window.setInterval(tick, 60_000);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, []);
  const news = inSlot(look.at, now);
  return <header className="board-head board-greet" data-testid="board-greeting">
    <h1>{greet({ now, name, away: news ? daysAway(look) : 0, crashes: news ? crashes : 0 })}</h1>
    <p className="board-sub">{sub ? `${board} · ${sub}` : board}</p>
  </header>;
}
