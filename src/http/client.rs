//! Minimal outbound HTTP/1.1 client on hyper's low-level `conn` API.
//!
//! One connection per request, no pool: widgets and notifications fire every
//! few seconds at most, and a pool would keep sockets and buffers alive while
//! nobody is looking. TLS is rustls (ring) with the webpki root set compiled
//! in, so the image needs no CA bundle. The TLS config is built lazily on the
//! first https request, so a setup with only local http targets never pays
//! for the root store.
//!
//! `request_on_io` is also used by the Docker client over the unix socket.

use bytes::Bytes;
use http_body_util::{BodyExt, Full, Limited};
use hyper::body::Incoming;
use hyper::{Method, Request as HRequest, Response as HResponse};
use hyper_util::rt::TokioIo;
use std::fmt;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpStream;

use super::pin::{self, Fingerprint, Leaf};
use crate::config::HttpPolicy;

/// Sent with every outbound request unless the caller sets its own.
pub const USER_AGENT: &str = concat!("hobnail/", env!("CARGO_PKG_VERSION"));

/// Largest response body we read (widgets, notification replies).
pub const MAX_BODY: usize = 2 * 1024 * 1024;

#[derive(Clone)]
pub struct Request {
    pub method: Method,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<Vec<u8>>,
    pub timeout: Duration,
}

impl fmt::Debug for Request {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Request")
            .field("method", &self.method)
            .finish_non_exhaustive()
    }
}

impl Request {
    pub fn get(url: impl Into<String>) -> Self {
        Self {
            method: Method::GET,
            url: url.into(),
            headers: vec![],
            body: None,
            timeout: Duration::from_secs(5),
        }
    }

    pub fn post_json(url: impl Into<String>, body: Vec<u8>) -> Self {
        Self {
            method: Method::POST,
            url: url.into(),
            headers: vec![("content-type".into(), "application/json".into())],
            body: Some(body),
            timeout: Duration::from_secs(10),
        }
    }

    pub fn timeout(mut self, t: Duration) -> Self {
        self.timeout = t;
        self
    }

    pub fn header(mut self, k: impl Into<String>, v: impl Into<String>) -> Self {
        self.headers.push((k.into(), v.into()));
        self
    }
}

#[derive(Clone)]
pub struct Response {
    pub status: u16,
    pub body: Bytes,
    pub headers: hyper::HeaderMap,
}

impl fmt::Debug for Response {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Response")
            .field("status", &self.status)
            .finish_non_exhaustive()
    }
}

impl Response {
    pub fn is_success(&self) -> bool {
        (200..300).contains(&self.status)
    }
    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }
}

/// Send a request to a URL that came from configuration (a widget, an alert
/// check, a notification channel, the icon CDN). Its host must pass
/// `[http] allow_hosts`, and restricted addresses (loopback, link-local,
/// metadata) are refused unless the host is listed there by name.
/// Errors are human-readable and never include the URL's path or query
/// (which may carry a secret such as a webhook token).
pub async fn send(req: Request, policy: &HttpPolicy) -> Result<Response, String> {
    send_with_policy(req, policy, false, None).await
}

/// Send a request to a URL built into Hobnail (the update check, the
/// container health check). Only `[http] allow_hosts` applies: there is no
/// restricted-address check, since nothing configurable picks the address.
pub async fn send_fixed(req: Request, policy: &HttpPolicy) -> Result<Response, String> {
    send_with_policy(req, policy, true, None).await
}

async fn send_with_policy(
    req: Request,
    policy: &HttpPolicy,
    fixed: bool,
    integration: Option<IntegrationPolicy<'_>>,
) -> Result<Response, String> {
    let timeout = req.timeout;
    match tokio::time::timeout(timeout, send_inner(req, policy, fixed, integration)).await {
        Ok(r) => r,
        Err(_) => Err(format!("timed out after {}ms", timeout.as_millis())),
    }
}

