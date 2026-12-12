import { BoxIcon, CpuIcon, GlobeIcon, LayoutGridIcon, ScrollTextIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { api } from "../../api/session.ts";
import { Button } from "../../ui/Button.tsx";
import { useRoute } from "../../app/router.ts";
import { RelativeTime } from "../../ui/RelativeTime.tsx";
import { channelHealth, deliveryReason, destinationError, isPreset, PRESETS, presetChannel, presetErrors, type ChannelHealth, type ChannelTest } from "./channelPresets.ts";
import { Note } from "../../ui/Note.tsx";
import { Collection, type Entry } from "./Collection.tsx";
import type { Values } from "./forms.ts";
import { compareChoices, CONDITIONS, DEFAULT_ON, METRICS, RULE_TYPES, ruleDelivery, ruleErrors, ruleForm, ruleRequest, ruleSummary, unitOf } from "./rules.ts";
import { endpoint, FailureNote, useSettings, type Choice, type Control } from "./shared.tsx";

type Channel = Entry & { secrets: { field: string; kind: "plain" | "env" | "file"; name?: string; path?: string; set?: boolean; exists?: boolean }[]; warnings: string[]; status?: ChannelHealth | null; last_test?: ChannelTest | null };
type Data = { hash: string; channels: Channel[]; rules: Entry[] };
const envName = (value: string) => /^[A-Z_][A-Z0-9_]*$/.test(value) ? undefined : "Enter an environment variable name.";
const named = (value: string) => /^[\w-]{1,64}$/.test(value) ? undefined : "Use 1–64 letters, digits, hyphens or underscores.";
const CHANNEL_TYPES: Choice[] = [
  { value: "webhook", label: "Webhook", hint: "Posts JSON to a URL: ntfy, Gotify, Discord, your own endpoint." },
  { value: "slack", label: "Slack", hint: "A Slack incoming webhook." },
  { value: "telegram", label: "Telegram", hint: "A bot posts to a chat." },
  { value: "resend", label: "Email (Resend)", hint: "Mail through Resend: an API key and where to send." },
  { value: "smtp", label: "Email (SMTP)", hint: "Mail through any mail server." },
];
const SOURCES: Record<string, Choice> = {
  env: { value: "env", label: "Environment variable" },
  file: { value: "file", label: "File in data/secrets" },
  plain: { value: "plain", label: "Enter URL in app" },
};
const typeLabel = (type: unknown) => CHANNEL_TYPES.find((entry) => entry.value === type)?.label ?? String(type);
const sourceKeys = ["url_env", "url_file", "url", "webhook_url_env", "webhook_url_file", "token_env", "token_file", "api_key_env", "api_key_file"];
/** What each type keeps secret, and a variable name to suggest for it. */
const SECRET: Record<string, { what: string; env: string }> = {
  webhook: { what: "webhook URL", env: "RH_WEBHOOK_URL" },
  slack: { what: "webhook URL", env: "RH_SLACK_WEBHOOK_URL" },
  telegram: { what: "bot token", env: "RH_TELEGRAM_TOKEN" },
  resend: { what: "API key", env: "RH_RESEND_API_KEY" },
};
/** The variable each type's form starts with, so a quick setup is a name and an address. */
const ENV_DEFAULT: Record<string, string> = {
  url_env: "RH_WEBHOOK_URL", webhook_url_env: "RH_SLACK_WEBHOOK_URL", token_env: "RH_TELEGRAM_TOKEN", api_key_env: "RH_RESEND_API_KEY",
};
const bound = (item: Values) => item.bound === true;
const mail = (input: Values) => input.type === "smtp" || input.type === "resend";
const smtp = (input: Values) => input.type === "smtp";
/** The key that holds a channel's secret reference; SMTP has none in the form. */
const activeSource = (item: Values) => {
  if (item.type === "smtp") return undefined;
  if (item.type === "slack") return item.source === "file" ? "webhook_url_file" : "webhook_url_env";
  if (item.type === "telegram") return item.source === "file" ? "token_file" : "token_env";
  if (item.type === "resend") return item.source === "file" ? "api_key_file" : "api_key_env";
  return item.source === "plain" ? "url" : item.source === "file" ? "url_file" : "url_env";
};
const secretOf = (input: Values) => SECRET[String(input.type)] ?? { what: "secret", env: "RH_SECRET" };
const addresses = (value: string) => value.split(",").every((entry) => /^[^\s@<>,;"]+@[^\s@<>,;"]+$/.test(entry.trim()))
  ? undefined : "Enter email addresses, separated by commas.";
const sender = (value: string) => /^(?:[^<>"]*<[^\s@<>,;"]+@[^\s@<>,;"]+>|[^\s@<>,;"]+@[^\s@<>,;"]+)$/.test(value)
  ? undefined : "Enter an address, or a name and an address: Hobnail <alerts@example.com>.";
const channelFields: Control[] = [
  { key: "name", label: "Name", required: true, validate: named },
  { key: "type", label: "Type", default: "webhook", options: CHANNEL_TYPES, locked: bound,
    hint: (input) => [...PRESETS, ...CHANNEL_TYPES].find((entry) => entry.value === input.type)?.hint },
  { key: "source", label: "Secret source", default: "plain", show: (input) => !smtp(input) && !isPreset(input), locked: bound,
    options: (input) => (input.type === "webhook" ? ["plain", "env", "file"] : ["env", "file"]).map((key) => SOURCES[key] ?? key),
    hint: (input) => input.source === "plain" ? undefined
      : `The ${secretOf(input).what} stays on the host. Hobnail is told where to read it, never the value.` },
  ...sourceKeys.map((key): Control => ({
    key, label: key.endsWith("_env") ? "Environment variable name" : key.endsWith("_file") ? "Secret file path" : "Destination URL",
    default: ENV_DEFAULT[key],
    show: (input) => isPreset(input) ? key === "url" && input.type !== "pushover" : activeSource(input) === key, required: key !== "url", locked: bound,
    format: key === "url" ? "secret" : undefined, validate: key === "url" ? destinationError : key.endsWith("_env") ? envName : undefined,
    placeholder: (input) => key.endsWith("_env") ? secretOf(input).env : key.endsWith("_file") ? "/data/secrets/…" : input.type === "discord" ? "https://discord.com/api/webhooks/…" : input.type === "ntfy" ? "https://ntfy.sh" : input.type === "gotify" ? "https://gotify.example.com" : "https://example.com/webhook",
    hint: (input) => bound(input) ? "The destination is fixed here. Change secret references on the host. For inline headers or body, change the URL and replace or remove those values together in the Config file tab." : key === "url" ? input.type === "ntfy" ? "Server root URL, without the topic. Empty uses https://ntfy.sh/." : input.type === "gotify" ? "Server root URL; Hobnail adds /message." : "Stored in the config file; hidden on later reads. Leave blank to keep an existing URL."
      : key.endsWith("_env") ? `Set ${String(input[key] || secretOf(input).env)}=… in secrets.env on the host, then restart the container.`
      : `A one-line file with the ${secretOf(input).what}.`,
  })),
  { key: "topic", label: "Topic", required: true, show: (input) => input.type === "ntfy", placeholder: "homelab-alerts" },
  { key: "preset_token", label: "Access token", format: "secret", required: (input) => input.type !== "ntfy",
    show: (input) => ["ntfy", "gotify", "pushover"].includes(String(input.type)), hint: "Stored in the config file and hidden on later reads. ntfy tokens are optional." },
  { key: "user_key", label: "User or group key", format: "secret", required: true, show: (input) => input.type === "pushover" },
  { key: "chat_id", label: "Chat ID", show: (input) => input.type === "telegram", locked: (input) => !!input.chat_id_env },
  { key: "host", label: "Server", required: true, half: true, show: smtp, locked: bound, placeholder: "smtp.example.com",
    validate: (value) => /^[^\s/@:]+$/.test(value) ? undefined : "Enter the server's name, without a scheme or port." },
  { key: "port", label: "Port", format: "number", half: true, show: smtp, locked: bound,
    validate: (value) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535 ? undefined : "Enter a port from 1 to 65535.",
    placeholder: (input) => input.security === "tls" ? "465" : input.security === "none" ? "25" : "587" },
  { key: "security", label: "Encryption", default: "starttls", show: smtp, locked: bound,
    options: [{ value: "starttls", label: "STARTTLS" }, { value: "tls", label: "TLS" }, { value: "none", label: "None" }],
    hint: (input) => input.security === "none" ? "Mail travels unencrypted: only for a relay on your own network."
      : input.security === "tls" ? "Encrypted from the first byte, usually on port 465." : "Starts plain and switches to TLS, usually on port 587." },
  { key: "username", label: "Username", show: (input) => smtp(input) && !!input.username, locked: bound,
    hint: "The sign-in and its password are set in the config file on the host." },
  { key: "from", label: "From", show: mail, required: smtp, validate: sender,
    placeholder: (input) => input.type === "resend" ? "Hobnail <onboarding@resend.dev>" : "Hobnail <alerts@example.com>",
    hint: (input) => input.type === "resend"
      ? "Empty sends from Resend's test address, which only reaches your own Resend account email. To mail anyone else, use an address on a domain you verified in Resend."
      : undefined },
  { key: "to", label: "To", format: "list", show: mail, required: true, placeholder: "you@example.com", validate: addresses,
    hint: "One or more addresses, separated by commas." },
  { key: "timeout", format: "duration", label: "Timeout", placeholder: "10s", more: true },
];

const SMTP_KEYS = ["host", "port", "security", "username", "password_env", "password_file"];

function channelBody(patch: Values, input: Values, original?: Values) {
  if (isPreset(input)) return { ...presetChannel(input), url_env: null, url_file: null };
  const { source, ...changes } = patch;
  const key = activeSource(input);
  if (source !== undefined || changes.type !== undefined) {
    for (const candidate of sourceKeys) if (candidate !== key) changes[candidate] = null;
    if (key && input[key]) changes[key] = input[key];
  }
  if (original && input.type !== original.type) {
    for (const obsolete of ["chat_id_env", "api_base", "headers", "headers_env", "body"]) changes[obsolete] = null;
    if (input.type !== "telegram") changes.chat_id = null;
    if (!smtp(input)) for (const obsolete of SMTP_KEYS) changes[obsolete] = null;
    if (!mail(input)) for (const obsolete of ["from", "to"]) changes[obsolete] = null;
  }
  // The form always shows an encryption; the file may leave it to the port.
  // Say it, except where the server and its password are fixed on the host.
  if (smtp(input) && !bound(original ?? {})) changes.security = input.security;
  if (changes.url === null && key === "url") delete changes.url;
  return { name: input.name, type: input.type, ...changes };
}

function newChannel(input: Values) {
  if (isPreset(input)) return presetChannel(input);
  const key = activeSource(input);
  return { name: input.name, type: input.type, timeout: input.timeout,
    ...(key ? { [key]: input[key] } : {}),
    ...(input.type === "telegram" ? { chat_id: input.chat_id } : {}),
    ...(smtp(input) ? { host: input.host, port: input.port, security: input.security } : {}),
    ...(mail(input) ? { from: input.from, to: input.to } : {}) };
}

const ofType = (...types: string[]) => (input: Values) => types.includes(String(input.type));
const RULE_ICONS: Record<string, ReactNode> = {
  container: <BoxIcon />, host: <CpuIcon />, http: <GlobeIcon />, log_match: <ScrollTextIcon />, widget: <LayoutGridIcon />,
};
/** `on` is a list in a request and its text in the form. */
const loops = (input: Values) => input.type === "container" && String(input.on ?? "").includes("restarting");
const TEMPLATE_HINT = "Empty uses the default. Variables: {{subject}}, {{state}}, {{rule}}, {{host}}, {{time}}.";
const ruleFields: Control[] = [
  { key: "name", label: "Name", required: true, max: 80, placeholder: "disk-full" },
  { key: "type", label: "What to watch", format: "cards", default: "container",
    options: RULE_TYPES.map(({ value, label, hint }) => ({ value, label, hint, icon: RULE_ICONS[value] })) },
  // what it watches, by kind
  { key: "on", label: "Alert when a container", format: "choices", show: ofType("container"), options: CONDITIONS, default: DEFAULT_ON },
  { key: "pattern", label: "Pattern", required: true, show: ofType("log_match"), placeholder: "error|panic",
    hint: "A regular expression, tried on every new log line." },
  { key: "containers", label: "Containers", format: "list", show: ofType("container", "log_match"), placeholder: "All containers",
    hint: "Names or patterns such as web-*, separated by commas." },
  { key: "stack", label: "Compose stack", show: ofType("log_match"), hint: "Watch every container of one stack instead." },
  { key: "url", label: "URL", format: "url", required: true, show: ofType("http"), placeholder: "https://example.com/health" },
  { key: "metric", label: "Metric", format: "segmented", options: METRICS, default: "disk", show: ofType("host") },
  { key: "widget", label: "Widget ID", required: true, half: true, show: ofType("widget") },
  { key: "field", label: "Widget field", required: true, half: true, show: ofType("widget") },
  { key: "compare", label: "Alert when it is", default: "above", half: true, show: ofType("host", "widget"),
    options: (input) => compareChoices(input.type) },
  { key: "limit", label: "Value", half: true, show: ofType("host", "widget"),
    unit: (input) => input.type === "host" ? unitOf(input.metric) : undefined,
    placeholder: (input) => input.type === "host" ? (input.metric === "temp" ? "80" : "90") : undefined },
  { key: "disk", label: "Disk", show: (input) => input.type === "host" && input.metric === "disk", placeholder: "All disks",
    hint: "A disk's label, or a pattern such as /mnt/*." },
  { key: "on_error", label: "Also alert when the widget fails", format: "switch", show: ofType("widget") },
  // where it goes
  { key: "channels", label: "Send to", format: "choices",
    empty: "No channels yet, so this alert will only show on this page. Add a channel to be notified." },
  // fine tuning, each with a default
  { key: "exclude", label: "Except", format: "list", more: true, show: ofType("container", "log_match"), placeholder: "*-test",
    hint: "Containers to leave out." },
  { key: "restarts", label: "Restarts", format: "number", more: true, half: true, show: loops, placeholder: "3",
    hint: "How many restarts make a loop." },
  { key: "count", label: "Matching lines", format: "number", more: true, half: true, show: ofType("log_match"), placeholder: "1" },
  { key: "window", format: "duration", label: "Window", more: true, half: true,
    placeholder: (input) => input.type === "log_match" ? "5m" : "10m",
    show: (input) => input.type === "log_match" || loops(input), hint: "They are counted within this time." },
  { key: "expect_status", label: "Expected status", format: "number", more: true, half: true, show: ofType("http"), placeholder: "Any 2xx or 3xx" },
  { key: "failures", label: "Failures in a row", format: "number", more: true, half: true, show: ofType("http"), placeholder: "1" },
  { key: "contains", label: "Body contains", more: true, show: ofType("http"), hint: "Text the answer must include." },
  { key: "interval", format: "duration", label: "Check every", more: true, half: true, show: ofType("http", "host"),
    placeholder: (input) => input.type === "host" ? "30s" : "60s" },
  { key: "timeout", format: "duration", label: "Timeout", more: true, half: true, show: ofType("http"), placeholder: "5s" },
  { key: "for", format: "duration", label: "For", more: true, half: true,
    placeholder: (input) => input.type === "container" ? "30s" : "0s", hint: "It must last this long before the alert fires." },
  { key: "cooldown", format: "duration", label: "Cooldown", more: true, half: true, placeholder: "15m",
    hint: "The shortest time between two alerts about the same thing." },
  { key: "message", label: "Message", more: true, placeholder: "🔴 {{subject}}: {{state}} ({{rule}} on {{host}}, {{time}})", hint: TEMPLATE_HINT },
  { key: "recovery", label: "Recovery message", more: true,
    placeholder: "✅ {{subject}}: {{state}} after {{duration}} ({{rule}} on {{host}}, {{time}})", hint: `${TEMPLATE_HINT.slice(0, -1)}, {{duration}}.` },
  { key: "enabled", label: "Enabled", format: "switch", default: true, more: true },
];

function ruleRow(entry: Entry) {
  return <p className="muted">{ruleSummary(entry.item)} · {ruleDelivery(entry.item)}</p>;
}

function channels(data: Data): Entry[] {
  return data.channels.map((entry) => {
    const { item } = entry;
    const plain = (key: string) => entry.secrets.some(({ field, kind }) => field === key && kind === "plain");
    const source = sourceKeys.some((key) => key.endsWith("_file") && item[key]) ? "file" : plain("url") ? "plain" : "env";
    // Bound: the secret goes to a destination chosen apart from it, so both
    // are fixed in the config file on the host (settings/guard.rs).
    const boundDestination = item.type === "telegram" && plain("api_base")
      || item.type === "webhook" && entry.secrets.some(({ field }) => field.startsWith("headers_") || field === "headers" || field === "body")
      || item.type === "smtp" && !!(item.password_env || item.password_file);
    const security = item.type === "smtp" ? { security: item.security ?? (item.port === 465 ? "tls" : "starttls") } : {};
    return { ...entry, item: { ...item, ...security, name: entry.id, source, bound: boundDestination } };
  });
}

function rules(data: Data): Entry[] {
  // An absent `channels` is none: only a new rule starts with every channel.
  return data.rules.map((entry) => ({ ...entry, enabled: entry.item.enabled !== false,
    item: ruleForm({ ...entry.item, channels: entry.item.channels ?? [] }) }));
}

function ChannelDetails({ channel }: { channel: Channel }) {
  const { item } = channel;
  const health = channelHealth(channel.status, channel.last_test);
  const to = Array.isArray(item.to) && item.to.length ? ` → ${item.to.join(", ")}` : "";
  const where = item.type === "smtp" && item.host ? ` · ${String(item.host)}${item.port ? `:${String(item.port)}` : ""}` : "";
  return <>
    <p>{typeLabel(item.type)}{where}{to}</p>
    <p className={health.failed ? "bad-fg" : "muted"} role={health.failed ? "status" : undefined}>
      {health.label}{health.at !== undefined && <> · <RelativeTime at={health.at} /></>}{health.reason && <> · {health.reason}</>}
      {!!channel.status?.pending && <> · {channel.status.pending} pending</>}
    </p>
    {bound(item) && <p>The saved payload and its destination stay together. Create a replacement channel to change them.</p>}
    {channel.secrets.map((secret) => <p key={secret.field}><code>{secret.name ?? secret.path ?? secret.field}</code> · {secret.set || secret.exists ? "Configured" : "Missing"}</p>)}
    {channel.warnings.map((warning) => <p key={warning}>{warning}</p>)}
  </>;
}

/** An SMTP server that wants a password cannot be given one from the app: say how. */
function channelNotes(input: Values) {
  if (input.type !== "smtp" || input.username) return null;
  return <Note kind="info">
    <strong>Does the server need a password?</strong> Save this channel, then add the sign-in to it in the config file on the host.
    Hobnail never attaches a secret to a server from the browser.
    <pre className="mono form-snippet">{'username = "you@example.com"\npassword_env = "RH_SMTP_PASSWORD"'}</pre>
  </Note>;
}

async function testDelivery(name: string) {
  const result = await api.post<{ ok: boolean; error?: string }>(endpoint("channels/test"), { name });
  if (result.kind !== "ok") return { ok: false, message: result.kind === "sign_in" || result.kind === "forbidden" ? result.message : deliveryReason(result.message) };
  return { ok: result.data.ok, message: result.data.ok ? "Test sent." : deliveryReason(result.data.error ?? "") };
}

const saveAndTest = {
  label: "Save and send test",
  async run(item: Values) {
    return testDelivery(String(item.name));
  },
};

function SendTest({ name }: { name: string }) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string }>();
  return <div><Button busy={busy} onClick={async () => {
    if (busy) return;
    setBusy(true);
    setFeedback(await testDelivery(name));
    setBusy(false);
  }}>Send test</Button>{feedback && <Note kind={feedback.ok ? "ok" : "bad"}>{feedback.message}</Note>}</div>;
}

export default function Notifications({ editorOnly }: { editorOnly?: boolean }) {
  const { search } = useRoute();
  const adding = search.get("add") === "channel";
  const { data, failure, load } = useSettings<Data>("notifications", "alerts");
  const fields = channelFields.map((field) => field.key === "type" && adding ? Object.assign({}, field, { options: [...PRESETS, ...CHANNEL_TYPES] }) : field);
  const refresh = (get: (data: Data) => Entry[]) => async () => {
    const result = await load();
    if (result.kind === "ok") return { hash: result.data.hash, entries: get(result.data) };
  };
  return <>
    <FailureNote failure={failure} retry={() => { void load(); }} />
    {data && <>
      <Collection emptyHint="Choose Add channel to create the first notification destination." secondaryAction kind="channel" title="Notification channels" path="channels" fields={fields} validate={adding ? presetErrors : undefined} hash={data.hash}
        entries={channels(data)} editorOnly={editorOnly} renameKey="name" body={channelBody} create={newChannel} afterSave={saveAndTest}
        renameRules={(id) => data.rules.filter((rule) => Array.isArray(rule.item.channels) && rule.item.channels.includes(id)).map((rule) => String(rule.id))}
        row={channelDetails} renderDetails={channelNotes}
        extra={sendTest} refresh={refresh(channels)} />
      <Collection emptyHint="Choose Add rule to decide what to watch and when to notify you." kind="rule" title="Alert rules" path="alerts" fields={ruleFieldsFor(data.channels.map((channel) => String(channel.id)))}
        hash={data.hash} entries={rules(data)}
        editorOnly={editorOnly} reorder body={ruleBody} create={newRule} validate={ruleErrors} renameKey="name" row={ruleRow} refresh={refresh(rules)} />
    </>}
  </>;
}

function channelDetails(entry: Entry) { return <ChannelDetails channel={entry as Channel} />; }
function sendTest(entry: Entry) { return <SendTest name={String(entry.id)} />; }
/** The rule form with the channels there are; a new rule starts with all of them. */
function ruleFieldsFor(names: string[]): Control[] {
  return ruleFields.map((field) => field.key === "channels" ? { ...field, options: names, default: names } : field);
}
function ruleBody(changes: Values, input: Values, original?: Values) {
  return ruleRequest(changes, input, ruleFields.filter((field) => field.show && !field.show(input)).map((field) => field.key), original);
}
function newRule(input: Values) {
  return ruleBody(Object.fromEntries(ruleFields.filter((field) => !field.show || field.show(input)).map((field) => [field.key, input[field.key]])), input);
}
