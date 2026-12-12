import assert from "node:assert/strict";
import { test } from "node:test";
import { linkUrl } from "../boards/linkUrl.ts";
import { linkErrors, moveLink, readLinks, writeLinks } from "./linkRows.ts";

test("saved link lines round-trip exactly, including optional icons and whitespace", () => {
  const lines = [" Router|https://router.example.test/?b=2&a=1#top | Router_Icon ", "Docs | http://example.test", "Bare | router.example.lan:8080 |"];
  assert.deepEqual(writeLinks(readLinks(lines)), lines);
  assert.deepEqual(linkErrors(readLinks(lines)), {});
  const edited = readLinks(lines); edited[1] = { name: "Wiki", url: "wiki.example.test:8080/path", icon: "", raw: undefined };
  assert.deepEqual(writeLinks(edited), [lines[0], "Wiki | http://wiki.example.test:8080/path", lines[2]]);
});
test("guided setup and rows use the same address rule", () => {
  for (const input of ["router.example.lan", "router.example.lan:8080/path?q=1#top", "[::1]:8080"]) assert.equal(linkUrl(input), `http://${input}`);
  for (const input of ["javascript:alert(1)", "//example.test", "https://user@example.test", "https://example.test/with space", "https://example.test/a|b"]) assert.equal(linkUrl(input), undefined);
  assert.equal(linkUrl("https://example.test/@user?mail=a@b"), "https://example.test/@user?mail=a@b");
  assert.equal(linkUrl("https://example.test/a?x=1#top"), "https://example.test/a?x=1#top");
});
test("rows report errors in field order and move without changing saved data", () => {
  const rows = readLinks(["Docs | https://example.test", " | javascript:alert(1) | ../icon"]);
  assert.deepEqual(Object.keys(linkErrors(rows)), ["links.1.name", "links.1.url", "links.1.icon"]);
  assert.deepEqual(moveLink(rows, 1, -1), [rows[1], rows[0]]);
  assert.deepEqual(moveLink(rows, 0, -1), rows);
  assert.match(linkErrors([]).links ?? "", /1 to 16/);
  assert.match(linkErrors(Array(17).fill(rows[0])).links ?? "", /1 to 16/);
});
