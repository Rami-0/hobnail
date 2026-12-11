import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContainersView } from "../api/gen/ContainersView.ts";
import type { ContainerRow } from "../api/gen/ContainerRow.ts";
import { containerNames, containerRow } from "./selectors.ts";

test("per-tile snapshots invalidate one of 40 tiles for one changed row", () => {
  const rows = Array.from({ length: 40 }, (_, i) => ({ name: `app${i}`, title: `App ${i}` }) as ContainerRow);
  const view = { groups: [{ containers: rows }] } as ContainersView;
  const previous = rows.map((row) => containerRow(view, row.name));
  const group = view.groups[0];
  assert.ok(group);
  const next = { ...view, groups: [{ ...group, containers: rows.map((row, i) => i === 7 ? { ...row, title: "Changed" } : row) }] };
  // useSyncExternalStore renders only changed snapshots; the old full-view
  // subscription invalidated all 40 on this same event.
  const renders = rows.filter((row, i) => !Object.is(previous[i], containerRow(next, row.name))).length;
  assert.equal(renders, 1);
  assert.equal(containerNames(view), containerNames(next));
  assert.equal(containerRow(null, "app0"), undefined);
  assert.equal(containerRow(next, "missing"), null);
  assert.equal(containerRow(next, null), null);
  assert.equal(containerRow({ ...view, groups: [] }, "app0"), null);
});
