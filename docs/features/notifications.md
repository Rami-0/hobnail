# Notifications

Channels: generic webhook, Slack, Telegram, email through Resend, email over
SMTP. Rules: container (stopped, exit
non-zero, unhealthy, restart loop), HTTP check, host thresholds, widget values,
log lines (`log_match`, see [logs.md](logs.md)).
Dedupe (one message per incident), `for` flap guard, cooldown, recovery
message, retries with a persisted queue (three attempts in a row, then once
a minute; given up after 6 hours; at most 200 waiting), channel health on the
page (with **Send test**).

Channels and rules are managed only on the **Alerts** page (Settings has no
Notifications tab; `/app/settings/notifications` redirects there, keeping
`?add=` and `?edit=`). For Admin/Owner they are lists with an add / edit
dialog each:

- **Channel:** Name, Type (Webhook, Slack, Telegram, Email (Resend), Email
  (SMTP); the chosen one is explained under the select) and where the secret
  comes from: an environment variable (its name, filled in with the usual
  one for the type, such as `RH_RESEND_API_KEY`), a file in `data/secrets/`
  (its path), or, for a webhook only, a URL entered in the app (the default,
  stored in the file with a warning). Telegram adds the chat id; the mail types add From and To;
  SMTP adds Server, Port and Encryption instead of a secret source (see
  [Email](#email)); Timeout is under "More options". Values
  set in the file that the form does not handle (`chat_id_env`, `api_base`,
  headers, a body template, an SMTP sign-in) are listed read-only by name and
  kept on save;
  their values never reach the page. **Save and send test** saves, then sends
  a test to the saved channel and shows the result in the dialog. Each row
  has a one-click **Send test** too.
- **Rule:** Name, then **What to watch** as five cards, each saying what it
  is for (Container problem, Host resource, Website check, Log line, Widget
  value). The card chooses the fields under it, in the words of the thing
  watched: a container rule ticks what counts (Stops, Exits with an error,
  Turns unhealthy, Keeps restarting); a host rule picks the metric (Disk,
  Memory, CPU, Temperature) and then "Alert when it is *above / below*" a
  value with its unit (%, °C) on one line, so the two limits cannot both be
  set; a widget rule adds "equal to" and "not equal to". **Send to** ticks
  the channels: a new rule starts with every channel, and with no channel it
  says the alert only shows on the page. Everything with a default (Except,
  Restarts, Window, the check's interval, timeout and expected answer, For,
  Cooldown, the two messages, Enabled) is under "More options", each field
  showing its default; the fold starts open when the rule sets one of them.
  In the list a rule reads as a sentence with where it goes: "When disk
  usage goes above 90% for 5m · Sent to slack". The row's switch turns a
  rule on or off at once.
- Renaming a channel that rules send to asks first and then renames it in
  those rules too; deleting one that a rule uses says which rule.

Server behaviour behind this (`/api/settings/channels`, `/api/settings/alerts`):

- **Delete refused while used:** deleting a channel that a rule's
  `channels` still names answers HTTP 422 with a plain message ("The channel
  “x” is used by the rule “y”. …") and `used_by` (the rule names); nothing is
  written. Before, the save failed on the validator's `unknown channel` text.
- **Rename follows:** renaming a channel changes it in every rule's
  `channels` in the same revision (as before; the dialog now asks first).
- **An edit is a patch:** an edited channel or rule keeps every key the
  request leaves out; `null` removes one. So the form never sends header
  values, a body, `api_base` or `chat_id_env`, and they stay as they are.

Channel secrets normally come from env vars or host-managed files. Existing
inline channel values are redacted from Settings responses, raw config,
revision text and diffs; saves preserve the hidden values. If a config is
invalid, repair it on the host before the raw editor shows it: the server
cannot safely redact unparseable text. Browser-entered integration tokens are
a separate SQLite origin-bound store, not notification channel secret files.
From Alerts, Admin/Owner can add env/file-backed channels, enter webhook
URLs in the app, or use the quick presets below. Advanced host-file fields
remain preserved without exposing their values.
Fired / resolved /
failed deliveries and test sends are in the history database and on the
Alerts page.

**On the Alerts page.** Firing incidents and the alert log link to their
subject (a container's page, the Host page, the widget on its board, or
the checked URL), name the rule that fired and show a clock time; rows about
a container have its logs from that moment. The log is the newest 50 alert
events. An incident held back by the cooldown is marked "cooldown" (it is
sent if it is still open when the cooldown ends). Signed in, the page also carries
the channel and rule lists with their dialogs: "Add
channel", "Add rule", "Send test" per channel, the rule on/off switches,
edit and delete; a firing incident's rule name opens that rule's dialog and
a "Not delivered" row in the log opens its channel's dialog.
They are the shared settings lists and dialogs, reading authenticated
`/api/settings/notifications`. `/app/alerts?add=channel`, `?edit=rule:<name>`
and similar parameters open the dialog. Login is required; unrestricted
Viewers see redacted read-only rules and channel summaries. Scoped accounts
cannot read host-wide Alerts. Only Admin/Owner gets editing controls.
The read-only rules table states thresholds with their unit
("memory above 90%") and the timing ("fires after 30 s · repeats after
15 min"). Delivery counts are notifications, not attempts: "Undelivered" is
what waits for a retry ("1 queued") or was given up, with the failed
attempts behind it on a second line; the summary reads "3 sent · 1
undelivered (29 failed attempts)". The alert log does not repeat a value the
state already says ("47.4% > 1%", not "47.4% > 1% (47.4)").

## Where to put real tokens

For host-managed credentials, put secrets in **`secrets.env`** next to the
compose file (mode 600, read by compose via `env_file`), then apply with
`docker compose up -d` (a restart is needed for env changes; config changes are
hot-reloaded). Hobnail never shows these values: the Inspect tab of its own
container lists the variable names only.

```sh
# secrets.env
RH_SLACK_WEBHOOK_URL=https://hooks.slack.com/services/T000/B000/XXXXXXXX
RH_TELEGRAM_TOKEN=123456789:AA...your-bot-token
RH_WEBHOOK_URL=https://ntfy.sh/your-topic          # if the URL itself is secret
```

and reference them by name in `config.toml`:

```toml
[channels.slack]
type = "slack"
webhook_url_env = "RH_SLACK_WEBHOOK_URL"

[channels.telegram]
type = "telegram"
token_env = "RH_TELEGRAM_TOKEN"
chat_id = "123456789"        # your chat id (not a secret); or chat_id_env
```

Alternatively use files: `token_file = "/data/secrets/telegram"` (the file's
content, trimmed; keep it to one line). Then check each channel without waiting for an incident:

```sh
docker exec hobnail /hobnail notify-test telegram
```

## Email

Two ways to get mail. Both send plain text: the subject is the alert's title
("🔴 odoo: stopped"), the body its message.

**Resend** is the quick one: an API key and an address.

1. Create an API key at <https://resend.com/api-keys>.
2. Put it on the host: `RH_RESEND_API_KEY=re_...` in `secrets.env`, then
   `docker compose up -d`.
3. Alerts › Add channel › Email (Resend): a name and **To**. **Save and send
   test**.

Without **From**, mail comes from Resend's test sender
(`onboarding@resend.dev`), which Resend delivers only to the address of your
own Resend account. To reach anyone else, verify a domain in Resend and set
From to an address on it.

**SMTP** works with any mail server. A relay that needs no sign-in (a local
Postfix, Mailpit, a provider that trusts your address) is added in the app:
Server, Port, Encryption, From, To. Encryption is STARTTLS (port 587, the
default), TLS from the first byte (port 465) or none (port 25, only for a
relay on your own network). STARTTLS is required once chosen: a server that
does not offer it is an error, never a silent fall back to plain text.

A server that needs a **password** gets its sign-in in `config.toml` on the
host, not in the app:

```toml
[channels.mail]
type = "smtp"
host = "smtp.example.com"
port = 587
username = "alerts@example.com"
password_env = "RH_SMTP_PASSWORD"     # or password_file = "/data/secrets/smtp"
from = "Hobnail <alerts@example.com>"
to = ["me@example.com"]
```

Why: with SMTP the server and the password are two separate values, so a
stolen session could otherwise point a channel at its own server and name
another secret's variable as the password. The app therefore never attaches
a password to a server, nor moves a channel that has one to another server
(the same rule as Telegram's `api_base` and a webhook's secret headers). You
can add the channel in the app first and then add `username` and
`password_env` to it in the file; after that the app still edits its name,
From, To and Timeout, and sends tests. A password is never sent without TLS.
Resend has no such limit because its key only ever goes to `api.resend.com`.

## Add a channel / rule (reference)

```toml
# ---- channels: named destinations ------------------------------------
[channels.ops-webhook]
type = "webhook"
url_env = "RH_WEBHOOK_URL"        # or url_file = "/data/secrets/webhook",
                                  # or url = "http://..." (only for URLs that are not secret)
# headers = { "X-Source" = "hobnail" }
# headers_env = { Authorization = "RH_WEBHOOK_AUTH" }   # header value from an env var
# body = '{"title":"{{title}}","text":"{{message}}"}'  # JSON template, values JSON-escaped.
#   Default body: {"kind","title","message","rule","subject","state","value","time","host"}
# timeout = "10s"                # any channel type: 1s..60s (default 10s)

[channels.slack]
type = "slack"                    # incoming webhook, sends {"text": message}
webhook_url_env = "RH_SLACK_WEBHOOK_URL"   # or webhook_url_file

[channels.telegram]
type = "telegram"                 # plain text, no parse_mode; cut at 4,000 characters
token_env = "RH_TELEGRAM_TOKEN"   # or token_file
chat_id = "123456"                # number or "@channel"; or chat_id_env
# api_base = "https://api.telegram.org"

[channels.resend]
type = "resend"                   # email through Resend's API (api.resend.com)
api_key_env = "RH_RESEND_API_KEY" # or api_key_file
to = ["me@example.com"]           # 1 to 20 addresses
# from = "Hobnail <alerts@example.com>"   # default: Hobnail <onboarding@resend.dev>, Resend's test
#                                 # sender, delivered only to your own Resend account address

[channels.mail]
type = "smtp"                     # email over SMTP, plain text
host = "smtp.example.com"
# port = 587                      # default 587; 465 with security = "tls", 25 with "none"
# security = "starttls"           # starttls | tls | none; default tls on port 465, else starttls
# username = "alerts@example.com" # with password_env or password_file; host file only (see Email)
# password_env = "RH_SMTP_PASSWORD"
from = "Hobnail <alerts@example.com>"
to = ["me@example.com"]           # 1 to 20 addresses

# ---- rules -------------------------------------------------------------
[[alerts]]
name = "container-down"
type = "container"
containers = ["*"]                # globs on the container name (default all)
exclude = ["*-e2e-*"]
on = ["stopped", "exit_nonzero", "unhealthy", "restarting"]  # default: stopped, unhealthy, restarting
restarts = 3                      # "restarting" = at least this many dies ...
window = "10m"                    # ... within this window (1m..1h)
for = "30s"                       # must hold this long before firing (default 30s for containers, else 0; at most 1d)
cooldown = "15m"                  # min time between two notified firings of rule+subject (default 15m; at most 7d)
channels = ["ops-webhook", "slack", "telegram"]   # empty: shown on the page only
# message = "🔴 {{subject}}: {{state}} ({{rule}} on {{host}}, {{time}})"
# recovery = "✅ {{subject}}: {{state}} after {{duration}} ({{rule}} on {{host}}, {{time}})"
# recovery = ""                   # no recovery messages
# enabled = false

[[alerts]]
name = "shop-up"
type = "http"
url = "http://192.168.1.10:8070/health"   # loopback or link-local: list the host in [http] allow_hosts
interval = "60s"                  # default 60s, at least 5s
timeout = "5s"                    # default 5s; at least 1s, not longer than interval
expect_status = 200               # default: any 2xx/3xx (redirects are not followed)
# contains = "pass"               # body must contain this text
failures = 2                      # consecutive failed checks before it counts as down (default 1)
channels = ["slack"]

[[alerts]]
name = "disk"
type = "host"
metric = "disk"                   # disk | memory | cpu (percent) | temp (°C)
# disk = "/"                      # disk label glob (default: every disk)
above = 90                        # or below =
for = "5m"
# interval = "30s"                # default 30s, at least 5s
channels = ["telegram"]

[[alerts]]
name = "mail-backlog"
type = "widget"
widget = "mailpit"                # a [[widgets]] id
field = "unread"                  # key in the widget's extracted values
above = 1000                      # or below =, equals =, not_equals =
# on_error = true                 # also alert when the widget fails
channels = ["ops-webhook"]

[[alerts]]
name = "app-errors"
type = "log_match"                # lines in container logs, see logs.md
pattern = '(?i)\b(panic|fatal)\b'
containers = ["shop-*"]           # name globs, and/or stack = "shop"; exclude = [...]
count = 3                         # matching lines (default 1) ...
window = "5m"                     # ... within this window (10s..1d, default 5m)
channels = ["telegram"]
```

A key that does not belong to the rule's or the channel's `type` is a config
error, not ignored.

Template variables: `{{rule}}`, `{{subject}}` (container name, URL,
"disk /", "memory", "cpu", "temperature", widget id), `{{state}}`
("stopped (exit 137)", "unhealthy", "down: HTTP 502", "92.1% > 90%",
"3 matching lines in 5m", "recovered", "removed"), `{{value}}`, `{{time}}` (UTC ISO 8601),
`{{host}}`, `{{duration}}` (how long it was bad), `{{kind}}`
(firing / recovery / test), `{{title}}` and, in webhook bodies,
`{{message}}`.

Secret values are never logged or returned in ordinary client payloads. Channels obey `[http] allow_hosts` and, like
widgets, refuse loopback, link-local and metadata addresses unless the host is
listed there by exact name (see
[Outgoing HTTP](../configuration.md#outgoing-http)). State lives in
`{data_dir}/alerts-state.json`. Test a channel with
`hobnail notify-test <channel>`.

A webhook with hidden headers or a body keeps its destination fixed in the
form. To change it, use the Config file tab and re-enter or remove those
values together with the URL, or edit the file on the host. Other channel
fields remain editable.

## Testing without real services

`hobnail mock-receiver` is a local fake for all three channel types. The
compose file has it under the `test` profile:

```sh
docker compose --profile test up -d mock
curl -s http://127.0.0.1:3299/_received     # what it got (Telegram tokens redacted)
curl -s http://127.0.0.1:3299/_clear
```

Point channels at it with `url = "http://hobnail-mock:9999/webhook"`,
`RH_SLACK_WEBHOOK_URL=http://hobnail-mock:9999/slack/x` and
`api_base = "http://hobnail-mock:9999"` for Telegram. Any path containing
`/fail` returns HTTP 500, to see a failing channel on the page.

HTTP check subjects in new incidents, events and notifications omit URL
userinfo, query strings and fragments. Previously recorded events are retained.

Guided setup offers opt-in starter rules for stopped containers (1 minute),
disk usage and memory usage (above 90% for 5 minutes). They start with no
channels, so their alerts appear only in Hobnail until you assign a channel
on Alerts. Nothing is enabled unless the owner accepts it.

## Quick channel presets

Add channel offers **Discord**, **ntfy**, **Gotify** and **Pushover** alongside
the existing channel types. These create ordinary webhook channels, filling in
the URL shape, JSON body and headers for you. No host edit or restart is needed:

- Discord: paste the incoming webhook URL. Messages disable automatic mentions.
- ntfy: enter a topic, optionally a server root URL (empty uses `https://ntfy.sh/`)
  and access token. The JSON request goes to the server root, with the topic in
  its body, as required by [ntfy](https://docs.ntfy.sh/publish/#publish-as-json).
- Gotify: enter the server root URL and application token. Hobnail appends
  `/message` and sends the token in `X-Gotify-Key`, following
  [Gotify's API](https://gotify.net/docs/pushmsg).
- Pushover: enter the application token and user/group key. Hobnail sends JSON
  to its fixed message endpoint, supported by the [Pushover API](https://pushover.net/api).

A new generic webhook defaults to **Enter URL in app**. Environment variables
and files remain available choices. Values entered in the app are stored in
plain text in the config file and revisions, then hidden from later Settings
responses, including the raw editor. Token and URL inputs are masked. Saved
headers and bodies stay write-only and bound to their destination: reopening a
preset shows its saved fields as configured without revealing them. Create a
replacement channel to change its destination or credentials.

**Save and send test** saves the channel, then tests it. A failed test keeps the
dialog and input open, explains the problem in plain language and lets you fix
it and retry, or choose **Save anyway** to close. The channel row shows delivery
health and the latest test result, including a failure reason and time; secret
availability is labelled **Configured**, independently of delivery health. Test
results are retained in the history database and refresh on the Alerts stream.

Alerts use the standard page width. On phones, firing rows keep the subject on
one line with details below and status/actions on the next row. Empty editable
lists point to Add rule or Add channel. Older restart events show their count once.