// Evaluate the saved path before appending any provider endpoint. Reject
// escaped percent signs as well, since another proxy can decode them again.
fn safe_base_path(path: &str) -> bool {
    path.split('/').all(|segment| {
        let mut decoded = Vec::with_capacity(segment.len());
        let mut bytes = segment.as_bytes().iter().copied();
        while let Some(byte) = bytes.next() {
            let byte = if byte == b'%' {
                let Some(high) = bytes.next().and_then(|b| char::from(b).to_digit(16)) else {
                    return false;
                };
                let Some(low) = bytes.next().and_then(|b| char::from(b).to_digit(16)) else {
                    return false;
                };
                (high * 16 + low) as u8
            } else {
                byte
            };
            if matches!(byte, b'/' | b'\\' | b'%') || byte.is_ascii_control() {
                return false;
            }
            decoded.push(byte);
        }
        !matches!(decoded.as_slice(), b"." | b"..")
    })
}

/// Canonical origin for a dashboard connection URL. Credentials belong in the
/// separate credential field, so URLs with user information or queries are rejected.
pub(crate) fn origin(url: &str) -> Option<String> {
    if url.len() > 2048 || url.contains(['#', '?', '\\']) {
        return None;
    }
    let uri: hyper::Uri = url.parse().ok()?;
    if !safe_base_path(uri.path()) {
        return None;
    }
    let scheme = uri.scheme_str()?;
    let default = match scheme {
        "http" => 80,
        "https" => 443,
        _ => return None,
    };
    let authority = uri.authority()?;
    let host = authority.host();
    let port = uri.port_u16().unwrap_or(default);
    if host.is_empty()
        || authority.as_str().contains(['@', '%'])
        || port == 0
        || (authority.as_str() != host && uri.port_u16().is_none())
    {
        return None;
    }
    let host = host.to_ascii_lowercase();
    Some(if port == default {
        format!("{scheme}://{host}")
    } else {
        format!("{scheme}://{host}:{port}")
    })
}

#[derive(Clone)]
pub(crate) struct BoundCredential {
    pub origin: String,
    pub token: String,
}

impl fmt::Debug for BoundCredential {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("BoundCredential([redacted])")
    }
}

/// Receives a streamed response body one chunk at a time. Return `Ok(true)`
/// for more, `Ok(false)` to stop reading and succeed with what was seen, or
/// `Err` to stop and fail as an unexpected response.
pub(crate) type BodySink<'a> = &'a mut (dyn FnMut(&[u8]) -> Result<bool, ()> + Send);

/// How a bound request reads a successful response body.
#[derive(Default)]
pub(crate) enum BodyMode<'a> {
    /// Collect up to `max_body` bytes; a larger body is an error.
    #[default]
    Collect,
    /// Pass each chunk to the sink and drop it, so memory stays at one
    /// chunk (bounded by the connection's read buffer) however long the
    /// body is. `limit` caps the total bytes read. A non-2xx response is
    /// collected as usual instead, so its status and body can be inspected.
    Scan { sink: BodySink<'a>, limit: usize },
}

#[derive(Default)]
pub(crate) struct BoundPolicy<'a> {
    pub headers: Vec<hyper::header::HeaderName>,
    pub revision: crate::providers::Revision,
    pub pin: Option<Fingerprint>,
    pub local_only: bool,
    pub max_body: Option<usize>,
    pub status_only: bool,
    pub body: BodyMode<'a>,
    /// Set when the destination resolved to any non-local address.
    pub reached_public: Option<&'a AtomicBool>,
}

struct IntegrationPolicy<'a> {
    headers: Vec<hyper::header::HeaderName>,
    revision: crate::providers::Revision,
    tls: Option<Arc<rustls::ClientConfig>>,
    local_only: bool,
    max_body: usize,
    status_only: bool,
    body: BodyMode<'a>,
    reached_public: Option<&'a AtomicBool>,
}

#[derive(Debug)]
pub(crate) struct BoundError {
    pub message: String,
    pub fingerprint: Option<String>,
}

/// One request to the saved destination. Redirects are terminal responses.
/// Recheck the actual request URI before a credential can become a header.
#[cfg(test)]
pub(crate) async fn send_bound(
    url: String,
    credential: Option<BoundCredential>,
    policy: &HttpPolicy,
    options: BoundPolicy<'_>,
) -> Result<Response, BoundError> {
    let blocked = |message: &str| BoundError {
        message: message.into(),
        fingerprint: None,
    };
    let destination = origin(&url).ok_or_else(|| blocked("blocked invalid destination"))?;
    let mut req = Request::get(url);
    if let Some(BoundCredential {
        origin: bound_origin,
        token,
    }) = credential
    {
        if destination != bound_origin {
            return Err(blocked("blocked credential destination"));
        }
        req = req.header("authorization", format!("Bearer {token}"));
    }
    send_step(req, &destination, policy, options).await
}

