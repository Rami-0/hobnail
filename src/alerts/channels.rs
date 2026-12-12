//! `[channels.<name>]`: where notifications go (generic webhook, Slack
//! incoming webhook, Telegram bot, email over SMTP, email through Resend).
//!
//! Secrets (webhook URLs, bot tokens, auth headers, SMTP passwords, API
//! keys) are read from environment variables or files at send time, never
//! from the config for Slack, Telegram, SMTP and Resend. They are never logged: every error string produced
//! here goes through [`Target::scrub`], which replaces any secret it
//! contains, and the HTTP client never puts URL paths in its errors.

use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::time::Duration;

use super::smtp::{self, Mailbox, Security};
use super::template::{self, Vars};
use crate::config::HttpPolicy;
use crate::http::client::{self, Request};
use crate::util::Dur;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ChannelKind {
    Webhook,
    Slack,
    Telegram,
    Smtp,
    Resend,
}

impl ChannelKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ChannelKind::Webhook => "webhook",
            ChannelKind::Slack => "slack",
            ChannelKind::Telegram => "telegram",
            ChannelKind::Smtp => "smtp",
            ChannelKind::Resend => "resend",
        }
    }
}

/// One `[channels.<name>]` entry.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ChannelConfig {
    #[serde(rename = "type")]
    pub kind: ChannelKind,

    // webhook
    /// Plain URL (only for URLs that are not secret; webhook only).
    pub url: Option<String>,
    pub url_env: Option<String>,
    pub url_file: Option<String>,
    /// Extra request headers (not secret).
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    /// Header name -> environment variable holding its (secret) value.
    #[serde(default)]
    pub headers_env: BTreeMap<String, String>,
    /// JSON body template; `{{var}}` values are JSON-escaped when inserted.
    pub body: Option<String>,

    // slack
    pub webhook_url_env: Option<String>,
    pub webhook_url_file: Option<String>,

    // telegram
    pub token_env: Option<String>,
    pub token_file: Option<String>,
    /// Chat id: a number or "@channelname".
    pub chat_id: Option<Value>,
    pub chat_id_env: Option<String>,
    /// Default `https://api.telegram.org` (override for tests/proxies).
    pub api_base: Option<String>,

    // smtp
    /// Server name or IP address (no scheme, no port).
    pub host: Option<String>,
    /// Default from `security`: 465 (tls), 25 (none), else 587.
    pub port: Option<u16>,
    /// Default `tls` when `port = 465`, else `starttls`.
    pub security: Option<Security>,
    pub username: Option<String>,
    pub password_env: Option<String>,
    pub password_file: Option<String>,

    // resend
    pub api_key_env: Option<String>,
    pub api_key_file: Option<String>,

    // smtp and resend
    /// `addr@host` or `Name <addr@host>`.
    pub from: Option<String>,
    /// Recipients, 1 to 20 addresses.
    pub to: Option<Vec<String>>,

    /// Per-request timeout (default 10s).
    pub timeout: Option<Dur>,
}

const TELEGRAM_API: &str = "https://api.telegram.org";
const RESEND_API: &str = "https://api.resend.com/emails";
const RESEND_FROM: &str = "Hobnail <onboarding@resend.dev>";
/// Most recipients one email channel sends to.
const MAX_RECIPIENTS: usize = 20;
/// Telegram rejects messages over 4096 characters.
const TELEGRAM_MAX: usize = 4000;

impl ChannelConfig {
    /// Every environment variable this channel reads a value from.
    pub fn env_names(&self) -> impl Iterator<Item = &str> {
        [
            &self.url_env,
            &self.webhook_url_env,
            &self.token_env,
            &self.chat_id_env,
            &self.password_env,
            &self.api_key_env,
        ]
        .into_iter()
        .flatten()
        .chain(self.headers_env.values())
        .map(String::as_str)
    }

    fn set_fields(&self) -> Vec<&'static str> {
        let mut v = Vec::new();
        let mut f = |name, set: bool| {
            if set {
                v.push(name)
            }
        };
        f("url", self.url.is_some());
        f("url_env", self.url_env.is_some());
        f("url_file", self.url_file.is_some());
        f("headers", !self.headers.is_empty());
        f("headers_env", !self.headers_env.is_empty());
        f("body", self.body.is_some());
        f("webhook_url_env", self.webhook_url_env.is_some());
        f("webhook_url_file", self.webhook_url_file.is_some());
        f("token_env", self.token_env.is_some());
        f("token_file", self.token_file.is_some());
        f("chat_id", self.chat_id.is_some());
        f("chat_id_env", self.chat_id_env.is_some());
        f("api_base", self.api_base.is_some());
        f("host", self.host.is_some());
        f("port", self.port.is_some());
        f("security", self.security.is_some());
        f("username", self.username.is_some());
        f("password_env", self.password_env.is_some());
        f("password_file", self.password_file.is_some());
        f("api_key_env", self.api_key_env.is_some());
        f("api_key_file", self.api_key_file.is_some());
        f("from", self.from.is_some());
        f("to", self.to.is_some());
        v
    }

    /// smtp: the configured security, else `tls` on port 465, else `starttls`.
    fn smtp_security(&self) -> Security {
        self.security.unwrap_or(if self.port == Some(465) {
            Security::Tls
        } else {
            Security::Starttls
        })
    }

    /// smtp: the configured port, else the default for the security.
    fn smtp_port(&self) -> u16 {
        self.port
            .unwrap_or_else(|| self.smtp_security().default_port())
    }

    pub fn timeout(&self) -> Duration {
        self.timeout.map(|d| d.0).unwrap_or(Duration::from_secs(10))
    }
}

