//! Every provider widget against malformed upstream replies: empty,
//! truncated or wrong-typed JSON, HTML, non-UTF-8 bytes, out-of-range
//! numbers and multi-byte text. A fetch must end with an error (the tile
//! shows it) or an empty state, never a panic: the release build aborts on
//! panic, so one bad reply would take the whole server down.

use super::*;
use crate::{config::HttpPolicy, http::client::BoundCredential};
use serde_json::json;
use std::sync::Arc;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::Semaphore,
    time::timeout,
};

const BODIES: &[&[u8]] = &[
    b"",
    b"{",
    b"[{\"id\":1,\"name\":\"trunc",
    b"null",
    b"[]",
    b"{}",
    b"\"just text\"",
    b"<html><body>502 Bad Gateway</body></html>",
    b"<?xml version=\"1.0\"?><rss version=\"2.0\"><channel><item><title>x",
    b"\xff\xfe\x00{\"a\":\"\xc3\"}",
    // Wrong types under keys the providers read.
    b"{\"data\":1,\"result\":\"x\",\"records\":\"x\",\"items\":1,\"results\":{},\"version\":[],\
      \"status\":{},\"queue\":\"x\",\"torrents\":7,\"arguments\":[],\"value\":true,\"nodes\":\"x\",\
      \"indexers\":\"x\",\"slots\":{},\"stats\":[],\"monitors\":\"x\",\"heartbeatList\":[]}",
    // Out-of-range and negative numbers.
    b"{\"total\":1e400,\"count\":18446744073709551616,\"size\":-1e308,\"progress\":-5,\"id\":-1,\
      \"percentDone\":-1e300,\"sizeleft\":1e308,\"RunTimeTicks\":-1}",
    b"[1e400,-1,18446744073709551616]",
    // Multi-byte text where dates, names and versions go.
    "[{\"name\":\"é💥\",\"title\":\"€€€€€€€€€€€€€€€€€€€€€€€€\",\"id\":\"é\",\"date\":\"2026-11-2é\",\
      \"disabledTill\":\"2026-11-2é01:00:00Z\",\"version\":\"é.é\"}]"
        .as_bytes(),
];

/// Answers every request on `listener` with `status` and `body`.
async fn serve(listener: &TcpListener, status: u16, body: &'static [u8]) {
    loop {
        if let Ok((socket, _)) = listener.accept().await {
            tokio::spawn(answer(socket, status, body));
        }
    }
}

async fn answer(mut socket: TcpStream, status: u16, body: &'static [u8]) {
    loop {
        // A TLS or TCP probe never sends an HTTP head: close on it.
        let Ok(Some(length)) = timeout(Duration::from_secs(1), head(&mut socket)).await else {
            return;
        };
        let mut request = vec![0; length.min(1 << 20)];
        if socket.read_exact(&mut request).await.is_err() {
            return;
        }
        let reply = format!(
            "HTTP/1.1 {status} Fixture\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n",
            body.len()
        );
        if socket.write_all(reply.as_bytes()).await.is_err()
            || socket.write_all(body).await.is_err()
        {
            return;
        }
    }
}

/// Reads a request head; its body's length.
async fn head(socket: &mut TcpStream) -> Option<usize> {
    let mut raw = Vec::new();
    while !raw.ends_with(b"\r\n\r\n") {
        raw.push(socket.read_u8().await.ok()?);
        if raw.len() > 64 * 1024 {
            return None;
        }
    }
    let head = String::from_utf8_lossy(&raw).to_ascii_lowercase();
    Some(
        head.lines()
            .find_map(|line| line.strip_prefix("content-length:"))
            .and_then(|length| length.trim().parse().ok())
            .unwrap_or(0),
    )
}

/// A value the field accepts when it is required and has no default.
fn sample(field: &Field, origin: &str) -> Option<Value> {
    if !field.required || field.default.is_some() {
        return None;
    }
    Some(match field.kind {
        Kind::Url => json!(format!("{origin}/prefix")),
        Kind::Text | Kind::Multiline => json!("x"),
        Kind::Number => json!(field.min.unwrap_or(1)),
        Kind::Decimal => json!("1"),
        Kind::Bool => json!(false),
        Kind::Select => json!(field.choices.first()?),
        Kind::List => json!(["x"]),
        Kind::Secret => return None,
    })
}

fn values(fields: &[Field], origin: &str) -> Option<Values> {
    let fields: Vec<_> = fields
        .iter()
        .copied()
        .filter(|f| f.kind != Kind::Secret)
        .collect();
    let mut values: Values = fields
        .iter()
        .filter_map(|f| Some((f.id.to_owned(), sample(f, origin)?)))
        .collect();
    validate(&fields, &mut values).ok()?;
    values.remove("base_url");
    Some(values)
}

async fn fetch_once(
    provider: &Provider,
    widget: &Widget,
    status: u16,
    body: &'static [u8],
) -> Option<Result<widgets::StructuredBody, Fault>> {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let credentials = provider
        .fields
        .iter()
        .filter(|f| f.kind == Kind::Secret)
        .map(|f| {
            (
                f.id.into(),
                BoundCredential {
                    origin: origin.clone(),
                    token: "fixture-secret".into(),
                },
            )
        })
        .collect();
    let mut target = Target::new(format!("{origin}/prefix"), credentials, false);
    target.options = values(provider.fields, &origin)?;
    let options = values(widget.fields, &origin)?;
    (widget.validate)(&options).ok()?;
    let connections = Connections::default();
    connections.bind(&mut target, Some(provider.id), false);
    let policy = HttpPolicy {
        allow_hosts: vec!["127.0.0.1".into()],
    };
    let permit = Arc::new(Semaphore::new(1)).try_acquire_owned().unwrap();
    let conn = Conn::new(&target, &policy, &connections, permit).unwrap();
    tokio::select! {
        () = serve(&listener, status, body) => unreachable!("the fixture server never stops"),
        result = timeout(Duration::from_secs(20), fetch(&conn, widget, &options)) => {
            Some(result.unwrap_or_else(|_| {
                panic!("{}.{} did not finish on {:?}", provider.id, widget.id, String::from_utf8_lossy(body))
            }))
        }
    }
}

#[tokio::test]
async fn every_widget_survives_malformed_replies() {
    let mut exercised = 0;
    let mut failed = 0;
    for provider in REGISTRY.iter().filter(|p| !p.public_internet) {
        for widget in provider.widgets {
            let mut ran = false;
            let cases = BODIES.iter().map(|body| (200, *body)).chain([
                (500, &b"{\"error\":\"\xc3\"}"[..]),
                (302, &b""[..]),
                (401, &b"{}"[..]),
            ]);
            for (status, body) in cases {
                // A panic here fails the test; it would abort the server.
                let Some(result) = fetch_once(provider, widget, status, body).await else {
                    break;
                };
                ran = true;
                failed += usize::from(result.is_err());
            }
            exercised += usize::from(ran);
        }
    }
    // Nearly every widget ran (84 of 88 when written; a few need options no
    // generic sample satisfies), and most malformed replies ended as an
    // error for the tile to show (1,130 of 1,428).
    assert!(exercised >= 80, "only {exercised} widgets exercised");
    assert!(
        failed >= exercised * 10,
        "only {failed} errors over {exercised} widgets"
    );
}
