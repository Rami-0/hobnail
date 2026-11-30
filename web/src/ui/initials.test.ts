import assert from "node:assert/strict";
import { test } from "node:test";

import { initials, letter } from "./initials.ts";

test("a letter plate takes letters and digits, never punctuation (R-16)", () => {
  assert.equal(initials("Home Assistant"), "HA");
  assert.equal(initials("qBittorrent"), "Q");
  assert.equal(initials("Example <b>link</b>"), "EB");
  assert.equal(letter("<b>Example</b>"), "B");
  assert.equal(letter("..."), ".");
  assert.equal(initials("<script> 7zip"), "S7");
  assert.equal(initials("«Router»"), "R");
  assert.equal(initials("--- ***"), "-");
});