/// Variables used to check body templates at config load.
fn sample_vars() -> Vars {
    template::VARS
        .iter()
        .map(|k| (k.to_string(), format!("sample \"{k}\" \\ value")))
        .collect()
}

/// Semantic checks for one channel. Messages name the channel.
pub fn validate(name: &str, c: &ChannelConfig) -> Result<(), String> {
    let who = format!("channel {name:?} ({})", c.kind.as_str());
    let err = |m: String| Err(format!("{who}: {m}"));
    if name.is_empty() {
        return Err("[channels] entry with an empty name".into());
    }
    let allowed: &[&str] = match c.kind {
        ChannelKind::Webhook => &[
            "url",
            "url_env",
            "url_file",
            "headers",
            "headers_env",
            "body",
        ],
        ChannelKind::Slack => &["webhook_url_env", "webhook_url_file"],
        ChannelKind::Telegram => &[
            "token_env",
            "token_file",
            "chat_id",
            "chat_id_env",
            "api_base",
        ],
        ChannelKind::Smtp => &[
            "host",
            "port",
            "security",
            "username",
            "password_env",
            "password_file",
            "from",
            "to",
        ],
        ChannelKind::Resend => &["api_key_env", "api_key_file", "from", "to"],
    };
    if let Some(f) = c.set_fields().into_iter().find(|f| !allowed.contains(f)) {
        let hint = match (c.kind, f) {
            (ChannelKind::Slack, "url") => {
                " (the webhook URL is a secret: use webhook_url_env or webhook_url_file)"
            }
            _ => "",
        };
        return err(format!(
            "`{f}` does not apply to {} channels{hint}",
            c.kind.as_str()
        ));
    }
    let exactly_one = |names: &[(&str, bool)]| -> Result<(), String> {
        if names.iter().filter(|(_, s)| *s).count() != 1 {
            let all: Vec<&str> = names.iter().map(|(n, _)| *n).collect();
            return Err(format!("{who}: set exactly one of {}", all.join(", ")));
        }
        Ok(())
    };
    let t = c.timeout();
    if t < Duration::from_secs(1) || t > Duration::from_secs(60) {
        return err("timeout must be between 1s and 60s".into());
    }
    match c.kind {
        ChannelKind::Webhook => {
            exactly_one(&[
                ("url", c.url.is_some()),
                ("url_env", c.url_env.is_some()),
                ("url_file", c.url_file.is_some()),
            ])?;
            if let Some(u) = &c.url {
                check_url(u).or_else(|e| err(format!("url: {e}")))?;
            }
            for h in c.headers.keys().chain(c.headers_env.keys()) {
                if hyper::header::HeaderName::from_bytes(h.as_bytes()).is_err() {
                    return err(format!("invalid header name {h:?}"));
                }
            }
            for (h, v) in &c.headers {
                if hyper::header::HeaderValue::from_str(v).is_err() {
                    return err(format!("invalid value for header {h:?}"));
                }
            }
            if let Some(b) = &c.body {
                template::check(b, template::VARS).or_else(|e| err(format!("body: {e}")))?;
                let rendered = template::render(b, &sample_vars(), true);
                if let Err(e) = serde_json::from_slice::<Value>(rendered.as_bytes()) {
                    return err(format!("body is not valid JSON once filled in: {e}"));
                }
            }
        }
        ChannelKind::Slack => {
            exactly_one(&[
                ("webhook_url_env", c.webhook_url_env.is_some()),
                ("webhook_url_file", c.webhook_url_file.is_some()),
            ])?;
        }
        ChannelKind::Telegram => {
            exactly_one(&[
                ("token_env", c.token_env.is_some()),
                ("token_file", c.token_file.is_some()),
            ])?;
            exactly_one(&[
                ("chat_id", c.chat_id.is_some()),
                ("chat_id_env", c.chat_id_env.is_some()),
            ])?;
            if let Some(id) = &c.chat_id {
                if !(id.is_i64() || id.as_str().is_some_and(|s| !s.is_empty())) {
                    return err("chat_id must be a number or a non-empty string".into());
                }
            }
            if let Some(b) = &c.api_base {
                check_url(b).or_else(|e| err(format!("api_base: {e}")))?;
            }
        }
        ChannelKind::Smtp => {
            let host = c.host.as_deref().unwrap_or("").trim();
            if host.is_empty() {
                return err("`host` is required: the SMTP server's name or IP address".into());
            }
            smtp::check_host(host).or_else(|e| err(format!("host: {e}")))?;
            if c.port == Some(0) {
                return err("port must be between 1 and 65535".into());
            }
            if c.from.is_none() {
                return err(
                    "`from` is required: the sender, e.g. Hobnail <alerts@example.com>".into(),
                );
            }
            check_mail(c).or_else(err)?;
            match (
                &c.username,
                c.password_env.is_some(),
                c.password_file.is_some(),
            ) {
                (Some(_), _, _) => exactly_one(&[
                    ("password_env", c.password_env.is_some()),
                    ("password_file", c.password_file.is_some()),
                ])?,
                (None, false, false) => {}
                (None, _, _) => {
                    return err("`username` is required when a password is set".into());
                }
            }
            if let Some(u) = &c.username {
                if u.trim().is_empty() || u.chars().any(char::is_control) {
                    return err("`username` must be one line of text and not empty".into());
                }
                if c.smtp_security() == Security::Plain {
                    return err(
                        "`security` = \"none\" sends everything as plain text, so it \
                                cannot be used with a `username`: a password is never sent \
                                without TLS"
                            .into(),
                    );
                }
            }
        }
        ChannelKind::Resend => {
            exactly_one(&[
                ("api_key_env", c.api_key_env.is_some()),
                ("api_key_file", c.api_key_file.is_some()),
            ])?;
            check_mail(c).or_else(err)?;
        }
    }
    Ok(())
}

