//! A small SMTP client for the `smtp` channel (RFC 5321), no extra crate.
//!
//! One connection per notification. The dialogue is written against any
//! `AsyncRead + AsyncWrite` stream so it is tested over `tokio::io::duplex`
//! with a scripted server.
//!
//! Security rules:
//! - `tls`: TLS from the first byte. `starttls`: the server must offer
//!   STARTTLS, there is never a fallback to plain text, and whatever the
//!   server sent before the upgrade is thrown away (STARTTLS injection).
//!   `none`: plain text, and never with a password.
//! - AUTH only on a TLS stream. The password and its base64 forms (as sent
//!   by AUTH PLAIN and AUTH LOGIN) are registered as secrets by the channel,
//!   so a server echoing them cannot leak them into an error.
//! - Addresses and display names are checked strictly (no CR, LF, `<`, `>`,
//!   …) so nothing configured can inject a header or an SMTP command.
//! - The message body is base64, so no line of it is ever just `.`.

use serde::Deserialize;
use std::fmt;
use std::net::Ipv6Addr;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpStream;

use super::channels::excerpt;
use crate::config::HttpPolicy;
use crate::http::client::{self, Check, Destination};
use crate::util::base64;

/// How the connection is protected.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Security {
    /// Plain greeting, then STARTTLS (required).
    Starttls,
    /// TLS from the first byte (usually port 465).
    Tls,
    /// Plain text; never with a password.
    #[serde(rename = "none")]
    Plain,
}

impl Security {
    pub fn default_port(self) -> u16 {
        match self {
            Security::Tls => 465,
            Security::Plain => 25,
            Security::Starttls => 587,
        }
    }
}

/// Longest reply line accepted (RFC 5321 allows 512; be generous).
const LINE_MAX: usize = 2000;
/// Longest whole reply (all lines of a multi-line reply).
const REPLY_MAX: usize = 16 * 1024;
/// How long to wait for the reply to QUIT once the message was accepted.
const QUIT_WAIT: Duration = Duration::from_secs(1);
/// Longest display name accepted in `from`.
const NAME_MAX: usize = 128;
/// Longest subject sent (characters); longer ones are cut.
pub const SUBJECT_MAX: usize = 200;

// ------------------------------------------------------------ addresses

/// Check one `local@domain` address. Strict on purpose: this is the guard
/// against header and command injection.
pub fn check_addr(a: &str) -> Result<String, String> {
    if a.contains(['\r', '\n']) {
        return Err("must be on one line".into());
    }
    let a = a.trim();
    if a.is_empty() {
        return Err("is empty".into());
    }
    if a.len() > 254 {
        return Err("is longer than 254 bytes".into());
    }
    if a.chars()
        .any(|c| c.is_whitespace() || c.is_control() || matches!(c, '<' | '>' | ',' | ';' | '"'))
    {
        return Err("contains a character that is not allowed in an email address".into());
    }
    match a.split_once('@') {
        Some((local, domain))
            if !local.is_empty() && !domain.is_empty() && !domain.contains('@') =>
        {
            Ok(a.to_string())
        }
        _ => Err("is not an email address (name@example.com)".into()),
    }
}

/// A sender: `addr@host` or `Display Name <addr@host>`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mailbox {
    pub name: Option<String>,
    pub addr: String,
}

impl Mailbox {
    pub fn parse(s: &str) -> Result<Self, String> {
        if s.contains(['\r', '\n']) {
            return Err("must be on one line".into());
        }
        let s = s.trim();
        let Some(rest) = s.strip_suffix('>') else {
            return Ok(Mailbox {
                name: None,
                addr: check_addr(s)?,
            });
        };
        let Some(i) = rest.find('<') else {
            return Err(
                "is not an email address (name@example.com or Name <name@example.com>)".into(),
            );
        };
        let name = rest[..i].trim();
        let addr = check_addr(&rest[i + 1..])?;
        if name
            .chars()
            .any(|c| c.is_control() || matches!(c, '<' | '>' | '"'))
        {
            return Err("the display name cannot contain <, > or \" characters".into());
        }
        if name.chars().count() > NAME_MAX {
            return Err(format!(
                "the display name is longer than {NAME_MAX} characters"
            ));
        }
        Ok(Mailbox {
            name: (!name.is_empty()).then(|| name.to_string()),
            addr,
        })
    }

    /// The `From:` header value (RFC 5322 / RFC 2047).
    fn header(&self) -> String {
        const SPECIALS: &[char] = &['(', ')', '<', '>', '[', ']', ':', ';', '@', '\\', ',', '.'];
        match &self.name {
            None => self.addr.clone(),
            Some(n) if n.is_ascii() && !n.contains("=?") => {
                if n.contains(SPECIALS) {
                    format!("\"{}\" <{}>", n.replace('\\', "\\\\"), self.addr)
                } else {
                    format!("{n} <{}>", self.addr)
                }
            }
            Some(n) => format!("{}\r\n <{}>", encode_words(n), self.addr),
        }
    }
}

impl fmt::Display for Mailbox {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match &self.name {
            Some(n) => write!(f, "{n} <{}>", self.addr),
            None => f.write_str(&self.addr),
        }
    }
}

