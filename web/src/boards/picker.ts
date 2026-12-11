// The board Add picker's Widgets tab, as pure data (picker.test.ts): what is
// added in one click, what asks for a value first, and what needs a
// connection. A widget is a tile; an integration is a connection, made
// here when a service's widget needs one and managed in Settings.
import type { Field } from "../api/gen/Field.ts";
import type { IntegrationView } from "../api/gen/IntegrationView.ts";
import type { Provider } from "../api/gen/Provider.ts";
import type { WidgetView } from "../api/gen/WidgetView.ts";
import type { Widget } from "../api/gen/Widget.ts";

/** The built-in provider whose widgets draw Hobnail's own data. */
export const NATIVE = "hobnail";

/** Fields to fill before the tile can be added: required, with no default
 * (a weather tile's location, a feed's URL, a note's text). */
export function inputFields(widget: Widget): Field[] {
  return widget.fields.filter((field) => field.required && field.default === null);
}

/** Added at once, with its defaults. */
export const oneClick = (widget: Widget) => inputFields(widget).length === 0;

/** A widget-only provider that may reach the public internet: always
 * (weather) or when its address is public (a feed's URL). */
export const mayNeedInternet = (provider: Provider) => provider.widget_only
  && (provider.public_internet || provider.widgets.some((widget) => widget.fields.some((field) => field.id === "url")));

const matches = (needle: string, ...text: string[]) => text.join(" ").toLowerCase().includes(needle);

export interface Utility { provider: Provider; widget: Widget }

/** Widgets with nothing to connect, other than Hobnail's own: clock, note,
 * link list, weather, feed. */
export function utilities(providers: Provider[], needle: string): Utility[] {
  return providers.filter((provider) => provider.widget_only && provider.id !== NATIVE)
    .flatMap((provider) => provider.widgets.map((widget) => ({ provider, widget })))
    .filter(({ provider, widget }) => matches(needle, provider.name, widget.name, widget.description));
}

export interface Service { integration: IntegrationView; provider: Provider; widget: Widget }

/** The widgets of saved connections: another tile of one is one click. */
export function services(integrations: IntegrationView[], providers: Provider[], needle: string): Service[] {
  return integrations.flatMap((integration) => {
    const provider = providers.find((entry) => entry.id === integration.kind);
    if (!provider || provider.widget_only) return [];
    const name = integration.display_name ?? integration.name;
    return provider.widgets.filter((widget) => matches(needle, name, provider.name, widget.name, widget.description))
      .map((widget) => ({ integration, provider, widget }));
  });
}

/** Services to connect: providers with a connection, filtered. */
export function connectable(providers: Provider[], needle: string): Provider[] {
  return providers.filter((provider) => !provider.widget_only
    && matches(needle, provider.name, provider.category, provider.description));
}

/** The saved connections of each provider, for "Connected as …". */
export function connectedNames(integrations: IntegrationView[]): Map<string, string[]> {
  const names = new Map<string, string[]>();
  for (const integration of integrations) {
    names.set(integration.kind, [...names.get(integration.kind) ?? [], integration.display_name ?? integration.name]);
  }
  return names;
}

/** Widget-only connections are deliberately absent from the connection list.
 * Their catalog shape and built-in icon identify the matching local tiles. */
export function utilityOnBoard(provider: Provider, widget: Widget, views: WidgetView[]): boolean {
  return provider.widget_only && provider.id !== NATIVE && views.some((view) => view.icon === provider.icon && view.structured?.kind === widget.sample.kind);
}