pub(crate) async fn send_step(
    req: Request,
    bound_origin: &str,
    policy: &HttpPolicy,
    options: BoundPolicy<'_>,
) -> Result<Response, BoundError> {
    let blocked = |message: &str| BoundError {
        message: message.into(),
        fingerprint: None,
    };
    if origin(req.url.split('?').next().unwrap_or_default()).as_deref() != Some(bound_origin) {
        return Err(blocked("blocked credential destination"));
    }
    let (leaf, tls) = if bound_origin.starts_with("https:") {
        let (leaf, tls) = Leaf::configure(options.pin, roots());
        (Some(leaf), Some(tls))
    } else if options.pin.is_some() {
        return Err(blocked("invalid TLS pin for HTTP"));
    } else {
        (None, None)
    };
    let integration = IntegrationPolicy {
        headers: options.headers,
        revision: options.revision,
        tls,
        local_only: options.local_only,
        max_body: options.max_body.unwrap_or(MAX_BODY).min(MAX_BODY),
        status_only: options.status_only,
        body: options.body,
        reached_public: options.reached_public,
    };
    send_with_policy(req, policy, false, Some(integration))
        .await
        .map_err(|message| {
            let fingerprint = message
                .starts_with("TLS")
                .then(|| leaf.as_ref()?.presented.get().map(pin::display))
                .flatten();
            BoundError {
                message,
                fingerprint,
            }
        })
}

/// Whether `ip` is a LAN-side address for the provider internet switch:
/// RFC 1918, loopback, link-local, unique-local and the 100.64.0.0/10
/// shared space (CGNAT, where Tailscale addresses its nodes). 100.100.100.200
/// sits in that range but is a cloud metadata endpoint, so it is not local.
fn local_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, ..] = ip.octets();
            let shared = a == 100 && b & 0xc0 == 64 && ip != Ipv4Addr::new(100, 100, 100, 200);
            ip.is_private() || ip.is_loopback() || ip.is_link_local() || shared
        }
        IpAddr::V6(ip) => match ip.to_ipv4_mapped() {
            Some(ip) => local_ip(ip.into()),
            None => ip.is_unique_local() || ip.is_loopback() || ip.is_unicast_link_local(),
        },
    }
}

/// Whether a proposed provider URL passes the connection policy without
/// contacting it: a valid origin whose IP literal (if any) is neither
/// restricted nor, with provider internet access off, public. Names are
/// resolved and checked again when the user tests the connection.
pub(crate) fn proposal_allowed(url: &str, internet: bool) -> bool {
    let Some(origin) = origin(url) else {
        return false;
    };
    let Ok(uri) = origin.parse::<hyper::Uri>() else {
        return false;
    };
    let host = uri.host().unwrap_or_default();
    let host = host.trim_start_matches('[').trim_end_matches(']');
    match host.parse::<IpAddr>() {
        Ok(ip) => !restricted_integration_ip(ip) && (internet || local_ip(ip)),
        Err(_) => !host.eq_ignore_ascii_case("localhost"),
    }
}

/// Record whether a provider destination resolved to a public address, so
/// its scheduler can apply the public refresh floor.
pub(crate) fn note_public(addresses: &[SocketAddr], flag: &AtomicBool) {
    if addresses.iter().any(|address| !local_ip(address.ip())) {
        flag.store(true, Ordering::Relaxed);
    }
}

fn restricted_integration_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            ip.is_loopback()
                || ip.is_link_local()
                || ip.is_multicast()
                || ip.octets()[0] == 0
                || ip.octets()[0] >= 240
                || [
                    Ipv4Addr::new(100, 100, 100, 200),
                    Ipv4Addr::new(168, 63, 129, 16),
                    Ipv4Addr::new(192, 0, 0, 192),
                ]
                .contains(&ip)
        }
        IpAddr::V6(ip) => {
            if let Some(v4) = ip.to_ipv4() {
                return restricted_integration_ip(v4.into());
            }
            let segments = ip.segments();
            ip.is_unicast_link_local() || ip.is_multicast()
                || segments[0] == 0x2002 // 6to4 can embed restricted IPv4 addresses.
                || segments[..2] == [0x64, 0xff9b] // Well-known NAT64 prefixes.
                || ip == Ipv6Addr::new(0xfd00, 0xec2, 0, 0, 0, 0, 0, 0x254)
        }
    }
}

