// "What can I reclaim?": the Docker disk summary (GET /api/v1/docker/disk)
// as rows, a headline and the prune commands a person can copy. Hobnail
// never runs them. Pure: the Host section and the board tile draw from here.
import type { DiskCategory } from "../../api/gen/DiskCategory.ts";
import type { DiskSummary } from "../../api/gen/DiskSummary.ts";
import { bytes } from "../../format/index.ts";

/** Ask for the result while a background measurement is running. */
export const MEASURING_POLL_MS = 4000;
export const DISK_PATH = "/api/v1/docker/disk";
/** The section's id on the Host page. */
export const DISK_ID = "docker-disk";
export const DISK_HREF = `/app/host?tab=storage#${DISK_ID}`;
/** Whether this account gets Docker's disk use at all: not with board-scoped
 * access (no Host page), not while `[docker] enabled = false` (the server
 * refuses with `docker_disabled` and never asks the socket). The Host
 * section, the palette item and the board tile all ask here. */
export function diskAvailable(boot: { scoped: boolean; features: { docker: boolean } } | null | undefined): boolean {
  return !!boot && !boot.scoped && boot.features.docker;
}

/** The server measures again on `?refresh=1` only after this long. */
export const REFRESH_GAP_S = 60;

export type DiskKey = "images" | "containers" | "volumes" | "build_cache";

export interface DiskRow {
  key: DiskKey;
  label: string;
  /** "4 images, 2 in use". */
  detail: string;
  size: number;
  reclaimable: number;
  /** Reclaimable share of the category's size, 0..1. */
  share: number;
  unknown: boolean;
}

export interface PruneCommand {
  key: DiskKey;
  label: string;
  command: string;
  /** What it removes, in a few words. */
  note: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const ROWS: { key: DiskKey; label: string; noun: [string, string?]; active: string }[] = [
  { key: "images", label: "Images", noun: ["image"], active: "in use" },
  { key: "containers", label: "Containers", noun: ["container"], active: "running" },
  { key: "volumes", label: "Volumes", noun: ["volume"], active: "in use" },
  { key: "build_cache", label: "Build cache", noun: ["record"], active: "in use" },
];

/** One row per category, in `docker system df`'s order. */
export function diskRows(summary: DiskSummary): DiskRow[] {
  return ROWS.map(({ key, label, noun, active }) => {
    const c: DiskCategory = summary[key];
    return {
      key, label,
      detail: c.count ? `${plural(c.count, ...noun)}, ${c.active} ${active}` : `No ${noun[1] ?? `${noun[0]}s`}`,
      size: c.size,
      reclaimable: c.reclaimable,
      share: c.size > 0 ? Math.min(1, c.reclaimable / c.size) : 0,
      unknown: c.unknown,
    };
  });
}

/** Docker's whole footprint as the four categories add it up. */
export const totalSize = (summary: DiskSummary) =>
  summary.images.size + summary.containers.size + summary.volumes.size + summary.build_cache.size;

/** Some figure was not sized by Docker: the totals are a lower bound. */
export const partial = (summary: DiskSummary) => diskRows(summary).some((row) => row.unknown);

/** "You can reclaim 1.6 GiB" ("at least" when Docker left sizes out). */
export function headline(summary: DiskSummary): string {
  if (summary.reclaimable <= 0) return "Nothing to reclaim";
  return `You can reclaim ${partial(summary) ? "at least " : ""}${bytes(summary.reclaimable)}`;
}

/** The commands for categories with something to reclaim; the image one
 * also when unused images are listed. */
export function pruneCommands(summary: DiskSummary): PruneCommand[] {
  const all: PruneCommand[] = [
    { key: "images", label: "Remove unused images", command: "docker image prune -a", note: "Every image no container uses, tagged or not." },
    { key: "build_cache", label: "Remove build cache", command: "docker builder prune", note: "Build cache no build is using." },
    { key: "containers", label: "Remove stopped containers", command: "docker container prune", note: "Every container that is not running, with its writable layer." },
    { key: "volumes", label: "Remove unused volumes", command: "docker volume prune", note: "Anonymous volumes nothing mounts. Named volumes can hold data: add --all only when you are sure." },
  ];
  return all.filter(({ key }) => summary[key].reclaimable > 0 || (key === "images" && summary.unused_image_count > 0));
}

/** The tile's lines: the categories with something to reclaim, largest first. */
export function tileRows(summary: DiskSummary, max = 4): DiskRow[] {
  return diskRows(summary).filter((row) => row.reclaimable > 0)
    .toSorted((a, b) => b.reclaimable - a.reclaimable).slice(0, max);
}

/** The server asks again on `?refresh=1` after a failure only after this long. */
export const RETRY_GAP_S = 10;

/** When asking again would reach Docker (server unix seconds): a failure
 * (its time as seen here) ten seconds on, else the summary a minute on;
 * null with neither. */
export function nextAsk(dataAt: number | null, failedAt: number | null): number | null {
  if (failedAt !== null) return failedAt + RETRY_GAP_S;
  return dataAt === null ? null : dataAt + REFRESH_GAP_S;
}
