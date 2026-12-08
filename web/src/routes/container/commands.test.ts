import assert from "node:assert/strict";
import { test } from "node:test";

import { commandsFor, restartCommand, shellWord } from "./commands.ts";

const texts = (c: Parameters<typeof commandsFor>[0]) => commandsFor(c).map((x) => x.text);

test("plain names stay bare; others are single-quoted; unquotable ones are dropped", () => {
  assert.equal(shellWord("web-1.app_x"), "web-1.app_x");
  assert.equal(shellWord("my app"), "'my app'");
  assert.equal(shellWord("it's"), `'it'\\''s'`);
  assert.equal(shellWord("$(rm -rf /)"), "'$(rm -rf /)'");
  assert.equal(shellWord("/srv/shop", true), "/srv/shop");
  assert.equal(shellWord("/srv/shop"), "'/srv/shop'");
  assert.equal(shellWord("/srv/my shop", true), "'/srv/my shop'");
  for (const bad of ["", "-rf", "a\nb", "a\u0000b", "a\u007fb"]) assert.equal(shellWord(bad), null, JSON.stringify(bad));
  assert.equal(restartCommand("web"), "docker restart web");
  assert.equal(restartCommand("-x"), null);
});

test("a running Compose container with its folder: restart, logs, shell, pull and up", () => {
  assert.deepEqual(texts({ name: "web", state: "running", compose: { project: "shop", service: "web", working_dir: "/srv/shop" } }), [
    "docker restart web",
    "docker logs -f --tail 200 web",
    "docker exec -it web sh",
    "cd /srv/shop && docker compose pull web && docker compose up -d web",
  ]);
});

test("no folder (a viewer, or no label): Compose by project name, restart only", () => {
  const t = texts({ name: "web", state: "running", compose: { project: "shop", service: "web", working_dir: null } });
  assert.equal(t.at(-1), "docker compose -p shop restart web");
  assert.ok(!t.some((x) => x.includes("pull")));
});

test("exec only while running; no Compose line without Compose", () => {
  const t = texts({ name: "solo", state: "exited", compose: null });
  assert.deepEqual(t, ["docker restart solo", "docker logs -f --tail 200 solo"]);
});

test("a Compose service without a service label gets no Compose line; odd folders are quoted", () => {
  assert.equal(texts({ name: "w", state: "exited", compose: { project: "p", service: null, working_dir: "/srv/p" } }).length, 2);
  assert.equal(
    texts({ name: "w", state: "exited", compose: { project: "p", service: "w", working_dir: "/home/me/my stacks" } }).at(-1),
    "cd '/home/me/my stacks' && docker compose pull w && docker compose up -d w",
  );
  // An unquotable folder falls back to the project name.
  assert.equal(
    texts({ name: "w", state: "exited", compose: { project: "p", service: "w", working_dir: "/srv/a\nb" } }).at(-1),
    "docker compose -p p restart w",
  );
});

test("test ids are unique per menu", () => {
  const ids = commandsFor({ name: "web", state: "running", compose: { project: "shop", service: "web", working_dir: "/srv/shop" } }).map((c) => c.testId);
  assert.equal(new Set(ids).size, ids.length);
});