const MAX_BOUND_ADDRESSES: usize = 64;

/// The address checks a destination must pass once its name is resolved.
#[derive(Clone, Copy)]
pub(crate) enum Check<'a> {
    /// A URL built into Hobnail: no address check.
    Fixed,
    /// A URL from configuration: restricted addresses are refused unless the
    /// host is listed by name in `[http] allow_hosts`.
    Configured,
    /// An integration request: as `Configured`, plus a cap on the number of
    /// addresses, the provider internet switch (`true` = LAN only) and the
    /// revision check.
    Bound(&'a crate::providers::Revision, bool),
}

/// The error for a destination that resolved to a restricted address. It
/// names the setting that allows it.
fn restricted_error(host: &str) -> String {
    format!(
        "blocked {host}: it resolves to a restricted address (loopback, link-local \
         or metadata); list it in http.allow_hosts to allow it"
    )
}

pub(crate) struct Destination<'a> {
    pub host: &'a str,
    pub port: u16,
    pub tls: bool,
}

impl<'a> Destination<'a> {
    pub fn parse(uri: &'a hyper::Uri) -> Result<Self, String> {
        let host = uri
            .host()
            .ok_or("URL has no host")?
            .trim_matches(['[', ']']);
        let tls = match uri.scheme_str().unwrap_or("http") {
            scheme if scheme.eq_ignore_ascii_case("http") => false,
            scheme if scheme.eq_ignore_ascii_case("https") => true,
            scheme => return Err(format!("unsupported scheme {scheme}")),
        };
        Ok(Self {
            host,
            tls,
            port: uri.port_u16().unwrap_or(if tls { 443 } else { 80 }),
        })
    }

    pub async fn resolve(
        &self,
        policy: &HttpPolicy,
        check: Check<'_>,
    ) -> Result<Vec<SocketAddr>, String> {
        let Self { host, port, .. } = *self;
        if !policy.allows(host) {
            return Err(format!("host {host} is not in http.allow_hosts"));
        }
        let resolved = tokio::net::lookup_host((host, port))
            .await
            .map_err(|e| format!("resolve {host}: {e}"))?;
        let addresses: Vec<_> = match check {
            Check::Bound(..) => resolved.take(MAX_BOUND_ADDRESSES + 1).collect(),
            Check::Fixed | Check::Configured => resolved.collect(),
        };
        if addresses.is_empty() {
            return Err(format!("resolve {host}: no addresses"));
        }
        if let Check::Bound(..) = check {
            if addresses.len() > MAX_BOUND_ADDRESSES {
                return Err("response too large: too many resolved addresses".into());
            }
        }
        if !matches!(check, Check::Fixed)
            && !policy.exempts(host)
            && addresses
                .iter()
                .any(|addr| restricted_integration_ip(addr.ip()))
        {
            return Err(restricted_error(host));
        }
        if let Check::Bound(revision, local_only) = check {
            if local_only && addresses.iter().any(|addr| !local_ip(addr.ip())) {
                return Err("blocked by public internet setting".into());
            }
            revision.check()?;
        }
        Ok(addresses)
    }
}

