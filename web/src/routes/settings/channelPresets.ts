import type { Values } from "./forms.ts";

export const PRESETS = [
  { value: "discord", label: "Discord", hint: "Paste an incoming webhook URL from your Discord server." },
  { value: "ntfy", label: "ntfy", hint: "Choose a server and topic; an access token is optional." },
  { value: "gotify", label: "Gotify", hint: "Your Gotify server and an application token." },
  { value: "pushover", label: "Pushover", hint: "An application token and your user or group key." },
];
export const isPreset = (input: Values) => PRESETS.some((preset) => preset.value === input.type);
const text = (input: Values, key: string) => String(input[key] ?? "").trim();
export function destinationError(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || /\s|\\/.test(value)) throw new Error();
  } catch { return "Enter an HTTP or HTTPS URL without sign-in credentials."; }
  return undefined;
}
export function presetErrors(input: Values): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!isPreset(input)) {
    if (input.type === "webhook" && input.source === "plain" && !text(input, "url")) errors.url = "Enter the destination URL.";
    return errors;
  }
  const type = input.type;
  const url = text(input, "url");
  if (type === "discord" || type === "gotify" || type === "ntfy" && url) {
    const error = destinationError(url);
    if (error) errors.url = error;
    else if (type !== "discord") {
      const parsed = new URL(url);
      if (parsed.search || parsed.hash) errors.url = "Enter the server URL without a query or fragment.";
    }
  }
  if (type === "ntfy" && !/^[a-zA-Z0-9_-]{1,64}$/.test(text(input, "topic"))) errors.topic = "Enter a topic of 1–64 letters, digits, underscores or hyphens.";
  for (const key of type === "pushover" ? ["preset_token", "user_key"] : type === "gotify" ? ["preset_token"] : []) {
    if (!text(input, key)) errors[key] = "This field is required.";
  }
  for (const key of ["preset_token", "user_key"]) {
    if (text(input, key) && (text(input, key).length < 4 || !/^[!-~]+$/.test(text(input, key)))) errors[key] = "Use at least four printable ASCII characters without spaces.";
    if (/[\r\n]/.test(text(input, key)) || text(input, key).includes("{{") || text(input, key).includes("}}")) errors[key] = "Remove line breaks and template braces.";
  }
  return errors;
}

/** Presets create ordinary webhooks. No saved secret is ever reused here. */
export function presetChannel(input: Values): Values {
  const type = input.type;
  const token = text(input, "preset_token");
  let url = text(input, "url");
  let headers: Record<string, string> = {};
  let body: Record<string, unknown>;
  switch (type) {
    case "discord": body = { content: "{{message}}", allowed_mentions: { parse: [] } }; break;
    case "ntfy":
      url = (url || "https://ntfy.sh").replace(/\/+$/, "") + "/";
      if (token) headers = { Authorization: `Bearer ${token}` };
      body = { topic: text(input, "topic"), title: "{{title}}", message: "{{message}}" }; break;
    case "gotify":
      url = url.replace(/\/+$/, "") + "/message";
      headers = { "X-Gotify-Key": token };
      body = { title: "{{title}}", message: "{{message}}", priority: 5 }; break;
    case "pushover":
      url = "https://api.pushover.net/1/messages.json";
      body = { token, user: text(input, "user_key"), title: "{{title}}", message: "{{message}}" }; break;
    default: throw new Error("Choose a notification preset.");
  }
  return { name: input.name, type: "webhook", url, headers, body: JSON.stringify(body), ...(input.timeout ? { timeout: input.timeout } : {}) };
}

export type TestDelivery = { ok: boolean; message: string };
/** Translate transport failures without exposing a raw resolver trace. */
export function deliveryReason(error: string): string {
  const message = error.toLowerCase();
  if (/dns|resolv|name or service|lookup|no such host/.test(message)) return "The server name could not be found. Check the URL and your server’s DNS connection.";
  if (/timed? ?out|timeout/.test(message)) return "The destination did not reply in time. Check its address and whether it is online.";
  if (/refused|connect error|connection failed|unreachable/.test(message)) return "Could not connect to the destination. Check its address, port and whether it is running.";
  if (/certificate|tls|ssl/.test(message)) return "The secure connection could not be verified. Check the destination’s certificate.";
  if (/allow_hosts|not allowed|restricted/.test(message)) return "The destination is blocked by Hobnail’s outgoing HTTP policy. Check the allowed hosts in your configuration.";
  if (/401|403|unauthoriz|forbidden/.test(message)) return "The destination refused access. Check the URL, token and permissions.";
  if (/404/.test(message)) return "The destination was not found. Check the webhook URL or server path.";
  if (/429/.test(message)) return "The destination is rate limiting requests. Wait a little and try again.";
  if (/http [45]\d\d/.test(message)) return "The destination returned an error. Check its service logs and notification settings.";
  if (/misconfigured|environment|secret file/.test(message)) return "The channel’s secret source is unavailable. Check its variable or file, or use a URL entered in the app.";
  return "The notification could not be delivered. Check the destination and channel settings, then try again.";
}

export type ChannelHealth = { health: string; error?: string | null; last_success?: number | null; last_failure?: number | null; pending?: number };
export type ChannelTest = { ok: boolean; at: number; error?: string | null };
export function channelHealth(status?: ChannelHealth | null, test?: ChannelTest | null): { label: string; reason?: string; at?: number; failed: boolean } {
  if (status?.health === "misconfigured") return { label: "Needs attention", reason: deliveryReason(status.error ?? ""), at: status.last_failure ?? undefined, failed: true };
  const lastDelivery = Math.max(status?.last_success ?? 0, status?.last_failure ?? 0);
  if (test && test.at >= lastDelivery) return test.ok ? { label: "Last test sent", at: test.at, failed: false }
    : { label: "Last test failed", reason: deliveryReason(test.error ?? ""), at: test.at, failed: true };
  if (status?.health === "failing") return { label: "Delivery failed", reason: deliveryReason(status.error ?? ""), at: status.last_failure ?? undefined, failed: true };
  return { label: status?.last_success ? "Last delivery sent" : "Not tested", at: status?.last_success ?? undefined, failed: false };
}
