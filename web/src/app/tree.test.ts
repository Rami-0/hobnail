import assert from "node:assert/strict";
import { test } from "node:test";

import type { ContainersView } from "../api/gen/ContainersView.ts";
import { filterTree, treeOf, treeRows, treeTotals } from "./tree.ts";
import { readFolded, readRail, readTreeOpen, readTreeQuery, settingsHref, writeFolded, writeRail, writeTreeOpen, writeTreeQuery, type KV } from "./prefs.ts";

const ctr = (name: string, stack: string, state = "running", label = "running") => ({
  name,
  title: name,
  image: `img/${name}`,
  stack,
  icon: null,
  link: null,
  dot: "ok",
  label,
  state,
  health: null,
  exit_code: null,
  restarts: 0,
  started_at: 1,
  created: 1,
  ports: [],
  cpu_pct: null,
  mem_bytes: null,
  attention: null,
});

const view = {
  groups: [
    { name: "shop", title: "Shop", icon: null, collapsed: false, running: 1, stopped: 1, containers: [ctr("web", "shop"), { ...ctr("db", "shop", "exited", "stopped"), exit_code: 1, attention: { severity: "warn", reason: "stopped, exit 1" } }] },
    { name: "tools", title: "Tools", icon: null, collapsed: false, running: 1, stopped: 0, containers: [{ ...ctr("proxy", "", "running", "unhealthy"), attention: { severity: "bad", reason: "unhealthy" } }] },
    { name: "calm", title: "Calm", icon: null, collapsed: false, running: 0, stopped: 1, containers: [ctr("old", "calm", "exited", "stopped")] },
    { name: "empty", title: "Empty", icon: null, collapsed: false, running: 0, stopped: 0, containers: [] },
  ],
  fetched_at: 1,
  docker_error: null,
  now: 1,
} as unknown as ContainersView;

test("tree: stacks with counts, worst problem and project flags; empty groups left out", () => {
  const t = treeOf(view);
  assert.deepEqual(
    t.map((s) => [s.name, s.running, s.total, s.trouble, s.project]),
    [
      // A non-zero exit is a problem (amber); a clean stop is not (live/problems.ts).
      ["shop", 1, 2, "warn", true],
      ["tools", 1, 1, "bad", false],
      ["calm", 0, 1, null, true],
    ],
  );
  assert.deepEqual(treeTotals(t), { running: 2, total: 4 });
  assert.equal(t[0]?.ctrs[0]?.search, "web shop img/web");
  assert.deepEqual(treeOf(null), []);
});

test("filter: a stack name keeps all its containers; otherwise only matches; empty stacks go", () => {
  const t = treeOf(view);
  assert.deepEqual(
    filterTree(t, "SHOP").map((f) => [f.stack.name, f.ctrs.map((c) => c.name)]),
    [["shop", ["web", "db"]]],
  );
  assert.deepEqual(
    filterTree(t, " img/pro ").map((f) => [f.stack.name, f.ctrs.map((c) => c.name)]),
    [["tools", ["proxy"]]],
  );
  assert.equal(filterTree(t, "nothing").length, 0);
  assert.equal(filterTree(t, "").length, 3);
});

test("rows: a line per stack, and its containers while it is open", () => {
  const all = filterTree(treeOf(view), "");
  assert.equal(treeRows(all, {}, false, null), 7);
  assert.equal(treeRows(all, { shop: true }, false, null), 5);
  // the open container's stack and a filter keep a folded stack open
  assert.equal(treeRows(all, { shop: true }, false, "db"), 7);
  assert.equal(treeRows(filterTree(treeOf(view), "web"), { shop: true }, true, null), 2);
});

function kv(init: Record<string, string> = {}): KV & { m: Map<string, string> } {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}

test("prefs: storage keys and formats", () => {
  const s = kv();
  writeRail(s, true);
  assert.equal(s.m.get("rh-side"), "rail");
  assert.ok(readRail(s));
  writeRail(s, false);
  assert.equal(s.m.get("rh-side"), "open");
  assert.ok(!readRail(s));
  writeFolded(s, "shop", true);
  writeFolded(s, "tools", true);
  writeFolded(s, "shop", false);
  assert.equal(s.m.get("rh-tree"), '{"tools":true}');
  assert.deepEqual(readFolded(kv({ "rh-tree": "[1]" })), {});
  assert.deepEqual(readFolded(kv({ "rh-tree": "{bad" })), {});
  assert.deepEqual(readFolded(kv({ "rh-tree": '{"a":true,"b":1}' })), { a: true });
  // The tree under Containers is folded until opened, and remembered.
  assert.ok(!readTreeOpen(s));
  writeTreeOpen(s, true);
  assert.equal(s.m.get("rh-tree-open"), "1");
  assert.ok(readTreeOpen(s));
  writeTreeOpen(s, false);
  assert.ok(!readTreeOpen(s));
  writeTreeQuery(s, "we");
  assert.equal(s.m.get("rh-tree-q"), "we");
  assert.equal(readTreeQuery(s), "we");
  assert.equal(settingsHref(kv({ "rh-set-tab": "integrations" })), "/settings/integrations");
  // A remembered tab that was removed falls back to General.
  assert.equal(settingsHref(kv({ "rh-set-tab": "widgets" })), "/settings");
  assert.equal(settingsHref(kv({ "rh-set-tab": "../x" })), "/settings");
  assert.equal(settingsHref(null), "/settings");
  const broken: KV = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  assert.ok(!readRail(broken));
  writeRail(broken, true);
  assert.deepEqual(readFolded(broken), {});
  assert.ok(!readTreeOpen(broken));
});


test("tree reuses unchanged stacks and rows across container changes", () => {
  const before = treeOf(view);
  const group = view.groups[0];
  assert.ok(group);
  const row = group.containers[0];
  assert.ok(row);
  const next = { ...view, groups: [{ ...group, containers: [{ ...row, title: "Changed" }, ...group.containers.slice(1)] }, ...view.groups.slice(1)] };
  const after = treeOf(next);
  assert.equal(treeOf(view)[0], before[0]);
  assert.equal(after[1], before[1]);
  assert.notEqual(after[0], before[0]);
  assert.equal(after[0]?.ctrs[1], before[0]?.ctrs[1]);
  assert.notEqual(after[0]?.ctrs[0], before[0]?.ctrs[0]);
  assert.equal(filterTree(after, "db")[0]?.ctrs[0], before[0]?.ctrs[1]);
});
