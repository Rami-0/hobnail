import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type KeyboardEvent } from "react";
import { AppWindowIcon, ArrowDownIcon, ArrowUpIcon, BoxIcon, ChevronDownIcon, GripVerticalIcon, LayoutDashboardIcon, Link2Icon, PaletteIcon, PlugIcon, PlusIcon, Redo2Icon, Trash2Icon, Undo2Icon } from "lucide-react";
import { SchemaForm } from "../../configuration/SchemaForm.tsx";
import { schemaValues, type Values } from "../../configuration/schema.ts";
import { connectable, connectedNames, inputFields, mayNeedInternet, NATIVE, oneClick, services, utilities, utilityOnBoard } from "../../boards/picker.ts";
import { Switch } from "../../ui/Switch.tsx";
import type { Provider } from "../../api/gen/Provider.ts";
import type { WidgetView } from "../../api/gen/WidgetView.ts";
import type { Widget } from "../../api/gen/Widget.ts";
import type { IntegrationView } from "../../api/gen/IntegrationView.ts";
import { WidgetPreview } from "../../ui/WidgetPreview.tsx";
import { WidgetContent } from "../../ui/WidgetContent.tsx";
import { StructuredWidget } from "../../ui/StructuredWidget.ts";
import type { DashboardSettings } from "../../api/gen/DashboardSettings.ts";
import { DetectedCards, useDetected } from "../../integrations/Detected.tsx";
import type { Prefill } from "../../integrations/detected.ts";
import { brandColor } from "../../ui/brand.ts";
import type { BoardPayload } from "../../api/gen/BoardPayload.ts";
import type { BoardDocument } from "../../api/gen/BoardDocument.ts";
import type { BoardView } from "../../api/gen/BoardView.ts";
import type { BoardSuggestion } from "../../api/gen/BoardSuggestion.ts";
import { api } from "../../api/session.ts";
import { dirty, freshSuggestions, itemCount, MAX_SECTIONS, minSize, payloadIdentity, rebase, rectsOf, recoveryBase, reduceDocument, adoptSection, sectionOnly, serverSection, type Action } from "../../boards/document.ts";
import { COLS, compact, moveTo, nudge, readingOrder, resizeTo, rows, shift, stretch, type Rect, type Step } from "../../boards/grid.ts";
import { navigate } from "../../app/router.ts";
import { Button } from "../../ui/Button.tsx";
import { Field, TextInput } from "../../ui/Field.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Note } from "../../ui/Note.tsx";
import { LinkTest } from "../../boards/LinkTest.tsx";
import { LinkUrl } from "../../boards/LinkUrl.tsx";
import { ServiceIcon } from "../../ui/ServiceIcon.tsx";
import { CardButton } from "../../ui/CardButton.tsx";
import { useBootstrap, useContainers } from "../../live/index.ts";
import { HobnailWidget } from "../../boards/HobnailWidget.tsx";
import { viewOptions } from "../../boards/hobnail.ts";
import { initial as fieldDefaults } from "../../configuration/schema.ts";
import { BoardPanel, TilePanel } from "./Inspector.tsx";
import { canvasVars, cellVars } from "./look.ts";
import { SegThumb } from "../../ui/SegThumb.tsx";
import { useFlip } from "../../boards/flip.ts";
import { EditorItem, type ItemActions } from "./EditorItem.tsx";

const ProviderDialog = lazy(() => import("../settings/ProviderDialog.tsx"));

/** The Add picker's tabs. Widgets: Hobnail's own (live data it already
 * has), utilities with nothing to connect (clock, note, link list,
 * weather, feed), the widgets of saved connections, and services to
 * connect (the connect form opens here, the only place a connection is
 * made). Then web apps detected on this host (branded links), container
 * status tiles and links. */
type PickerTab = "apps" | "containers" | "links" | "widgets";
const TABS: { id: PickerTab; label: string; icon: typeof PlugIcon }[] = [
  { id: "widgets", label: "Widgets", icon: LayoutDashboardIcon },
  { id: "apps", label: "Apps", icon: AppWindowIcon },
  { id: "containers", label: "Containers", icon: BoxIcon },
  { id: "links", label: "Links", icon: Link2Icon },
];
const TAB_OF: Record<BoardPayload["kind"], PickerTab> = { integration: "widgets", container: "containers", link: "links", widget: "widgets" };
/** A detected web app is a link, but it belongs on the Apps tab. */
const tabOf = (suggestion: BoardSuggestion): PickerTab => suggestion.detected ? "apps" : TAB_OF[suggestion.payload.kind];
const SEARCH_HINT: Record<PickerTab, string> = { apps: "Dozzle, Beszel…", containers: "Container name…", links: "Bookmark…", widgets: "Host, weather, Sonarr, Pi-hole…" };
type Connect = { prefill: Prefill; tab: PickerTab };
const KIND_LABEL: Record<BoardPayload["kind"], string> = { container: "Container", widget: "Widget", integration: "Integration", link: "Link" };
const KIND_ICON = { container: BoxIcon, widget: LayoutDashboardIcon, integration: PlugIcon, link: Link2Icon };
const LONG_PRESS = 350;
/** Below this canvas width the board is one column: editing is reorder only. */
const NARROW = 560;
const ZERO: Rect = { x: 0, y: 0, w: 1, h: 1 };
const where = (r: Rect) => `column ${r.x + 1}, row ${r.y + 1}`;

type History = { past: BoardDocument[]; doc: BoardDocument; future: BoardDocument[] };
type Drag = {
  mode: "move" | "resize"; s: number; i: number; origin: Rect;
  /** The section under the pointer and its layout with the tile in it
   * (for another section, the tile is the last rectangle). */
  target: number; preview: Rect[]; placeholder: Rect;
  /** The source section without the tile, when it is moving elsewhere. */
  source: Rect[] | null;
  /** How far the pointer has carried the tile: one object per gesture,
   * updated in place, because following the pointer is not a redraw. */
  offset: { dx: number; dy: number };
};
const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
const sameRects = (a: Rect[] | null, b: Rect[] | null) => a === b || (!!a && !!b && a.length === b.length && a.every((r, i) => sameRect(r, b[i] ?? ZERO)));
/** Whether two moments of a gesture draw the same canvas. */
const sameLayout = (a: Drag, b: Drag) => a.target === b.target && sameRect(a.placeholder, b.placeholder) && sameRects(a.preview, b.preview) && sameRects(a.source, b.source);
type Panel = { kind: "tile"; s: number; i: number } | { kind: "board" } | null;

function metrics(canvas: HTMLElement) {
  const box = canvas.getBoundingClientRect();
  const style = getComputedStyle(canvas);
  const gap = parseFloat(style.getPropertyValue("--cv-gap")) || 12;
  const row = parseFloat(style.getPropertyValue("--cv-row")) || 80;
  return { box, col: (box.width + gap) / COLS, row: row + gap };
}