/// `from` (optional here) and `to` of an email channel.
fn check_mail(c: &ChannelConfig) -> Result<(), String> {
    if let Some(f) = &c.from {
        Mailbox::parse(f).map_err(|e| format!("from: {e}"))?;
    }
    let to = c.to.as_deref().unwrap_or_default();
    if to.is_empty() {
        return Err("`to` is required: at least one email address".into());
    }
    if to.len() > MAX_RECIPIENTS {
        return Err(format!("`to` takes at most {MAX_RECIPIENTS} addresses"));
    }
    for a in to {
        smtp::check_addr(a).map_err(|e| format!("to {a:?}: {e}"))?;
    }
    Ok(())
}

fn check_url(u: &str) -> Result<(), String> {
    if !(u.starts_with("http://") || u.starts_with("https://")) || u.parse::<hyper::Uri>().is_err()
    {
        return Err("must be an http:// or https:// URL".into());
    }
    Ok(())
}

/// A channel with its secrets resolved, ready to send.
#[derive(Clone)]
pub struct Target {
    kind: ChannelKind,
    /// HTTP channels (empty for smtp).
    url: String,
    headers: Vec<(String, String)>,
    body: Option<String>,
    chat_id: Option<Value>,
    /// smtp and resend: sender and recipients.
    mail: Option<Mail>,
    /// smtp: server and sign-in.
    smtp: Option<smtp::Server>,
    timeout: Duration,
    secrets: Vec<String>,
}

/// Sender and recipients of an email channel.
#[derive(Debug, Clone)]
struct Mail {
    from: Mailbox,
    to: Vec<String>,
}

impl std::fmt::Debug for Target {
    // Headers and the SMTP sign-in carry secrets: never print them.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Target")
            .field("kind", &self.kind)
            .finish_non_exhaustive()
    }
}

impl Target {
    /// Replace every secret in `s` by `<redacted>`.
    pub fn scrub(&self, s: &str) -> String {
        let mut out = s.to_string();
        for sec in &self.secrets {
            if sec.len() >= 4 {
                out = out.replace(sec.as_str(), "<redacted>");
            }
        }
        out
    }
}

/// Read a secret from an environment variable or a file. Errors name the
/// variable or file, never the value.
fn secret(env: Option<&str>, file: Option<&str>) -> Result<String, String> {
    let v = if let Some(var) = env {
        std::env::var(var).map_err(|_| format!("environment variable {var} is not set"))?
    } else if let Some(path) = file {
        std::fs::read_to_string(path).map_err(|e| format!("cannot read {path}: {}", e.kind()))?
    } else {
        return Err("no secret source configured".into());
    };
    let v = v.trim().to_string();
    if v.is_empty() {
        return Err(match (env, file) {
            (Some(var), _) => format!("environment variable {var} is empty"),
            (_, Some(path)) => format!("{path} is empty"),
            _ => "empty secret".into(),
        });
    }
    Ok(v)
}

/// Add a URL and its path to the secrets to scrub.
fn url_secrets(url: &str, out: &mut Vec<String>) {
    out.push(url.to_string());
    if let Ok(u) = url.parse::<hyper::Uri>() {
        if let Some(pq) = u.path_and_query() {
            if pq.as_str().len() > 1 {
                out.push(pq.as_str().to_string());
            }
        }
    }
}

/// Static values in a hidden JSON payload may be credentials. Scrub them
/// individually too, since a service may quote just one value in an error.
fn body_secrets(value: &Value, secrets: &mut Vec<String>) {
    match value {
        Value::String(text) if !text.is_empty() && !text.contains("{{") => {
            secrets.push(text.clone())
        }
        Value::Array(values) => values.iter().for_each(|value| body_secrets(value, secrets)),
        Value::Object(values) => values
            .values()
            .for_each(|value| body_secrets(value, secrets)),
        _ => {}
    }
}

