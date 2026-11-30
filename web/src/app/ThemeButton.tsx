import { Button } from "../ui/Button.tsx";
// Cycle through the themes and announce the new choice with a toast.
import { ContrastIcon, FlameIcon, MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";

import { toast } from "../ui/toast.ts";
import { ms, still } from "../ui/motion.ts";
import { currentTheme, nextTheme, setTheme, subscribeTheme, THEME_LABEL, THEME_NAME, type Theme } from "./theme.ts";

const ICON: Record<Theme, ReactNode> = {
  auto: <MonitorIcon aria-hidden="true" />,
  dark: <MoonIcon aria-hidden="true" />,
  light: <SunIcon aria-hidden="true" />,
  ember: <FlameIcon aria-hidden="true" />,
  contrast: <ContrastIcon aria-hidden="true" />,
};

let gone: (() => void) | null = null;
let running: ViewTransition | null = null;

/**
 * Apply a theme, remember it and say so. With View Transitions and motion
 * on, the new colours spread in a circle from `from` (the button pressed);
 * a second press while one spreads finishes the first at once.
 */
export function chooseTheme(t: Theme, from?: Element | null): void {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => ViewTransition };
  if (!doc.startViewTransition || still() || document.hidden) setTheme(t);
  else {
    running?.skipTransition();
    const r = from?.getBoundingClientRect();
    const x = r ? r.left + r.width / 2 : innerWidth / 2;
    const y = r ? r.top + r.height / 2 : 0;
    const vt = doc.startViewTransition(() => setTheme(t));
    running = vt;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    vt.ready.then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: ms(650), easing: "cubic-bezier(.4,0,.2,1)", pseudoElement: "::view-transition-new(root)" },
      );
    }).catch(() => {});
    void vt.finished.finally(() => { if (running === vt) running = null; });
  }
  gone?.();
  gone = toast(`Theme: ${THEME_LABEL[t]}`, { kind: "info", ms: 2500 });
}

export function ThemeButton() {
  const theme = useSyncExternalStore(subscribeTheme, currentTheme, currentTheme);
  const next = nextTheme(theme);
  return (
    <Button variant="ghost"
      type="button"
      className="icon-btn"
      data-testid="theme"
      aria-label={`Theme: ${THEME_NAME[theme]}. Click for ${THEME_NAME[next]}`}
      title={`Theme: ${THEME_NAME[theme]} (click for ${THEME_NAME[next]})`}
      onClick={(e) => chooseTheme(next, e.currentTarget)}
    >
      {ICON[theme]}
    </Button>
  );
}
