// The UI SDK registers a few CSS custom properties (CSS.registerProperty)
// the first time a positioned popup (select, menu, tooltip) or a sheet needs
// them, at idle after the first paint. A registration restyles every element
// in the document: on a phone the 150-row container list paid one 170-200 ms
// task for it right as the list finished drawing (R-03). They are registered
// here at boot, before anything is drawn, with the SDK's own definitions
// (@ui-sdk/core 0.1.0-beta.10: foundation/platform/position.js
// `roomVariables`, foundation/popups/sheet-effects.js `variables`); the
// SDK's later attempts fail quietly inside its own try/catch. Check these
// when the SDK is upgraded.

export interface PropertyDefinition {
  name: string;
  syntax: string;
  inherits: boolean;
  initialValue?: string;
}

export const SDK_PROPERTIES: readonly PropertyDefinition[] = [
  { name: "--available-height", syntax: "*", inherits: false },
  { name: "--available-width", syntax: "*", inherits: false },
  ...["--drawer-progress", "--drawer-dim", "--drawer-expand", "--drawer-stack"].map((name) => ({ name, syntax: "<number>", inherits: false, initialValue: "0" })),
];

/** Register the SDK's properties; returns how many were registered here. */
export function registerSdkProperties(css: { registerProperty?: (d: PropertyDefinition) => void } | undefined = globalThis.CSS): number {
  if (!css?.registerProperty) return 0;
  let n = 0;
  for (const d of SDK_PROPERTIES) {
    try {
      css.registerProperty({ ...d });
      n++;
    } catch {
      // already registered (by the SDK, or a second call)
    }
  }
  return n;
}
