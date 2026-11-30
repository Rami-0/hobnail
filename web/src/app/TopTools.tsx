// Page actions in the top bar (the sketch's board tools sit beside the
// crumbs): a page renders <TopTools> and its children appear in the shell's
// header slot. Nothing renders until the slot is there.
import { useLayoutEffect, useState, type ReactNode } from "react";

const find = () => typeof document === "undefined" ? null : document.getElementById("top-tools");
import { createPortal } from "react-dom";

export function TopTools({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(find);
  // The shell commits its header before a page's chunk loads; this only
  // catches a page drawn in the same commit as the shell.
  // eslint-disable-next-line react/set-state-in-effect
  useLayoutEffect(() => { if (!slot) setSlot(find()); }, [slot]);
  return slot ? createPortal(children, slot) : null;
}