/// Check the `host` of an smtp channel: a name or an IP address, no scheme,
/// port, path or user.
pub fn check_host(h: &str) -> Result<(), String> {
    let bare = h.strip_prefix('[').and_then(|r| r.strip_suffix(']'));
    if let Some(b) = bare {
        return b
            .parse::<Ipv6Addr>()
            .map(|_| ())
            .map_err(|_| "is not a valid IPv6 address".into());
    }
    if h.parse::<Ipv6Addr>().is_ok() {
        return Ok(());
    }
    if h.len() > 253
        || h.chars().any(|c| {
            c.is_whitespace()
                || c.is_control()
                || matches!(c, '/' | '@' | ':' | '[' | ']' | '?' | '#')
        })
    {
        return Err(
            "must be a host name or IP address, without a scheme, a user or a port \
             (set the port separately)"
                .into(),
        );
    }
    Ok(())
}

/// The name for EHLO and the Message-ID: `host` when it is a plain DNS
/// name, else `localhost`.
pub fn helo_name(host: &str) -> String {
    let ok = !host.is_empty()
        && host.len() <= 253
        && host.split('.').all(|l| {
            !l.is_empty()
                && l.len() <= 63
                && !l.starts_with('-')
                && !l.ends_with('-')
                && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        });
    if ok {
        host.to_ascii_lowercase()
    } else {
        "localhost".into()
    }
}

// ------------------------------------------------------------ message

/// RFC 2047 `B` encoded words, split on character boundaries so each word
/// is at most 64 characters (a line with the header name stays within 76),
/// folded with CRLF + space.
pub fn encode_words(s: &str) -> String {
    // 39 bytes -> 52 base64 characters + 12 for `=?UTF-8?B?` and `?=`.
    const MAX_BYTES: usize = 39;
    let mut words = Vec::new();
    let mut start = 0;
    for (i, c) in s.char_indices() {
        if i + c.len_utf8() - start > MAX_BYTES {
            words.push(&s[start..i]);
            start = i;
        }
    }
    if start < s.len() {
        words.push(&s[start..]);
    }
    words
        .iter()
        .map(|w| format!("=?UTF-8?B?{}?=", base64(w)))
        .collect::<Vec<_>>()
        .join("\r\n ")
}

fn subject_header(s: &str) -> String {
    if s.is_ascii() && !s.contains("=?") {
        s.to_string()
    } else {
        encode_words(s)
    }
}

/// Random hex for the Message-ID.
fn random_hex() -> Result<String, String> {
    use ring::rand::SecureRandom;
    let mut b = [0u8; 16];
    ring::rand::SystemRandom::new()
        .fill(&mut b)
        .map_err(|_| "cannot generate a Message-ID".to_string())?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// What goes into one message.
pub struct Content<'a> {
    pub from: &'a Mailbox,
    pub to: &'a [String],
    /// Control characters already removed.
    pub subject: &'a str,
    pub body: &'a str,
    /// Unix seconds for the Date header.
    pub date: u64,
    /// Right-hand side of the Message-ID.
    pub domain: &'a str,
}

/// The whole message (headers, blank line, base64 body), CRLF line ends,
/// without the terminating `.` line.
pub fn message(c: &Content<'_>) -> Result<Vec<u8>, String> {
    message_with_id(c, &random_hex()?)
}

fn message_with_id(c: &Content<'_>, id: &str) -> Result<Vec<u8>, String> {
    let mut out = String::new();
    let mut header = |name: &str, value: &str| {
        out.push_str(name);
        out.push_str(": ");
        out.push_str(value);
        out.push_str("\r\n");
    };
    header("From", &c.from.header());
    header("To", &c.to.join(", "));
    header("Subject", &subject_header(c.subject));
    header("Date", &crate::util::fmt_rfc5322(c.date));
    header("Message-ID", &format!("<{id}@{}>", c.domain));
    header("MIME-Version", "1.0");
    header("Content-Type", "text/plain; charset=utf-8");
    header("Content-Transfer-Encoding", "base64");
    out.push_str("\r\n");
    let body = c.body.replace("\r\n", "\n").replace('\n', "\r\n");
    let b64 = base64(body);
    for line in b64.as_bytes().chunks(76) {
        // Base64 characters only: never a lone `.` line.
        out.push_str(std::str::from_utf8(line).map_err(|_| "base64")?);
        out.push_str("\r\n");
    }
    Ok(dot_stuff(&out).into_bytes())
}

/// RFC 5321 4.5.2 transparency. A no-op for what [`message`] builds (no
/// line starts with `.`), kept so that can never change silently.
fn dot_stuff(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for line in s.split_inclusive("\r\n") {
        if line.starts_with('.') {
            out.push('.');
        }
        out.push_str(line);
    }
    out
}

// ------------------------------------------------------------ connection

/// Sign-in data. Never printed.
#[derive(Clone)]
pub struct Credentials {
    pub user: String,
    pub pass: String,
}

impl fmt::Debug for Credentials {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Credentials([redacted])")
    }
}

impl Credentials {
    /// The password as it may appear on the wire: plain, and base64 as
    /// sent by AUTH LOGIN and AUTH PLAIN.
    pub fn secrets(&self) -> Vec<String> {
        vec![
            self.pass.clone(),
            base64(&self.pass),
            base64(self.plain_blob()),
        ]
    }

