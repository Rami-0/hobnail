export const settingsTabs = {
  general: "General",
  containers: "Containers and groups",
  appearance: "Appearance",
  history: "Data collection",
  config: "Config file",
  security: "Security",
  boards: "Boards",
  integrations: "Integrations",
  users: "Users",
} as const;

export type SettingsTab = keyof typeof settingsTabs;

export function isSettingsTab(value: string): value is SettingsTab {
  return Object.hasOwn(settingsTabs, value);
}

/** Settings tabs that were removed, and where their contents live now. */
export const MOVED_TABS: Record<string, string> = {
  // Alert rules and channels: the Alerts page (`?add=` / `?edit=` kept).
  notifications: "/app/alerts",
  // Config-file JSON widgets: Integrations, advanced (`?add=widget` kept).
  widgets: "/app/settings/integrations",
  // Config-file bookmarks: the raw config file; links go on boards.
  bookmarks: "/app/settings/config",
};
