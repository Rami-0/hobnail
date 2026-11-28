import assert from "node:assert/strict";
import { test } from "node:test";
import { key, markRead, readSet, resetRead } from "./feedRead.ts";

function memoryStorage() {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
}

test("read entries are kept per feed, capped, and survive a reload", () => {
  resetRead();
  const storage = memoryStorage();
  assert.equal(readSet("feed-a", storage).size, 0);
  markRead("feed-a", "one", storage);
  markRead("feed-a", "two", storage);
  markRead("feed-a", "one", storage);
  assert.deepEqual([...readSet("feed-a", storage)], ["two", "one"], "most recent last, once");
  assert.equal(readSet("feed-b", storage).size, 0, "another feed is separate");
  for (let i = 0; i < 250; i++) markRead("feed-a", `e${i}`, storage);
  const kept = readSet("feed-a", storage);
  assert.equal(kept.size, 200);
  assert.ok(kept.has("e249") && !kept.has("one"), "the oldest fall off");
  resetRead();
  assert.equal(readSet("feed-a", storage).size, 200, "read back from storage");
});

test("storage that throws or holds junk degrades to memory", () => {
  resetRead();
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("quota"); } };
  assert.equal(readSet("feed-c", broken).size, 0);
  assert.ok(markRead("feed-c", "x", broken).has("x"));
  assert.ok(readSet("feed-c", broken).has("x"), "kept in memory for the page");
  resetRead();
  const junk = { getItem: () => "{not json", setItem: () => {} };
  assert.equal(readSet("feed-d", junk).size, 0);
  assert.equal(readSet("feed-e", null).size, 0, "no storage at all");
});

test("keys are short and stable", () => {
  assert.equal(key("https://example.test/1"), key("https://example.test/1"));
  assert.notEqual(key("https://example.test/1"), key("https://example.test/2"));
  assert.ok(key("x".repeat(600)).length <= 7);
});
