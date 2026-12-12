// What a "problem" is, once, for every count that says so
// (docs/features/containers.md, "Problems"): the tab title and favicon, the
// Containers table's Problems chip and filter, the Home board's headline,
// ribbon and Needs attention, and the sidebar's stack dots. Tested in
// problems.test.ts.
//
// A problem is a container that needs its owner: one whose row carries
// `attention` (src/read_model/mod.rs `CardView::attention`, mirrored by
// `statusOf` in format/index.ts). That is red (unhealthy, restarting, dead)
// and amber (starting, paused, stopped with a non-zero exit, two or more
// exits in the last hour). A clean stop without repeated exits is not a problem.
// Firing alerts are a different thing and are counted as "alerts" or
// "firing", never as problems.
import type { ContainerRow } from "../api/gen/ContainerRow.ts";
import type { ContainersView } from "../api/gen/ContainersView.ts";

type Attention = Pick<ContainerRow, "attention">;

/** The one rule: a container is a problem when it needs its owner. */
export function isProblem(row: Attention): boolean {
  return Boolean(row.attention);
}

/** How many containers in the view are problems. */
export function problemCount(view: Pick<ContainersView, "groups"> | null): number {
  let n = 0;
  for (const g of view?.groups ?? []) for (const c of g.containers) if (isProblem(c)) n++;
  return n;
}

/** The worst problem among `rows`: red before amber, null when none. */
export function worstProblem(rows: readonly Attention[]): "bad" | "warn" | null {
  let worst: "warn" | null = null;
  for (const row of rows) {
    if (row.attention?.severity === "bad") return "bad";
    if (row.attention) worst = "warn";
  }
  return worst;
}
