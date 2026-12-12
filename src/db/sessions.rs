//! Bounded, positive-only session cache shared by HTTP, logs and live streams.
//! Lock order: database, then cache. Hits never acquire the database lock.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use super::accounts::Account;

const TTL: Duration = Duration::from_secs(30);
const CAPACITY: usize = 1024;

#[derive(Clone)]
pub(super) struct CachedSession {
    pub account: Account,
    pub targets: crate::api::access::ContainerTargets,
    pub created: i64,
    pub expires: i64,
    loaded: Instant,
}

impl CachedSession {
    pub fn new(account: Account, created: i64, expires: i64) -> Self {
        Self {
            account,
            targets: None,
            created,
            expires,
            loaded: Instant::now(),
        }
    }

    fn valid(&self, now: i64) -> bool {
        self.loaded.elapsed() < TTL
            && self.expires > now
            && self.created > now - super::accounts::SESSION_MAX_AGE_SECS
    }
}

#[derive(Default)]
pub(super) struct SessionCache(HashMap<String, CachedSession>);

impl SessionCache {
    pub fn get(&mut self, hash: &str, now: i64) -> Option<CachedSession> {
        if self.0.get(hash).is_some_and(|s| !s.valid(now)) {
            self.0.remove(hash);
        }
        self.0.get(hash).cloned()
    }

    pub fn insert(&mut self, hash: &str, session: CachedSession) {
        if self.0.len() >= CAPACITY {
            self.0.retain(|_, s| s.loaded.elapsed() < TTL);
            if self.0.len() >= CAPACITY {
                // A bounded cache miss costs a lookup; it must never retain
                // arbitrarily many account/scope copies.
                self.0.clear();
            }
        }
        self.0.insert(hash.into(), session);
    }

    pub fn slide(&mut self, hash: &str, expires: i64) {
        if let Some(s) = self.0.get_mut(hash) {
            s.expires = expires;
        }
    }

    pub fn clear(&mut self) {
        self.0.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn entries_age_out_and_the_cache_stays_bounded() {
        let db = crate::db::Db::open_in_memory().unwrap();
        db.create_owner("owner", "hash", "session", 1, 100).unwrap();
        let mut session = CachedSession::new(db.account_session("session", 2).unwrap(), 1, 100);
        let mut cache = SessionCache::default();
        session.loaded = Instant::now() - TTL;
        cache.insert("old", session.clone());
        assert!(cache.get("old", 2).is_none());
        session.loaded = Instant::now();
        for n in 0..=CAPACITY {
            cache.insert(&n.to_string(), session.clone());
        }
        assert!(cache.0.len() <= CAPACITY);
    }
}
