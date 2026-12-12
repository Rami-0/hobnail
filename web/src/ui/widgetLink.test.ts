import assert from "node:assert/strict";
import { test } from "node:test";
import { validWidgetLink, widgetLink } from "./widgetLink.ts";

test("provider item links render as navigation only for HTTP(S) without URL credentials", () => {
  assert.equal(widgetLink("https://fixture.test/item?q=foo"), "https://fixture.test/item?q=foo");
  assert.equal(widgetLink("http://fixture.test/item"), "http://fixture.test/item");
  for (const url of [null, "/internal", "//fixture.test/item", "javascript:void(0)", "https://user:token@fixture.test"]) {
    assert.equal(widgetLink(url), null);
  }
});

test("links reject control characters and spaces before URL normalization", () => {
  for (const c of ["\t", "\n", "\r", "\0", "\u001f", "\u007f", "\u0085", " "]) {
    for (const link of [`https://fixture.test/${c}item`, `${c}https://fixture.test/item`, `mailto:one${c}@fixture.test`]) {
      assert.equal(widgetLink(link, true), null, JSON.stringify(link));
    }
  }
  assert.equal(widgetLink("mailto:one@fixture.test", true), "mailto:one@fixture.test");
  assert.equal(widgetLink("https://fixture.test/one%20two"), "https://fixture.test/one%20two");
});


test("config widget form links use the server rule before URL normalization", () => {
  for (const control of ["\t", "\n", "\r", "\0", "\u001f", "\u007f", "\u0085", " "]) {
    for (const link of [`/${control}/fixture.test`, `https://fixture.test/${control}item`]) {
      assert.equal(validWidgetLink(link), false, JSON.stringify(link));
    }
  }
  for (const link of ["/local/path", "/", "https://fixture.test/item", "HTTP://fixture.test/item", "/one%20two"]) {
    assert.equal(validWidgetLink(link), true, link);
  }
  for (const link of ["//fixture.test", "/\\fixture.test", "javascript:void(0)", "", "relative/path"]) {
    assert.equal(validWidgetLink(link), false, link);
  }
});
