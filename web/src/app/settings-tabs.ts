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

/** The pages' names in the tab strip (settings/index.tsx): short enough
 * that a phone shows three or four at once. */
export const settingsShort: Record<SettingsTab, string> = {
  general: "General", containers: "Containers", appearance: "Appearance", history: "Data", config: "Config file",
  security: "Security", boards: "Boards", integrations: "Integrations", users: "Users",
};

/** Each Settings page's line under its title (the sketch's). */
export const settingsDescriptions: Record<SettingsTab, string> = {
  general: "Title, greeting, search and what the dashboard shows.",
  containers: "Choose what shows up and how it is grouped.",
  appearance: "Default theme, motion and your own CSS.",
  history: "What is recorded, how often, and the database it goes into.",
  config: "The same settings as text.",
  security: "Who signed in recently.",
  boards: "Create, rename, order and delete boards.",
  integrations: "Connections to your services, tested from Hobnail. Add their widgets from a board.",
  users: "Who can sign in and what they can see.",
};

export function isSettingsTab(value: string): value is SettingsTab {
  return Object.hasOwn(settingsTabs, value);
}

/**
 * The Settings pages an account may open, in order: Users for the owner;
 * everything else for an administrator with access to everything; Boards
 * and Integrations for a board-scoped account.
 */
export function availableTabs(role: "owner" | "admin" | "viewer" | undefined, scoped: boolean): SettingsTab[] {
  const owner = role === "owner";
  const manage = (owner || role === "admin") && !scoped;
  return (Object.keys(settingsTabs) as SettingsTab[]).filter((id) =>
    id === "users" ? owner : manage || (scoped && (id === "boards" || id === "integrations")));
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