async fn send_inner(
    req: Request,
    policy: &HttpPolicy,
    fixed: bool,
    integration: Option<IntegrationPolicy<'_>>,
) -> Result<Response, String> {
    let uri: hyper::Uri = req.url.parse().map_err(|_| "invalid URL".to_string())?;
    let destination = Destination::parse(&uri)?;
    let Destination {
        host: host_bare,
        port,
        tls,
    } = destination;
    let host = uri.host().ok_or("URL has no host")?;
    let host_header = match uri.port_u16() {
        Some(p) => format!("{host}:{p}"),
        None => host.to_owned(),
    };
    let path = uri.path_and_query().map_or("/", |p| p.as_str());
    let check = match &integration {
        Some(policy) => Check::Bound(&policy.revision, policy.local_only),
        None if fixed => Check::Fixed,
        None => Check::Configured,
    };
    let addresses = destination.resolve(policy, check).await?;
    if let Some(flag) = integration
        .as_ref()
        .and_then(|policy| policy.reached_public)
    {
        note_public(&addresses, flag);
    }
    // Connect using the exact addresses that passed the policy check.
    let tcp = TcpStream::connect(addresses.as_slice())
        .await
        .map_err(|e| format!("connect {host_bare}:{port}: {e}"))?;
    let _ = tcp.set_nodelay(true);

    let request = http_request(req.method, &host_header, path, &req.headers, req.body)?;
    if tls {
        let server_name = rustls::pki_types::ServerName::try_from(host_bare.to_owned())
            .map_err(|_| format!("invalid TLS server name {host_bare}"))?;
        let stream = tokio_rustls::TlsConnector::from(
            integration
                .as_ref()
                .and_then(|policy| policy.tls.clone())
                .unwrap_or_else(tls_config),
        )
        .connect(server_name, tcp)
        .await
        .map_err(|e| format!("TLS handshake with {host_bare}: {e}"))?;
        exchange(stream, request, integration).await
    } else {
        exchange(tcp, request, integration).await
    }
}

async fn exchange(
    io: impl AsyncRead + AsyncWrite + Unpin,
    request: HRequest<Full<Bytes>>,
    policy: Option<IntegrationPolicy<'_>>,
) -> Result<Response, String> {
    let mut builder = hyper::client::conn::http1::Builder::new();
    if policy.is_some() {
        builder.max_buf_size(32 * 1024);
    }
    let (mut sender, mut driver) = builder
        .handshake(TokioIo::new(io))
        .await
        .map_err(|e| format!("http handshake: {e}"))?;
    if let Some(policy) = &policy {
        policy.revision.check()?;
    }
    let response = async {
        let response = sender
            .send_request(request)
            .await
            .map_err(|_| "request failed")?;
        let status = response.status().as_u16();
        let mut headers = hyper::HeaderMap::new();
        if let Some(policy) = &policy {
            for name in &policy.headers {
                for value in response.headers().get_all(name) {
                    headers.append(name, value.clone());
                }
            }
        }
        let body = match policy {
            Some(IntegrationPolicy {
                status_only: true, ..
            }) => Bytes::new(),
            Some(IntegrationPolicy {
                body: BodyMode::Scan { sink, limit },
                ..
            }) if response.status().is_success() => {
                scan_body(response.into_body(), limit, sink).await?;
                Bytes::new()
            }
            policy => {
                read_body(
                    response.into_body(),
                    policy.map_or(MAX_BODY, |p| p.max_body),
                )
                .await?
            }
        };
        Ok(Response {
            status,
            body,
            headers,
        })
    };
    tokio::pin!(response);
    tokio::select! {
        biased;
        result = &mut response => result,
        result = &mut driver => {
            result.map_err(|_| "HTTP connection failed")?;
            response.await
        }
    }
}

/// Perform one HTTP/1.1 request over any byte stream (TCP, TLS, unix socket)
/// and return the streaming response.
pub async fn request_on_io<S>(
    io: S,
    method: Method,
    host_header: &str,
    path_and_query: &str,
    headers: &[(String, String)],
    body: Option<Vec<u8>>,
) -> Result<HResponse<Incoming>, String>
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(io))
        .await
        .map_err(|e| format!("http handshake: {e}"))?;
    tokio::spawn(async move {
        let _ = conn.await;
    });
    let req = http_request(method, host_header, path_and_query, headers, body)?;
    sender
        .send_request(req)
        .await
        .map_err(|e| format!("request failed: {e}"))
}

fn http_request(
    method: Method,
    host_header: &str,
    path_and_query: &str,
    headers: &[(String, String)],
    body: Option<Vec<u8>>,
) -> Result<HRequest<Full<Bytes>>, String> {
    let mut b = HRequest::builder()
        .method(method)
        .uri(path_and_query)
        .header("host", host_header);
    if !headers
        .iter()
        .any(|(name, _)| name.eq_ignore_ascii_case("user-agent"))
    {
        b = b.header("user-agent", USER_AGENT);
    }
    if !headers
        .iter()
        .any(|(name, _)| name.eq_ignore_ascii_case("accept"))
    {
        b = b.header("accept", "application/json, text/plain, */*");
    }
    for (k, v) in headers {
        b = b.header(k.as_str(), v.as_str());
    }
    b.body(Full::new(Bytes::from(body.unwrap_or_default())))
        .map_err(|_| "bad request".into())
}

