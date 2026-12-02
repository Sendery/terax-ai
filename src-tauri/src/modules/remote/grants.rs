//! Which engine sessions a device may read frames from and type into. A grant
//! is recorded when a `remote.terminal.attach` answer passes through the
//! bridge. Only the webview knows whether the pane is still public, so a grant
//! older than `RECHECK_AFTER` is confirmed with the webview again before use.
//! Grants die with the device, with the bridge, and with the session.

use std::collections::HashMap;
use std::time::{Duration, Instant};

pub const RECHECK_AFTER: Duration = Duration::from_secs(10);
/// One device attaching more than this many panes drops its oldest grant.
pub const MAX_GRANTS_PER_DEVICE: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Grant {
    leaf_id: u64,
    /// When the grant was made or the webview last confirmed it.
    checked_at: Instant,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Check {
    Valid,
    /// Ask the webview whether `leaf_id` is still public and on this session.
    Recheck { leaf_id: u64 },
    Missing,
}

#[derive(Debug, Default)]
pub struct Grants {
    by_device: HashMap<String, HashMap<u32, Grant>>,
}

impl Grants {
    pub fn grant(&mut self, device: &str, session: u32, leaf_id: u64, now: Instant) {
        let grants = self.by_device.entry(device.to_string()).or_default();
        if !grants.contains_key(&session) && grants.len() >= MAX_GRANTS_PER_DEVICE {
            let oldest = grants
                .iter()
                .min_by_key(|(_, grant)| grant.checked_at)
                .map(|(session, _)| *session);
            if let Some(oldest) = oldest {
                grants.remove(&oldest);
            }
        }
        grants.insert(
            session,
            Grant {
                leaf_id,
                checked_at: now,
            },
        );
    }

    pub fn check(&self, device: &str, session: u32, now: Instant) -> Check {
        match self
            .by_device
            .get(device)
            .and_then(|grants| grants.get(&session))
        {
            None => Check::Missing,
            Some(grant) if now.saturating_duration_since(grant.checked_at) >= RECHECK_AFTER => {
                Check::Recheck {
                    leaf_id: grant.leaf_id,
                }
            }
            Some(_) => Check::Valid,
        }
    }

    /// The webview confirmed the pane is still public and on `session`.
    pub fn confirm(&mut self, device: &str, session: u32, now: Instant) {
        if let Some(grant) = self
            .by_device
            .get_mut(device)
            .and_then(|grants| grants.get_mut(&session))
        {
            grant.checked_at = now;
        }
    }

    pub fn revoke(&mut self, device: &str, session: u32) {
        if let Some(grants) = self.by_device.get_mut(device) {
            grants.remove(&session);
            if grants.is_empty() {
                self.by_device.remove(device);
            }
        }
    }

    pub fn revoke_device(&mut self, device: &str) {
        self.by_device.remove(device);
    }

    /// The session ended: no device may use it again.
    pub fn end_session(&mut self, session: u32) {
        self.by_device.retain(|_, grants| {
            grants.remove(&session);
            !grants.is_empty()
        });
    }

    pub fn clear(&mut self) {
        self.by_device.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_grant_is_per_device_and_per_session() {
        let now = Instant::now();
        let mut grants = Grants::default();
        grants.grant("phone", 7, 3, now);
        assert_eq!(grants.check("phone", 7, now), Check::Valid);
        assert_eq!(grants.check("phone", 8, now), Check::Missing);
        assert_eq!(grants.check("desk", 7, now), Check::Missing);
    }

    #[test]
    fn an_old_grant_is_rechecked_and_a_confirmation_renews_it() {
        let now = Instant::now();
        let mut grants = Grants::default();
        grants.grant("desk", 7, 3, now);
        let later = now + RECHECK_AFTER;
        assert_eq!(grants.check("desk", 7, later), Check::Recheck { leaf_id: 3 });
        grants.confirm("desk", 7, later);
        assert_eq!(grants.check("desk", 7, later), Check::Valid);
        assert_eq!(
            grants.check("desk", 7, later + RECHECK_AFTER),
            Check::Recheck { leaf_id: 3 }
        );
    }

    #[test]
    fn grants_end_with_the_device_the_session_and_the_bridge() {
        let now = Instant::now();
        let mut grants = Grants::default();
        grants.grant("a", 1, 10, now);
        grants.grant("a", 2, 11, now);
        grants.grant("b", 1, 10, now);

        grants.end_session(1);
        assert_eq!(grants.check("a", 1, now), Check::Missing);
        assert_eq!(grants.check("b", 1, now), Check::Missing);
        assert_eq!(grants.check("a", 2, now), Check::Valid);

        grants.revoke_device("a");
        assert_eq!(grants.check("a", 2, now), Check::Missing);

        grants.grant("b", 3, 12, now);
        grants.revoke("b", 3);
        assert_eq!(grants.check("b", 3, now), Check::Missing);

        grants.grant("c", 4, 13, now);
        grants.clear();
        assert_eq!(grants.check("c", 4, now), Check::Missing);
    }

    #[test]
    fn a_device_holds_a_bounded_number_of_grants() {
        let now = Instant::now();
        let mut grants = Grants::default();
        for session in 0..(MAX_GRANTS_PER_DEVICE as u32 + 5) {
            grants.grant("d", session, 1, now + Duration::from_millis(u64::from(session)));
        }
        assert_eq!(grants.by_device["d"].len(), MAX_GRANTS_PER_DEVICE);
        assert_eq!(grants.check("d", 0, now), Check::Missing, "oldest dropped");
        let last = MAX_GRANTS_PER_DEVICE as u32 + 4;
        assert_eq!(grants.check("d", last, now), Check::Valid);
    }
}
