// The container peek (Peek.tsx): which container's side sheet is open, and
// where it was opened from. A tiny store so a ribbon cell, a name in the
// headline, a memory map block or a container tile can open it without
// threading callbacks through the board.
import { useSyncExternalStore } from "react";

export interface PeekState { name: string }

let current: PeekState | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

/** Open (or switch) the peek on a container. */
export function openPeek(name: string): void {
  current = { name };
  emit();
}

export function closePeek(): void {
  if (!current) return;
  current = null;
  emit();
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const get = () => current;

export function usePeek(): PeekState | null {
  return useSyncExternalStore(subscribe, get, get);
}