    fn plain_blob(&self) -> String {
        format!("\0{}\0{}", self.user, self.pass)
    }
}

/// Where and how to connect.
#[derive(Debug, Clone)]
pub struct Server {
    pub host: String,
    pub port: u16,
    pub security: Security,
    pub auth: Option<Credentials>,
}

/// One delivery.
pub struct Job<'a> {
    pub server: &'a Server,
    /// Envelope sender (bare address).
    pub from: &'a str,
    pub to: &'a [String],
    /// From [`message`].
    pub data: &'a [u8],
    /// EHLO name.
    pub helo: &'a str,
}

trait Io: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Io for T {}

/// Send one message. The whole exchange up to the server accepting the
/// message is bounded by `timeout`. Errors are not scrubbed here: the
/// channel does that.
pub async fn send(job: &Job<'_>, policy: &HttpPolicy, timeout: Duration) -> Result<(), String> {
    let mut conn = match tokio::time::timeout(timeout, connect_and_deliver(job, policy)).await {
        Ok(r) => r?,
        Err(_) => return Err(format!("timed out after {}ms", timeout.as_millis())),
    };
    let _ = tokio::time::timeout(QUIT_WAIT, quit(&mut conn)).await;
    Ok(())
}

async fn connect_and_deliver(
    job: &Job<'_>,
    policy: &HttpPolicy,
) -> Result<Conn<Box<dyn Io>>, String> {
    let s = job.server;
    let host = s.host.trim_start_matches('[').trim_end_matches(']');
    let addresses = Destination {
        host,
        port: s.port,
        tls: s.security != Security::Plain,
    }
    .resolve(policy, Check::Configured)
    .await?;
    let tcp = TcpStream::connect(addresses.as_slice())
        .await
        .map_err(|e| format!("connect {host}:{}: {e}", s.port))?;
    let _ = tcp.set_nodelay(true);
    let mut conn: Conn<Box<dyn Io>> = match s.security {
        Security::Tls => {
            let tls = tls_connect(host, tcp).await?;
            let mut conn = Conn::new(Box::new(tls) as Box<dyn Io>);
            conn.expect("connect", &[220]).await?;
            conn
        }
        Security::Starttls => {
            let tcp = begin_starttls(tcp, job.helo).await?;
            Conn::new(Box::new(tls_connect(host, tcp).await?) as Box<dyn Io>)
        }
        Security::Plain => {
            let mut conn = Conn::new(Box::new(tcp) as Box<dyn Io>);
            conn.expect("connect", &[220]).await?;
            conn
        }
    };
    deliver(&mut conn, job, s.security != Security::Plain).await?;
    Ok(conn)
}

async fn tls_connect(
    host: &str,
    tcp: TcpStream,
) -> Result<tokio_rustls::client::TlsStream<TcpStream>, String> {
    let name = rustls::pki_types::ServerName::try_from(host.to_owned())
        .map_err(|_| format!("invalid TLS server name {host}"))?;
    tokio_rustls::TlsConnector::from(client::tls_config())
        .connect(name, tcp)
        .await
        .map_err(|e| format!("TLS handshake with {host}: {e}"))
}

/// Plain part of STARTTLS: greeting, EHLO, STARTTLS. Returns the raw
/// stream, ready for the TLS handshake.
async fn begin_starttls<S: AsyncRead + AsyncWrite + Unpin>(io: S, helo: &str) -> Result<S, String> {
    let mut conn = Conn::new(io);
    conn.expect("connect", &[220]).await?;
    let caps = hello(&mut conn, helo, false).await?;
    if !caps.starttls {
        return Err(
            "the SMTP server does not offer STARTTLS; refusing to continue \
                    without TLS (security = \"starttls\")"
                .into(),
        );
    }
    conn.command("STARTTLS", "STARTTLS", &[220]).await?;
    // Anything that arrived after the 220 was sent before TLS and could be
    // injected by anyone on the path: drop it.
    Ok(conn.into_inner())
}

/// EHLO (the greeting was read), AUTH when configured, the envelope and the
/// message, up to the server's final 250.
async fn deliver<S: AsyncRead + AsyncWrite + Unpin>(
    conn: &mut Conn<S>,
    job: &Job<'_>,
    secure: bool,
) -> Result<(), String> {
    let caps = hello(conn, job.helo, !secure).await?;
    if let Some(c) = &job.server.auth {
        if !secure {
            return Err("refusing to send the SMTP password over a connection without TLS".into());
        }
        authenticate(conn, &caps, c).await?;
    }
    conn.command(&format!("MAIL FROM:<{}>", job.from), "MAIL FROM", &[250])
        .await?;
    for rcpt in job.to {
        conn.send(&format!("RCPT TO:<{rcpt}>")).await?;
        let r = conn.reply().await?;
        if !matches!(r.code, 250 | 251) {
            return Err(format!(
                "SMTP {} for recipient {rcpt}: {}",
                r.code,
                excerpt(&r.text())
            ));
        }
    }
    conn.command("DATA", "DATA", &[354]).await?;
    conn.write(job.data).await?;
    conn.write(b".\r\n").await?;
    conn.expect("the message", &[250]).await?;
    Ok(())
}

async fn quit<S: AsyncRead + AsyncWrite + Unpin>(conn: &mut Conn<S>) {
    if conn.send("QUIT").await.is_ok() {
        let _ = conn.reply().await;
    }
}

