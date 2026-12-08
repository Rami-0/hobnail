import assert from "node:assert/strict";
import { test } from "node:test";

import { copyAndTell, copyNotice, copyWith, type ClipboardEnv } from "./clipboard.ts";
import { getToasts } from "./toast.ts";

function env(over: Partial<ClipboardEnv> & { log?: string[] } = {}): ClipboardEnv & { log: string[] } {
  const log = over.log ?? [];
  return {
    log,
    secure: true,
    write: async (t) => { log.push(`api:${t}`); },
    fallback: (t) => { log.push(`sel:${t}`); return true; },
    ...over,
  };
}

test("a secure page uses the Clipboard API only", async () => {
  const e = env();
  await copyWith(e, "x");
  assert.deepEqual(e.log, ["api:x"]);
});

test("plain HTTP on the LAN falls back to the selection copy", async () => {
  const e = env({ secure: false });
  await copyWith(e, "x");
  assert.deepEqual(e.log, ["sel:x"]);
  const none = env({ write: undefined });
  await copyWith(none, "y");
  assert.deepEqual(none.log, ["sel:y"]);
});

test("a refused Clipboard API write falls back too", async () => {
  const log: string[] = [];
  const e = env({ log, write: async () => { log.push("api refused"); throw new Error("denied"); } });
  await copyWith(e, "x");
  assert.deepEqual(e.log, ["api refused", "sel:x"]);
});

test("both refused: it throws, and the notice says how to copy by hand", async () => {
  let threw = false;
  try { await copyWith(env({ secure: false, fallback: () => false }), "x"); } catch { threw = true; }
  assert.ok(threw);
  assert.deepEqual(copyNotice(true, "command"), { text: "Copied command", kind: "ok" });
  assert.equal(copyNotice(false, "command").kind, "warn");
  assert.match(copyNotice(false, "command").text, /by hand/);
});

test("copyAndTell resolves to whether it copied", async () => {
  assert.equal(await copyAndTell("x", "command", async () => {}), true);
  assert.equal(getToasts().shown.at(-1)?.text, "Copied command");
  assert.equal(await copyAndTell("x", "command", async () => { throw new Error("no"); }), false);
  assert.equal(getToasts().shown.at(-1)?.kind, "warn");
});