pub async fn read_body(body: Incoming, limit: usize) -> Result<Bytes, String> {
    Limited::new(body, limit)
        .collect()
        .await
        .map(|c| c.to_bytes())
        .map_err(|e| {
            if e.is::<http_body_util::LengthLimitError>() {
                "response too large".into()
            } else {
                format!("reading body: {e}")
            }
        })
}

/// Feed a body to `sink` chunk by chunk without retaining it.
async fn scan_body(mut body: Incoming, limit: usize, sink: BodySink<'_>) -> Result<(), String> {
    let mut total = 0usize;
    while let Some(frame) = body.frame().await {
        let frame = frame.map_err(|e| format!("reading body: {e}"))?;
        let Ok(data) = frame.into_data() else {
            continue; // Trailers carry no body bytes.
        };
        total = total.saturating_add(data.len());
        if total > limit {
            return Err("response too large".into());
        }
        if !sink(&data).map_err(|()| "unexpected streamed body".to_string())? {
            break; // Dropping the body closes the connection.
        }
    }
    Ok(())
}

pub(super) fn roots() -> Arc<rustls::RootCertStore> {
    static ROOTS: OnceLock<Arc<rustls::RootCertStore>> = OnceLock::new();
    ROOTS
        .get_or_init(|| {
            Arc::new(rustls::RootCertStore {
                roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
            })
        })
        .clone()
}

pub(crate) fn tls_config() -> Arc<rustls::ClientConfig> {
    static CFG: OnceLock<Arc<rustls::ClientConfig>> = OnceLock::new();
    CFG.get_or_init(|| {
        let cfg = rustls::ClientConfig::builder_with_provider(Arc::new(
            rustls::crypto::ring::default_provider(),
        ))
        .with_safe_default_protocol_versions()
        .expect("rustls protocol versions")
        .with_root_certificates(roots())
        .with_no_client_auth();
        Arc::new(cfg)
    })
    .clone()
}

#[cfg(test)]
mod integration_policy_tests {
    use super::{local_ip, restricted_integration_ip};

