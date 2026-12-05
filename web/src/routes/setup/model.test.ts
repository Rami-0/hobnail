import assert from "node:assert/strict";
import { test } from "node:test";
import type { BoardSuggestion } from "../../api/gen/BoardSuggestion.ts";
import type { SetupDocument } from "../../api/gen/SetupDocument.ts";
import type { SetupItem } from "../../api/gen/SetupItem.ts";
import { payloadIdentity } from "../../boards/document.ts";
import { groupSuggestions, kindLabel, move, needsConnections, selectedGroups, shownStep, stepsShown, suggestedGroup } from "./model.ts";

const link: SetupItem = {
  id: "saved-link", included: true, name: "My service", group: " Tools ",
  target: { kind: "board", payload: { kind: "link", title: "Discovered title", url: "http://localhost/" } },
};
const widget: SetupItem = { id: "w", included: true, name: "Reading", group: "", target: { kind: "board", payload: { kind: "widget", widget_id: "m2" } } };

test("with something to connect: Look, Services, Connections, Finish; edits kept, boundaries hold", () => {
  const before: SetupDocument = { step: "appearance", theme: "ember", items: [link] };
  assert.deepEqual(stepsShown(before.items), ["appearance", "select", "connections", "review"]);
  assert.equal(move(before, "back"), before);
  const select = move(before, "continue");
  assert.equal(select.step, "select");
  const connections = move(select, "continue");
  assert.equal(connections.step, "connections");
  const review = move(connections, "continue");
  assert.equal(review.step, "review");
  assert.equal(move(review, "continue"), review);
  assert.deepEqual(move(move(move(review, "back"), "back"), "back"), before);
  assert.deepEqual([...selectedGroups(review)], [["Tools", before.items]]);
});

test("with nothing to connect the connections step is skipped both ways", () => {
  for (const items of [[], [widget], [{ ...link, included: false }]]) {
    const select: SetupDocument = { step: "select", theme: null, items };
    assert.equal(needsConnections(items), false);
    assert.deepEqual(stepsShown(items), ["appearance", "select", "review"]);
    const review = move(select, "continue");
    assert.equal(review.step, "review");
    assert.equal(move(review, "back").step, "select");
  }
  // A draft left on connections after its last service went: both ways out.
  const stranded: SetupDocument = { step: "connections", theme: null, items: [] };
  assert.equal(move(stranded, "back").step, "select");
  assert.equal(move(stranded, "continue").step, "review");
});

test("a draft saved on the old discover step is shown and moved as the services step", () => {
  const discover: SetupDocument = { step: "discover", theme: null, items: [] };
  assert.equal(shownStep(discover.step), "select");
  assert.equal(move(discover, "back").step, "appearance");
  assert.equal(move(discover, "continue").step, "review");
  for (const step of ["appearance", "select", "connections", "review"] as const) {
    assert.notEqual(move({ step, theme: null, items: [link] }, "continue").step, "discover");
    assert.notEqual(move({ step, theme: null, items: [link] }, "back").step, "discover");
  }
});

test("Skip setup goes straight to the last step from anywhere", () => {
  for (const step of ["appearance", "discover", "select", "connections"] as const) {
    assert.equal(move({ step, theme: null, items: [link] }, "finish").step, "review");
  }
  const review: SetupDocument = { step: "review", theme: null, items: [] };
  assert.equal(move(review, "finish"), review);
});

test("selection excludes unselected services and discovery identity survives renames", () => {
  const payload = { kind: "container", target: { by: "compose", project: "my-stack", service: "web" } } as const;
  assert.equal(payloadIdentity({ ...payload, title: "New name", icon: "web" }), payloadIdentity(payload));
  const document: SetupDocument = { step: "review", theme: null, items: [
    { id: "discovered", included: false, name: "Excluded", group: "Tools", target: { kind: "board", payload } },
  ] };
  assert.deepEqual([...selectedGroups(document)], []);
  assert.equal(suggestedGroup(payload), "my-stack");
  assert.equal(suggestedGroup({ kind: "container", target: { by: "name", name: "solo" } }), "");
});

test("items say what they are in a word", () => {
  assert.equal(kindLabel(link), "Link");
  assert.equal(kindLabel(widget), "Widget");
  assert.equal(kindLabel({ ...link, target: { kind: "provider", provider: "pihole", base_url: "", enabled: true } }), "Service");
  assert.equal(kindLabel({ ...link, target: { kind: "board", payload: { kind: "container", target: { by: "name", name: "a" } } } }), "Container");
});

const ctr = (project: string, service: string): BoardSuggestion => ({ title: service, icon: null,
  payload: { kind: "container", target: { by: "compose", project, service } } });

test("suggestions group by compose stack first, by name, then the other kinds", () => {
  const list: BoardSuggestion[] = [
    { title: "Router", icon: null, payload: { kind: "link", title: "Router", url: "http://router/" } },
    ctr("media", "jellyfin"),
    { title: "solo", icon: null, payload: { kind: "container", target: { by: "name", name: "solo" } } },
    ctr("arr", "sonarr"),
    { title: "Jellyfin", icon: null, detected: "jellyfin", payload: { kind: "link", title: "Jellyfin", url: "http://h:8096/" } },
    ctr("media", "jellyseerr"),
    { title: "Reading", icon: null, payload: { kind: "widget", widget_id: "m2" } },
  ];
  assert.deepEqual(groupSuggestions(list).map(([heading, items]) => `${heading}: ${items.map((s) => s.title).join(", ")}`), [
    "arr: sonarr", "media: jellyfin, jellyseerr", "Other containers: solo", "Web apps: Jellyfin", "Bookmarks: Router", "Widgets: Reading",
  ]);
});

const key = (url: string) => payloadIdentity({ kind: "link", title: "Fixture", url });

test("link identity normalizes authority while preserving the exact suffix", () => {
  assert.equal(key("HTTPS://Example.TEST:443"), key("https://example.test/"));
  assert.equal(key("http://example.TEST:080?q=x#top"), key("http://example.test/?q=x#top"));
  for (const path of ["/Path", "/path", "/?a=1&b=2", "/?b=2&a=1", "/#first", "/#second"]) {
    assert.equal(key(`https://example.test${path}`), `link:https://example.test${path}`);
  }
});
