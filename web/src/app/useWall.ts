// Wall mode's browser side: `<html data-wall>` for the CSS, the screen wake
// lock while the board shows, and the session checked again when the live
// stream drops, so a wall left running whose session ended lands on the
// normal sign-in redirect (App.tsx) instead of going stale.
//
// The wake lock is progressive: browsers offer it only in a secure context
// (HTTPS or localhost), so over plain HTTP on a LAN the screen follows its
// own sleep settings. The browser drops the lock when the tab is hidden; it
// is asked for again on return and released when wall mode ends.
import { useEffect, useLayoutEffect } from "react";

import { refreshSession } from "../api/session.ts";
import { useLiveStatus } from "../live/index.ts";

export function useWall(on: boolean): void {
  useLayoutEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    root.dataset.wall = "";
    return () => { delete root.dataset.wall; };
  }, [on]);

  useEffect(() => {
    if (!on || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let asking = false;
    let done = false;
    const ask = () => {
      if (done || asking || lock || document.hidden) return;
      asking = true;
      navigator.wakeLock.request("screen").then((l) => {
        asking = false;
        if (done) { void l.release().catch(() => undefined); return; }
        lock = l;
        l.addEventListener("release", () => { if (lock === l) lock = null; });
      }, () => { asking = false; });
    };
    const onVisible = () => { if (!document.hidden) ask(); };
    ask();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      done = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => undefined);
      lock = null;
    };
  }, [on]);

  const live = useLiveStatus();
  useEffect(() => {
    if (on && live === "reconnecting") void refreshSession();
  }, [on, live]);
}
