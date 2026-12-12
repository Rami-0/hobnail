import assert from "node:assert/strict";
import { test } from "node:test";
import type { BoardSuggestion } from "../../api/gen/BoardSuggestion.ts";
import type { DetectedService } from "../../api/gen/DetectedService.ts";
import type { Field } from "../../api/gen/Field.ts";
import type { Provider } from "../../api/gen/Provider.ts";
import type { SetupDocument } from "../../api/gen/SetupDocument.ts";
import type { SetupItem } from "../../api/gen/SetupItem.ts";
import { payloadIdentity } from "../../boards/document.ts";
import { chooseFound, detectedSource, foundLine, foundNote, foundServices, groupSuggestions, kindLabel, matchFound, missingCredential, move, needsConnections, onlyPick,
  selectedGroups, shownStep, stepsShown, suggestedGroup, tickedSources, type Found } from "./model.ts";

const link: SetupItem = {
  id: "saved-link", included: true, name: "My service", group: " Tools ",
  target: { kind: "board", payload: { kind: "link", title: "Discovered title", url: "http://localhost/" } },
};
const widget: SetupItem = { id: "w", included: true, name: "Reading", group: "", target: { kind: "board", payload: { kind: "widget", widget_id: "m2" } } };

test("the step count stays stable before and after services are selected", () => {
  const before: SetupDocument = { step: "appearance", theme: "ember", items: [link] };
  assert.deepEqual(stepsShown(), ["appearance", "select", "connections", "alerts", "review"]);
  assert.equal(move(before, "back"), before);
  let next = before;
  for (const step of ["select", "connections", "alerts", "review"]) {
    next = move(next, "continue");
    assert.equal(next.step, step);
  }
  assert.equal(move(next, "continue"), next);
  for (let n = 0; n < 4; n++) next = move(next, "back");
  assert.deepEqual(next, before);
  assert.deepEqual([...selectedGroups({ ...before, step: "review" })], [["Tools", before.items]]);
  for (const items of [[], [widget], [{ ...link, included: false }]]) {
    assert.equal(needsConnections(items), false);
    const select: SetupDocument = { step: "select", theme: null, items };
    assert.equal(move(select, "continue").step, "connections");
    assert.equal(move({ ...select, step: "connections" }, "continue").step, "alerts");
  }
});

