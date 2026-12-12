// The one definition of a problem (problems.ts), and every count that says
// "problem" or "need you" agreeing with it.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContainerRow } from "../api/gen/ContainerRow.ts";
import type { ContainersView } from "../api/gen/ContainersView.ts";
import type { GroupRow } from "../api/gen/GroupRow.ts";
import { treeOf } from "../app/tree.ts";
import { headline, problems, ribbonKey } from "../boards/headline.ts";
import { allAttention, attentionCounts, hiddenAttention } from "../boards/hobnail.ts";
import { statusOf, type StatusIn } from "../format/index.ts";
import { counts, DEFAULT_VIEW, select } from "../routes/containers/view.ts";
import { isProblem, problemCount, worstProblem } from "./problems.ts";

/** A row as the server builds it from Docker's state (statusOf is its twin). */
function row(name: string, stack: string, docker: Partial<StatusIn> = {}): ContainerRow {
  const s: StatusIn = { state: "running", health: null, exit_code: null, die_events_last_hour: 0, ...docker };
  const out = statusOf(s);
  return {
    name, title: name, image: `img/${name}`, stack, icon: null, link: null,
    dot: out.dot, label: out.label, state: s.state, health: s.health,
    exit_code: out.row_exit_code, restarts: out.row_restarts,
    started_at: null, created: 0, ports: [], cpu_pct: null, mem_bytes: null,
    attention: out.attention,
  } as unknown as ContainerRow;
}

// Every case the definition decides, by Docker state.
const CASES: [ContainerRow, boolean][] = [
  [row("fine", "a"), false],
  [row("healthy", "a", { health: "healthy" }), false],
  [row("one-exit", "a", { die_events_last_hour: 1 }), false],
  [row("clean-stop", "a", { state: "exited", exit_code: 0 }), false],
  [row("created", "a", { state: "created" }), false],
  [row("sick", "b", { health: "unhealthy" }), true],
  [row("loop", "b", { state: "restarting" }), true],
  [row("gone", "b", { state: "dead" }), true],
  [row("booting", "c", { health: "starting" }), true],
  [row("held", "c", { state: "paused" }), true],
  [row("crashed", "c", { state: "exited", exit_code: 137 }), true],
  [row("flappy", "c", { die_events_last_hour: 3 }), true],
];

const group = (name: string, rows: ContainerRow[]) => ({
  name, title: name, icon: null, collapsed: false,
  running: rows.filter((r) => r.state === "running").length,
  stopped: rows.filter((r) => r.state !== "running").length,
  containers: rows,
}) as unknown as GroupRow;
const groups = ["a", "b", "c"].map((s) => group(s, CASES.map(([r]) => r).filter((r) => r.stack === s)));
const view = { groups, fetched_at: 1, docker_error: null, now: 1 } as unknown as ContainersView;
const rows = groups.flatMap((g) => g.containers);
const EXPECTED = CASES.filter(([, p]) => p).length;

test("a problem is a container that needs its owner: red or amber, never a clean stop", () => {
  for (const [r, want] of CASES) assert.equal(isProblem(r), want, r.name);
  assert.equal(problemCount(view), 7);
  assert.equal(problemCount(null), 0);
  assert.equal(worstProblem(groups[0]?.containers ?? []), null);
  assert.equal(worstProblem(groups[1]?.containers ?? []), "bad");
  assert.equal(worstProblem(groups[2]?.containers ?? []), "warn");
});

test("every surface counts the same problems (UXO-03)", () => {
  // The tab title and favicon (Shell.tsx) show problemCount.
  assert.equal(problemCount(view), EXPECTED);
  // The Containers table: the Problems chip and the rows its filter keeps.
  assert.equal(counts(groups).problem, EXPECTED);
  const filtered = select(groups, { ...DEFAULT_VIEW, state: "problem" }, 1);
  assert.equal(filtered.flatMap((s) => s.rows).length, EXPECTED);
  // Home: the headline's "need you", the ribbon's key, Needs attention.
  assert.equal(problems(rows).length, EXPECTED);
  // The legend separates red problems and amber warnings, using the same set.
  const attention = ribbonKey(rows).filter((entry) => entry.section === "attention");
  assert.deepEqual(attention.map((entry) => [entry.tone, entry.label]), [["bad", "3 need you"], ["warn", "4 warnings"]]);
  assert.equal(attention.reduce((n, entry) => n + Number.parseInt(entry.label, 10), 0), EXPECTED);
  const h = headline(rows).parts.map((p) => "text" in p ? p.text : `[${p.name}]`).join("");
  assert.match(h, new RegExp(`and ${EXPECTED - 2} others need you`));
  const overview = { running: 0, stopped: 0, problems: 0, firing: 4 };
  const c = attentionCounts(groups, overview);
  assert.equal(c.problems, EXPECTED);
  // Firing alerts stay their own number, never added to the problems.
  assert.equal(c.firing, 4);
  assert.equal(allAttention([], groups).length, EXPECTED);
  // The sidebar: a stack has a dot exactly when it holds a problem.
  assert.deepEqual(treeOf(view).map((s) => [s.name, s.trouble]), [["a", null], ["b", "bad"], ["c", "warn"]]);
});

test("Needs attention footer never counts alerts or recovered events as more problems", () => {
  const current = allAttention([], groups);
  const other = { name: "host", title: "Host", container: false, reason: "alert", severity: "bad", detail: "CPU", href: "/app/alerts", since: null, probe: null };
  const recovered = { ...other, name: "fine", container: true, reason: "recovered" };
  const first = current[0];
  assert.ok(first);
  const items = [first, other, recovered, ...current.slice(1)];
  assert.deepEqual(hiddenAttention(items, 1, groups, EXPECTED), { problems: 6, other: 2 });
  assert.deepEqual(hiddenAttention(items, 3, groups, EXPECTED), { problems: 6, other: 0 });
  assert.deepEqual(hiddenAttention(items, items.length, groups, EXPECTED), { problems: 0, other: 0 });
});

test("two exits need attention even after a clean stop; one exit does not", () => {
  assert.equal(isProblem(row("twice", "a", { die_events_last_hour: 2 })), true);
  assert.equal(isProblem(row("clean-flappy", "a", { state: "exited", exit_code: 0, die_events_last_hour: 2 })), true);
  assert.equal(isProblem(row("clean-once", "a", { state: "exited", exit_code: 0, die_events_last_hour: 1 })), false);
});
