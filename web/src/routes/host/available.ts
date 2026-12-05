import type { HostView } from "../../api/gen/HostView.ts";

/** Hobnail cannot see the host's /proc and /sys (a `docker run` without
 * the read-only mounts): no cores and no CPU reading at all. */
export const hostStatsUnavailable = (host: Pick<HostView, "cpu_cores" | "cpu_pct">): boolean =>
  host.cpu_cores === 0 && host.cpu_pct === null;