export default function Editor({ view, initial, initialPicker, quick = false, lite = false, onFull, scoped, changed, onSave, onCancel, onRebase, onView, onWriteStart, onWriteEnd }: {
  onWriteStart: () => void; onWriteEnd: (accepted?: number, observed?: number) => boolean;
  view: BoardView; initial: BoardDocument; initialPicker?: "add" | "discover" | "widgets" | "links"; scoped: boolean; changed: boolean; onSave: (view: BoardView) => void; onCancel: () => void; onRebase: (version: number) => void;
  /** Opened by the read page's Add widget: one addition is saved at once
   * and the editor closes; closing the picker cancels. */
  quick?: boolean;
  /** Only the picker and its dialogs over the read page (Add widget): the
   * canvas is never needed there, and mounting it under the opening tray
   * made the tray stutter (R-07). `onFull` asks for the whole editor when
   * something needs it (a failed save, a conflict). */
  lite?: boolean;
  onFull?: () => void;
  /** The server's board changed under this edit (a widget added or its
   * options saved): its resolved tiles, for drawing. */
  onView: (view: BoardView) => void;
}) {
  const [base, setBase] = useState(() => initial.version === view.document.version ? view.document : recoveryBase(initial, view.document));
  const [history, setHistory] = useState<History>({ past: [], doc: initial, future: [] });
  /** The base as of now, for async steps that set it and read it in one go. */
  const baseNow = useRef(base);
  useEffect(() => { baseNow.current = base; }, [base]);
  const doc = history.doc;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(initial.version !== view.document.version);
  const [draftState, setDraftState] = useState("Draft ready");
  const [announcement, setAnnouncement] = useState("");
  const [picker, setPicker] = useState<number | null>(initialPicker ? 0 : null);
  const [suggestions, setSuggestions] = useState<BoardSuggestion[]>([]);
  const [query, setQuery] = useState("");
  const [link, setLink] = useState("");
  const [discard, setDiscard] = useState(false);
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDraft = useRef<Promise<boolean>>(Promise.resolve(true));
  const latest = useRef(doc);
  const leaving = useRef(false);
  const operation = useRef(false);
  const coalesce = useRef<{ key: string; at: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const linkTitle = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<PickerTab>(initialPicker === "discover" ? "containers" : initialPicker === "links" ? "links" : "widgets");
  const [catalog, setCatalog] = useState<{ providers: Provider[]; internet: boolean; integrations: IntegrationView[] } | null>(null);
  /** The widget whose required values are being typed in the picker. */
  const [placements, setPlacements] = useState<{ id: string; provider: string; integration: string; widget: string }[]>([]);
  const [filling, setFilling] = useState<{ key: string; values: Values; errors: Record<string, string> } | null>(null);
  const [internetBusy, setInternetBusy] = useState(false);
  /** Quick mode: an addition to save once the document has it. */
  const [autosave, setAutosave] = useState(false);
  const [connect, setConnect] = useState<Connect | null>(null);
  const [lastPicker, setLastPicker] = useState(0);
  /** The connect dialog's section, as the server counts it. */
  const connectVersion = useRef(0);
  const [connectSection, setConnectSection] = useState(0);
  const [scan, setScan] = useState(0);
  const [adding, setAdding] = useState("");
  const installing = useRef(false);
  const detection = useDetected(!scoped && picker !== null, scan);
  const boot = useBootstrap();
  const live = useContainers();
  const keyOf = (s: number, i: number) => { const item = doc.sections[s]?.items[i]; return item ? item.id ?? `item-${i}` : ""; };
  useFlip(root, drag ? { key: keyOf(drag.s, drag.i), offset: drag.offset } : null);
  useEffect(() => { if (!initialPicker) root.current?.querySelector<HTMLButtonElement>(".editor-fields button")?.focus({ preventScroll: true }); }, [initialPicker]);
  const path = `/api/v1/boards/${view.board.id}`;
  const modified = dirty(base, doc);
  const name = doc.name ?? view.board.name;

  /** Apply an edit as one undo step. Typing in one field within a moment
   * of the last keystroke extends that step instead of adding one. */
  const change = (action: Action, message: string, merge?: string) => {
    if (operation.current) return;
    const now = Date.now();
    const extend = !!merge && coalesce.current?.key === merge && now - coalesce.current.at < 1500;
    coalesce.current = merge ? { key: merge, at: now } : null;
    setHistory((h) => ({ past: extend ? h.past : [...h.past.slice(-99), h.doc], doc: reduceDocument(h.doc, action), future: [] }));
    setAnnouncement(message); setDraftState("Draft pending");
  };
  const undo = () => { coalesce.current = null; setHistory((h) => { const prev = h.past.at(-1); return prev ? { past: h.past.slice(0, -1), doc: prev, future: [h.doc, ...h.future] } : h; }); setAnnouncement("Undone"); setDraftState("Draft pending"); };
  const redo = () => { coalesce.current = null; setHistory((h) => { const next = h.future[0]; return next ? { past: [...h.past, h.doc], doc: next, future: h.future.slice(1) } : h; }); setAnnouncement("Redone"); setDraftState("Draft pending"); };
  const focusItem = (section: number, item: number) => requestAnimationFrame(() => {
    const button = root.current?.querySelector<HTMLButtonElement>(`[data-section="${section}"][data-item="${item}"] .drag-handle`)
      ?? root.current?.querySelector<HTMLButtonElement>(`section[data-section="${section}"] [data-testid="board-add-item"]`)
      ?? root.current?.querySelector<HTMLButtonElement>('[data-testid="board-add-section"]');
    button?.focus({ preventScroll: true });
    button?.closest(".canvas-item")?.scrollIntoView?.({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  });
  const saveDraft = (document: BoardDocument) => {
    pendingDraft.current = pendingDraft.current.then(async () => {
      const result = await api.request("PUT", `${path}/draft`, { body: document });
      if (leaving.current) return false;
      if (result.kind === "ok") { if (latest.current === document) setDraftState("Draft saved"); }
      else if (result.kind === "stale") { setConflict(true); setDraftState("Draft needs a newer board version"); }
      else setDraftState(`Draft could not be saved: ${result.message}`);
      return result.kind === "ok";
    });
    return pendingDraft.current;
  };
  useEffect(() => {
    latest.current = doc;
    if (conflict || busy || lite) return;
    timer.current = setTimeout(() => { timer.current = null; void saveDraft(doc); }, 600);
    return () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
    // saveDraft only closes over this mounted board's immutable path.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, conflict, busy, lite]);
  useEffect(() => {
    const href = window.location.href;
    const click = (e: MouseEvent) => {
      if (leaving.current || !modified || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey) return;
      const anchor = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!anchor || anchor.target === "_blank" || anchor.href === href) return;
      e.preventDefault(); e.stopPropagation(); if (operation.current) { setAnnouncement("Wait for the current operation to finish."); return; } setPendingHref(anchor.href);
    };
    const navigation = (e: Event) => {
      if (leaving.current || !modified) return;
      e.preventDefault(); if (operation.current) { setAnnouncement("Wait for the current operation to finish."); return; } setPendingHref((e as CustomEvent<string>).detail);
    };
    const unload = (e: BeforeUnloadEvent) => { if (modified && !leaving.current) { e.preventDefault(); e.returnValue = ""; } };
    document.addEventListener("click", click, true); window.addEventListener("beforeunload", unload); window.addEventListener("rh:navigate", navigation);
    return () => { document.removeEventListener("click", click, true); window.removeEventListener("beforeunload", unload); window.removeEventListener("rh:navigate", navigation); };
  }, [modified]);
  useEffect(() => {
    // Undo and redo for the edit session; text fields keep their own.
    const keys = (e: globalThis.KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable]") || target?.closest('[role="dialog"]')) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) { e.preventDefault(); undo(); }
      else if ((k === "z" && e.shiftKey) || k === "y") { e.preventDefault(); redo(); }
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, []);
  const settle = async () => { if (timer.current) clearTimeout(timer.current); timer.current = null; await pendingDraft.current; };
  const discardChanges = async () => {
    if (operation.current) return; operation.current = true; setBusy(true); await settle();
    const result = await api.request("DELETE", `${path}/draft`);
    if (result.kind === "ok") { leaving.current = true; onCancel(); } else { setError(result.message); operation.current = false; setBusy(false); }
  };
  const cancel = () => { if (operation.current) return; if (modified) setDiscard(true); else void discardChanges(); };
  const save = async () => {
    if (operation.current || conflict || changed) return; operation.current = true; setBusy(true); setError(""); onWriteStart(); await settle();
    const result = await api.request<BoardView>("PUT", path, { body: latest.current });
    onWriteEnd(result.kind === "ok" ? result.data.document.version : undefined);
    if (result.kind === "ok") { leaving.current = true; onSave(result.data); }
    else { if (result.kind === "stale") setConflict(true); setError(result.message); operation.current = false; setBusy(false); }
  };

  const titleOf = (s: number, i: number) => {
    const item = doc.sections[s]?.items[i];
    if (!item) return "Tile";
    return item.payload.kind === "link" ? item.payload.title : item.payload.title ?? view.resolved.find((r) => r.id === item.id)?.container?.title ?? view.resolved.find((r) => r.id === item.id)?.widget?.title ?? KIND_LABEL[item.payload.kind];
  };
  const minOf = (s: number, i: number) => {
    const item = doc.sections[s]?.items[i];
    return minSize(item?.payload.kind ?? "link", view.resolved.find((r) => r.id === item?.id)?.widget);
  };
  const commitLayout = (s: number, rects: Rect[], message: string) => change({ type: "layout", section: s, rects }, message);

  // ---- keyboard: arrows move, Shift+arrows resize (Alt+arrows still move) ----
  const key = (event: KeyboardEvent, s: number, i: number) => {
    if (!event.key.startsWith("Arrow") || event.ctrlKey || event.metaKey) return;
    event.preventDefault(); event.stopPropagation();
    const rects = rectsOf(doc.sections[s]); const label = titleOf(s, i);
    if (event.shiftKey) {
      const next = stretch(rects, i, event.key as Step, minOf(s, i)); const r = next[i] ?? ZERO;
      commitLayout(s, next, `${label} resized to ${r.w} by ${r.h}`);
    } else {
      const next = nudge(rects, i, event.key as Step); const r = next[i] ?? ZERO;
      commitLayout(s, next, `${label} moved to ${where(r)}`);
    }
  };
  const reorder = (s: number, i: number, by: -1 | 1) => {
    const next = shift(rectsOf(doc.sections[s]), i, by);
    const place = readingOrder(next).indexOf(i) + 1;
    commitLayout(s, next, `${titleOf(s, i)} moved to position ${place}`); focusItem(s, i);
  };

  // ---- pointer drag and resize ----
  const begin = (event: ReactPointerEvent<HTMLElement>, s: number, i: number, mode: Drag["mode"]) => {
    if (busy || event.button !== 0 || drag) return;
    const section = doc.sections[s]; const origin = rectsOf(section)[i];
    const cell = event.currentTarget.closest<HTMLElement>(".canvas-item");
    const canvas = cell?.closest<HTMLElement>("[data-canvas]");
    if (!section || !origin || !cell || !canvas || canvas.clientWidth < NARROW) return;
    const touch = event.pointerType === "touch";
    if (mode === "resize" || !touch) event.preventDefault();
    const box = cell.getBoundingClientRect();
    const x0 = event.clientX; const y0 = event.clientY;
    const grab = { x: x0 - box.left, y: y0 - box.top };
    const pointer = event.pointerId;
    let started = false; let frame = 0; let current: Drag | null = null; let shown: Drag | null = null; let last = { x: x0, y: y0 };
    const offset = { dx: 0, dy: 0 };
    // The tile in hand follows the pointer with its own transform: no state,
    // no style variable (which would restyle everything inside the tile).
    const hold = () => {
      if (mode !== "move") return;
      offset.dx = last.x - x0; offset.dy = last.y - y0;
      cell.style.transform = `translate(${offset.dx}px,${offset.dy}px)`;
    };
    let press: ReturnType<typeof setTimeout> | null = null;
    const block = (e: TouchEvent) => { if (started) e.preventDefault(); };
    const compute = (cx: number, cy: number): Drag | null => {
      if (mode === "resize") {
        const { col, row } = metrics(canvas);
        const w = Math.min(COLS - origin.x, Math.round(origin.w + (cx - x0) / col));
        const h = Math.round(origin.h + (cy - y0) / row);
        const preview = resizeTo(rectsOf(section), i, w, h, minOf(s, i));
        return { mode, s, i, origin, target: s, preview, placeholder: preview[i] ?? origin, source: null, offset };
      }
      const under = document.elementsFromPoint(cx, cy).map((el) => el.closest<HTMLElement>("[data-canvas]")).find((el) => el && el !== null);
      const target = under ? Number(under.dataset.canvas) : current?.target ?? s;
      const targetCanvas = under ?? root.current?.querySelector<HTMLElement>(`[data-canvas="${target}"]`) ?? canvas;
      const { box: area, col, row } = metrics(targetCanvas);
      const x = Math.round((cx - grab.x - area.left) / col);
      const y = Math.max(0, Math.round((cy - grab.y - area.top) / row));
      if (target === s) {
        const preview = moveTo(rectsOf(section), i, x, y);
        return { mode, s, i, origin, target, preview, placeholder: preview[i] ?? origin, source: null, offset };
      }
      const into = [...rectsOf(doc.sections[target]), { ...origin, x, y }];
      const preview = moveTo(into, into.length - 1, x, y);
      const rest = rectsOf(section).filter((_, j) => j !== i);
      const packed = compact(rest);
      const source = rectsOf(section).map((r, j) => j === i ? r : packed[j < i ? j : j - 1] ?? r);
      return { mode, s, i, origin, target, preview, placeholder: preview.at(-1) ?? origin, source, offset };
    };
    /** Redraw only when the canvas would differ: most pointer moves stay in the same cell. */
    const draw = (next: Drag | null) => {
      current = next;
      if (next && (!shown || !sameLayout(shown, next))) { shown = next; setDrag(next); }
    };
    const update = (cx: number, cy: number) => {
      last = { x: cx, y: cy };
      cancelAnimationFrame(frame);
      // Read the canvas first, then move the tile: the other order lays the page out twice.
      frame = requestAnimationFrame(() => { draw(compute(cx, cy)); hold(); });
    };
    const start = (cx: number, cy: number) => {
      started = true;
      cell.setPointerCapture?.(pointer);
      if (touch) navigator.vibrate?.(8);
      setAnnouncement(mode === "move" ? `Moving ${titleOf(s, i)}. Release to drop, Escape to cancel.` : `Resizing ${titleOf(s, i)}.`);
      last = { x: cx, y: cy };
      // A tile grabbed while still gliding would otherwise finish the glide first.
      for (const animation of cell.getAnimations?.() ?? []) animation.cancel();
      draw(compute(cx, cy)); hold();
    };
    const finish = (drop: boolean) => {
      if (press) clearTimeout(press);
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", abort);
      window.removeEventListener("keydown", escape, true); document.removeEventListener("touchmove", block);
      // The last move may still be waiting for its frame: place the drop
      // where the pointer was released.
      const result = drop && started ? compute(last.x, last.y) : current;
      // The glide that settles the tile starts from where it was let go.
      if (started) { hold(); cell.style.transform = ""; }
      setDrag(null);
      if (!drop || !started || !result) { if (started) setAnnouncement("Move cancelled"); return; }
      const label = titleOf(s, i);
      if (result.mode === "resize") commitLayout(s, result.preview, `${label} resized to ${result.placeholder.w} by ${result.placeholder.h}`);
      else if (result.target === s) commitLayout(s, result.preview, `${label} moved to ${where(result.placeholder)}`);
      else {
        change({ type: "transfer", section: s, item: i, toSection: result.target, x: result.placeholder.x, y: result.placeholder.y }, `${label} moved to ${doc.sections[result.target]?.title ?? "another section"}, ${where(result.placeholder)}`);
        focusItem(result.target, doc.sections[result.target]?.items.length ?? 0);
      }
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      const far = Math.hypot(e.clientX - x0, e.clientY - y0);
      if (!started) {
        if (touch) { if (far > 8) finish(false); return; }
        if (mode === "move" && far < 4) return;
        start(e.clientX, e.clientY); return;
      }
      update(e.clientX, e.clientY);
    };
    const up = (e: PointerEvent) => { if (e.pointerId !== pointer) return; if (started) last = { x: e.clientX, y: e.clientY }; finish(true); };
    const abort = (e: PointerEvent) => { if (e.pointerId === pointer) finish(false); };
    const escape = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); } };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", abort);
    window.addEventListener("keydown", escape, true); document.addEventListener("touchmove", block, { passive: false });
    if (mode === "resize") start(x0, y0);
    else if (touch) press = setTimeout(() => start(x0, y0), LONG_PRESS);
  };
  const grabTile = (event: ReactPointerEvent<HTMLElement>, s: number, i: number) => {
    if ((event.target as Element).closest("button:not(.drag-handle), a, input, .resize-handle")) return;
    begin(event, s, i, "move");
  };

  const removeTile = (s: number, i: number) => {
    change({ type: "delete", section: s, item: i }, `${titleOf(s, i)} removed`);
    if (panel?.kind === "tile" && panel.s === s && panel.i === i) setPanel(null);
    focusItem(s, Math.max(0, i - 1));
  };
  const actions = useRef<ItemActions | null>(null);
  useLayoutEffect(() => {
    actions.current = { grab: grabTile, begin, key, reorder, remove: removeTile, dragging: () => !!drag,
      customize: (s, i, open) => setPanel(open ? { kind: "tile", s, i } : null) };
  });

  // ---- picker ----
  const openPicker = (section: number, start: PickerTab = "widgets") => { setPicker(section); setQuery(""); setLink(""); setTab(start); };
  const addWhere = () => panel?.kind === "tile" ? panel.s : 0;
  const addFromBar = () => { if (!doc.sections.length) change({ type: "section", title: "Services" }, "Section added"); openPicker(doc.sections.length ? addWhere() : 0); };
  useEffect(() => {
    if (picker === null) return;
    const controller = new AbortController();
    void api.get<BoardSuggestion[]>(`${path}/suggestions`, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (result.kind === "ok") setSuggestions(result.data);
      else setError(result.message);
    });
    return () => controller.abort();
  }, [path, picker]);
  const wantCatalog = picker !== null && !catalog;
  useEffect(() => {
    if (!wantCatalog) return;
    const controller = new AbortController();
    void Promise.all([api.get<Provider[]>("/api/v1/providers", { signal: controller.signal }), api.get<DashboardSettings>("/api/v1/settings", { signal: controller.signal }),
      api.get<IntegrationView[]>("/api/v1/integrations", { signal: controller.signal })]).then(([providers, settings, integrations]) => {
      if (!controller.signal.aborted && providers.kind === "ok") setCatalog({ providers: providers.data, internet: settings.kind === "ok" && settings.data.provider_internet,
        integrations: integrations.kind === "ok" ? integrations.data : [] });
    });
    return () => controller.abort();
  }, [wantCatalog]);
  useEffect(() => {
    if (!catalog || picker === null) return;
    const controller = new AbortController();
    void Promise.all(catalog.integrations.map(async (integration) => {
      const result = await api.get<Record<string, { id: string }[]>>(`/api/v1/providers/widgets?integration=${encodeURIComponent(integration.id)}&board=${encodeURIComponent(view.board.id)}`, { signal: controller.signal });
      return result.kind === "ok" ? Object.entries(result.data).flatMap(([widget, entries]) => entries.map(({ id }) => ({ id, widget, provider: integration.kind, integration: integration.id }))) : [];
    })).then(async (lists) => {
      const saved = lists.flat();
      const known = new Set(saved.map((entry) => entry.id));
      // A failed local tile may have no body to identify its catalog card.
      const unknown = view.resolved.flatMap((entry) => entry.widget?.id.startsWith("provider:") && !entry.widget.structured && !known.has(entry.widget.id) ? [entry.widget.id] : []);
      const missing = await Promise.all(unknown.map(async (id) => {
        const result = await api.get<{ id: string; provider: string; integration: string; widget: string }>(`/api/v1/providers/placement?board=${encodeURIComponent(view.board.id)}&placement=${encodeURIComponent(id)}`, { signal: controller.signal });
        return result.kind === "ok" ? [result.data] : [];
      }));
      if (!controller.signal.aborted) setPlacements([...saved, ...missing.flat()]);
    });
    return () => controller.abort();
  }, [catalog, picker, view.board.id, view.resolved]);
  const placed = (provider: string, widget: string, integration?: string) => placements.find((entry) => entry.provider === provider && entry.widget === widget && (!integration || entry.integration === integration)
    && doc.sections.some((section) => section.items.some((item) => item.payload.kind === "widget" && item.payload.widget_id === entry.id)));
  const placedView = (provider: string, widget: string, integration?: string): WidgetView | undefined => {
    const placement = placed(provider, widget, integration);
    return view.resolved.find((item) => item.widget?.id === placement?.id)?.widget ?? undefined;
  };
  /** Fold server-side additions (widgets a connect step installed) into this
   * edit, keeping the user's own changes. Returns the merged document. */
  const pull = async (message: string, expected?: number) => {
    if (operation.current) return null; operation.current = true; setBusy(true); await settle();
    const result = await api.get<BoardView>(path);
    if (result.kind !== "ok") { if (expected !== undefined) onWriteEnd(); setError(result.message); operation.current = false; setBusy(false); return null; }
    const next = rebase(baseNow.current, latest.current, result.data.document);
    const collision = expected !== undefined && onWriteEnd(expected, result.data.document.version);
    baseNow.current = result.data.document; setBase(result.data.document); setHistory({ past: [], doc: next, future: [] });
    setConflict(collision); if (expected === undefined) onRebase(result.data.document.version);
    onView(result.data); setError(""); setAnnouncement(message); operation.current = false; setBusy(false);
    return { view: result.data, document: next, conflict: collision };
  };
  /** Redraw the tiles from the server after a widget's options changed. */
  const refresh = async () => {
    const result = await api.get<BoardView>(path);
    if (result.kind === "ok") onView(result.data);
  };
  const startConnect = async (next: Connect) => {
    const section = picker ?? 0;
    const at = await ensureSection(section);
    if (at === null) return;
    setLastPicker(section); setConnectSection(at); setPicker(null); setConnect(next);
  };
  const endConnect = async (saved: boolean) => {
    const was = connect; setConnect(null);
    if (saved) {
      setScan((n) => n + 1); setCatalog(null);
      const next = await pull(quick ? "Integration connected and its widgets added." : "Integration connected and its widgets added. Choose Save to keep the layout.", connectVersion.current);
      if (next && quick && !next.conflict) { leaving.current = true; onSave(next.view); }
    }
    else if (was) openPicker(lastPicker, was.tab);
  };
  /** The picker closed: in quick mode nothing else is being edited. */
  const closePicker = () => { if (operation.current || installing.current) return; setPicker(null); setFilling(null); if (quick && !modified) void cancel(); };
  useEffect(() => {
    if (!autosave) return;
    setAutosave(false);
    void save();
    // save reads the latest document from its ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autosave, doc]);
  const selectedTargets = new Set(doc.sections.flatMap(({ items }) => items.map(({ payload }) => payloadIdentity(payload))));
  const selectedWidgets = view.resolved.flatMap((entry) => entry.widget && selectedTargets.has(payloadIdentity({ kind: "widget", widget_id: entry.widget.id })) ? [entry.widget] : []);
  const fresh = freshSuggestions(suggestions, selectedTargets);
  const needle = query.trim().toLowerCase();
  const matching = fresh.filter((suggestion) => suggestion.title.toLowerCase().includes(needle));
  const shown = matching.filter((suggestion) => tabOf(suggestion) === tab);

  const apps = fresh.filter((suggestion) => suggestion.detected);
  const native = catalog?.providers.find((provider) => provider.id === NATIVE) ?? null;
  const nativeWidgets = (native?.widgets ?? []).filter((widget) => `${widget.name} ${widget.description}`.toLowerCase().includes(needle));
  const utilityWidgets = utilities(catalog?.providers ?? [], needle);
  const serviceWidgets = services(catalog?.integrations ?? [], catalog?.providers ?? [], needle);
  const toConnect = scoped ? [] : connectable(catalog?.providers ?? [], needle);
  const connected = connectedNames(catalog?.integrations ?? []);
  const counts = Object.fromEntries(TABS.map(({ id }) => [id, matching.filter((x) => tabOf(x) === id).length])) as Record<PickerTab, number>;
  counts.widgets += nativeWidgets.length + utilityWidgets.length + serviceWidgets.length;
  const integrationProviders = (catalog?.providers ?? []).filter((provider) => !provider.widget_only);
  const liveRows = new Map(live.data?.groups.flatMap((group) => group.containers).map((row) => [row.name, row]) ?? []);
  const suggestionRow = (payload: BoardPayload) => payload.kind === "container" ? liveRows.get(payload.target.by === "name" ? payload.target.name : "") ?? [...liveRows.values()].find((row) => payload.target.by === "compose" && row.stack === payload.target.project && row.title === payload.target.service) : undefined;
  const add = (payload: BoardPayload, message: string) => {
    if (picker === null) return;
    const at = doc.sections[picker]?.items.length ?? 0;
    change({ type: "add", section: picker, payload }, message);
    setAdded(`${picker}:${at}`); focusItem(picker, at); setPicker(null);
    if (quick) setAutosave(true);
  };
  /** Every detected app at once, as one undo step. */
  const addAll = (list: BoardSuggestion[]) => {
    if (picker === null || !list.length) return;
    const at = doc.sections[picker]?.items.length ?? 0;
    const merge = `add-all-${Date.now()}`;
    for (const suggestion of list) change({ type: "add", section: picker, payload: suggestion.payload }, `${list.length} apps added`, merge);
    setAdded(`${picker}:${at}`); focusItem(picker, at); setPicker(null);
    if (quick) setAutosave(true);
  };
  /** Add a widget to this section: a widget-only one (Hobnail's own, a
   * clock, the weather…) on the provider's internal connection, or another
   * tile of a saved connection (`integration`). The server saves it on the
   * board at once; the editor folds it in. Its Customize panel opens when
   * it has options, except in quick mode, which saves and closes. */
  /** The server places tiles into a saved section, by its index in the
   * saved document. A section that exists only in this edit (a new board's
   * first, or one just added) is saved first, alone: the base document plus
   * that empty section, so no other unsaved edit is committed and Cancel
   * still discards them. Returns the server's index, or null on failure. */
  const ensureSection = async (section: number): Promise<number | null> => {
    const body = sectionOnly(baseNow.current, latest.current, section);
    if (!body) return serverSection(baseNow.current, latest.current, section) ?? section;
    operation.current = true; onWriteStart(); await settle();
    const result = await api.request<BoardView>("PUT", path, { body });
    operation.current = false;
    onWriteEnd(result.kind === "ok" ? result.data.document.version : undefined);
    if (result.kind !== "ok") { if (result.kind === "stale") setConflict(true); setError(result.message); return null; }
    const saved = result.data.document;
    const next = adoptSection(baseNow.current, saved, latest.current, section);
    latest.current = next; baseNow.current = saved;
    setBase(saved); setHistory({ past: [], doc: next, future: [] }); onRebase(saved.version); onView(result.data);
    return serverSection(saved, next, section) ?? saved.sections.length - 1;
  };
  const addInstant = async (provider: Provider, widget: Widget, options: Values = {}, integration?: string) => {
    const section = picker;
    if (section === null || operation.current || installing.current) return;
    installing.current = true;
    await settle();
    const at = await ensureSection(section);
    if (at === null) { installing.current = false; return; }
    const id = `${integration ?? provider.id}:${widget.id}`;
    setAdding(id); setBusy(true); onWriteStart();
    const expected = baseNow.current.version + 1;
    const before = new Set(latest.current.sections.flatMap((entry) => entry.items.flatMap((item) => item.payload.kind === "widget" ? [item.payload.widget_id] : [])));
    const target = integration ? { integration_id: integration }
      : { integration: { kind: provider.id, name: provider.name, base_url: "", enabled: true, options: {}, credentials: {} } };
    const result = await api.post("/api/v1/providers/install", { ...target, board_id: view.board.id, section: at, add: true, widgets: [{ id: widget.id, options }] });
    installing.current = false; setAdding("");
    if (result.kind !== "ok") {
      setBusy(false); onWriteEnd();
      if (filling?.key === id && result.kind === "invalid" && result.field) {
        const [, , option] = /^widgets\.(\d+)\.(.+)$/.exec(result.field) ?? [];
        setFilling({ ...filling, errors: { [option ?? "form"]: result.message } });
      } else setError(result.message);
      return;
    }
    setFilling(null);
    const pulled = await pull(quick ? `${widget.name} added.` : `${widget.name} added.${widget.fields.length ? " Its options are in the Customize panel." : ""} Choose Save to keep the layout.`, expected);
    if (!pulled) return;
    const next = pulled.view;
    setPicker(null);
    const i = pulled.document.sections[section]?.items.findIndex((item) => item.payload.kind === "widget" && !before.has(item.payload.widget_id)) ?? -1;
    if (quick) { if (!pulled.conflict) { leaving.current = true; onSave(next); } return; }
    if (i >= 0) {
      setAdded(`${section}:${i}`); focusItem(section, i);
      if (widget.fields.length) setPanel({ kind: "tile", s: section, i });
    }
  };
  /** Add, or first ask for the values the widget cannot do without. */
  const pick = (provider: Provider, widget: Widget, integration?: string) => {
    const id = `${integration ?? provider.id}:${widget.id}`;
    if (oneClick(widget)) { void addInstant(provider, widget, {}, integration); return; }
    if (filling?.key !== id) { setFilling({ key: id, values: {}, errors: {} }); return; }
    const checked = schemaValues(inputFields(widget), filling.values);
    if (Object.keys(checked.errors).length) { setFilling({ ...filling, errors: checked.errors }); return; }
    void addInstant(provider, widget, checked.values, integration);
  };
  const allowInternet = async () => {
    if (!catalog) return;
    setInternetBusy(true);
    const result = await api.request<DashboardSettings>("PATCH", "/api/v1/settings", { body: { provider_internet: true } });
    setInternetBusy(false);
    if (result.kind === "ok") setCatalog({ ...catalog, internet: result.data.provider_internet });
    else setError(result.message);
  };
  /** A widget card's Add, with its inline values and internet note. */
  const widgetCard = (provider: Provider, widget: Widget, integration?: { id: string; name: string }) => {
    const id = `${integration?.id ?? provider.id}:${widget.id}`;
    const open = filling?.key === id;
    const fields = inputFields(widget);
    const existing = integration ? placedView(provider.id, widget.id, integration.id) : undefined;
    const offline = mayNeedInternet(provider) && !catalog?.internet;
    return <WidgetPreview compact key={id} widget={widget} icon={provider.icon} color={provider.color} title={integration?.name ?? provider.name} onBoard={!!placed(provider.id, widget.id, integration?.id) || utilityOnBoard(provider, widget, selectedWidgets)}
      live={integration ? (existing ? <WidgetContent widget={existing} /> : <p className="tile-note">Connected. Live data appears after adding.</p>) : widget.sample.kind === "clock" ? <div className="widget-content"><StructuredWidget body={widget.sample} /></div> : undefined} previewLabel={integration && !existing ? "Connected" : undefined}>
      {offline && <div className="picker-internet" data-testid="picker-internet">
        <p className="catalog-warn">{provider.public_internet ? `${provider.name} needs provider internet access, which is off.` : "A public feed needs provider internet access, which is off."}</p>
        <Switch label="Allow provider internet access" checked={false} busy={internetBusy} onChange={() => void allowInternet()} />
      </div>}
      {open && <form className="picker-inline" data-testid="widget-inputs" noValidate onSubmit={(e) => { e.preventDefault(); pick(provider, widget, integration?.id); }}>
        <SchemaForm id={`pick-${id.replace(/[^\w-]/g, "-")}`} schema={fields} values={filling.values} errors={filling.errors}
          onChange={(field, value) => setFilling({ ...filling, values: { ...filling.values, [field]: value } })} />
        {filling.errors.form && <p className="field-error" role="alert">{filling.errors.form}</p>}
      </form>}
      <Button size="sm" variant={open ? "default" : "outline"} data-testid="widget-add" data-widget={`${provider.id}:${widget.id}`} busy={adding === id} disabled={!!adding}
        icon={<PlusIcon aria-hidden="true" />} aria-label={`Add ${widget.name}`} onClick={() => pick(provider, widget, integration?.id)}>Add</Button>
    </WidgetPreview>;
  };
  useEffect(() => { if (!added) return; const t = setTimeout(() => setAdded(null), 900); return () => clearTimeout(t); }, [added]);

  const tilePanel = panel?.kind === "tile" ? panel : null;
  const panelItem = tilePanel ? doc.sections[tilePanel.s]?.items[tilePanel.i] : undefined;
  useEffect(() => { if (panel?.kind === "tile" && !panelItem) setPanel(null); }, [panel, panelItem]);
  const closePanel = () => {
    const was = panel; setPanel(null);
    requestAnimationFrame(() => {
      if (was?.kind === "tile") focusItem(was.s, was.i);
      else root.current?.querySelector<HTMLButtonElement>('[data-testid="board-style"]')?.focus();
    });
  };

  // Something to look at or resolve in the whole editor.
  const needsFull = lite && (!!error || conflict || changed);
  useEffect(() => { if (needsFull) onFull?.(); }, [needsFull, onFull]);
  const layers = <>
    <Dialog open={picker !== null} wide layout="tray" title={`Add to ${name || "board"}`} description={`Adds to ${doc.sections[picker ?? 0]?.title ? `“${doc.sections[picker ?? 0]?.title}”` : "this section"} in its first free spot; drag it from there. Widgets show live data, apps open a service, containers show their status.`}
      initialFocus={tab === "links" ? linkTitle : search} onClose={closePicker} testId="board-picker">
      <div className="picker" data-tab={tab}>
        <div className="picker-tabs" role="group" aria-label="What to add">
          <SegThumb />
          {TABS.map(({ id, label, icon: Icon }) => <Button key={id} size="sm" variant="ghost" data-testid={`picker-tab-${id}`} aria-pressed={tab === id} icon={<Icon aria-hidden="true" />}
            onClick={() => setTab(id)}>{label}{counts[id] > 0 && <span className="picker-count">{counts[id]}</span>}</Button>)}
        </div>
        {tab !== "links" && <Field id="suggestion-search" label="Search"><TextInput ref={search} type="search" value={query} placeholder={SEARCH_HINT[tab]} onChange={(e) => setQuery(e.target.value)} /></Field>}
        {tab === "apps" && <div className="picker-apps-head">
          <p className="picker-note"><AppWindowIcon aria-hidden="true" />Web apps running on this host, as link tiles with their logos. Addresses are the ones your browser reached Hobnail on.</p>
          {apps.length > 1 && !query && <Button size="sm" data-testid="picker-add-all" icon={<PlusIcon aria-hidden="true" />} onClick={() => addAll(apps)}>Add all {apps.length}</Button>}
        </div>}
        {tab === "widgets" && <p className="picker-note"><LayoutDashboardIcon aria-hidden="true" />One click adds a widget; change its options in its Customize panel.</p>}
        {tab === "widgets" && native && nativeWidgets.length > 0 && <><h3 className="picker-heading">This host</h3><div className="native-gallery" data-testid="hobnail-widgets">
          {nativeWidgets.map((widget) => <WidgetPreview compact key={widget.id} widget={widget} icon={native.icon} color={native.color} title={native.name} onBoard={!!placed(native.id, widget.id) || view.resolved.some((item) => item.widget?.structured?.kind === "hobnail" && item.widget.structured.view === widget.id)}
            live={<HobnailWidget preview view={widget.id} options={viewOptions(widget.id, fieldDefaults(widget.fields))} />}>
            <Button size="sm" variant="outline" data-testid="hobnail-add" data-widget={widget.id} busy={adding === `${native.id}:${widget.id}`} disabled={!!adding}
              icon={<PlusIcon aria-hidden="true" />} aria-label={`Add ${widget.name}`} onClick={() => void addInstant(native, widget)}>Add</Button>
          </WidgetPreview>)}
        </div></>}
        {tab === "widgets" && utilityWidgets.length > 0 && <><h3 className="picker-heading">Utilities</h3><div className="native-gallery" data-testid="utility-widgets">
          {utilityWidgets.map(({ provider, widget }) => widgetCard(provider, widget))}
        </div></>}
        {tab === "widgets" && (serviceWidgets.length > 0 || shown.length > 0) && <><h3 className="picker-heading">Your services</h3>
          {serviceWidgets.length > 0 && <div className="native-gallery" data-testid="service-widgets">
            {serviceWidgets.map(({ integration, provider, widget }) => widgetCard(provider, widget, { id: integration.id, name: integration.display_name ?? integration.name }))}
          </div>}</>}
        {tab === "containers" && <p className="picker-note"><BoxIcon aria-hidden="true" />Status tiles for your Docker containers. To show a service's data, add its widget under Widgets.</p>}
        {tab !== "links" && shown.length > 0 && <div className="suggestions" data-testid="picker-list">
          {shown.map((suggestion) => {
            const row = suggestionRow(suggestion.payload);
            const Icon = KIND_ICON[suggestion.payload.kind];
            const icon = suggestion.icon ?? row?.icon ?? (suggestion.payload.kind === "container" || suggestion.payload.kind === "link" ? suggestion.payload.icon : null);
            return <CardButton className="suggestion" data-testid="board-suggestion" data-kind={suggestion.payload.kind} key={payloadIdentity(suggestion.payload)} onClick={() => add(suggestion.payload, `${suggestion.title} added`)}>
              <ServiceIcon className="board-avatar" tint name={icon} title={suggestion.title} enabled={boot?.remote_icons ?? false} />
              <span className="suggestion-copy"><strong>{suggestion.title}</strong>
                <span>{suggestion.detected && suggestion.payload.kind === "link" ? <><Link2Icon aria-hidden="true" />{suggestion.payload.url.replace(/^https?:\/\//, "")}</> : row ? <><span className={`dot ${row.dot}`} aria-hidden="true" />{row.label}</> : <><Icon aria-hidden="true" />{KIND_LABEL[suggestion.payload.kind]}</>}</span></span>
              <PlusIcon aria-hidden="true" />
            </CardButton>; })}
        </div>}
        {tab === "widgets" && !scoped && catalog && <><h3 className="picker-heading">Connect a service</h3>
          <DetectedCards compact detection={detection} providers={integrationProviders} onConnect={(prefill) => void startConnect({ prefill, tab })} />
          {toConnect.length > 0 ? <div className="suggestions" data-testid="picker-connect-list">{toConnect.map((provider) => {
            const names = connected.get(provider.id);
            return <CardButton key={provider.id} className="suggestion suggestion-brand" data-testid="picker-connect" data-provider={provider.id} style={{ "--brand": brandColor(provider.color) } as CSSProperties}
              onClick={() => void startConnect({ prefill: { provider: provider.id, url: "", name: provider.name }, tab })}>
              <ServiceIcon className="board-avatar" tint name={provider.icon} title={provider.name} enabled={boot?.remote_icons ?? false} />
              <span className="suggestion-copy"><strong>{provider.name}</strong>
                <span><PlugIcon aria-hidden="true" />{names ? `Connected as ${names.join(", ")}: connect another` : `${provider.category} · ${provider.widgets.length === 1 ? "1 widget" : `${provider.widgets.length} widgets`}`}</span></span>
              <PlusIcon aria-hidden="true" />
            </CardButton>;
          })}</div> : needle && <p className="muted">No service matches “{query}”. The Generic HTTP integration reads most JSON APIs.</p>}
        </>}
        {!shown.length && tab !== "links" && !(tab === "widgets" && (nativeWidgets.length || utilityWidgets.length || serviceWidgets.length || toConnect.length)) && <p className="picker-empty">{
          !suggestions.length ? "Looking for what Hobnail knows about…"
            : query ? `Nothing matches “${query}”.`
              : tab === "apps" ? "No other web apps found: containers need a published port your browser can reach. Add one under Links."
                : tab === "containers" ? "Every container Hobnail found is already on this board."
                  : scoped ? "No widgets are shared with you." : "No widgets to add."}</p>}
        {tab === "links" && <>
          {shown.length > 0 && <div className="suggestions">{shown.map((suggestion) => <CardButton className="suggestion" data-testid="board-suggestion" data-kind="link" key={payloadIdentity(suggestion.payload)} onClick={() => add(suggestion.payload, `${suggestion.title} added`)}>
            <ServiceIcon className="board-avatar" tint name={suggestion.payload.kind === "link" ? suggestion.payload.icon : null} title={suggestion.title} enabled={boot?.remote_icons ?? false} />
            <span className="suggestion-copy"><strong>{suggestion.title}</strong><span><Link2Icon aria-hidden="true" />Bookmark</span></span><PlusIcon aria-hidden="true" />
          </CardButton>)}</div>}
          <form className="picker-link" data-testid="board-link-form" onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); add({ kind: "link", title: String(data.get("title")), url: String(data.get("url")), icon: String(data.get("icon")) || null }, "Link added"); }}>
            <h3><Link2Icon aria-hidden="true" />Add a link</h3>
            <div className="picker-link-fields"><Field id="link-title" label="Title"><TextInput ref={linkTitle} name="title" required maxLength={80} placeholder="Router" /></Field><LinkUrl id="link-url" value={link} onChange={setLink} /><Field id="link-icon" label="Icon name" hint="Optional, e.g. jellyfin"><TextInput name="icon" /></Field></div>
            <div className="page-actions"><Button type="submit" variant="default" icon={<PlusIcon aria-hidden="true" />}>Add</Button>{!scoped && <LinkTest url={link} />}</div>
          </form>
        </>}
      </div>
    </Dialog>
    {connect && catalog && <Suspense fallback={null}><ProviderDialog providers={integrationProviders} item={null} board={{ id: view.board.id, section: connectSection }}
      prefill={connect.prefill} icons={boot?.remote_icons ?? false}
      onSaving={() => { connectVersion.current = baseNow.current.version + 1; onWriteStart(); }} onSaveFailed={() => { onWriteEnd(); }}
      onClose={() => void endConnect(false)} onSaved={() => void endConnect(true)} /></Suspense>}
    <Dialog testId="board-discard" open={discard} title="Discard your changes?" onClose={() => setDiscard(false)} footer={<><Button onClick={() => setDiscard(false)}>Keep editing</Button><Button variant="destructive" data-testid="board-discard-confirm" busy={busy} onClick={() => void discardChanges()}>Discard</Button></>}><p>Your changes have not been saved to the board. Keep editing or discard them and the saved draft.</p></Dialog>
    <Dialog testId="board-leave" open={pendingHref !== null} title="Leave this edit?" onClose={() => setPendingHref(null)} footer={<><Button onClick={() => setPendingHref(null)}>Keep editing</Button><Button variant="default" onClick={async () => { await settle(); const saved = await saveDraft(latest.current); if (!saved) { setPendingHref(null); setError("Could not preserve the draft. Keep editing and retry when the server is available."); return; } leaving.current = true; if (pendingHref) navigate(pendingHref); }}>Leave and keep draft</Button></>}><p>Your changes have not been saved to the board. Keep editing or leave with a server-side draft.</p></Dialog>
  </>;
  if (lite && !needsFull) return <><output className="sr" aria-live="polite">{announcement}</output>{layers}</>;

  return <div ref={root} className="board-editor" data-testid="board-editor" data-dragging={drag ? drag.mode : undefined}>
    <div className="editor-bar">
      <div className="editor-bar-copy"><h1>Editing {name}</h1>
        <p role="status" data-testid="draft-status">{draftState} · {modified ? "Unsaved changes" : "No changes"}</p></div>
      <div className="editor-bar-tools" role="toolbar" aria-label="Board editing">
        <Button variant="ghost" size="icon" aria-label="Undo" title="Undo (Ctrl+Z)" data-testid="board-undo" disabled={!history.past.length || busy} onClick={undo}><Undo2Icon aria-hidden="true" /></Button>
        <Button variant="ghost" size="icon" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" data-testid="board-redo" disabled={!history.future.length || busy} onClick={redo}><Redo2Icon aria-hidden="true" /></Button>
        <span className="editor-bar-sep" aria-hidden="true" />
        <Button variant="ghost" data-testid="board-style" aria-pressed={panel?.kind === "board"} icon={<PaletteIcon aria-hidden="true" />} aria-label="Board style" title="Board style" onClick={() => setPanel(panel?.kind === "board" ? null : { kind: "board" })}><span className="bar-label">Style</span></Button>
        <Button variant="ghost" data-testid="board-add-tile" icon={<PlusIcon aria-hidden="true" />} disabled={busy || itemCount(doc) >= 512} aria-label="Add widget" title="Add widget" onClick={addFromBar}><span className="bar-label">Add widget</span></Button>
      </div>
      <div className="page-actions"><Button variant="outline" busy={busy} data-testid="board-cancel" onClick={() => { void cancel(); }}>Cancel</Button>
        <Button variant="default" busy={busy} disabled={conflict || changed} data-testid="board-save" onClick={() => { void save(); }}>Save</Button></div>
    </div>
    <p className="editor-hint"><span className="hint-wide">Drag a tile anywhere; drag its corner to resize (on touch, press and hold first). On a focused <GripVerticalIcon aria-label="grip" width={14} height={14} />, arrows move and <kbd>Shift</kbd> + arrows resize.</span>
      <span className="hint-phone">Reorder tiles with the arrows on each one. Resize and place them freely on a wider screen.</span></p>
    {(changed || conflict) && <Note kind="warn" testId="board-conflict">Another session saved this board. Your changes are kept here.
      {initial.version !== view.document.version && <p>A recovered draft keeps server additions. Review it before saving; you may need to apply removals again.</p>}
      <Button data-testid="board-rebase" disabled={busy} onClick={async () => { if (operation.current) return; operation.current = true; setBusy(true); await settle(); const result = await api.get<BoardView>(path); if (result.kind !== "ok") { setError(result.message); operation.current = false; setBusy(false); return; }
        const next = rebase(base, doc, result.data.document); setBase(result.data.document); setHistory({ past: [], doc: next, future: [] }); setConflict(false); onRebase(result.data.document.version); setError(""); setAnnouncement("Changes rebased. Review them and choose Save."); operation.current = false; setBusy(false);
      }}>Reload and keep my changes</Button><Button onClick={() => { void cancel(); }}>Discard mine</Button>
    </Note>}
    {error && <Note kind="bad">{error}</Note>}<output className="sr" aria-live="polite">{announcement}</output>
    <div className="editor-body" data-panel={panel ? panel.kind : undefined}>
    <fieldset className="editor-fields" disabled={busy}><legend className="sr">Board layout</legend>
    {doc.sections.length === 0 && <div className="canvas-empty board-start"><LayoutDashboardIcon aria-hidden="true" /><strong>Start with a section</strong><span>Sections group tiles under a title. Add one, then drag widgets into it.</span>
      <Button variant="default" icon={<PlusIcon aria-hidden="true" />} onClick={addFromBar}>Add widget</Button></div>}
    {doc.sections.map((section, s) => {
      const saved = rectsOf(section);
      let rects = saved; let placeholder: Rect | null = null;
      if (drag?.mode === "resize" && drag.s === s) rects = drag.preview;
      if (drag?.mode === "move") {
        if (drag.target === s) { rects = drag.s === s ? drag.preview : drag.preview.slice(0, -1); placeholder = drag.placeholder; }
        else if (drag.s === s && drag.source) rects = drag.source;
      }
      // The same one spare row whether or not a drag is on: a row added as a
      // drag began pushed the sections below it down under the pointer, and
      // the tile landed in another section.
      const height = Math.max(rows(rects), placeholder ? placeholder.y + placeholder.h : 0) + 1;
      const order = readingOrder(saved);
      return <section key={section.id ?? `section-${s}`} data-section={s} className="board-section editor-section" data-collapsed={section.collapsed ? "" : undefined} data-drop={drag?.mode === "move" && drag.target === s ? "" : undefined}>
      <div className="editor-section-head"><h2 className="sr">{section.title}</h2>
        <Button variant="ghost" size="icon" className="section-toggle" aria-expanded={!section.collapsed} aria-label={section.collapsed ? `Expand ${section.title}` : `Collapse ${section.title}`} title={section.collapsed ? "Expand" : "Collapse"}
          onClick={() => change({ type: "collapse", section: s, collapsed: !section.collapsed }, section.collapsed ? "Section expanded" : "Section collapsed")}><ChevronDownIcon aria-hidden="true" className="section-chevron" /></Button>
        <div className="section-title-input"><TextInput id={`section-${s}`} aria-label="Section title" value={section.title} required maxLength={80} onChange={(e) => change({ type: "rename", section: s, title: e.target.value }, "Section renamed", `rename:${s}`)} /></div>
        <span className="section-count" aria-label={`${section.items.length} items`}>{section.items.length}</span>
        <div className="editor-section-tools">
          <Button variant="ghost" size="sm" data-testid="board-add-item" icon={<PlusIcon aria-hidden="true" />} onClick={() => openPicker(s)}>Add widget</Button>
          <Button variant="ghost" size="icon" aria-label="Move section up" title="Move section up" disabled={s === 0} onClick={() => change({ type: "move-section", section: s, to: s - 1 }, "Section moved up")}><ArrowUpIcon aria-hidden="true" /></Button>
          <Button variant="ghost" size="icon" aria-label="Move section down" title="Move section down" disabled={s === doc.sections.length - 1} onClick={() => change({ type: "move-section", section: s, to: s + 1 }, "Section moved down")}><ArrowDownIcon aria-hidden="true" /></Button>
          <Button variant="ghost" size="icon" aria-label={`Delete section ${section.title}`} title="Delete section" onClick={() => { change({ type: "delete-section", section: s }, "Section removed"); focusItem(Math.min(s, doc.sections.length - 2), 0); }}><Trash2Icon aria-hidden="true" /></Button>
        </div>
      </div>
      <div className="fold"><div><div className="canvas editing" data-canvas={s} style={canvasVars(height)}>
        {section.items.length === 0 && !placeholder && <div className="canvas-empty"><LayoutDashboardIcon aria-hidden="true" /><strong>Drag widgets here</strong><span>or add one from what Hobnail found.</span>
          <Button size="sm" variant="outline" icon={<PlusIcon aria-hidden="true" />} onClick={() => openPicker(s)}>Add widget</Button></div>}
        {placeholder && <div className="canvas-placeholder" style={cellVars(placeholder)} aria-hidden="true"><span>{placeholder.w} × {placeholder.h}</span></div>}
        {order.map((i) => {
          const item = section.items[i]; const at = saved[i];
          if (!item || !at) return null;
          const label = titleOf(s, i);
          const moving = drag?.mode === "move" && drag.s === s && drag.i === i;
          const resizing = drag?.mode === "resize" && drag.s === s && drag.i === i;
          const rect = moving ? at : rects[i] ?? at;
          return <EditorItem key={item.id ?? `item-${i}`} actions={actions} item={item} resolved={view.resolved.find((r) => r.id === item.id)} s={s} i={i}
            x={rect.x} y={rect.y} w={rect.w} h={rect.h} label={label} first={order[0] === i} last={order[order.length - 1] === i}
            moving={moving} resizing={resizing} selected={tilePanel?.s === s && tilePanel.i === i} added={added === `${s}:${i}`} />;
        })}
      </div></div></div>
    </section>; })}
    <p id="board-move-help" className="sr">Arrow keys move the tile one cell; Shift with arrow keys resizes it.</p>
    <Button className="add-section" data-testid="board-add-section" icon={<PlusIcon aria-hidden="true" />} disabled={doc.sections.length >= MAX_SECTIONS} onClick={() => change({ type: "section", title: "New section" }, "Section added")}>Add section</Button></fieldset>
    {panel?.kind === "board" && <BoardPanel doc={doc} change={change} onClose={closePanel} />}
    {tilePanel && panelItem && <TilePanel key={`${tilePanel.s}:${tilePanel.i}`} doc={doc} s={tilePanel.s} i={tilePanel.i} item={panelItem} title={titleOf(tilePanel.s, tilePanel.i)} min={minOf(tilePanel.s, tilePanel.i)} scoped={scoped}
      board={view.board.id} onOptions={() => void refresh()}
      change={change} onMove={(target) => {
        // Dropped below everything there; compaction lifts it into place.
        const y = rows(rectsOf(doc.sections[target]));
        change({ type: "transfer", section: tilePanel.s, item: tilePanel.i, toSection: target, x: 0, y }, `Moved to ${doc.sections[target]?.title ?? "section"}`);
        setPanel({ kind: "tile", s: target, i: doc.sections[target]?.items.length ?? 0 });
      }}
      onRemove={() => { change({ type: "delete", section: tilePanel.s, item: tilePanel.i }, `${titleOf(tilePanel.s, tilePanel.i)} removed`); setPanel(null); }}
      onClose={closePanel} />}
    </div>

    {layers}
  </div>;
}
