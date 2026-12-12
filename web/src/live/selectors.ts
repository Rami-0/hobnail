// Build the index once per immutable, structurally shared containers view.
import type { ContainersView } from "../api/gen/ContainersView.ts";
import type { ContainerRow } from "../api/gen/ContainerRow.ts";
const indexes = new WeakMap<ContainersView, Map<string, ContainerRow>>();
export function containerRow(view: ContainersView | null, name: string | null): ContainerRow | null | undefined {
  if (!name) return null;
  if (!view) return undefined; // The initial read has not answered yet.
  let index = indexes.get(view);
  if (!index) {
    index = new Map(view.groups.flatMap((group) => group.containers.map((row) => [row.name, row] as const)));
    indexes.set(view, index);
  }
  return index.get(name) ?? null;
}
export const containerNames = (view: ContainersView | null) => view?.groups.flatMap((group) => group.containers.map((row) => row.name)).join("\0");
