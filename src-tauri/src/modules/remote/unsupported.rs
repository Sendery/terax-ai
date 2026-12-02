//! Platforms without Unix sockets: the feature reports itself unavailable.

use super::{PeerError, PeerView, RemoteStatus};
use serde_json::Value;
use tauri::{
    ipc::{Channel, Response},
    AppHandle,
};

const UNSUPPORTED: &str = "Remote access is not available on this platform yet";

/// Kept as a field struct so `RemoteState::default()` reads the same on
/// every platform.
#[derive(Default)]
pub struct RemoteState {
    _unused: (),
}

pub fn status(_app: &AppHandle) -> RemoteStatus {
    RemoteStatus::default()
}

pub fn set_enabled(_app: &AppHandle, _enabled: bool) -> Result<(), String> {
    Err(UNSUPPORTED.to_string())
}

pub fn pair_start(_app: &AppHandle, _desktop_name: &str) -> Result<(), String> {
    Err(UNSUPPORTED.to_string())
}

pub fn pair_cancel(_app: &AppHandle) {}

pub fn revoke(_app: &AppHandle, _id: &str) -> Result<(), String> {
    Err(UNSUPPORTED.to_string())
}

pub fn set_write(_app: &AppHandle, _id: &str, _write: bool) -> Result<(), String> {
    Err(UNSUPPORTED.to_string())
}

pub fn upload_read(_app: &AppHandle, _id: &str) -> Result<Vec<u8>, String> {
    Err(UNSUPPORTED.to_string())
}

pub fn media_put(_app: &AppHandle, _bytes: &[u8]) -> Result<String, String> {
    Err(UNSUPPORTED.to_string())
}

pub fn autostart(_app: &AppHandle) {}

pub fn shutdown(_app: &AppHandle) {}

/* ----------------------------- desktop peers ---------------------------- */

#[derive(Default)]
pub struct PeerState {
    _unused: (),
}

fn peers_unsupported<T>() -> Result<T, PeerError> {
    Err(PeerError {
        code: "unsupported".to_string(),
        message: "Remote Terax spaces are not available on this platform yet".to_string(),
    })
}

pub fn pair(_app: &AppHandle, _text: &str, _name: &str) -> Result<PeerView, PeerError> {
    peers_unsupported()
}

pub fn list(_app: &AppHandle) -> Result<Vec<PeerView>, PeerError> {
    Ok(Vec::new())
}

pub fn update(
    _app: &AppHandle,
    _id: &str,
    _name: Option<String>,
    _color: Option<String>,
) -> Result<PeerView, PeerError> {
    peers_unsupported()
}

pub fn remove(_app: &AppHandle, _id: &str) -> Result<(), PeerError> {
    peers_unsupported()
}

pub fn connect(_app: &AppHandle, _id: &str) -> Result<PeerView, PeerError> {
    peers_unsupported()
}

pub fn disconnect(_app: &AppHandle, _id: &str) -> Result<PeerView, PeerError> {
    peers_unsupported()
}

pub fn command(_app: &AppHandle, _id: &str, _command: &str, _payload: Value) -> Result<Value, PeerError> {
    peers_unsupported()
}

pub fn input(_app: &AppHandle, _id: &str, _session: u64, _events: Value) -> Result<(), PeerError> {
    peers_unsupported()
}

pub fn frames_subscribe(
    _app: &AppHandle,
    _id: &str,
    _session: u64,
    _after: u64,
    _frames: Channel<Response>,
    _status: Channel<Value>,
) -> Result<u64, PeerError> {
    peers_unsupported()
}

pub fn frames_unsubscribe(_app: &AppHandle, _subscription: u64) {}

pub fn frames_reset(_app: &AppHandle, _subscription: u64) {}

pub fn shutdown_peers(_app: &AppHandle) {}
