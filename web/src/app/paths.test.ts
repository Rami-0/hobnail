import assert from "node:assert/strict";
import { test } from "node:test";

import {
  appHref,
  boardHref,
  containerHref,
  interceptedPath,
  matchRoute,
  movedSettings,
  nextSearch,
  parseCycle,
  parseWall,
  routeParams,
  safeNext,
  stripBase,
  type LinkClick,
} from "./paths.ts";

test("basename: only /app and below belong to the client", () => {
  assert.equal(stripBase("/app"), "/");
  assert.equal(stripBase("/app/"), "/");
  assert.equal(stripBase("/app/login"), "/login");
  assert.equal(stripBase("/apple"), null);
  assert.equal(stripBase("/"), null);
  assert.equal(stripBase("/settings"), null);
  assert.equal(appHref("/"), "/app");
  assert.equal(appHref("/login"), "/app/login");
  assert.equal(appHref("login"), "/app/login");
});

test("route matching", () => {
  assert.deepEqual(matchRoute("/app"), { name: "home" });
  assert.deepEqual(matchRoute("/app/"), { name: "home" });
  assert.deepEqual(matchRoute("/app/login"), { name: "login" });
  assert.deepEqual(matchRoute("/app/login/"), { name: "login" });
  assert.deepEqual(matchRoute("/app/nope"), { name: "not_found", path: "/app/nope" });
  assert.deepEqual(matchRoute("/applogin"), { name: "not_found", path: "/applogin" });
});

test("containers and one container", () => {
  assert.deepEqual(matchRoute("/app/containers"), { name: "containers" });
  assert.deepEqual(matchRoute("/app/containers/"), { name: "containers" });
  assert.deepEqual(matchRoute("/app/containers/web-1"), { name: "container", ctr: "web-1" });
  assert.deepEqual(matchRoute("/app/containers/web-1/"), { name: "container", ctr: "web-1" });
  assert.deepEqual(matchRoute("/app/containers/my%20app"), { name: "container", ctr: "my app" });
  assert.deepEqual(routeParams({ name: "container", ctr: "web" }), { name: "web" });
  assert.deepEqual(routeParams({ name: "containers" }), {});
  for (const bad of [

    "/app/containers/a%2Fb",
    "/app/containers/%zz",
    "/app/containers/%00x",
    "/app/containersx",
  ]) {
    assert.equal(matchRoute(bad).name, "not_found", bad);
  }
  assert.equal(containerHref("my app"), "/app/containers/my%20app");
  assert.deepEqual(matchRoute(containerHref("a b#c?")), { name: "container", ctr: "a b#c?" });
});

test("search: a record patches (null and empty remove), URLSearchParams replaces", () => {
  assert.equal(nextSearch("?q=web&sort=cpu", { q: "db" }), "?q=db&sort=cpu");
  assert.equal(nextSearch("?q=web&sort=cpu", { q: null }), "?sort=cpu");
  assert.equal(nextSearch("?q=web", { q: "" }), "");
  assert.equal(nextSearch("", { edit: "override" }), "?edit=override");
  assert.equal(nextSearch("?q=web&sort=cpu", new URLSearchParams("range=1h")), "?range=1h");
  assert.equal(nextSearch("?a=1", new URLSearchParams()), "");
  assert.equal(nextSearch("?x=1", { q: "a b&c" }), "?x=1&q=a+b%26c");
});

test("next: same-origin /app paths pass unchanged", () => {
  for (const good of ["/app", "/app/", "/app/login", "/app?x=1", "/app#t=1h", "/app/containers/web-1", "/app/a%2Db"]) {
    assert.equal(safeNext(good), good, good);
  }
});

test("next: everything auth.rs safe_next refuses, plus paths outside /app, gives /app", () => {
  const bad = [
    null,
    undefined,
    "",
    "/",
    "/settings",
    "/apple",
    "/app/../settings",
    "/app/%2E%2E/settings",
    "/app/%2e%2e/%2e%2e/x",
    "/\t/evil.example",
    "/app\t/x",
    "/app/\u0000",
    "/app/ x",
    "/app/%09/evil.example",
    "/app/%20",
    "/app/%00",
    "/app/%zz",
    "/app/%E2%80%",
    "/app/ü",
    "/app/\u007fx",
    "/app/\u0085x",
    "//evil.example",
    "//evil.example/app",
    "/\\evil.example",
    "/app\\evil",
    "/app/%5Cevil",
    "/%2F/evil.example",
    "https://evil.example/app",
    "javascript:alert(1)",
    "evil",
    "\\\\evil.example",
    "/app/" + "a".repeat(5000),
  ];
  for (const n of bad) assert.equal(safeNext(n), "/app", String(n));
});

const click = (over: Partial<LinkClick> = {}): LinkClick => ({
  button: 0,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  defaultPrevented: false,
  target: "",
  hasDownload: false,
  href: "http://h.example/app/login?next=%2Fapp",
  origin: "http://h.example",
  current: "/app",
  ...over,
});

