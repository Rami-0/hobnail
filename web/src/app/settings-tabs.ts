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
