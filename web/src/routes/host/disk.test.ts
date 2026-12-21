import assert from "node:assert/strict";
import { test } from "node:test";
import type { DiskCategory } from "../../api/gen/DiskCategory.ts";
import type { DiskSummary } from "../../api/gen/DiskSummary.ts";
import { DISK_HREF, diskAvailable, diskRows, headline, nextAsk, partial, pruneCommands, tileRows, totalSize } from "./disk.ts";

const MB = 1_000_000;
const cat = (count: number, active: number, size: number, reclaimable: number, unknown = false): DiskCategory =>
  ({ count, active, size: size * MB, reclaimable: reclaimable * MB, unknown });

/** What the server sums from src/fixtures/system-df.json (fake-docker serves the same). */
const FIXTURE: DiskSummary = {
  images: cat(4, 2, 970, 420),
  containers: cat(4, 2, 47, 32),
  volumes: cat(3, 1, 1401, 601),
  build_cache: cat(3, 1, 800, 700),
  reclaimable: 1753 * MB,
  unused_images: [{ tag: "example/app:1.0", size: 250 * MB, created: 1_780_000_000 }, { tag: "<none> bbbb11112222", size: 120 * MB, created: 1_770_000_000 }],
  unused_image_count: 2,
};
const EMPTY: DiskSummary = {
  images: cat(0, 0, 0, 0), containers: cat(0, 0, 0, 0), volumes: cat(0, 0, 0, 0), build_cache: cat(0, 0, 0, 0),
  reclaimable: 0, unused_images: [], unused_image_count: 0,
};

test("rows follow docker system df, with counts in words and a reclaimable share", () => {
  const rows = diskRows(FIXTURE);
  assert.deepEqual(rows.map((r) => r.label), ["Images", "Containers", "Volumes", "Build cache"]);
  assert.deepEqual(rows.map((r) => r.detail), ["4 images, 2 in use", "4 containers, 2 running", "3 volumes, 1 in use", "3 records, 1 in use"]);
  assert.equal(rows[3]?.share, 700 / 800);
  assert.equal(totalSize(FIXTURE), (970 + 47 + 1401 + 800) * MB);
  // Nothing at all: no division by zero, plain words.
  const empty = diskRows(EMPTY);
  assert.deepEqual(empty.map((r) => r.share), [0, 0, 0, 0]);
  assert.equal(empty[0]?.detail, "No images");
  assert.equal(diskRows({ ...EMPTY, volumes: cat(1, 1, 0, 0) })[2]?.detail, "1 volume, 1 in use");
});

test("the headline says how much, and 'at least' when Docker left sizes out", () => {
  assert.equal(headline(FIXTURE), "You can reclaim 1.6 GiB");
  assert.equal(headline(EMPTY), "Nothing to reclaim");
  const unsized = { ...FIXTURE, volumes: cat(3, 1, 1401, 601, true) };
  assert.equal(partial(unsized), true);
  assert.equal(headline(unsized), "You can reclaim at least 1.6 GiB");
  assert.equal(partial(FIXTURE), false);
});

test("prune commands only for what has something to reclaim; volumes warn about named ones", () => {
  assert.deepEqual(pruneCommands(FIXTURE).map((c) => c.command),
    ["docker image prune -a", "docker builder prune", "docker container prune", "docker volume prune"]);
  assert.deepEqual(pruneCommands(EMPTY), []);
  const imagesOnly = { ...EMPTY, unused_image_count: 1 };
  assert.deepEqual(pruneCommands(imagesOnly).map((c) => c.key), ["images"]);
  assert.match(pruneCommands(FIXTURE).find((c) => c.key === "volumes")?.note ?? "", /Named volumes can hold data/);
  // Never a command that removes more than the listed prune does.
  for (const c of pruneCommands(FIXTURE)) assert.ok(!/--all|-f\b|--force|system prune/.test(c.command), c.command);
});

test("the tile lists the largest reclaimable categories and links to the Host section", () => {
  assert.deepEqual(tileRows(FIXTURE).map((r) => r.key), ["build_cache", "volumes", "images", "containers"]);
  assert.deepEqual(tileRows(FIXTURE, 2).map((r) => r.key), ["build_cache", "volumes"]);
  assert.deepEqual(tileRows(EMPTY), []);
  assert.equal(DISK_HREF, "/app/host?tab=storage#docker-disk");
});

test("asking again reaches Docker a minute after a summary, ten seconds after a failure", () => {
  assert.equal(nextAsk(null, null), null);
  assert.equal(nextAsk(1000, null), 1060);
  // A failure after a summary: the retry gap, not the summary's minute.
  assert.equal(nextAsk(1000, 1100), 1110);
  assert.equal(nextAsk(null, 1100), 1110);
});

const boot = (scoped: boolean, docker: boolean) => ({ scoped, features: { docker } });

test("Docker disk is offered only to unscoped accounts while Docker discovery is on", () => {
  assert.equal(diskAvailable(boot(false, true)), true);
  assert.equal(diskAvailable(boot(true, true)), false);
  assert.equal(diskAvailable(boot(false, false)), false, "[docker] enabled = false: no section, no palette item, no request");
  assert.equal(diskAvailable(null), false, "nothing is asked before the bootstrap arrives");
});
