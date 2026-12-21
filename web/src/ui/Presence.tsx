// A hidden marker, rendered first inside a layer, that makes the layer
// open with its entry and leave the same way (presence.ts).
import { useLayoutEffect, useRef } from "react";

import { entryFor, type LayerKind } from "./motion.ts";
import { enter, leave } from "./presence.ts";

export interface PresenceProps {
  kind: LayerKind;
  /** Other elements that come and go with it (a dialog's backdrop). */
  with?: (layer: HTMLElement) => HTMLElement[];
}

export function Presence({ kind, with: also }: PresenceProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const props = useRef({ kind, also });
  useLayoutEffect(() => {
    const layer = ref.current?.parentElement;
    if (!layer) return;
    const { kind: k, also: a } = props.current;
    const others = a?.(layer) ?? [];
    enter(layer, k, entryFor(k));
    for (const o of others) enter(o, "backdrop", entryFor("backdrop"));
    return () => leave(layer, others);
  }, []);
  return <span ref={ref} hidden data-presence="" />;
}
