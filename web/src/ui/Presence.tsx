// A hidden marker, rendered first inside a layer, that makes the layer
// open with its entry and leave the same way (presence.ts).
import { useLayoutEffect, useRef } from "react";

import { entryFor, type LayerKind, type Rect } from "./motion.ts";
import { enter, leave } from "./presence.ts";

export interface PresenceProps {
  kind: LayerKind;
  /** Where it opens from (the control that opened it), for a dialog. */
  from?: () => Rect | null;
  /** Other elements that come and go with it (a dialog's backdrop). */
  with?: (layer: HTMLElement) => HTMLElement[];
}

export function Presence({ kind, from, with: also }: PresenceProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const props = useRef({ kind, from, also });
  useLayoutEffect(() => {
    const layer = ref.current?.parentElement;
    if (!layer) return;
    const { kind: k, from: f, also: a } = props.current;
    const others = a?.(layer) ?? [];
    enter(layer, k, entryFor(k, layer.getBoundingClientRect(), f?.() ?? null));
    for (const o of others) enter(o, "backdrop", entryFor("backdrop"));
    return () => leave(layer, others);
  }, []);
  return <span ref={ref} hidden data-presence="" />;
}
