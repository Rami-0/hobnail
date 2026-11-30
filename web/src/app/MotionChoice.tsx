// The motion setting (Lively / Calm / Off), per browser like the theme:
// Settings › Appearance and the Account page show it. Applies at once.
import { useSyncExternalStore } from "react";

import { Button } from "../ui/Button.tsx";
import { MOTION_LABEL, MOTIONS, currentMotion, setMotion, subscribeMotion } from "../ui/motion.ts";
import { Note } from "../ui/Note.tsx";
import { SegThumb } from "../ui/SegThumb.tsx";

const HINT = {
  lively: "Things glide and spring a little.",
  calm: "Shorter and without overshoot.",
  off: "Nothing moves; changes happen at once.",
} as const;

function reduced(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

export function MotionChoice() {
  const m = useSyncExternalStore(subscribeMotion, currentMotion, currentMotion);
  return <section className="settings-section" data-testid="motion-setting">
    <header><h2>Motion</h2><p className="muted">How much the interface moves, in this browser. {HINT[m]}</p></header>
    <div className="seg" role="group" aria-label="Motion">
      <SegThumb />
      {MOTIONS.map((v) => <Button key={v} variant="ghost" data-motion={v} aria-pressed={m === v} onClick={() => setMotion(v)}>{MOTION_LABEL[v]}</Button>)}
    </div>
    {reduced() && <Note kind="info">This device asks for reduced motion, so nothing moves whatever is chosen here.</Note>}
  </section>;
}
