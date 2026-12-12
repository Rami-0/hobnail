import assert from "node:assert/strict";
import { test } from "node:test";
import type { Field } from "../api/gen/Field.ts";
import type { IntegrationView } from "../api/gen/IntegrationView.ts";
import type { Provider } from "../api/gen/Provider.ts";
import type { WidgetView } from "../api/gen/WidgetView.ts";
import type { Widget } from "../api/gen/Widget.ts";
import { connectable, connectedNames, inputFields, mayNeedInternet, oneClick, services, utilities, utilityOnBoard } from "./picker.ts";

const field = (id: string, over: Partial<Field> = {}) => ({ id, label: id, kind: "text", required: false, help: "", max_length: null,
  min: null, max: null, choices: [], default: null, ...over }) as Field;
const widget = (id: string, fields: Field[] = []) => ({ id, name: id, description: `${id} widget`, recommended: true, fields }) as unknown as Widget;
const provider = (id: string, over: Partial<Provider> = {}) => ({ id, name: id, category: "Utilities", description: "", widget_only: false,
  public_internet: false, fields: [], widgets: [widget("main")], ...over }) as unknown as Provider;
const connection = (id: string, kind: string, name = kind) => ({ id, kind, name }) as IntegrationView;

const forecast = widget("forecast", [field("latitude", { required: true }), field("longitude", { required: true }), field("units", { required: true, default: "°C" })]);
const clockWidget = widget("clock", [field("zones", { default: "[]" })]);
const weather = provider("weather", { widget_only: true, public_internet: true, widgets: [forecast] });
const feed = provider("feed", { widget_only: true, widgets: [widget("items", [field("url", { required: true })])] });
const clock = provider("clock", { widget_only: true, widgets: [clockWidget] });
const hobnail = provider("hobnail", { widget_only: true });
const sonarr = provider("sonarr", { category: "Media", widgets: [widget("queue"), widget("calendar")] });

test("a widget asks only for required values with no default before it is added", () => {
  assert.deepEqual(inputFields(forecast).map((f) => f.id), ["latitude", "longitude"]);
  assert.equal(oneClick(forecast), false);
  assert.equal(oneClick(clockWidget), true);
});

test("weather always, and a feed by its address, may need provider internet access", () => {
  assert.equal(mayNeedInternet(weather), true);
  assert.equal(mayNeedInternet(feed), true);
  assert.equal(mayNeedInternet(clock), false);
  assert.equal(mayNeedInternet(sonarr), false);
});

test("utilities are the widget-only providers other than Hobnail's own, filtered", () => {
  const all = [hobnail, weather, feed, clock, sonarr];
  assert.deepEqual(utilities(all, "").map((u) => u.provider.id), ["weather", "feed", "clock"]);
  assert.deepEqual(utilities(all, "forecast").map((u) => u.widget.id), ["forecast"]);
});

test("saved connections offer their widgets; widget-only connections never show", () => {
  const all = [weather, sonarr];
  const saved = [connection("1", "sonarr", "Sonarr"), connection("2", "weather"), connection("3", "gone")];
  assert.deepEqual(services(saved, all, "").map((s) => `${s.integration.id}:${s.widget.id}`), ["1:queue", "1:calendar"]);
  assert.deepEqual(services(saved, all, "calendar").map((s) => s.widget.id), ["calendar"]);
  assert.deepEqual(connectable(all, "media").map((p) => p.id), ["sonarr"]);
  assert.deepEqual(connectedNames(saved).get("sonarr"), ["Sonarr"]);
});

test("local widget cards recognise existing tiles without a listed connection", () => {
  const local = { ...clock, icon: "clock" };
  const spec = { ...clockWidget, sample: { kind: "clock", zones: [], hour12: false, calendar: false } } as Widget;
  const view = { icon: "clock", structured: { kind: "clock" } } as WidgetView;
  assert.equal(utilityOnBoard(local, spec, [view]), true);
  assert.equal(utilityOnBoard(local, spec, [{ ...view, icon: "other" }]), false);
  assert.equal(utilityOnBoard(local, spec, []), false);
});
