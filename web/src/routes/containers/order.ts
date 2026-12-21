import type { Section } from "./view.ts";

// Docker names are unique across stacks. One list suffices for the order
// within stacks, with a separate list for the flat view.
export interface Order {
  stackPins: string[];
  rowPins: string[];
  stacks: string[];
  rows: string[];
  flat: string[];
}

export function readOrder(value: unknown): Order {
  const stored = value && typeof value === "object" ? value as Record<string, unknown> : {};
  function list(key: keyof Order): string[] {
    const items = stored[key];
    return Array.isArray(items) ? [...new Set(items.filter((s): s is string => typeof s === "string"))] : [];
  }
  return { stackPins: list("stackPins"), rowPins: list("rowPins"), stacks: list("stacks"), rows: list("rows"), flat: list("flat") };
}

export function togglePin(order: Order, stack: boolean, name: string): Order {
  const key = stack ? "stackPins" : "rowPins";
  const pins = order[key];
  return { ...order, [key]: pins.includes(name) ? pins.filter((n) => n !== name) : [...pins, name] };
}

function rank(pins: string[], manual?: string[]) {
  const positions = new Map<string, number>();
  for (const name of [...pins, ...(manual ?? [])]) {
    if (!positions.has(name)) positions.set(name, positions.size);
  }
  return (name: string) => positions.get(name) ?? positions.size;
}

// Apply after numeric stack ranking and the hover freeze. A pinned, idle
// container must not change which stack leads a CPU sort.
export function arrange(sections: Section[], order: Order, custom: boolean): Section[] {
  if (!custom && !order.stackPins.length && !order.rowPins.length) return sections;
  const stack = rank(order.stackPins, custom ? order.stacks : undefined);
  const row = rank(order.rowPins, custom ? (sections[0]?.group ? order.rows : order.flat) : undefined);
  return sections
    .toSorted((a, b) => stack(a.group?.name ?? "") - stack(b.group?.name ?? ""))
    .map(({ group, rows }) => ({ group, rows: rows.toSorted((a, b) => row(a.name) - row(b.name)) }));
}

const append = (saved: string[], names: string[]) => [...new Set([...saved, ...names])];

/** Include new arrivals at the end. Keep slots for temporarily missing names. */
export function completeOrder(order: Order, sections: Section[]): Order {
  const names = sections.flatMap((s) => s.rows.map((r) => r.name));
  if (!sections[0]?.group) return { ...order, flat: append(order.flat, names) };
  return {
    ...order,
    stacks: append(order.stacks, sections.flatMap((s) => s.group ? [s.group.name] : [])),
    rows: append(order.rows, names),
  };
}

/** Only permute visible peers. Filtered, offline and other stacks' entries
 * keep their slots, even when the user moves the first or last match. */
export function moveWithin(saved: string[], peers: string[], from: string, to: string): string[] {
  const start = peers.indexOf(from);
  const end = peers.indexOf(to);
  if (start < 0 || end < 0 || start === end) return saved;
  const moved = peers.slice();
  moved.splice(start, 1);
  moved.splice(end, 0, from);
  const visible = new Set(peers);
  let i = 0;
  return saved.map((name) => visible.has(name) ? moved[i++] ?? name : name);
}

/** Each item can trade places only with siblings in the same pin group. */
export function editPeers(order: Order, sections: Section[]) {
  const rows = new Map<string, string[]>();
  const stacks = new Map<string, string[]>();
  const rowPins = new Set(order.rowPins);
  const stackPins = new Set(order.stackPins);
  const pinnedStacks: string[] = [];
  const otherStacks: string[] = [];
  for (const section of sections) {
    if (section.group) {
      const name = section.group.name;
      const peers = stackPins.has(name) ? pinnedStacks : otherStacks;
      peers.push(name);
      stacks.set(name, peers);
    }
    const pinned: string[] = [];
    const others: string[] = [];
    for (const { name } of section.rows) {
      const peers = rowPins.has(name) ? pinned : others;
      peers.push(name);
      rows.set(name, peers);
    }
  }
  return { stacks, rows, flat: !sections[0]?.group };
}

/** Project the dragged item onto its possible resting positions. A neighbor
 * gives up its slot once the dragged edge has crossed half its height.
 * Use the original sizes so an animating neighbor never changes the target. */
export function dropSlot(heights: number[], from: number, delta: number): { index: number; offset: number } {
  const direction = delta < 0 ? -1 : 1;
  let index = from;
  let offset = 0;
  for (let i = from + direction; i >= 0 && i < heights.length; i += direction) {
    const height = heights[i] ?? 0;
    if (Math.abs(delta) < offset + height / 2) break;
    index = i;
    offset += height;
  }
  return { index, offset: offset ? offset * direction : 0 };
}