/// Resolve secrets. An error here means the channel is misconfigured.
pub fn resolve(c: &ChannelConfig) -> Result<Target, String> {
    let mut secrets = Vec::new();
    let mut headers = Vec::new();
    let mut chat_id = None;
    let mut server = None;
    let url = match c.kind {
        ChannelKind::Webhook => {
            let url = match &c.url {
                Some(u) => u.clone(),
                None => secret(c.url_env.as_deref(), c.url_file.as_deref())?,
            };
            url_secrets(&url, &mut secrets);
            for (k, v) in &c.headers {
                secrets.push(v.clone());
                if let Some(token) = v.strip_prefix("Bearer ").filter(|token| !token.is_empty()) {
                    secrets.push(token.to_owned());
                }
                headers.push((k.clone(), v.clone()));
            }
            secrets.extend(c.body.iter().cloned());
            if let Some(body) = c
                .body
                .as_deref()
                .and_then(|body| serde_json::from_str::<Value>(body).ok())
            {
                body_secrets(&body, &mut secrets);
            }
            for (k, var) in &c.headers_env {
                let v = secret(Some(var), None)?;
                if hyper::header::HeaderValue::from_str(&v).is_err() {
                    return Err(format!(
                        "environment variable {var} is not a valid header value"
                    ));
                }
                secrets.push(v.clone());
                headers.push((k.clone(), v));
            }
            url
        }
        ChannelKind::Slack => {
            let u = secret(c.webhook_url_env.as_deref(), c.webhook_url_file.as_deref())?;
            url_secrets(&u, &mut secrets);
            u
        }
        ChannelKind::Telegram => {
            let token = secret(c.token_env.as_deref(), c.token_file.as_deref())?;
            if token.contains(['/', '?', '#', ' ']) {
                return Err("the bot token contains invalid characters".into());
            }
            secrets.push(token.clone());
            chat_id = Some(match (&c.chat_id, &c.chat_id_env) {
                (Some(id), _) => id.clone(),
                (None, Some(var)) => Value::String(secret(Some(var), None)?),
                (None, None) => return Err("no chat_id configured".into()),
            });
            let base = c.api_base.as_deref().unwrap_or(TELEGRAM_API);
            format!("{}/bot{token}/sendMessage", base.trim_end_matches('/'))
        }
        ChannelKind::Resend => {
            let key = secret(c.api_key_env.as_deref(), c.api_key_file.as_deref())?;
            if key.chars().any(|ch| ch.is_whitespace() || ch.is_control()) {
                return Err("the API key contains invalid characters".into());
            }
            secrets.push(key.clone());
            headers.push(("authorization".into(), format!("Bearer {key}")));
            headers.push(("user-agent".into(), client::USER_AGENT.into()));
            RESEND_API.to_string()
        }
        ChannelKind::Smtp => {
            let host = c.host.as_deref().unwrap_or("").trim().to_string();
            smtp::check_host(&host).map_err(|e| format!("host: {e}"))?;
            let auth = match &c.username {
                Some(user) => {
                    let pass = secret(c.password_env.as_deref(), c.password_file.as_deref())?;
                    if pass.contains('\0') || user.contains('\0') {
                        return Err("the SMTP username or password contains a NUL character".into());
                    }
                    let cred = smtp::Credentials {
                        user: user.clone(),
                        pass,
                    };
                    secrets.extend(cred.secrets());
                    Some(cred)
                }
                None => None,
            };
            server = Some(smtp::Server {
                host,
                port: c.smtp_port(),
                security: c.smtp_security(),
                auth,
            });
            String::new()
        }
    };
    let mail = match c.kind {
        ChannelKind::Smtp | ChannelKind::Resend => Some(resolve_mail(c)?),
        _ => None,
    };
    if server.is_none()
        && (!(url.starts_with("http://") || url.starts_with("https://"))
            || url.parse::<hyper::Uri>().is_err())
    {
        return Err("the configured URL is not a valid http(s) URL".into());
    }
    Ok(Target {
        kind: c.kind,
        url,
        headers,
        body: c.body.clone(),
        chat_id,
        mail,
        smtp: server,
        timeout: c.timeout(),
        secrets,
    })
}

fn resolve_mail(c: &ChannelConfig) -> Result<Mail, String> {
    let from = match (&c.from, c.kind) {
        (Some(f), _) => Mailbox::parse(f).map_err(|e| format!("from: {e}"))?,
        (None, ChannelKind::Resend) => Mailbox::parse(RESEND_FROM)?,
        (None, _) => return Err("no sender (from) configured".into()),
    };
    let to =
        c.to.iter()
            .flatten()
            .map(|a| smtp::check_addr(a).map_err(|e| format!("to {a:?}: {e}")))
            .collect::<Result<Vec<_>, _>>()?;
    if to.is_empty() {
        return Err("no recipients (to) configured".into());
    }
    Ok(Mail { from, to })
}

/// The email subject: the title, else the first line of the message;
/// control characters removed, at most [`smtp::SUBJECT_MAX`] characters.
fn subject(vars: &Vars) -> String {
    let get = |k: &str| vars.get(k).map(String::as_str).unwrap_or("");
    let title = get("title").trim();
    let raw = if title.is_empty() {
        get("message").lines().next().unwrap_or("")
    } else {
        title
    };
    let s: String = raw
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(smtp::SUBJECT_MAX)
        .collect();
    s.trim().to_string()
}

/// The request body for this channel.
fn payload(t: &Target, vars: &Vars) -> Vec<u8> {
    let get = |k: &str| vars.get(k).cloned().unwrap_or_default();
    let v = match t.kind {
        ChannelKind::Webhook => {
            if let Some(b) = &t.body {
                return template::render(b, vars, true).into_bytes();
            }
            json!({
                "kind": get("kind"),
                "title": get("title"),
                "message": get("message"),
                "rule": get("rule"),
                "subject": get("subject"),
                "state": get("state"),
                "value": get("value"),
                "time": get("time"),
                "host": get("host"),
            })
        }
        // Slack treats `<...>` as links/mentions (`<!channel>`) and `&` as an
        // entity start; container names and error texts must not inject those.
        ChannelKind::Slack => json!({ "text": slack_escape(&get("message")) }),
        ChannelKind::Telegram => {
            let mut text = get("message");
            if text.chars().count() > TELEGRAM_MAX {
                text = text.chars().take(TELEGRAM_MAX).collect::<String>() + "…";
            }
            json!({
                "chat_id": t.chat_id.clone().unwrap_or(Value::Null),
                "text": text,
                "disable_web_page_preview": true,
            })
        }
        ChannelKind::Resend => {
            let (from, to) = match &t.mail {
                Some(m) => (m.from.to_string(), m.to.clone()),
                None => (RESEND_FROM.to_string(), Vec::new()),
            };
            json!({
                "from": from,
                "to": to,
                "subject": subject(vars),
                "text": get("message"),
            })
        }
        // Sent over SMTP, not as an HTTP body.
        ChannelKind::Smtp => return Vec::new(),
    };
    serde_json::to_vec(&v).unwrap_or_default()
}

/// Send one notification (one attempt). The error is safe to log and show.
pub async fn send(t: &Target, vars: &Vars, policy: &HttpPolicy) -> Result<(), String> {
    send_inner(t, vars, policy).await.map_err(|e| t.scrub(&e))
}

/// The HTTP request for an HTTP channel (all but smtp).
fn request(t: &Target, vars: &Vars) -> Request {
    let mut req = Request::post_json(t.url.clone(), payload(t, vars)).timeout(t.timeout);
    for (k, v) in &t.headers {
        req.headers.retain(|(h, _)| !h.eq_ignore_ascii_case(k));
        req = req.header(k.clone(), v.clone());
    }
    req
}

