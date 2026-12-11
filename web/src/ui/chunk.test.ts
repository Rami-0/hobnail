import assert from "node:assert/strict";
import { test } from "node:test";

import { isChunkError, RELOAD_GUARD_MS, RELOAD_KEY, reloadOnce } from "./chunk.ts";

test("chunk errors: failed dynamic imports in each engine and Vite's preload", () => {
  assert.ok(isChunkError(new TypeError("Failed to fetch dynamically imported module: http://h/assets/a.js")));
  assert.ok(isChunkError(new TypeError("error loading dynamically imported module: http://h/assets/a.js")));
  assert.ok(isChunkError(new TypeError("Importing a module script failed.")));
  assert.ok(isChunkError(new Error("Unable to preload CSS for /assets/a.css")));
  const named = new Error("Loading chunk 3 failed");
  named.name = "ChunkLoadError";
  assert.ok(isChunkError(named));
  assert.equal(isChunkError(new TypeError("Cannot read properties of null (reading 'map')")), false);
  assert.equal(isChunkError("dynamically imported module"), false);
  assert.equal(isChunkError(null), false);
});

function memory(): Pick<Storage, "getItem" | "setItem"> & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}

test("reloadOnce: reloads, then not again within the guard, then again after it", () => {
  const store = memory();
  let reloads = 0;
  const reload = () => void reloads++;
  assert.equal(reloadOnce(store, 1000, reload), true);
  assert.equal(store.map.get(RELOAD_KEY), "1000");
  assert.equal(reloadOnce(store, 1000 + RELOAD_GUARD_MS - 1, reload), false, "no loop");
  assert.equal(reloads, 1);
  assert.equal(reloadOnce(store, 1000 + RELOAD_GUARD_MS, reload), true);
  assert.equal(reloads, 2);
});

test("reloadOnce: no storage, or storage that throws, never reloads on its own", () => {
  let reloads = 0;
  const reload = () => void reloads++;
  assert.equal(reloadOnce(null, 1000, reload), false);
  const throwing = { getItem: () => { throw new Error("denied"); }, setItem: () => {} };
  assert.equal(reloadOnce(throwing, 1000, reload), false);
  const readOnly = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
  assert.equal(reloadOnce(readOnly, 1000, reload), false);
  assert.equal(reloads, 0);
});

test("reloadOnce: a stamp from the future (a clock change) does not block forever", () => {
  const store = memory();
  store.map.set(RELOAD_KEY, "999999999");
  let reloads = 0;
  assert.equal(reloadOnce(store, 1000, () => void reloads++), true);
  assert.equal(reloads, 1);
});
