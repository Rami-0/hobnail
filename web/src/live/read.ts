import { useEffect, useRef, useState } from "react";
import { api } from "../api/session.ts";
import { onConfigChange, watchReadTopic, type ReadTopic } from "./runtime.ts";

type ScheduleCommit = (commit: () => void) => () => void;

/** `nudge`: a value whose change refetches (debounced; the data on screen stays until the answer).
 * `pollMs`: how often to read again while the page shows; a new value
 * restarts that timer and does not read at once. */
export function useRead<T>(path: string | null, topic?: ReadTopic, pollMs?: number, schedule?: ScheduleCommit, nudge?: unknown) {
  const reload = useRef<(() => void) | null>(null);
  const [result, setResult] = useState<{ path: string | null; data: T | null; error: string; errorCode?: string }>({ path, data: null, error: "" });
  if (result.path !== path) setResult({ path, data: null, error: "" });
  useEffect(() => {
    if (!path) return;
    const lifetime = new AbortController();
    let revision = 0;
    let cancelCommit: (() => void) | undefined;
    const load = (refresh: boolean) => {
      const current = ++revision;
      cancelCommit?.();
      void api.get<T>(path, { signal: lifetime.signal }).then((res) => {
        if (lifetime.signal.aborted || revision !== current) return;
        const commit = () => {
          if (res.kind === "ok") setResult({ path, data: res.data, error: "" });
          else setResult((previous) => ({
            path, data: previous.path === path ? previous.data : null, error: res.message, errorCode: "code" in res ? res.code : undefined,
          }));
        };
        if (refresh && schedule) cancelCommit = schedule(commit);
        else commit();
      });
    };
    const refetch = () => load(true);
    reload.current = refetch;
    load(false);
    const config = onConfigChange(refetch);
    let pending: number | undefined;
    const live = topic ? watchReadTopic(topic, () => {
      if (pending !== undefined) return;
      pending = window.setTimeout(() => { pending = undefined; refetch(); }, 500);
    }) : null;
    return () => { reload.current = null; lifetime.abort(); cancelCommit?.(); config(); live?.(); window.clearTimeout(pending); };
  }, [path, topic, schedule]);
  // Its own effect: a tile that polls faster after a failure (and slower
  // again after a success) changes only the timer, not one extra read.
  useEffect(() => {
    if (!path || !pollMs) return;
    const timer = window.setInterval(() => { if (!document.hidden) reload.current?.(); }, pollMs);
    return () => window.clearInterval(timer);
  }, [path, pollMs]);
  const nudged = useRef(nudge);
  useEffect(() => {
    if (nudged.current === nudge) return;
    nudged.current = nudge;
    const timer = window.setTimeout(() => reload.current?.(), 800);
    return () => window.clearTimeout(timer);
  }, [nudge]);
  if (result.path !== path) return { data: null, error: "", stale: false };
  const stale = result.data !== null && !!result.error;
  return { data: result.data, errorCode: result.errorCode, error: stale ? `${result.error} Showing the last loaded data.` : result.error, stale };
}
