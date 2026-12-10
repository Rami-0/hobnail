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

const SHOP = { project: "shop", service: "web", working_dir: "/srv/shop", config_files: ["/srv/shop/compose.yaml"] };
const SHOP_COMPOSE = "docker compose -p shop --project-directory /srv/shop -f /srv/shop/compose.yaml";

test("a running Compose container with its folder and files: restart, logs, shell, pull and up", () => {
  assert.deepEqual(texts({ name: "web", state: "running", compose: SHOP }), [
    "docker restart web",
    "docker logs -f --tail 200 web",
    "docker exec -it web sh",
    `${SHOP_COMPOSE} pull web && ${SHOP_COMPOSE} up -d web`,
  ]);
});

test("Update with Compose names the stack's project and every file it was started with", () => {
  // Started with `-f compose.local.yml -f .local/compose.tailscale.yml` from
  // a folder with no default file: a bare `docker compose pull` there fails,
  // and a default file there could belong to another project.
  const compose = { project: "portal", service: "odoo", working_dir: "/home/me/portal",
    config_files: ["/home/me/portal/compose.local.yml", "/home/me/portal/.local/compose.tailscale.yml"] };
  const base = "docker compose -p portal --project-directory /home/me/portal -f /home/me/portal/compose.local.yml -f /home/me/portal/.local/compose.tailscale.yml";
  assert.equal(texts({ name: "portal-odoo-1", state: "running", compose }).at(-1), `${base} pull odoo && ${base} up -d odoo`);
  // A relative file is the folder's.
  assert.equal(texts({ name: "w", state: "running", compose: { ...compose, config_files: ["compose.yml"] } }).at(-1),
    "docker compose -p portal --project-directory /home/me/portal -f /home/me/portal/compose.yml pull odoo && docker compose -p portal --project-directory /home/me/portal -f /home/me/portal/compose.yml up -d odoo");
  // No files recorded: restart by project name, never a bare pull in the folder.
  const t = texts({ name: "w", state: "running", compose: { ...compose, config_files: null } });
  assert.equal(t.at(-1), "docker compose -p portal restart odoo");
  assert.ok(!t.some((x) => x.includes("cd ")));
});

test("no folder (a viewer, or no label): Compose by project name, restart only", () => {
  const t = texts({ name: "web", state: "running", compose: { project: "shop", service: "web", working_dir: null, config_files: null } });
  assert.equal(t.at(-1), "docker compose -p shop restart web");
  assert.ok(!t.some((x) => x.includes("pull")));
});

test("exec only while running; no Compose line without Compose", () => {
  const t = texts({ name: "solo", state: "exited", compose: null });
  assert.deepEqual(t, ["docker restart solo", "docker logs -f --tail 200 solo"]);
});

test("a Compose service without a service label gets no Compose line; odd folders are quoted", () => {
  assert.equal(texts({ name: "w", state: "exited", compose: { project: "p", service: null, working_dir: "/srv/p", config_files: ["/srv/p/compose.yaml"] } }).length, 2);
  const odd = "docker compose -p p --project-directory '/home/me/my stacks' -f '/home/me/my stacks/compose.yaml'";
  assert.equal(
    texts({ name: "w", state: "exited", compose: { project: "p", service: "w", working_dir: "/home/me/my stacks", config_files: ["/home/me/my stacks/compose.yaml"] } }).at(-1),
    `${odd} pull w && ${odd} up -d w`,
  );
  // An unquotable folder or file falls back to the project name.
  assert.equal(
    texts({ name: "w", state: "exited", compose: { project: "p", service: "w", working_dir: "/srv/a\nb", config_files: ["/srv/p/compose.yaml"] } }).at(-1),
    "docker compose -p p restart w",
  );
  assert.equal(
    texts({ name: "w", state: "exited", compose: { project: "p", service: "w", working_dir: "/srv/p", config_files: ["/srv/p/a\nb.yaml"] } }).at(-1),
    "docker compose -p p restart w",
  );
});

test("test ids are unique per menu", () => {
  const ids = commandsFor({ name: "web", state: "running", compose: SHOP }).map((c) => c.testId);
  assert.equal(new Set(ids).size, ids.length);
});
