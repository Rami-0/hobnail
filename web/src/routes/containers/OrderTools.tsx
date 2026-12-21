import { ArrowDownIcon, ArrowUpIcon, GripVerticalIcon, PinIcon } from "lucide-react";
import { createContext, useContext } from "react";
import { Button } from "../../ui/Button.tsx";
import { startDrag } from "./drag.ts";
import { moveWithin, togglePin, type editPeers, type Order } from "./order.ts";

interface Controls {
  order: Order;
  change: (order: Order, announcement: string) => void;
  editing: ReturnType<typeof editPeers> | null;
}

export const OrderContext = createContext<Controls | null>(null);

interface Item {
  name: string;
  title: string;
  stack?: boolean;
}

export function OrderTools({ name, title, stack = false }: Item) {
  const controls = useContext(OrderContext);
  if (!controls) return null;
  const { order, change, editing } = controls;
  const pins = stack ? "stackPins" : "rowPins";
  const pinned = order[pins].includes(name);
  const label = `${stack ? "stack" : "container"} ${title}${title === name ? "" : ` (${name})`}`;
  const pinLabel = `${pinned ? "Unpin" : "Pin"} ${label}`;
  const peers = (stack ? editing?.stacks : editing?.rows)?.get(name) ?? [];
  const index = peers.indexOf(name);
  const move = (target: string) => {
    const key = pinned ? pins : stack ? "stacks" : editing?.flat ? "flat" : "rows";
    const next = moveWithin(order[key], peers, name, target);
    if (next !== order[key]) change({ ...order, [key]: next }, `Moved ${label} to position ${peers.indexOf(target) + 1} of ${peers.length}.`);
  };
  const arrow = (up: boolean) => {
    const target = peers[index + (up ? -1 : 1)];
    const text = `Move ${label} ${up ? "up" : "down"}`;
    return <Button size="icon" variant="ghost" aria-label={text} title={text} aria-disabled={target === undefined}
      onClick={(event) => {
        if (target === undefined) return;
        const button = event.currentTarget;
        move(target);
        // A DOM move can drop focus. Keep repeated keyboard moves on this item.
        if (event.detail === 0) requestAnimationFrame(() => {
          button.focus({ preventScroll: true });
          button.scrollIntoView({ block: "nearest" });
        });
      }}>
      {up ? <ArrowUpIcon aria-hidden="true" /> : <ArrowDownIcon aria-hidden="true" />}
    </Button>;
  };
  return <>
    {editing && <span className="order-grip" aria-hidden="true" title={peers.length > 1 ? `Drag to move ${label}` : undefined}
      onPointerDown={(e) => startDrag(e.nativeEvent, e.currentTarget, stack, peers, index, move)}>
      {peers.length > 1 && <GripVerticalIcon />}
    </span>}
    <span className="order-tools">
      <Button size="icon" variant="ghost" className="pin-item" aria-pressed={pinned} aria-label={pinLabel} title={pinLabel}
        onClick={() => change(togglePin(order, stack, name), `${pinned ? "Unpinned" : "Pinned"} ${label}.`)}>
        <PinIcon aria-hidden="true" />
      </Button>
      {editing && <>{arrow(true)}{arrow(false)}</>}
    </span>
  </>;
}
