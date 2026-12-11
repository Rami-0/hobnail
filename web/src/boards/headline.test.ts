import assert from "node:assert/strict";
import { test } from "node:test";

import { cellLabel, headline, ribbonCells, ribbonKey, ribbonOrder, subline, uptimeText, weight, type Part, type PulseRow } from "./headline.ts";

const row = (name: string, extra: Partial<PulseRow> = {}): PulseRow => ({ name, title: name, stack: "s", state: "running", attention: null, ...extra });
const sick = (name: string, severity: "bad" | "warn" = "bad") => row(name, { attention: { severity, reason: "unhealthy" } });
const say = (parts: Part[]) => parts.map((p) => "text" in p ? p.text : `[${p.title}]`).join("");

test("loading, Docker unreachable and no containers each say so", () => {
  assert.equal(say(headline(null).parts), "Checking your containers…");
  assert.equal(say(headline(null, { error: "HTTP 500" }).parts), "Containers could not be read.");
  // Docker that never answered is a setup step (calm); one that stopped answering is a problem.
  const never = headline([], { docker: "connect: no such file" });
  assert.equal(say(never.parts), "Docker isn’t connected.");
  assert.equal(never.tone, "off");
  assert.equal(headline(null, { docker: "connect: no such file" }).tone, "off");
  const lost = headline([row("a")], { docker: "connect: no such file" });
  assert.equal(say(lost.parts), "Hobnail lost its connection to Docker.");
  assert.equal(lost.tone, "bad");
  assert.equal(headline([], {}).tone, "off");
  assert.equal(say(headline([]).parts), "No containers yet.");
});

test("all fine: running, or stopped cleanly (which is not a problem)", () => {
  assert.equal(say(headline([row("a"), row("b")]).parts), "Everything is running.");
  const h = headline([row("a"), row("b", { state: "exited" })]);
  assert.equal(say(h.parts), "Everything is fine.");
  assert.equal(h.tone, "ok");
});

test("one, two and many problems: at most two names, the rest counted", () => {
  assert.equal(say(headline([sick("db"), row("web")]).parts), "[db] needs you. Everything else is fine.");
  assert.equal(say(headline([sick("db"), sick("cache", "warn"), row("web")]).parts), "[db] and [cache] need you. Everything else is fine.");
  assert.equal(say(headline([sick("a"), sick("b"), sick("c"), row("d")]).parts), "[a], [b] and 1 other need you. Everything else is fine.");
  assert.equal(say(headline([sick("a"), sick("b"), sick("c"), sick("d")]).parts), "[a], [b] and 2 others need you.");
  // problems before warnings, whatever the list order
  const h = headline([sick("zz", "warn"), sick("yy")]);
  assert.equal(say(h.parts), "[yy] and [zz] need you.");
  assert.equal(h.tone, "bad");
  assert.equal(headline([sick("a", "warn"), row("b")]).tone, "warn");
});

test("the line under it counts what runs", () => {
  assert.equal(subline([row("a"), row("b", { state: "exited" })], "homelab", "35d"), "1 of 2 containers running on homelab, up 35d");
  assert.equal(subline([row("a")], "", null), "1 of 1 container running");
  assert.equal(subline(null, "homelab", null), "homelab");
});

const fmt = (n: number) => `${n}s`;

test("an unknown uptime is left out, never \"up 0s\"", () => {
  assert.equal(uptimeText(0, fmt), null);
  assert.equal(uptimeText(null, fmt), null);
  assert.equal(uptimeText(42, fmt), "42s");
  assert.equal(subline([], "home", uptimeText(0, fmt)), "home");
});

test("the ribbon draws one cell each when they fit", () => {
  const rows = [row("a"), sick("b"), row("c", { state: "exited" })];
  const cells = ribbonCells(rows, () => 64 * 1024 * 1024, 10);
  assert.deepEqual(cells.map((c) => c.kind === "one" ? `${c.row.name}:${c.state}` : ""), ["a:ok", "b:bad", "c:off"]);
  assert.equal(weight(64 * 1024 * 1024), 8);
  assert.equal(weight(null), 4);
});

test("150 containers: every problem keeps its cell, the rest merge by stack, then all", () => {
  const rows: PulseRow[] = [];
  for (let i = 0; i < 150; i++) rows.push(row(`svc${i}`, { stack: `stack${i % 13}`, state: i % 50 === 7 ? "exited" : "running", attention: i % 37 === 5 ? { severity: "bad", reason: "unhealthy" } : null }));
  const byStack = ribbonCells(rows, () => null, 60);
  const ones = byStack.filter((c) => c.kind === "one");
  assert.equal(ones.length, rows.filter((r) => r.attention).length);
  assert.ok(byStack.length <= 60);
  assert.equal(byStack.reduce((n, c) => n + (c.kind === "one" ? 1 : c.count), 0), 150);
  const tight = ribbonCells(rows, () => null, 8);
  assert.equal(tight.filter((c) => c.kind === "group").length, 2);
  assert.equal(tight.filter((c) => c.kind === "one").length, ones.length);
  const all = tight.find((c) => c.kind === "group" && c.state === "ok");
  assert.ok(all && cellLabel(all, () => null).endsWith("running, all fine"));
});

test("the ribbon groups who needs you, who runs fine and who is stopped", () => {
  const rows = [row("a"), row("b", { state: "exited" }), sick("c", "warn"), row("d"), sick("e", "warn")];
  assert.deepEqual(ribbonOrder(rows).map((r) => r.name), ["c", "e", "a", "d", "b"]);
  assert.deepEqual(ribbonKey(rows).map((k) => `${k.label}${k.tone ? ` (${k.tone})` : ""}`), ["2 warnings (warn)", "2 running fine", "1 stopped"]);
  assert.deepEqual(ribbonKey([sick("x"), row("y")]).map((k) => `${k.label}${k.tone ? ` (${k.tone})` : ""}`), ["1 needs you (bad)", "1 running fine"]);
  assert.deepEqual(ribbonKey([]), []);
});

test("a mixed attention ribbon has separate red and amber keys", () => {
  const keys = ribbonKey([sick("problem"), sick("warning", "warn"), row("healthy")]);
  assert.deepEqual(keys.map(({ label, tone }) => [label, tone]), [["1 needs you", "bad"], ["1 warning", "warn"], ["1 running fine", undefined]]);
});