async fn authenticate<S: AsyncRead + AsyncWrite + Unpin>(
    conn: &mut Conn<S>,
    caps: &Caps,
    c: &Credentials,
) -> Result<(), String> {
    if c.user.contains('\0') || c.pass.contains('\0') {
        return Err("the SMTP username or password contains a NUL character".into());
    }
    if caps.auth.iter().any(|m| m == "PLAIN") {
        let blob = base64(c.plain_blob());
        conn.command(&format!("AUTH PLAIN {blob}"), "AUTH", &[235])
            .await?;
    } else if caps.auth.iter().any(|m| m == "LOGIN") {
        conn.command("AUTH LOGIN", "AUTH", &[334]).await?;
        conn.command(&base64(&c.user), "AUTH", &[334]).await?;
        conn.command(&base64(&c.pass), "AUTH", &[235]).await?;
    } else {
        return Err(
            "the server offers no supported sign-in method (AUTH PLAIN or AUTH LOGIN)".into(),
        );
    }
    Ok(())
}

#[derive(Debug, Default)]
struct Caps {
    starttls: bool,
    /// Upper-case mechanism names.
    auth: Vec<String>,
}

/// EHLO; HELO only when `allow_helo` (plain connections).
async fn hello<S: AsyncRead + AsyncWrite + Unpin>(
    conn: &mut Conn<S>,
    name: &str,
    allow_helo: bool,
) -> Result<Caps, String> {
    conn.send(&format!("EHLO {name}")).await?;
    let r = conn.reply().await?;
    if r.code == 250 {
        return Ok(caps(&r));
    }
    if allow_helo && r.code >= 500 {
        conn.command(&format!("HELO {name}"), "HELO", &[250])
            .await?;
        return Ok(Caps::default());
    }
    Err(format!(
        "SMTP {} after EHLO: {}",
        r.code,
        excerpt(&r.text())
    ))
}

fn caps(r: &Reply) -> Caps {
    let mut c = Caps::default();
    for line in r.lines.iter().skip(1) {
        let mut words = line.split_whitespace();
        let Some(kw) = words.next() else { continue };
        let kw = kw.to_ascii_uppercase();
        let mechs: Vec<String> = words.map(str::to_ascii_uppercase).collect();
        if kw == "STARTTLS" {
            c.starttls = true;
        } else if kw == "AUTH" {
            c.auth.extend(mechs);
        } else if let Some(m) = kw.strip_prefix("AUTH=") {
            c.auth.push(m.to_string());
            c.auth.extend(mechs);
        }
    }
    c
}

// ------------------------------------------------------------ wire

#[derive(Debug)]
struct Reply {
    code: u16,
    /// Text after the code of each line (lossy UTF-8).
    lines: Vec<String>,
}

impl Reply {
    fn text(&self) -> String {
        self.lines.join(" ")
    }
}

struct Conn<S> {
    io: S,
    buf: Vec<u8>,
}

impl<S: AsyncRead + AsyncWrite + Unpin> Conn<S> {
    fn new(io: S) -> Self {
        Self {
            io,
            buf: Vec::new(),
        }
    }

    /// The stream, dropping anything read but not consumed.
    fn into_inner(self) -> S {
        self.io
    }

    async fn write(&mut self, b: &[u8]) -> Result<(), String> {
        self.io
            .write_all(b)
            .await
            .map_err(|e| format!("SMTP write: {}", e.kind()))?;
        self.io
            .flush()
            .await
            .map_err(|e| format!("SMTP write: {}", e.kind()))
    }

    async fn send(&mut self, line: &str) -> Result<(), String> {
        self.write(format!("{line}\r\n").as_bytes()).await
    }

    /// One line without its line end.
    async fn line(&mut self) -> Result<Vec<u8>, String> {
        loop {
            if let Some(i) = self.buf.iter().position(|&b| b == b'\n') {
                let mut line: Vec<u8> = self.buf.drain(..=i).collect();
                line.pop();
                if line.last() == Some(&b'\r') {
                    line.pop();
                }
                if line.len() > LINE_MAX {
                    return Err(format!("SMTP reply line longer than {LINE_MAX} bytes"));
                }
                return Ok(line);
            }
            if self.buf.len() > LINE_MAX + 1 {
                return Err(format!("SMTP reply line longer than {LINE_MAX} bytes"));
            }
            let mut chunk = [0u8; 1024];
            let n = self
                .io
                .read(&mut chunk)
                .await
                .map_err(|e| format!("SMTP read: {}", e.kind()))?;
            if n == 0 {
                return Err("the SMTP server closed the connection".into());
            }
            self.buf.extend_from_slice(&chunk[..n]);
        }
    }