test("a draft saved on the old discover step is shown and moved as the services step", () => {
  const discover: SetupDocument = { step: "discover", theme: null, items: [] };
  assert.equal(shownStep(discover.step), "select");
  assert.equal(move(discover, "back").step, "appearance");
  assert.equal(move(discover, "continue").step, "connections");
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

const provider = (id: string, name: string, category = "Media"): Provider => ({ id, name, category, icon: id, color: "#000000", detect: null,
  description: "", docs: "", public_internet: false, widget_only: false, contacts: "", fields: [], widgets: [] });
const detected = (id: string, container: string, url?: string, matched = "image"): DetectedService => ({ provider: id, container,
  image: `example/${id}:1`, matched, port: 80, candidates: url ? [{ url, via: "published" }] : [] });
const sonarr = provider("sonarr", "Sonarr"), pihole = provider("pihole", "Pi-hole", "Network"), tailscale = provider("tailscale", "Tailscale", "Network");

test("found apps: only connectable providers, labelled by provider, the container named only when a provider repeats", () => {
  const found = foundServices([
    detected("sonarr", "sonarr", "http://192.168.1.5:8989"), detected("plex", "plex"), detected("sonarr", "sonarr-4k"),
    detected("pihole", "pihole", "http://192.168.1.5:8053"), detected("tailscale", "tailnet", undefined, "tailnet"),
  ], [sonarr, pihole, tailscale]);
  assert.deepEqual(found.map(({ label, source, url }) => [label, source, url]), [
    ["Sonarr (sonarr)", "detected:sonarr:sonarr", "http://192.168.1.5:8989"],
    ["Sonarr (sonarr-4k)", "detected:sonarr:sonarr-4k", ""],
    ["Pi-hole", "detected:pihole:pihole", "http://192.168.1.5:8053"],
    ["Tailscale", "detected:tailscale:tailnet", ""],
  ]);
  assert.equal(detectedSource({ provider: "pihole", container: "dns" }), "detected:pihole:dns");
  assert.deepEqual(found.map(foundLine), ["sonarr · http://192.168.1.5:8989", "sonarr-4k · Address needed",
    "pihole · http://192.168.1.5:8053", "This host · Address needed"]);
  assert.deepEqual(foundServices([detected("plex", "plex")], [sonarr]), []);
});

test("found apps match the search by provider name, category or container", () => {
  const found = foundServices([detected("sonarr", "tv-shows"), detected("pihole", "dns")], [sonarr, pihole]);
  const labels = (query: string) => matchFound(found, query).map(({ label }) => label);
  assert.deepEqual(labels(""), ["Sonarr", "Pi-hole"]);
  assert.deepEqual(labels(" SON "), ["Sonarr"]);
  assert.deepEqual(labels("network"), ["Pi-hole"]);
  assert.deepEqual(labels("tv-sh"), ["Sonarr"]);
  assert.deepEqual(labels("jellyfin"), []);
});

test("ticking a found app adds one service item, unticking removes it, and the tick survives edits", () => {
  const [entry] = foundServices([detected("sonarr", "sonarr", "http://h:8989")], [sonarr]) as [Found];
  let made = 0;
  const make = ({ source }: Found): SetupItem => ({ id: `n${++made}`, source, included: true, name: entry.label, group: "",
    target: { kind: "provider", provider: "sonarr", base_url: entry.url, enabled: true } });
  const on = chooseFound([link], [entry], true, make, 512);
  assert.deepEqual(on.map(({ id }) => id), ["saved-link", "n1"]);
  assert.equal(chooseFound(on, [entry], true, make, 512).length, 2, "ticking twice adds nothing");
  const [, added] = on as [SetupItem, SetupItem];
  const renamed: SetupItem = { ...added, name: "TV", target: { kind: "provider", provider: "sonarr", base_url: "http://other:1", enabled: true } };
  const edited = [link, renamed];
  assert.ok(tickedSources(edited).has(entry.source));
  const excluded = [link, { ...renamed, included: false }];
  assert.ok(!tickedSources(excluded).has(entry.source));
  assert.deepEqual(chooseFound(edited, [entry], false, make, 512), [link]);
  assert.deepEqual(chooseFound(excluded, [entry], true, make, 512).map(({ id, included }) => [id, included]), [["saved-link", true], ["n1", true]], "an excluded copy is ticked again");
  assert.equal(chooseFound([link], [entry], true, make, 1).length, 1, "the item limit holds");
});

test("Enter picks the one found app, or the one catalogue service when no found app matches", () => {
  const [found] = foundServices([detected("sonarr", "sonarr")], [sonarr]) as [Found];
  assert.deepEqual(onlyPick([found], [sonarr]), { found });
  assert.deepEqual(onlyPick([found], []), { found });
  assert.equal(onlyPick([found], [sonarr, pihole]), undefined);
  assert.equal(onlyPick([found, found], [sonarr]), undefined);
  assert.deepEqual(onlyPick([], [pihole]), { provider: pihole });
  assert.equal(onlyPick([], [pihole, sonarr]), undefined);
});

test("the connections step names where a found app was found", () => {
  const services = [detected("sonarr", "sonarr"), detected("tailscale", "tailnet", undefined, "tailnet")];
  assert.equal(foundNote("detected:sonarr:sonarr", services), "Found in the container sonarr. Check the address, then test.");
  assert.equal(foundNote("detected:tailscale:tailnet", services), "Found on this host.");
  assert.equal(foundNote("detected:sonarr:sonarr-4k", []), "Found in the container sonarr-4k. Check the address, then test.");
  assert.equal(foundNote("detected:tailscale:tailnet", []), "Found on this host.");
  assert.equal(foundNote(undefined, services), undefined);
  assert.equal(foundNote("other", services), undefined);
});

const field = (id: string, kind: Field["kind"], required: boolean) => ({ id, label: id, kind, required }) as Field;

test("a service lacks its sign-in until a required secret is saved; a reused connection brings its own", () => {
  const fields = [field("base_url", "url", true), field("note", "secret", false), field("api_key", "secret", true)];
  const service: SetupItem = { id: "a", included: true, name: "Sonarr", group: "",
    target: { kind: "provider", provider: "sonarr", base_url: "http://sonarr:8989", enabled: true, options: {} } };
  assert.equal(missingCredential(service, fields, undefined)?.id, "api_key");
  assert.equal(missingCredential(service, fields, { note: "http://sonarr:8989" })?.id, "api_key");
  assert.equal(missingCredential(service, fields, { api_key: "http://sonarr:8989" }), undefined);
  assert.equal(missingCredential({ ...service, integration_choice: "int-1" }, fields, undefined), undefined);
  assert.equal(missingCredential({ ...service, integration_choice: "new" }, fields, undefined)?.id, "api_key");
  assert.equal(missingCredential(service, undefined, undefined), undefined);
  const bookmark: SetupItem = { ...service, target: { kind: "board", payload: { kind: "link", title: "Docs", url: "https://example.test" } } };
  assert.equal(missingCredential(bookmark, fields, undefined), undefined);
});

test("conditional credentials only require the selected API variant", () => {
  const fields = [
    { ...field("version", "select", false), default: "v6" },
    { ...field("password", "secret", true), when: { field: "version", equals: "v6" } },
    { ...field("api_token", "secret", true), when: { field: "version", equals: "v5" } },
  ];
  const service: SetupItem = { ...link, target: { kind: "provider", provider: "pihole", base_url: "https://service.test", enabled: true, options: {} } };
  assert.equal(missingCredential(service, fields, { password: "https://service.test" }), undefined);
  assert.equal(missingCredential(service, fields, { api_token: "https://service.test" })?.id, "password");
  const v5: SetupItem = { ...service, target: { kind: "provider", provider: "pihole", base_url: "https://service.test", enabled: true, options: { version: "v5" } } };
  assert.equal(missingCredential(v5, fields, { api_token: "https://service.test" }), undefined);
});
