import assert from "node:assert/strict";
import { test } from "node:test";

import { isTyping, keyAction, modName, moveRow, wallEscape, type KeyPress, type Layers } from "./keys.ts";

const k = (key: string, over: Partial<KeyPress> = {}): KeyPress => ({ key, ctrlKey: false, metaKey: false, altKey: false, ...over });

test("g then a letter within 1.2 s goes to a page", () => {
  let r = keyAction(k("g"), { gAt: 0 }, 1000, false, false);
  assert.equal(r.action, null);
  assert.equal(r.state.gAt, 1000);
  r = keyAction(k("c"), r.state, 1500, false, false);
  assert.deepEqual(r.action, { kind: "go", page: "containers" });
  assert.equal(r.state.gAt, 0);
  // Too late: "c" alone does nothing.
  r = keyAction(k("g"), { gAt: 0 }, 1000, false, false);
  r = keyAction(k("c"), r.state, 2300, false, false);
  assert.equal(r.action, null);
  // "g l" is Logs, a lone "l" is the logs of the focused container.
  r = keyAction(k("l"), keyAction(k("g"), { gAt: 0 }, 100, false, false).state, 110, false, false);
  assert.deepEqual(r.action, { kind: "go", page: "logs" });
  assert.deepEqual(keyAction(k("l"), { gAt: 0 }, 10, false, false).action, { kind: "logs" });
});

const a = (key: string) => keyAction(k(key), { gAt: 0 }, 0, false, false).action;

test("single keys", () => {
  assert.deepEqual(a("/"), { kind: "slash" });
  assert.deepEqual(a("?"), { kind: "help" });
  assert.deepEqual(a("j"), { kind: "row", dir: 1 });
  assert.deepEqual(a("k"), { kind: "row", dir: -1 });
  assert.equal(a("x"), null);
});

test("off while typing, with modifiers, under a dialog", () => {
  assert.equal(keyAction(k("?"), { gAt: 0 }, 0, true, false).action, null);
  assert.equal(keyAction(k("?"), { gAt: 0 }, 0, false, true).action, null);
  assert.equal(keyAction(k("j", { ctrlKey: true }), { gAt: 0 }, 0, false, false).action, null);
  assert.equal(keyAction(k("j", { metaKey: true }), { gAt: 0 }, 0, false, false).action, null);
  assert.equal(keyAction(k("j", { altKey: true }), { gAt: 0 }, 0, false, false).action, null);
  assert.ok(isTyping("INPUT", "text", false));
  assert.ok(isTyping("INPUT", "search", false));
  assert.ok(isTyping("TEXTAREA", "", false));
  assert.ok(isTyping("SELECT", "", false));
  assert.ok(isTyping("DIV", "", true));
  assert.ok(!isTyping("INPUT", "checkbox", false));
  assert.ok(!isTyping("BUTTON", "submit", false));
});

test("j/k stop at the ends; the first press picks the first or last row", () => {
  assert.equal(moveRow(-1, 1, 5), 0);
  assert.equal(moveRow(-1, -1, 5), 4);
  assert.equal(moveRow(4, 1, 5), 4);
  assert.equal(moveRow(0, -1, 5), 0);
  assert.equal(moveRow(2, 1, 5), 3);
  assert.equal(moveRow(0, 1, 0), -1);
});

test("⌘ on a Mac", () => {
  assert.equal(modName("MacIntel"), "⌘");
  assert.equal(modName("Linux x86_64"), "Ctrl");
  assert.equal(modName("Win32"), "Ctrl");
});

test("the palette chord toggles even in its search field", () => {
  assert.deepEqual(keyAction(k("K", { metaKey: true }), { gAt: 5 }, 100, true, false), {
    action: { kind: "palette" }, state: { gAt: 0 },
  });
  assert.equal(keyAction(k("k", { ctrlKey: true }), { gAt: 0 }, 100, false, true).action, null);
});

test("w toggles wall mode; never while typing, with a modifier or under a dialog", () => {
  assert.deepEqual(a("w"), { kind: "wall" });
  assert.equal(keyAction(k("w"), { gAt: 0 }, 0, true, false).action, null);
  assert.equal(keyAction(k("w"), { gAt: 0 }, 0, false, true).action, null);
  assert.equal(keyAction(k("w", { ctrlKey: true }), { gAt: 0 }, 0, false, false).action, null);
  // "g w" is not a page: the w still toggles wall mode.
  const g = keyAction(k("g"), { gAt: 0 }, 100, false, false).state;
  assert.deepEqual(keyAction(k("w"), g, 150, false, false).action, { kind: "wall" });
});

test("Esc leaves wall mode only when nothing else takes it", () => {
  const none: Layers = { palette: false, dialog: false, menu: false, drawer: false };
  const esc = k("Escape");
  assert.equal(wallEscape(esc, true, false, none), true);
  assert.equal(wallEscape(esc, false, false, none), false, "not in wall mode");
  // The palette (and any other layer) closes first; the wall stays.
  assert.equal(wallEscape(esc, true, false, { ...none, palette: true }), false);
  assert.equal(wallEscape(esc, true, false, { ...none, palette: true, dialog: true }), false);
  assert.equal(wallEscape(esc, true, false, { ...none, dialog: true }), false);
  assert.equal(wallEscape(esc, true, false, { ...none, menu: true }), false);
  assert.equal(wallEscape(esc, true, false, { ...none, drawer: true }), false);
  assert.equal(wallEscape(esc, true, true, none), false, "a text field keeps its Esc");
  assert.equal(wallEscape(k("Escape", { ctrlKey: true }), true, false, none), false);
  assert.equal(wallEscape(k("w"), true, false, none), false);
});
