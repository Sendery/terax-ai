//! Platforms without Unix sockets: the feature reports itself unavailable.

use super::RemoteStatus;
use tauri::AppHandle;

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