    #[test]
    fn shared_address_space_counts_as_local_except_the_metadata_address() {
        for ip in [
            "10.0.0.2",
            "192.168.1.1",
            "127.0.0.1",
            "100.64.0.1",
            "100.101.102.103",
            "100.127.255.254",
            "::ffff:100.80.0.1",
            "fd7a:115c:a1e0::1",
        ] {
            assert!(local_ip(ip.parse().unwrap()), "{ip}");
        }
        for ip in [
            "100.63.255.255",
            "100.128.0.0",
            "100.100.100.200",
            "::ffff:100.100.100.200",
            "8.8.8.8",
            "2001:db8::1",
        ] {
            assert!(!local_ip(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn restrict_special_destinations_but_allow_private_services() {
        for ip in [
            "0.0.0.0",
            "::",
            "127.0.0.1",
            "::1",
            "169.254.169.254",
            "::ffff:169.254.169.254",
            "fe80::1",
            "224.0.0.1",
            "ff02::1",
            "100.100.100.200",
            "168.63.129.16",
            "192.0.0.192",
            "fd00:ec2::254",
            "64:ff9b::a9fe:a9fe",
            "2002:a9fe:a9fe::1",
        ] {
            assert!(restricted_integration_ip(ip.parse().unwrap()), "{ip}");
        }
        for ip in [
            "10.0.0.2",
            "172.16.1.1",
            "192.168.1.1",
            "fd01::1",
            "8.8.8.8",
        ] {
            assert!(!restricted_integration_ip(ip.parse().unwrap()), "{ip}");
        }
    }
}

#[cfg(test)]
mod configured_url_tests {
    use super::{send, send_fixed, Request};
    use crate::config::HttpPolicy;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    /// A loopback server that answers 200 and counts the connections it got.
    async fn server() -> (String, Arc<AtomicUsize>) {
        server_response(b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok")
            .await
    }

    async fn server_response(response: &'static [u8]) -> (String, Arc<AtomicUsize>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let count = Arc::new(AtomicUsize::new(0));
        let seen = count.clone();
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                seen.fetch_add(1, Ordering::SeqCst);
                let _ = socket.read(&mut [0; 1024]).await;
                let _ = socket.write_all(response).await;
            }
        });
        (url, count)
    }

    fn hosts(list: &[&str]) -> HttpPolicy {
        HttpPolicy {
            allow_hosts: list.iter().map(|h| h.to_string()).collect(),
        }
    }

    #[tokio::test]
    async fn configured_urls_refuse_restricted_addresses_unless_listed_by_name() {
        let (url, count) = server().await;
        for policy in [
            hosts(&[]),
            hosts(&["*"]),
            hosts(&["127.0.0.*"]),
            hosts(&["*", "localhost"]),
        ] {
            let e = send(Request::get(&url), &policy).await.unwrap_err();
            assert_eq!(
                e,
                "blocked 127.0.0.1: it resolves to a restricted address (loopback, \
                 link-local or metadata); list it in http.allow_hosts to allow it",
                "{:?}",
                policy.allow_hosts
            );
        }
        assert_eq!(count.load(Ordering::SeqCst), 0, "nothing was contacted");
        for policy in [
            hosts(&["127.0.0.1"]),
            hosts(&["*.example.com", "127.0.0.1"]),
            hosts(&["*", "127.0.0.1"]),
        ] {
            let r = send(Request::get(&url), &policy).await.unwrap();
            assert_eq!(r.text(), "ok");
        }
        assert_eq!(count.load(Ordering::SeqCst), 3);
    }

    #[tokio::test]
    async fn bound_requests_check_each_host_with_a_nonempty_allow_list() {
        use super::{send_bound, BoundPolicy};
        let (url, count) = server().await;
        for policy in [hosts(&[]), hosts(&["*"]), hosts(&["*", "localhost"])] {
            let e = send_bound(url.clone(), None, &policy, BoundPolicy::default())
                .await
                .unwrap_err();
            assert!(e.message.contains("http.allow_hosts"), "{e:?}");
        }
        assert_eq!(count.load(Ordering::SeqCst), 0);
        let r = send_bound(
            url,
            None,
            &hosts(&["*", "127.0.0.1"]),
            BoundPolicy::default(),
        )
        .await
        .unwrap();
        assert_eq!(r.text(), "ok");
        assert_eq!(count.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn configured_urls_check_dns_and_ipv6_forms_before_connecting() {
        for url in [
            "http://localhost:9/",
            "http://[::1]:9/",
            "http://[::ffff:127.0.0.1]:9/",
            "http://169.254.169.254:9/",
            "http://127.1:9/",
            "http://2130706433:9/",
            "http://0x7f000001:9/",
            "http://0177.0.0.1:9/",
        ] {
            let e = send(Request::get(url), &hosts(&["*"])).await.unwrap_err();
            assert!(
                e.contains("restricted address") && e.contains("http.allow_hosts"),
                "{url}: {e}"
            );
        }
    }

    #[tokio::test]
    async fn built_in_urls_skip_the_address_check_but_keep_allow_hosts() {
        let (url, count) = server().await;
        let r = send_fixed(Request::get(&url), &hosts(&[])).await.unwrap();
        assert_eq!(r.text(), "ok");
        let e = send_fixed(Request::get(&url), &hosts(&["api.example.com"]))
            .await
            .unwrap_err();
        assert_eq!(e, "host 127.0.0.1 is not in http.allow_hosts");
        assert_eq!(count.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn only_exact_entries_exempt_a_host() {
        let policy = hosts(&["*", "*.example.com", "nas?", "Router.LAN", "::1"]);
        assert!(policy.exempts("router.lan") && policy.exempts("::1"));
        for host in ["127.0.0.1", "a.example.com", "nas1", "localhost"] {
            assert!(policy.allows(host) && !policy.exempts(host), "{host}");
        }
        assert!(!hosts(&[]).exempts("127.0.0.1"));
    }

    #[tokio::test]
    async fn configured_requests_do_not_follow_redirects() {
        let (url, count) = server_response(b"HTTP/1.1 302 Found\r\nlocation: http://169.254.169.254/\r\ncontent-length: 0\r\nconnection: close\r\n\r\n").await;
        let response = send(Request::get(url), &hosts(&["127.0.0.1"]))
            .await
            .unwrap();
        assert_eq!(response.status, 302);
        assert_eq!(count.load(Ordering::SeqCst), 1);
    }
}
