// Event words and links for the container page's timeline (pure).

const LABELS: Record<string, string> = {
  "app.start": "Hobnail started",
  "container.start": "started",
  "container.die": "exited",
  "container.stop": "stopped",
  "container.health": "health",
  "container.oom": "out of memory",
  "alert.fired": "alert fired",
  "alert.resolved": "alert resolved",
  "alert.delivery_failed": "delivery failed",
  "alert.test": "test sent",
  "auth.login": "signed in",
  "auth.login_failed": "sign-in failed",
  "auth.logout": "signed out",
  "auth.invite_created": "invitation created",
  "auth.invite_accepted": "invitation accepted",
  "auth.invite_revoked": "invitation revoked",
  "auth.role_changed": "account role changed",
  "auth.account_disabled": "account disabled",
  "auth.account_enabled": "account enabled",
  "auth.scopes_changed": "account access changed",
  "auth.account_signed_out": "account sessions signed out",
  "auth.account_deleted": "account deleted",
  "auth.sessions_revoked": "other sessions revoked",
  "auth.session_revoked": "session revoked",
  "auth.channel_changed": "notification channel changed",
  "auth.integration_credentials_changed": "integration credentials changed",
  "auth.password": "password changed",
  "auth.password_changed": "password changed",
  "config.saved": "config saved",
  "config.restored": "config restored",
  "backup.done": "backup made",
  "backup.failed": "backup failed",
};

/** An event kind in plain words (OV-05); unknown kinds: the last part, underscores as spaces. */
export function eventLabel(kind: string): string {
  return LABELS[kind] ?? (kind.split(".").pop() ?? kind).replace(/_/g, " ");
}

/** Pill colour of an event level. */
export function levelClass(level: string): "" | "warn" | "bad" {
  return level === "error" ? "bad" : level === "warn" ? "warn" : "";
}

/** The old History timeline around an event, its row highlighted (chart.rs markers_from_events). */
export function historyHref(id: number, at: number, level: string): string {
  const all = level === "info" ? "&level=all" : "";
  return `/app/history?from=${at - 1800}&to=${at + 1800}${all}&before=${id + 1}#ev-${id}`;
}
