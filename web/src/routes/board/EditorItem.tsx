// One tile on the editor's canvas: its picture and its controls. Memoised,
// with plain values as props, so a drag redraws only the tiles whose place or
// state changed: drawing all of them again on every step of a drag made the
// editor lag. Its handlers are read from `actions` when an event happens, so
// the editor's new closures do not redraw it.
import { memo, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { flushSync } from "react-dom";
import { ArrowDownIcon, ArrowUpIcon, GripVerticalIcon, SlidersHorizontalIcon, Trash2Icon } from "lucide-react";
import type { BoardItem } from "../../api/gen/BoardItem.ts";
import type { ResolvedItem } from "../../api/gen/ResolvedItem.ts";
import { Button } from "../../ui/Button.tsx";
import { shrinkOut } from "../../ui/motion.ts";
import { cellVars } from "./look.ts";
import { Tile } from "./Tile.tsx";

/** The tile's picture changes only with its item and what the server resolved for it, not with its place. */
const Picture = memo(function Picture({ item, resolved }: { item: BoardItem; resolved: ResolvedItem | undefined }) {
  return <Tile inert item={item} resolved={resolved} />;
});

export interface ItemActions {
  /** A press on the tile itself: starts a move unless it landed on a control. */
  grab: (event: PointerEvent<HTMLElement>, s: number, i: number) => void;
  begin: (event: PointerEvent<HTMLElement>, s: number, i: number, mode: "move" | "resize") => void;
  key: (event: KeyboardEvent, s: number, i: number) => void;
  reorder: (s: number, i: number, by: -1 | 1) => void;
  customize: (s: number, i: number, open: boolean) => void;
  remove: (s: number, i: number) => void;
  dragging: () => boolean;
}

export interface EditorItemProps {
  /** Empty only until the editor's first layout effect. */
  actions: RefObject<ItemActions | null>;
  item: BoardItem;
  resolved: ResolvedItem | undefined;
  s: number; i: number;
  x: number; y: number; w: number; h: number;
  label: string;
  first: boolean; last: boolean;
  moving: boolean; resizing: boolean; selected: boolean; added: boolean;
}

export const EditorItem = memo(function EditorItem({ actions, item, resolved, s, i, x, y, w, h, label, first, last, moving, resizing, selected, added }: EditorItemProps) {
  const id = item.id ?? `item-${i}`;
  return <div data-key={id} className="canvas-item editable" data-section={s} data-item={i} style={cellVars({ x, y, w, h })}
    data-moving={moving ? "" : undefined} data-resizing={resizing ? "" : undefined} data-selected={selected ? "" : undefined} data-added={added ? "" : undefined}
    onPointerDown={(e) => actions.current?.grab(e, s, i)} onContextMenu={(e) => { if (actions.current?.dragging()) e.preventDefault(); }}>
    <Picture item={item} resolved={resolved} />
    <Button variant="ghost" size="icon" className="drag-handle" onKeyDown={(e) => actions.current?.key(e, s, i)} onPointerDown={(e) => { e.stopPropagation(); actions.current?.begin(e, s, i, "move"); }}
      aria-label={`Move ${label}`} aria-describedby="board-move-help" title="Drag to move; arrows move, Shift+arrows resize"><GripVerticalIcon aria-hidden="true" /></Button>
    <div className="tile-tools">
      <Button variant="ghost" size="icon" className="phone-only" aria-label={`Move ${label} earlier`} title="Move earlier" disabled={first} onClick={() => actions.current?.reorder(s, i, -1)}><ArrowUpIcon aria-hidden="true" /></Button>
      <Button variant="ghost" size="icon" className="phone-only" aria-label={`Move ${label} later`} title="Move later" disabled={last} onClick={() => actions.current?.reorder(s, i, 1)}><ArrowDownIcon aria-hidden="true" /></Button>
      <Button variant="ghost" size="icon" data-testid="tile-customize" aria-label={`Customize ${label}`} aria-pressed={selected} title="Customize" onClick={() => actions.current?.customize(s, i, !selected)}><SlidersHorizontalIcon aria-hidden="true" /></Button>
      <Button variant="ghost" size="icon" className="tool-remove" aria-label={`Remove ${label}`} title="Remove" onClick={(e) => {
        // The removal runs from the animation's end, outside a React event:
        // commit it now, so the focus move (next frame) finds the tile gone
        // instead of focusing the leaving tile and dropping focus to <body>.
        shrinkOut(e.currentTarget.closest<HTMLElement>(".canvas-item"), () => flushSync(() => actions.current?.remove(s, i)));
      }}><Trash2Icon aria-hidden="true" /></Button>
    </div>
    <span className="resize-handle" aria-hidden="true" title="Drag to resize" onPointerDown={(e) => { e.stopPropagation(); actions.current?.begin(e, s, i, "resize"); }} />
    {resizing && <span className="size-badge" aria-hidden="true">{w} × {h}</span>}
  </div>;
});
