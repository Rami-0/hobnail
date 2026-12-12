import assert from "node:assert/strict";
import { test } from "node:test";
import { BoardVersions } from "./versions.ts";

test("our save is acknowledged whether the stream or response arrives first", () => {
  for (const streamFirst of [true, false]) {
    const versions = new BoardVersions(4);
    versions.begin();
    if (streamFirst) versions.observe(5);
    assert.equal(versions.conflict, false);
    assert.equal(versions.finish(5), false);
    versions.observe(5);
    assert.equal(versions.conflict, false);
  }
});
test("another session still warns during or after our save", () => {
  const versions = new BoardVersions(4);
  versions.begin(); versions.observe(6);
  assert.equal(versions.finish(5, 6), true);
  versions.accept(6); // Explicit rebase.
  assert.equal(versions.conflict, false);
  versions.observe(7);
  assert.equal(versions.conflict, true);
});
test("a failed write cannot acknowledge a competing save", () => {
  const versions = new BoardVersions(4);
  versions.begin(); versions.observe(5);
  assert.equal(versions.finish(), true);
});

test("a stream event newer than the read response still warns", () => {
  const versions = new BoardVersions(4);
  versions.begin(); versions.observe(6);
  assert.equal(versions.finish(5, 5), true);
});
