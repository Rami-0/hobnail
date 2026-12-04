// The viewer's last visit, kept in this browser: what "since you last
// looked" counts from, for the activity widget and the Home greeting alike.

import { useEffect, useState } from "react";
import { local } from "../app/prefs.ts";
import { useBootstrap } from "../live/index.ts";
import { useRead } from "../live/read.ts";
import type { OverviewView } from "../api/gen/OverviewView.ts";
import { activityWindow, lookAgain, overviewPath, type Look } from "./hobnail.ts";

/** Where the last visit is remembered (the old Overview's key). */
const SEEN = "rh-seen";

const seconds = () => Math.floor(Date.now() / 1000);

function readSeen(): number {
  try {
    const value = Number(local()?.getItem(SEEN));
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

function markSeen(): void {
  try { local()?.setItem(SEEN, String(seconds())); } catch { /* storage disabled */ }
}

/**
 * This look at a page: the visit before it, read once when the page is
 * shown. With `mark`, leaving (another page, another tab, closing) is
 * remembered as the visit the next look counts from; a tab that comes back
 * after a while is a new look.
 */
export function useLook(mark = true): Look {
  const [look, setLook] = useState<Look>(() => ({ seen: readSeen(), at: seconds() }));
  useEffect(() => {
    if (!mark) return;
    const shown = () => {
      if (document.hidden) markSeen();
      else setLook((current) => lookAgain(current, readSeen(), seconds()));
    };
    addEventListener("pagehide", markSeen);
    document.addEventListener("visibilitychange", shown);
    return () => { markSeen(); removeEventListener("pagehide", markSeen); document.removeEventListener("visibilitychange", shown); };
  }, [mark]);
  return look;
}

/** What the Home greeting hears about a return: the look, and the crashes
 * since the visit before it (read once; none on a first visit, a moment
 * after the last one, or with board-scoped access). */
export function useReturn(home: boolean): { look: Look; crashes: number } {
  const boot = useBootstrap();
  const look = useLook(home);
  const win = activityWindow(look.seen, look.at);
  const { data } = useRead<OverviewView>(home && win.lastVisit && boot?.scoped === false ? overviewPath(win.since, false) : null);
  return { look, crashes: data?.crashes_since ?? 0 };
}