    /// One reply, all lines of a multi-line one.
    async fn reply(&mut self) -> Result<Reply, String> {
        let mut lines = Vec::new();
        let mut code = None;
        let mut total = 0usize;
        loop {
            let raw = self.line().await?;
            total += raw.len() + 2;
            if total > REPLY_MAX {
                return Err(format!("SMTP reply longer than {REPLY_MAX} bytes"));
            }
            let text = String::from_utf8_lossy(&raw);
            let sep = raw.get(3).copied();
            let c = raw
                .get(..3)
                .filter(|d| d.iter().all(u8::is_ascii_digit))
                .and_then(|d| std::str::from_utf8(d).ok()?.parse::<u16>().ok())
                .filter(|_| matches!(sep, None | Some(b' ') | Some(b'-')))
                .filter(|c| code.is_none_or(|k| k == *c));
            let Some(c) = c else {
                return Err(format!("malformed SMTP reply: {}", excerpt(&text)));
            };
            code = Some(c);
            lines.push(text.get(4..).unwrap_or("").to_string());
            if sep != Some(b'-') {
                return Ok(Reply { code: c, lines });
            }
        }
    }

    /// Read a reply; an unexpected code is an error naming `what`.
    async fn expect(&mut self, what: &str, ok: &[u16]) -> Result<Reply, String> {
        let r = self.reply().await?;
        if !ok.contains(&r.code) {
            return Err(format!(
                "SMTP {} after {what}: {}",
                r.code,
                excerpt(&r.text())
            ));
        }
        Ok(r)
    }

    async fn command(&mut self, line: &str, what: &str, ok: &[u16]) -> Result<Reply, String> {
        self.send(line).await?;
        self.expect(what, ok).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncBufReadExt, BufReader, DuplexStream};

    /// Decode standard base64 (tests only).
    fn unbase64(s: &str) -> Vec<u8> {
        let val = |c: u8| -> u32 {
            match c {
                b'A'..=b'Z' => (c - b'A') as u32,
                b'a'..=b'z' => (c - b'a' + 26) as u32,
                b'0'..=b'9' => (c - b'0' + 52) as u32,
                b'+' => 62,
                b'/' => 63,
                _ => panic!("not base64: {c}"),
            }
        };
        let clean: Vec<u8> = s.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
        let mut out = Vec::new();
        for chunk in clean.chunks(4) {
            let pad = chunk.iter().filter(|&&b| b == b'=').count();
            let mut n = 0u32;
            for &b in chunk {
                n = n << 6 | if b == b'=' { 0 } else { val(b) };
            }
            let bytes = [(n >> 16) as u8, (n >> 8) as u8, n as u8];
            out.extend_from_slice(&bytes[..3 - pad]);
        }
        out
    }

    /// Decode a header value made of RFC 2047 words (tests only).
    fn decode_words(v: &str) -> String {
        let mut out = Vec::new();
        for w in v.split("\r\n ") {
            assert!(w.len() <= 75, "encoded word too long: {w}");
            let inner = w
                .strip_prefix("=?UTF-8?B?")
                .and_then(|r| r.strip_suffix("?="))
                .unwrap_or_else(|| panic!("not an encoded word: {w:?}"));
            out.extend(unbase64(inner));
        }
        String::from_utf8(out).expect("words split on character boundaries")
    }