async fn send_mail(
    t: &Target,
    server: &smtp::Server,
    vars: &Vars,
    policy: &HttpPolicy,
) -> Result<(), String> {
    let mail = t.mail.as_ref().ok_or("no recipients (to) configured")?;
    let helo = smtp::helo_name(vars.get("host").map(String::as_str).unwrap_or(""));
    let subject = subject(vars);
    let body = vars.get("message").map(String::as_str).unwrap_or("");
    let data = smtp::message(&smtp::Content {
        from: &mail.from,
        to: &mail.to,
        subject: &subject,
        body,
        date: crate::util::unix_now(),
        domain: &helo,
    })?;
    let job = smtp::Job {
        server,
        from: &mail.from.addr,
        to: &mail.to,
        data: &data,
        helo: &helo,
    };
    smtp::send(&job, policy, t.timeout).await
}

async fn send_inner(t: &Target, vars: &Vars, policy: &HttpPolicy) -> Result<(), String> {
    if let Some(server) = &t.smtp {
        return send_mail(t, server, vars, policy).await;
    }
    let req = request(t, vars);
    let payload = req.body.clone().unwrap_or_default();
    let resp = client::send(req, policy).await?;
    if t.kind == ChannelKind::Resend {
        if resp.is_success() {
            return Ok(());
        }
        let body: Value = serde_json::from_slice(&resp.body).unwrap_or(Value::Null);
        let msg = body["message"]
            .as_str()
            .map(str::to_string)
            .unwrap_or_else(|| resp.text());
        return Err(format!("HTTP {}: {}", resp.status, excerpt(&t.scrub(&msg))));
    }
    if t.kind == ChannelKind::Telegram {
        let body: Value = serde_json::from_slice(&resp.body).unwrap_or(Value::Null);
        if resp.is_success() && body["ok"] == Value::Bool(true) {
            return Ok(());
        }
        let desc = body["description"]
            .as_str()
            .map(str::to_string)
            .unwrap_or_else(|| excerpt(&resp.text()));
        return Err(format!("HTTP {}: {desc}", resp.status));
    }
    if !resp.is_success() {
        let mut text = resp.text();
        if let Some(body) = std::str::from_utf8(&payload)
            .ok()
            .filter(|body| !body.is_empty())
        {
            text = text.replace(body, "<redacted>");
        }
        return Err(format!(
            "HTTP {}: {}",
            resp.status,
            excerpt(&t.scrub(&text))
        ));
    }
    Ok(())
}

