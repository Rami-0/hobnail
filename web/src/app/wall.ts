// Into and out of wall mode, one way for every control (the `w` key, Esc,
// the Exit button, the palette). Going in pushes an entry marked with the
// board it came from; going out on that same board steps back to it, so a
// round trip leaves history as it was and Back never lands in wall mode
// again. Otherwise (a wall opened from a link, or cycled to another board)
// going out replaces the wall's entry with the board.
import { boardHref } from "./paths.ts";
import { navigate } from "./router.ts";

type WallState = { rhWallFrom: string };

export function enterWall(board: string, cycle: number | null): void {
  const state: WallState = { rhWallFrom: boardHref(board) };
  navigate(boardHref(board, { cycle }), { state });
}

export function exitWall(board: string): void {
  const from = boardHref(board);
  const state = window.history.state as Partial<WallState> | null;
  if (state?.rhWallFrom === from) window.history.back();
  else navigate(from, { replace: true });
}