test("link interception: plain left clicks on /app links", () => {
  assert.equal(interceptedPath(click()), "/app/login?next=%2Fapp");
  assert.equal(interceptedPath(click({ target: "_self" })), "/app/login?next=%2Fapp");
  assert.equal(interceptedPath(click({ href: "http://h.example/app" })), "/app");
});

test("link interception: the browser keeps modifiers, other buttons, targets, downloads, other origins and pages", () => {
  for (const over of [
    { metaKey: true },
    { ctrlKey: true },
    { shiftKey: true },
    { altKey: true },
    { button: 1 },
    { defaultPrevented: true },
    { target: "_blank" },
    { hasDownload: true },
    { href: "http://other.example/app/login" },
    { href: "http://h.example/" },
    { href: "http://h.example/settings" },
    { href: "http://h.example/apple" },
    { href: "http://h.example/app#main" },
    { href: "not a url" },
  ] satisfies Partial<LinkClick>[]) {
    assert.equal(interceptedPath(click(over)), null, JSON.stringify(over));
  }
  // A hash on another client page is a navigation.
  assert.equal(interceptedPath(click({ href: "http://h.example/app/login#pw" })), "/app/login#pw");
});

test("board and Settings routes stay inside the client", () => {
  const id = "a".repeat(32);
  assert.deepEqual(matchRoute(`/app/boards/${id}`), { name: "board", id });
  assert.deepEqual(routeParams(matchRoute(`/app/boards/${id}`)), { id });
  assert.deepEqual(matchRoute("/app/settings/integrations"), { name: "settings", tab: "integrations" });
  assert.equal(matchRoute("/app/boards/not-an-id").name, "not_found");
});

test("logs routes decode container and stack names", () => {
  assert.deepEqual(matchRoute("/app/logs"), { name: "logs" });
  assert.deepEqual(matchRoute("/app/containers/web/logs"), { name: "container_logs", ctr: "web" });
  assert.deepEqual(matchRoute("/app/stacks/shop/logs"), { name: "stack_logs", stack: "shop" });
  assert.equal(matchRoute("/app/containers/a%2Fb/logs").name, "not_found");
});

test("removed Settings tabs redirect to where their contents live", () => {
  assert.equal(movedSettings("/app/settings/notifications", "?add=rule"), "/app/alerts?add=rule");
  assert.equal(movedSettings("/app/settings/notifications/", "?edit=channel:ops"), "/app/alerts?edit=channel:ops");
  assert.equal(movedSettings("/app/settings/widgets", "?add=widget"), "/app/settings/integrations?add=widget");
  assert.equal(movedSettings("/app/settings/bookmarks", "?add=bookmark"), "/app/settings/config");
  assert.equal(movedSettings("/app/settings/general", ""), null);
  assert.equal(movedSettings("/app/settings/constructor", ""), null);
  assert.deepEqual(matchRoute("/app/settings/bookmarks"), { name: "not_found", path: "/app/settings/bookmarks" });
});

function back(href: string) {
  const u = new URL(href, "http://h.invalid");
  return matchRoute(u.pathname, u.search);
}

test("wall mode: a board's ?wall=1&cycle= round-trips; cycles outside 30..3600 s are refused", () => {
  const id = "b".repeat(32);
  assert.equal(boardHref(id), `/app/boards/${id}`);
  assert.deepEqual(back(boardHref(id)), { name: "board", id });
  assert.equal(boardHref(id, { cycle: null }), `/app/boards/${id}?wall=1`);
  assert.deepEqual(back(boardHref(id, { cycle: null })), { name: "board", id, wall: { cycle: null } });
  for (const cycle of [30, 60, 3600]) {
    assert.equal(boardHref(id, { cycle }), `/app/boards/${id}?wall=1&cycle=${cycle}`);
    assert.deepEqual(back(boardHref(id, { cycle })), { name: "board", id, wall: { cycle } });
  }
  // Too short, too long, not whole seconds: wall mode without cycling.
  for (const raw of ["10", "29", "4000", "3601", "60.5", "-60", "1e3", "", "abc", "00060000"]) {
    assert.equal(parseCycle(raw), null, raw);
    assert.deepEqual(matchRoute(`/app/boards/${id}`, `?wall=1&cycle=${raw}`), { name: "board", id, wall: { cycle: null } }, raw);
  }
  assert.equal(boardHref(id, { cycle: 10 }), `/app/boards/${id}?wall=1`);
  assert.equal(boardHref(id, { cycle: 4000 }), `/app/boards/${id}?wall=1`);
  assert.equal(parseCycle("0060"), 60);
  // Only wall=1 turns it on; the query does not matter to other pages.
  assert.deepEqual(matchRoute(`/app/boards/${id}`, "?wall=0&cycle=60"), { name: "board", id });
  assert.deepEqual(matchRoute(`/app/boards/${id}`, "?wall=true"), { name: "board", id });
  assert.deepEqual(matchRoute("/app/host", "?wall=1"), { name: "host" });
  assert.equal(parseWall("?cycle=60"), undefined);
});
