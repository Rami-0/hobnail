// After a layer or a mode closes, focus goes back to the control that opened
// it. When that control was re-created (the board's read page after the
// editor) or nothing was focused (the palette opened from the keyboard),
// focus would stay on the page (R-10): it goes to the first shown match of
// `selector` instead, after the next frame. Focus already somewhere is left
// where it is.
export function refocus(selector: string): void {
  requestAnimationFrame(() => {
    const a = document.activeElement;
    if (a && a !== document.body && a !== document.documentElement) return;
    const el = Array.from(document.querySelectorAll<HTMLElement>(selector)).find((e) => e.getClientRects().length > 0 && !e.closest("[inert]"));
    el?.focus({ preventScroll: true });
  });
}
