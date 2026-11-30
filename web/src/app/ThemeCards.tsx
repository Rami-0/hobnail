import { Button } from "../ui/Button.tsx";
import { THEMES, type Theme } from "./theme.ts";

// The five themes as preview cards (the sketch's themeCards): a miniature of
// the canvas, the sidebar, a card and the accent in each theme's colours.
// The page decides what a card sets (this browser's theme, the default for
// new browsers, the setup's default); `onPick` gets the card pressed, so the
// colours can spread from it (ThemeButton.chooseTheme).
const NAME: Record<Theme, [string, string]> = {
  auto: ["Auto", "Follows the system"],
  dark: ["Dark", "Graphite"],
  light: ["Light", "Paper"],
  ember: ["Ember", "Warm copper"],
  contrast: ["High contrast", "Black and white"],
};

export function ThemeCards({ value, onPick, label, disabled }: {
  value: Theme | null;
  onPick: (theme: Theme, from: HTMLElement) => void;
  label: string;
  disabled?: boolean;
}) {
  return <div className="themes" role="group" aria-label={label}>
    {THEMES.map((t) => <Button key={t} variant="ghost" className="theme-card" aria-pressed={value === t} disabled={disabled}
      data-theme-card={t} onClick={(e) => onPick(t, e.currentTarget)}>
      <span className={`swatch sw-${t}`} aria-hidden="true"><i /><i /><i /></span>
      <b>{NAME[t][0]}</b><small>{NAME[t][1]}</small>
    </Button>)}
  </div>;
}