    #[derive(Clone, Copy)]
    enum Step {
        /// Server sends this (CRLF added per line).
        Say(&'static str),
        /// Server expects one command line from the client, by prefix.
        Hear(&'static str),
        /// Server reads the DATA payload up to the `.` line.
        Data,
    }
    use Step::*;

    /// A scripted server. Returns every line it heard, and the message.
    async fn peer(io: DuplexStream, script: Vec<Step>) -> (Vec<String>, String) {
        let (r, mut w) = tokio::io::split(io);
        let mut r = BufReader::new(r);
        let mut heard = Vec::new();
        let mut data = String::new();
        for step in script {
            match step {
                Say(s) => {
                    let _ = w.write_all(format!("{s}\r\n").as_bytes()).await;
                }
                Hear(prefix) => {
                    let mut l = String::new();
                    if r.read_line(&mut l).await.unwrap_or(0) == 0 {
                        break;
                    }
                    let l = l.trim_end_matches("\r\n").to_string();
                    assert!(l.starts_with(prefix), "expected {prefix:?}, got {l:?}");
                    heard.push(l);
                }
                Data => loop {
                    let mut l = String::new();
                    r.read_line(&mut l).await.unwrap();
                    assert!(l.ends_with("\r\n"), "bare LF in data: {l:?}");
                    if l == ".\r\n" {
                        break;
                    }
                    data.push_str(&l);
                },
            }
        }
        (heard, data)
    }

    fn server(auth: bool) -> Server {
        Server {
            host: "mail.test".into(),
            port: 465,
            security: Security::Tls,
            auth: auth.then(|| Credentials {
                user: "alerts@example.com".into(),
                pass: "hunter2-secret".into(),
            }),
        }
    }

    fn from() -> Mailbox {
        Mailbox::parse("Hobnail <alerts@example.com>").unwrap()
    }

    /// Run greeting + deliver + quit (as `send` does after connecting) on
    /// one end of a duplex pipe against `script` on the other.
    async fn run(
        srv: &Server,
        secure: bool,
        to: &[String],
        data: &[u8],
        script: Vec<Step>,
    ) -> (Result<(), String>, Vec<String>, String) {
        let (a, b) = tokio::io::duplex(64 * 1024);
        let server = tokio::spawn(peer(b, script));
        let job = Job {
            server: srv,
            from: "alerts@example.com",
            to,
            data,
            helo: "box.lan",
        };
        let mut conn = Conn::new(a);
        let r = async {
            conn.expect("connect", &[220]).await?;
            deliver(&mut conn, &job, secure).await
        }
        .await;
        if r.is_ok() {
            quit(&mut conn).await;
        }
        drop(conn);
        let (heard, data) = server.await.unwrap();
        (r, heard, data)
    }

    fn to() -> Vec<String> {
        vec!["me@example.com".into(), "ops@example.com".into()]
    }

    #[tokio::test]
    async fn full_send_with_auth_plain() {
        let content = Content {
            from: &from(),
            to: &to(),
            subject: "🔴 odoo: stopped",
            body: "🔴 odoo: stopped (exit 137)\nline two\n.\n",
            date: 1_796_385_600, // 2026-12-04T12:00:00Z
            domain: "box.lan",
        };
        let msg = message_with_id(&content, "abc123").unwrap();
        let script = vec![
            Say("220 mail.test ESMTP ready"),
            Hear("EHLO box.lan"),
            Say("250-mail.test hello"),
            Say("250-SIZE 10240000"),
            Say("250-AUTH LOGIN PLAIN"),
            Say("250 8BITMIME"),
            Hear("AUTH PLAIN "),
            Say("235 2.7.0 ok"),
            Hear("MAIL FROM:"),
            Say("250 ok"),
            Hear("RCPT TO:"),
            Say("250 ok"),
            Hear("RCPT TO:"),
            Say("251 will forward"),
            Hear("DATA"),
            Say("354 go ahead"),
            Data,
            Say("250 2.0.0 queued as X"),
            Hear("QUIT"),
            Say("221 bye"),
        ];
        let (r, heard, data) = run(&server(true), true, &to(), &msg, script).await;
        r.unwrap();
        let blob = base64("\0alerts@example.com\0hunter2-secret");
        assert_eq!(
            heard,
            [
                "EHLO box.lan".to_string(),
                format!("AUTH PLAIN {blob}"),
                "MAIL FROM:<alerts@example.com>".into(),
                "RCPT TO:<me@example.com>".into(),
                "RCPT TO:<ops@example.com>".into(),
                "DATA".into(),
                "QUIT".into(),
            ]
        );
        let (head, body) = data.split_once("\r\n\r\n").unwrap();
        // Unfold, then check each header.
        let unfolded = head.replace("\r\n ", " ");
        let h: Vec<&str> = unfolded.split("\r\n").collect();
        assert_eq!(h[0], "From: Hobnail <alerts@example.com>");
        assert_eq!(h[1], "To: me@example.com, ops@example.com");
        assert_eq!(h[2], "Subject: =?UTF-8?B?8J+UtCBvZG9vOiBzdG9wcGVk?=");
        assert_eq!(
            decode_words(h[2].strip_prefix("Subject: ").unwrap()),
            "🔴 odoo: stopped"
        );
        assert_eq!(h[3], "Date: Fri, 04 Dec 2026 12:00:00 +0000");
        assert_eq!(h[4], "Message-ID: <abc123@box.lan>");
        assert_eq!(h[5], "MIME-Version: 1.0");
        assert_eq!(h[6], "Content-Type: text/plain; charset=utf-8");
        assert_eq!(h[7], "Content-Transfer-Encoding: base64");
        assert_eq!(h.len(), 8);
        for line in body.split("\r\n").filter(|l| !l.is_empty()) {
            assert!(line.len() <= 76 && line != ".", "{line:?}");
        }
        assert_eq!(
            String::from_utf8(unbase64(body)).unwrap(),
            "🔴 odoo: stopped (exit 137)\r\nline two\r\n.\r\n"
        );
    }

    #[tokio::test]
    async fn auth_login_fallback() {
        let script = vec![
            Say("220 hi"),
            Hear("EHLO"),
            Say("250-mail.test"),
            Say("250 AUTH=LOGIN"),
            Hear("AUTH LOGIN"),
            Say("334 VXNlcm5hbWU6"),
            Hear(""),
            Say("334 UGFzc3dvcmQ6"),
            Hear(""),
            Say("235 ok"),
            Hear("MAIL FROM:"),
            Say("250 ok"),
            Hear("RCPT TO:"),
            Say("250 ok"),
            Hear("DATA"),
            Say("354 go"),
            Data,
            Say("250 ok"),
            Hear("QUIT"),
            Say("221 bye"),
        ];
        let one = vec!["me@example.com".to_string()];
        let (r, heard, _) = run(
            &server(true),
            true,
            &one,
            b"Subject: x\r\n\r\nx\r\n",
            script,
        )
        .await;
        r.unwrap();
        assert_eq!(heard[1], "AUTH LOGIN");
        assert_eq!(heard[2], base64("alerts@example.com"));
        assert_eq!(heard[3], base64("hunter2-secret"));
    }

    #[tokio::test]
    async fn no_auth_on_a_plain_stream_and_no_supported_mechanism() {
        let script = vec![
            Say("220 hi"),
            Hear("EHLO"),
            Say("250-mail.test"),
            Say("250 AUTH PLAIN"),
            Hear("QUIT"),
        ];
        let one = vec!["me@example.com".to_string()];
        let (r, heard, _) = run(&server(true), false, &one, b"x\r\n", script).await;
        assert!(r.unwrap_err().contains("without TLS"));
        assert_eq!(heard, ["EHLO box.lan"], "no AUTH, nothing else sent");

        let script = vec![
            Say("220 hi"),
            Hear("EHLO"),
            Say("250-mail.test"),
            Say("250 AUTH CRAM-MD5 XOAUTH2"),
        ];
        let (r, _, _) = run(&server(true), true, &one, b"x\r\n", script).await;
        assert!(r.unwrap_err().contains("no supported sign-in method"));
    }

    #[tokio::test]
    async fn auth_failure_names_the_step() {
        let script = vec![
            Say("220 hi"),
            Hear("EHLO"),
            Say("250-mail.test"),
            Say("250 AUTH PLAIN"),
            Hear("AUTH PLAIN"),
            Say("535 5.7.8 Authentication credentials invalid"),
        ];
        let one = vec!["me@example.com".to_string()];
        let (r, _, _) = run(&server(true), true, &one, b"x\r\n", script).await;
        assert_eq!(
            r.unwrap_err(),
            "SMTP 535 after AUTH: 5.7.8 Authentication credentials invalid"
        );
    }

    #[tokio::test]
    async fn rejected_recipient_fails_and_is_named() {
        let script = vec![
            Say("220 hi"),
            Hear("EHLO"),
            Say("250 mail.test"),
            Hear("MAIL FROM:"),
            Say("250 ok"),
            Hear("RCPT TO:<me@example.com>"),
            Say("250 ok"),
            Hear("RCPT TO:<ops@example.com>"),
            Say("550 5.1.1 no such user"),
        ];
        let (r, heard, _) = run(&server(false), true, &to(), b"x\r\n", script).await;
        assert_eq!(
            r.unwrap_err(),
            "SMTP 550 for recipient ops@example.com: 5.1.1 no such user"
        );
        assert!(!heard.iter().any(|l| l == "DATA"));
    }

    #[tokio::test]
    async fn helo_fallback_only_without_tls() {
        let script = vec![
            Say("220 hi"),
            Hear("EHLO"),
            Say("502 what"),
            Hear("HELO box.lan"),
            Say("250 ok"),
            Hear("MAIL FROM:"),
            Say("250 ok"),
            Hear("RCPT TO:"),
            Say("250 ok"),
            Hear("DATA"),
            Say("354 go"),
            Data,
            Say("250 ok"),
            Hear("QUIT"),
            Say("221 bye"),
        ];
        let one = vec!["me@example.com".to_string()];
        let (r, _, _) = run(&server(false), false, &one, b"x\r\n", script).await;
        r.unwrap();
        let script = vec![Say("220 hi"), Hear("EHLO"), Say("502 what")];
        let (r, _, _) = run(&server(false), true, &one, b"x\r\n", script).await;
        assert_eq!(r.unwrap_err(), "SMTP 502 after EHLO: what");
    }

    #[tokio::test]
    async fn starttls_is_required_and_pre_tls_data_is_dropped() {
        // No STARTTLS offered: fail, never continue in plain text.
        let (a, b) = tokio::io::duplex(4096);
        let srv = tokio::spawn(peer(
            b,
            vec![
                Say("220 hi"),
                Hear("EHLO box.lan"),
                Say("250-mail.test"),
                Say("250 AUTH PLAIN LOGIN"),
                Hear("NOTHING"),
            ],
        ));
        let e = begin_starttls(a, "box.lan").await.unwrap_err();
        assert!(e.contains("does not offer STARTTLS"), "{e}");
        let (heard, _) = srv.await.unwrap();
        assert_eq!(heard, ["EHLO box.lan"]);

        // Offered: STARTTLS is sent, and a reply injected right after the
        // 220 (in the same packet) never reaches the next reader.
        let (a, b) = tokio::io::duplex(4096);
        let srv = tokio::spawn(async move {
            let (r, mut w) = tokio::io::split(b);
            let mut r = BufReader::new(r);
            let mut l = String::new();
            w.write_all(b"220 hi\r\n").await.unwrap();
            r.read_line(&mut l).await.unwrap();
            w.write_all(b"250-mail.test\r\n250 STARTTLS\r\n")
                .await
                .unwrap();
            l.clear();
            r.read_line(&mut l).await.unwrap();
            assert_eq!(l, "STARTTLS\r\n");
            w.write_all(b"220 go ahead\r\n250 injected\r\n")
                .await
                .unwrap();
            l.clear();
            r.read_line(&mut l).await.unwrap();
            assert_eq!(l, "ping\r\n");
            w.write_all(b"after\r\n").await.unwrap();
        });
        let io = begin_starttls(a, "box.lan").await.unwrap();
        let mut conn = Conn::new(io);
        conn.send("ping").await.unwrap();
        assert_eq!(conn.line().await.unwrap(), b"after");
        srv.await.unwrap();
    }

    #[tokio::test]
    async fn oversized_and_multi_line_replies() {
        let (a, mut b) = tokio::io::duplex(64 * 1024);
        let mut conn = Conn::new(a);
        b.write_all(format!("220 {}\r\n", "x".repeat(LINE_MAX + 10)).as_bytes())
            .await
            .unwrap();
        let e = conn.reply().await.unwrap_err();
        assert!(e.contains("longer than 2000 bytes"), "{e}");

        let (a, mut b) = tokio::io::duplex(64 * 1024);
        let mut conn = Conn::new(a);
        b.write_all(b"250-first\r\n250-second \xff\r\n250 last\r\n221 next\r\n")
            .await
            .unwrap();
        let r = conn.reply().await.unwrap();
        assert_eq!(r.code, 250);
        assert_eq!(r.lines, ["first", "second \u{fffd}", "last"]);
        assert_eq!(conn.reply().await.unwrap().code, 221);

        // Mixed codes or garbage: malformed.
        let (a, mut b) = tokio::io::duplex(1024);
        let mut conn = Conn::new(a);
        b.write_all(b"250-a\r\n251 b\r\n").await.unwrap();
        assert!(conn.reply().await.unwrap_err().contains("malformed"));
        let (a, mut b) = tokio::io::duplex(1024);
        let mut conn = Conn::new(a);
        b.write_all(b"hello\r\n").await.unwrap();
        assert!(conn.reply().await.unwrap_err().contains("malformed"));

        // Too many lines in total.
        let (a, mut b) = tokio::io::duplex(64 * 1024);
        let mut conn = Conn::new(a);
        let many = "250-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\r\n".repeat(500);
        b.write_all(many.as_bytes()).await.unwrap();
        assert!(conn.reply().await.unwrap_err().contains("reply longer"));
    }

    #[test]
    fn addresses() {
        for ok in ["a@b", "me.x+tag@example.com", " me@example.com "] {
            assert!(check_addr(ok).is_ok(), "{ok}");
        }
        for bad in [
            "",
            "me",
            "@example.com",
            "me@",
            "a@b@c",
            "me @example.com",
            "me@example.com\r\nBcc: x@y",
            "me@example.com\n",
            "<me@example.com>",
            "a,b@c",
            "a;b@c",
            "\"a\"@c",
            "a\u{7}@c",
        ] {
            assert!(check_addr(bad).is_err(), "{bad:?}");
        }
        assert!(check_addr(&format!("{}@b", "a".repeat(253))).is_err());

        let m = Mailbox::parse("Hobnail <alerts@example.com>").unwrap();
        assert_eq!(m.name.as_deref(), Some("Hobnail"));
        assert_eq!(m.addr, "alerts@example.com");
        assert_eq!(m.to_string(), "Hobnail <alerts@example.com>");
        let m = Mailbox::parse("alerts@example.com").unwrap();
        assert_eq!((m.name, m.addr.as_str()), (None, "alerts@example.com"));
        let m = Mailbox::parse("<alerts@example.com>").unwrap();
        assert_eq!(m.name, None);
        for bad in [
            "Name <a@b>\r\nBcc: x@y",
            "Na\"me <a@b>",
            "Name <a@b> x",
            "Name a@b>",
            "Name <<a@b>",
            "Na\tme <a@b>",
            "Name\n <a@b>",
        ] {
            assert!(Mailbox::parse(bad).is_err(), "{bad:?}");
        }
        assert_eq!(
            Mailbox::parse("Ops, Inc. <a@b>").unwrap().header(),
            "\"Ops, Inc.\" <a@b>"
        );
        assert_eq!(
            Mailbox::parse("Überwachung <a@b>").unwrap().header(),
            format!("=?UTF-8?B?{}?=\r\n <a@b>", base64("Überwachung"))
        );

        assert!(check_host("smtp.example.com").is_ok());
        assert!(check_host("10.0.0.2").is_ok());
        assert!(check_host("::1").is_ok() && check_host("[::1]").is_ok());
        for bad in ["smtp://x", "x:587", "u@x", "x y", "x/y", "[x]", "a\nb"] {
            assert!(check_host(bad).is_err(), "{bad:?}");
        }
        assert_eq!(helo_name("Box.lan"), "box.lan");
        assert_eq!(helo_name("my box"), "localhost");
        assert_eq!(helo_name("-x"), "localhost");
        assert_eq!(helo_name(""), "localhost");
    }

    #[test]
    fn rfc2047_words() {
        assert_eq!(
            encode_words("🔴 odoo: stopped"),
            "=?UTF-8?B?8J+UtCBvZG9vOiBzdG9wcGVk?="
        );
        let long = "🔴 ".repeat(30) + "odoo ist gestoppt — Überwachung";
        let enc = encode_words(&long);
        assert!(enc.split("\r\n ").count() > 3);
        for w in enc.split("\r\n ") {
            assert!(w.len() <= 64, "{w}");
            assert!("Subject: ".len() + w.len() <= 76);
        }
        assert_eq!(decode_words(&enc), long);
        // ASCII stays as it is unless it looks like an encoded word.
        assert_eq!(subject_header("disk / 92%"), "disk / 92%");
        assert!(subject_header("=?x?=").starts_with("=?UTF-8?B?"));
        assert_eq!(dot_stuff(".\r\nx\r\n..y\r\n"), "..\r\nx\r\n...y\r\n");
    }

    #[test]
    fn credentials_never_print() {
        let s = server(true);
        let dbg = format!("{s:?}");
        assert!(!dbg.contains("hunter2"), "{dbg}");
        let c = s.auth.unwrap();
        assert_eq!(
            c.secrets(),
            [
                "hunter2-secret".to_string(),
                base64("hunter2-secret"),
                base64("\0alerts@example.com\0hunter2-secret"),
            ]
        );
    }
}