/// First line-ish of a response body, for error messages.
pub(super) fn excerpt(s: &str) -> String {
    let one: String = s
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(160)
        .collect();
    let one = one.trim().to_string();
    if one.is_empty() {
        "(empty response)".into()
    } else {
        one
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chan(src: &str) -> ChannelConfig {
        toml_edit::de::from_str(src).unwrap()
    }

    fn vars() -> Vars {
        [
            ("kind", "firing"),
            ("title", "🔴 odoo: stopped"),
            ("message", "🔴 odoo: stopped (exit 137) \"quoted\""),
            ("subject", "odoo"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
    }

    #[test]
    fn inline_webhook_values_are_scrubbed_from_diagnostics() {
        let target = resolve(&chan(
            r#"
type = "webhook"
url = "https://example.test/hook-secret"
headers = { Authorization = "header-secret" }
body = '{"message":"body-secret"}'
"#,
        ))
        .unwrap();
        assert_eq!(
            target.scrub(
                r#"https://example.test/hook-secret header-secret {"message":"body-secret"}"#
            ),
            "<redacted> <redacted> <redacted>"
        );
    }

    #[test]
    fn preset_credentials_are_scrubbed_when_a_service_quotes_one_value() {
        let target = resolve(&chan(
            r#"
type = "webhook"
url = "https://example.test/notify"
headers = { Authorization = "Bearer fixture-header-token" }
body = '{"token":"fixture-body-token","user":"fixture-user-key","message":"{{message}}"}'
"#,
        ))
        .unwrap();
        assert_eq!(
            target.scrub("invalid fixture-header-token, fixture-body-token, fixture-user-key"),
            "invalid <redacted>, <redacted>, <redacted>"
        );
        let vars = Vars::from_iter([("message".into(), "a \"quote\" and newline\n".into())]);
        let rendered: Value = serde_json::from_slice(&payload(&target, &vars)).unwrap();
        assert_eq!(rendered["token"], "fixture-body-token");
        assert_eq!(rendered["message"], "a \"quote\" and newline\n");
    }

    #[test]
    fn validation() {
        assert!(validate("w", &chan("type='webhook'\nurl='http://x/hook'")).is_ok());
        let e = validate("w", &chan("type='webhook'")).unwrap_err();
        assert!(
            e.contains("channel \"w\"") && e.contains("exactly one of url"),
            "{e}"
        );
        let e = validate("s", &chan("type='slack'\nurl='https://hooks.slack.com/x'")).unwrap_err();
        assert!(e.contains("secret"), "{e}");
        let e = validate("t", &chan("type='telegram'\ntoken_env='T'")).unwrap_err();
        assert!(e.contains("chat_id"), "{e}");
        assert!(validate(
            "t",
            &chan("type='telegram'\ntoken_env='T'\nchat_id=-100123")
        )
        .is_ok());
        assert!(validate(
            "t",
            &chan("type='telegram'\ntoken_env='T'\nchat_id='@chan'")
        )
        .is_ok());
        let e = validate(
            "w",
            &chan("type='webhook'\nurl='http://x'\nbody='{\"t\":{{title}}}'"),
        )
        .unwrap_err();
        assert!(e.contains("not valid JSON"), "{e}");
        let e = validate(
            "w",
            &chan("type='webhook'\nurl='http://x'\nbody='{\"t\":\"{{titel}}\"}'"),
        )
        .unwrap_err();
        assert!(e.contains("titel"), "{e}");
        assert!(validate(
            "w",
            &chan("type='webhook'\nurl='http://x'\nbody='{\"t\":\"{{title}}\"}'")
        )
        .is_ok());
        let e = validate("w", &chan("type='webhook'\nurl='http://x'\nchat_id=1")).unwrap_err();
        assert!(e.contains("chat_id"), "{e}");
        // Secrets cannot even be written in the config for slack/telegram.
        assert!(
            toml_edit::de::from_str::<ChannelConfig>("type='telegram'\ntoken='123:abc'").is_err()
        );
        assert!(toml_edit::de::from_str::<ChannelConfig>("type='slak'").is_err());
    }

    #[test]
    fn missing_secret_is_misconfigured() {
        let c = chan("type='slack'\nwebhook_url_env='RH_TEST_SURELY_UNSET_VAR'");
        let e = resolve(&c).unwrap_err();
        assert_eq!(
            e,
            "environment variable RH_TEST_SURELY_UNSET_VAR is not set"
        );
        let c = chan("type='telegram'\ntoken_file='/nonexistent/rh-token'\nchat_id=1");
        assert!(resolve(&c).unwrap_err().contains("/nonexistent/rh-token"));
    }

    #[test]
    fn payloads() {
        let dir = std::env::temp_dir().join(format!("rh-chan-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("token");
        std::fs::write(&f, "123456:SECRET-token\n").unwrap();
        let c = chan(&format!(
            "type='telegram'\ntoken_file='{}'\nchat_id=42\napi_base='http://127.0.0.1:1/'",
            f.display()
        ));
        let t = resolve(&c).unwrap();
        assert_eq!(
            t.url,
            "http://127.0.0.1:1/bot123456:SECRET-token/sendMessage"
        );
        let p: Value = serde_json::from_slice(&payload(&t, &vars())).unwrap();
        assert_eq!(p["chat_id"], 42);
        assert_eq!(p["text"], "🔴 odoo: stopped (exit 137) \"quoted\"");
        assert_eq!(p["disable_web_page_preview"], true);
        assert!(p.get("parse_mode").is_none());
        assert_eq!(t.scrub("x 123456:SECRET-token y"), "x <redacted> y");

        let w = resolve(&chan("type='webhook'\nurl='http://h/x'")).unwrap();
        let p: Value = serde_json::from_slice(&payload(&w, &vars())).unwrap();
        assert_eq!(p["kind"], "firing");
        assert_eq!(p["subject"], "odoo");
        let w = resolve(&chan(
            "type='webhook'\nurl='http://h/x'\nbody='{\"topic\":\"ops\",\"msg\":\"{{message}}\"}'",
        ))
        .unwrap();
        let p: Value = serde_json::from_slice(&payload(&w, &vars())).unwrap();
        assert_eq!(p["msg"], "🔴 odoo: stopped (exit 137) \"quoted\"");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A secret file in a fresh temp dir (removed with the dir).
    fn secret_file(tag: &str, value: &str) -> (std::path::PathBuf, String) {
        let dir = std::env::temp_dir().join(format!("rh-chan-{tag}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("secret");
        std::fs::write(&f, value).unwrap();
        (dir, f.display().to_string())
    }

    const SMTP: &str = "type='smtp'\nhost='smtp.example.com'\nfrom='Hobnail <alerts@example.com>'\nto=['me@example.com']\n";

    #[test]
    fn email_validation() {
        let ok = |src: &str| validate("m", &chan(src)).map_err(|e| format!("{src}: {e}"));
        let bad = |src: &str, needle: &str| {
            let e = validate("m", &chan(src)).unwrap_err();
            assert!(e.starts_with("channel \"m\" ("), "{e}");
            assert!(e.contains(needle), "{src}: {e:?} should mention {needle:?}");
        };
        ok(SMTP).unwrap();
        ok(&format!(
            "{SMTP}username='u'\npassword_env='RH_SMTP_PASSWORD'\nport=465"
        ))
        .unwrap();
        ok(&format!(
            "{SMTP}username='u'\npassword_file='/data/secrets/smtp'\nsecurity='tls'"
        ))
        .unwrap();
        ok(&format!("{SMTP}security='none'\nport=1025")).unwrap();
        ok("type='resend'\napi_key_env='K'\nto=['a@b.c']").unwrap();
        ok("type='resend'\napi_key_file='/data/secrets/k'\nto=['a@b.c']\nfrom='a@b.c'").unwrap();

        bad(
            &SMTP.replace("host='smtp.example.com'\n", ""),
            "`host` is required",
        );
        bad(
            &SMTP.replace("host='smtp.example.com'", "host=' '"),
            "`host` is required",
        );
        for h in ["smtp://x", "x:587", "u@x", "x y", "x/y"] {
            bad(
                &SMTP.replace("smtp.example.com", h),
                "host: must be a host name",
            );
        }
        bad(&format!("{SMTP}port=0"), "port must be between 1 and 65535");
        assert!(toml_edit::de::from_str::<ChannelConfig>(&format!("{SMTP}port=70000")).is_err());
        bad(
            &SMTP.replace("from='Hobnail <alerts@example.com>'\n", ""),
            "`from` is required",
        );
        bad(
            &SMTP.replace("to=['me@example.com']\n", ""),
            "`to` is required",
        );
        bad(
            &SMTP.replace("to=['me@example.com']", "to=[]"),
            "`to` is required",
        );
        let many: Vec<String> = (0..21).map(|i| format!("'u{i}@x.y'")).collect();
        bad(
            &SMTP.replace("['me@example.com']", &format!("[{}]", many.join(","))),
            "at most 20",
        );
        bad(
            &SMTP.replace("me@example.com", "not-an-address"),
            "not an email address",
        );
        bad(
            &SMTP.replace("Hobnail <", "\"Hob\" <"),
            "from: the display name",
        );
        // Header injection: CR/LF/controls anywhere are refused (TOML literal
        // strings cannot hold them, so set them directly).
        let inject = |f: &dyn Fn(&mut ChannelConfig), needle: &str| {
            let mut c = chan(&format!("{SMTP}username='u'\npassword_env='A'"));
            f(&mut c);
            let e = validate("m", &c).unwrap_err();
            assert!(e.contains(needle), "{e:?} should mention {needle:?}");
        };
        inject(
            &|c| c.to = Some(vec!["me@example.com\r\nBcc: x@y".into()]),
            "to \"me@example.com\\r\\nBcc: x@y\": must be on one line",
        );
        inject(
            &|c| c.from = Some("Hob\nnail <a@b.c>".into()),
            "from: must be on one line",
        );
        inject(
            &|c| c.from = Some("a@b.c\r".into()),
            "from: must be on one line",
        );
        inject(&|c| c.username = Some("a\tb".into()), "one line");
        inject(&|c| c.username = Some("u\r\nRSET".into()), "one line");
        inject(
            &|c| c.host = Some("x\r\ny".into()),
            "host: must be a host name",
        );
        bad(
            &format!("{SMTP}username='u'"),
            "exactly one of password_env, password_file",
        );
        bad(
            &format!("{SMTP}username='u'\npassword_env='A'\npassword_file='/data/secrets/a'"),
            "exactly one of password_env, password_file",
        );
        bad(&format!("{SMTP}password_env='A'"), "`username` is required");
        bad(
            &format!("{SMTP}password_file='/data/secrets/a'"),
            "`username` is required",
        );
        bad(
            &format!("{SMTP}username='u'\npassword_env='A'\nsecurity='none'"),
            "a password is never sent without TLS",
        );
        bad(
            &format!("{SMTP}api_key_env='K'"),
            "`api_key_env` does not apply to smtp",
        );
        bad(
            &format!("{SMTP}url='http://x'"),
            "`url` does not apply to smtp",
        );

        bad(
            "type='resend'\nto=['a@b.c']",
            "exactly one of api_key_env, api_key_file",
        );
        bad(
            "type='resend'\napi_key_env='K'\napi_key_file='/data/secrets/k'\nto=['a@b.c']",
            "exactly one of api_key_env, api_key_file",
        );
        bad("type='resend'\napi_key_env='K'", "`to` is required");
        bad(
            "type='resend'\napi_key_env='K'\nto=['a@b.c']\nhost='x'",
            "`host` does not apply to resend",
        );
        bad(
            "type='resend'\napi_key_env='K'\nto=['a@b.c']\nfrom='<>'",
            "from:",
        );
        bad(
            "type='slack'\nwebhook_url_env='S'\nto=['a@b.c']",
            "`to` does not apply to slack",
        );

        // No inline secret keys, no unknown security.
        for src in [
            format!("{SMTP}username='u'\npassword='p'"),
            "type='resend'\napi_key='re_x'\nto=['a@b.c']".to_string(),
            format!("{SMTP}security='ssl'"),
        ] {
            assert!(
                toml_edit::de::from_str::<ChannelConfig>(&src).is_err(),
                "{src}"
            );
        }

        // Defaults: port 465 means tls; security picks the port.
        let c = chan(&format!("{SMTP}port=465"));
        assert_eq!((c.smtp_security(), c.smtp_port()), (Security::Tls, 465));
        let c = chan(SMTP);
        assert_eq!(
            (c.smtp_security(), c.smtp_port()),
            (Security::Starttls, 587)
        );
        let c = chan(&format!("{SMTP}security='tls'"));
        assert_eq!(c.smtp_port(), 465);
        let c = chan(&format!("{SMTP}security='none'"));
        assert_eq!(c.smtp_port(), 25);
        let c = chan(&format!("{SMTP}port=2525"));
        assert_eq!(
            (c.smtp_security(), c.smtp_port()),
            (Security::Starttls, 2525)
        );
    }

    #[test]
    fn email_missing_secrets_are_misconfigured() {
        let c = chan("type='resend'\napi_key_env='RH_TEST_SURELY_UNSET_KEY'\nto=['a@b.c']");
        assert_eq!(
            resolve(&c).unwrap_err(),
            "environment variable RH_TEST_SURELY_UNSET_KEY is not set"
        );
        let c = chan(&format!(
            "{SMTP}username='u'\npassword_file='/nonexistent/rh-smtp'"
        ));
        assert!(resolve(&c).unwrap_err().contains("/nonexistent/rh-smtp"));
        // Without a username no password is read.
        assert!(resolve(&chan(SMTP)).unwrap().smtp.unwrap().auth.is_none());
        let (dir, f) = secret_file("badkey", "re_abc def\n");
        let c = chan(&format!("type='resend'\napi_key_file='{f}'\nto=['a@b.c']"));
        assert_eq!(
            resolve(&c).unwrap_err(),
            "the API key contains invalid characters"
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn resend_request() {
        let (dir, f) = secret_file("resend", "re_SECRET_key_123\n");
        let c = chan(&format!(
            "type='resend'\napi_key_file='{f}'\nto=['me@example.com','ops@example.com']"
        ));
        validate("r", &c).unwrap();
        let t = resolve(&c).unwrap();
        let req = request(&t, &vars());
        assert_eq!(req.method, hyper::Method::POST);
        assert_eq!(req.url, "https://api.resend.com/emails");
        let header = |k: &str| {
            let v: Vec<&str> = req
                .headers
                .iter()
                .filter(|(h, _)| h.eq_ignore_ascii_case(k))
                .map(|(_, v)| v.as_str())
                .collect();
            assert_eq!(v.len(), 1, "{k}");
            v[0].to_string()
        };
        assert_eq!(header("authorization"), "Bearer re_SECRET_key_123");
        assert_eq!(header("content-type"), "application/json");
        assert_eq!(
            header("user-agent"),
            concat!("hobnail/", env!("CARGO_PKG_VERSION"))
        );
        let body: Value = serde_json::from_slice(req.body.as_deref().unwrap()).unwrap();
        assert_eq!(
            body,
            json!({
                "from": "Hobnail <onboarding@resend.dev>",
                "to": ["me@example.com", "ops@example.com"],
                "subject": "🔴 odoo: stopped",
                "text": "🔴 odoo: stopped (exit 137) \"quoted\"",
            })
        );
        assert_eq!(req.timeout, Duration::from_secs(10));

        // A configured sender; the subject falls back to the message's first
        // line, without control characters.
        let c = chan(&format!(
            "type='resend'\napi_key_file='{f}'\nto=['me@example.com']\nfrom='Ops <ops@example.com>'\ntimeout='5s'"
        ));
        let t = resolve(&c).unwrap();
        let mut v = vars();
        v.insert("title".into(), "  ".into());
        v.insert("message".into(), "first\tline\u{7}\nsecond".into());
        let req = request(&t, &v);
        let body: Value = serde_json::from_slice(req.body.as_deref().unwrap()).unwrap();
        assert_eq!(body["from"], "Ops <ops@example.com>");
        assert_eq!(body["subject"], "first line");
        assert_eq!(req.timeout, Duration::from_secs(5));

        // The key never shows: scrubbed, and not in Debug.
        assert_eq!(
            t.scrub("401 for Bearer re_SECRET_key_123"),
            "401 for Bearer <redacted>"
        );
        assert!(!format!("{t:?}").contains("SECRET"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn smtp_password_is_scrubbed_in_every_form() {
        let (dir, f) = secret_file("smtp", "pa55-SECRET-word\n");
        let c = chan(&format!(
            "{SMTP}username='alerts@example.com'\npassword_file='{f}'\nport=465"
        ));
        validate("m", &c).unwrap();
        let t = resolve(&c).unwrap();
        let server = t.smtp.clone().unwrap();
        assert_eq!(
            (server.host.as_str(), server.port, server.security),
            ("smtp.example.com", 465, Security::Tls)
        );
        let plain = crate::util::base64("\0alerts@example.com\0pa55-SECRET-word");
        let login = crate::util::base64("pa55-SECRET-word");
        assert_eq!(
            t.scrub(&format!("535 pa55-SECRET-word {plain} {login}")),
            "535 <redacted> <redacted> <redacted>"
        );
        assert!(!format!("{t:?} {server:?}").contains("SECRET"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn smtp_obeys_the_host_policy() {
        let t = resolve(&chan(SMTP)).unwrap();
        let policy = HttpPolicy {
            allow_hosts: vec!["hooks.example.com".into()],
        };
        let e = send(&t, &vars(), &policy).await.unwrap_err();
        assert_eq!(e, "host smtp.example.com is not in http.allow_hosts");
    }

    #[tokio::test]
    async fn http_and_smtp_channels_refuse_restricted_addresses() {
        let (url_dir, url_file) = secret_file("restricted-url", "http://127.0.0.1:9/hook/SECRET");
        let (key_dir, key_file) = secret_file("restricted-key", "test-token");
        let hook = resolve(&chan(
            "type='webhook'\nurl='http://127.0.0.1:9/hook/SECRET'",
        ))
        .unwrap();
        let slack = resolve(&chan(&format!(
            "type='slack'\nwebhook_url_file='{url_file}'"
        )))
        .unwrap();
        let telegram = resolve(&chan(&format!(
            "type='telegram'\ntoken_file='{key_file}'\nchat_id=1\napi_base='http://127.0.0.1:9'"
        )))
        .unwrap();
        let mut resend = resolve(&chan(&format!(
            "type='resend'\napi_key_file='{key_file}'\nto=['ops@example.com']"
        )))
        .unwrap();
        // Exercise Resend's send path against the restricted fixture host.
        resend.url = "http://127.0.0.1:9/emails".into();
        let mail = resolve(&chan(&SMTP.replace("smtp.example.com", "127.0.0.1"))).unwrap();
        for t in [hook, slack, telegram, resend, mail] {
            for allow_hosts in [
                vec![],
                vec!["*".into()],
                vec!["*".into(), "localhost".into()],
            ] {
                let e = send(&t, &vars(), &HttpPolicy { allow_hosts })
                    .await
                    .unwrap_err();
                assert!(
                    e.starts_with("blocked 127.0.0.1: it resolves to a restricted address")
                        && e.contains("http.allow_hosts")
                        && !e.contains("SECRET"),
                    "{t:?}: {e}"
                );
            }
        }
        let _ = std::fs::remove_dir_all(url_dir);
        let _ = std::fs::remove_dir_all(key_dir);
    }
}

/// Escape the three characters Slack's message formatting interprets.
fn slack_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

#[cfg(test)]
mod slack_tests {
    #[test]
    fn slack_text_is_escaped() {
        assert_eq!(
            super::slack_escape("a <!channel> & <http://x|y>"),
            "a &lt;!channel&gt; &amp; &lt;http://x|y&gt;"
        );
    }
}
