//! Run one provider against a real service. Ignored by default; it reads its
//! target from the environment and prints the connection test and every
//! widget's structured body, so a person can compare them with the service.
//!
//! ```sh
//! HOBNAIL_LIVE_PROVIDER=pihole \
//! HOBNAIL_LIVE_URL=http://pihole \
//! HOBNAIL_LIVE_CREDENTIALS='{"password":"…"}' \
//! HOBNAIL_LIVE_OPTIONS='{"version":"v6"}' \
//! HOBNAIL_LIVE_WIDGETS='{"top_domains":{"count":5}}' \
//!   cargo test live_provider -- --ignored --nocapture
//! ```
//!
//! `HOBNAIL_LIVE_WIDGETS` is optional: without it every widget runs with its
//! default options. The process exits non-zero if any step faults.

use super::*;
use crate::http::client::BoundCredential;
use std::sync::Arc;
use tokio::sync::Semaphore;

fn json_env(name: &str) -> Values {
    std::env::var(name)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(|s| serde_json::from_str(&s).unwrap_or_else(|e| panic!("{name}: {e}")))
        .unwrap_or_default()
}

fn target(url: &str) -> Target {
    let origin = client::origin(url).expect("HOBNAIL_LIVE_URL origin");
    let credentials = json_env("HOBNAIL_LIVE_CREDENTIALS")
        .into_iter()
        .map(|(field, token)| {
            let token = token.as_str().expect("credential strings").to_owned();
            (
                field,
                BoundCredential {
                    origin: origin.clone(),
                    token,
                },
            )
        })
        .collect();
    let mut target = Target::new(url.into(), credentials, false);
    target.options = json_env("HOBNAIL_LIVE_OPTIONS");
    target
}

#[tokio::test]
#[ignore = "needs a live service; see the module docs"]
async fn live_provider() {
    let id = std::env::var("HOBNAIL_LIVE_PROVIDER").expect("HOBNAIL_LIVE_PROVIDER");
    let url = std::env::var("HOBNAIL_LIVE_URL").unwrap_or_default();
    let provider = get(&id).unwrap_or_else(|| panic!("unknown provider {id}"));
    let mut target = target(&url);
    let connections = Connections::default();
    connections.bind(&mut target, Some("live"), true);
    let policy = crate::config::HttpPolicy::default();
    let semaphore = Arc::new(Semaphore::new(1));
    let conn = || {
        let permit = semaphore.clone().try_acquire_owned().unwrap();
        Conn::new(&target, &policy, &connections, permit).expect("connection")
    };
    let mut failed = Vec::new();

    let c = conn();
    match c.run((provider.test)(&c)).await {
        Ok(()) => println!("== test: ok"),
        Err(fault) => {
            println!("== test: {fault:?}");
            failed.push("test".to_owned());
        }
    }
    drop(c);

    let chosen = json_env("HOBNAIL_LIVE_WIDGETS");
    for widget in provider.widgets {
        if !chosen.is_empty() && !chosen.contains_key(widget.id) {
            continue;
        }
        let mut options = chosen
            .get(widget.id)
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        validate(widget.fields, &mut options).expect("widget options");
        let c = conn();
        match c.run((widget.fetch)(&c, &options)).await {
            Ok(body) => println!(
                "== {}: {}",
                widget.id,
                serde_json::to_string(&body).unwrap()
            ),
            Err(fault) => {
                println!("== {}: {fault:?}", widget.id);
                failed.push(widget.id.to_owned());
            }
        }
    }
    assert!(failed.is_empty(), "faulted: {failed:?}");
}
