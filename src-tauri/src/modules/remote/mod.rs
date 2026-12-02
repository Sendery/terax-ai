//! Remote bridge: a paired phone reaches this instance through a `tailcat`
//! tunnel that ends at a Unix socket served here. Off by default, and while it
//! is off nothing is bound and no process runs. See `docs/remote-access.md`.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, WebviewWindow};

#[cfg(unix)]
mod devices;
#[cfg(unix)]
mod files;
#[cfg(unix)]
mod grants;
#[cfg(unix)]
mod host;
#[cfg(unix)]
mod http;
#[cfg(unix)]
mod server;
#[cfg(unix)]
mod sidecar;
#[cfg(not(unix))]
mod unsupported;

#[cfg(unix)]
use host as platform;
#[cfg(not(unix))]
use unsupported as platform;

pub use platform::RemoteState;

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteStatus {
    pub supported: bool,
    pub enabled: bool,
    pub running: bool,
    pub starting: bool,
    pub tailcat_path: Option<String>,
    pub error: Option<String>,
    pub pairing: Option<PairingView>,
    pub devices: Vec<DeviceView>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingView {
    /// What the phone scans. It carries the pairing secret, so it is shown
    /// and never logged.
    pub payload: String,
    pub expires_at_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceView {
    pub id: String,
    pub name: String,
    pub created_at_ms: u64,
    pub last_seen_at_ms: u64,
    pub write: bool,
    pub kind: DeviceKind,
}

/// What paired: the Android companion or another Terax desktop
/// (`docs/remote-peers.md`).
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum DeviceKind {
    #[default]
    Phone,
    Desktop,
}

/// Remote access is configured from the app's own surfaces only.
fn require_app_window(window: &WebviewWindow) -> Result<(), String> {
    match window.label() {
        "main" | "settings" => Ok(()),
        _ => Err("Remote access can only be changed from Settings".to_string()),
    }
}

/// Uploads and rendered audio serve the main window's remote handlers only.
fn require_main_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Remote files are only available to the main window".to_string())
    }
}

/// Largest clip the webview may hand over for a phone to play.
const MEDIA_PUT_MAX_BYTES: usize = 64 * 1024 * 1024;

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| format!("Remote access task failed: {e}"))
}

#[tauri::command]
pub async fn remote_status(app: AppHandle, window: WebviewWindow) -> Result<RemoteStatus, String> {
    // The status carries the pairing payload, a live secret.
    require_app_window(&window)?;
    blocking(move || platform::status(&app)).await
}

#[tauri::command]
pub async fn remote_set_enabled(
    app: AppHandle,
    window: WebviewWindow,
    enabled: bool,
) -> Result<RemoteStatus, String> {
    require_app_window(&window)?;
    blocking(move || {
        platform::set_enabled(&app, enabled)?;
        Ok(platform::status(&app))
    })
    .await?
}

#[tauri::command]
pub async fn remote_pair_start(
    app: AppHandle,
    window: WebviewWindow,
    desktop_name: String,
) -> Result<RemoteStatus, String> {
    require_app_window(&window)?;
    blocking(move || {
        platform::pair_start(&app, &desktop_name)?;
        Ok(platform::status(&app))
    })
    .await?
}

#[tauri::command]
pub async fn remote_pair_cancel(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<RemoteStatus, String> {
    require_app_window(&window)?;
    blocking(move || {
        platform::pair_cancel(&app);
        platform::status(&app)
    })
    .await
}

#[tauri::command]
pub async fn remote_device_revoke(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
) -> Result<RemoteStatus, String> {
    require_app_window(&window)?;
    blocking(move || {
        platform::revoke(&app, &id)?;
        Ok(platform::status(&app))
    })
    .await?
}

#[tauri::command]
pub async fn remote_device_set_write(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    write: bool,
) -> Result<RemoteStatus, String> {
    require_app_window(&window)?;
    blocking(move || {
        platform::set_write(&app, &id, write)?;
        Ok(platform::status(&app))
    })
    .await?
}

/// Raw bytes of an upload, so the webview receives an ArrayBuffer.
#[tauri::command]
pub async fn remote_upload_read(
    app: AppHandle,
    window: WebviewWindow,
    upload_id: String,
) -> Result<tauri::ipc::Response, String> {
    require_main_window(&window)?;
    let bytes = blocking(move || platform::upload_read(&app, &upload_id)).await??;
    Ok(tauri::ipc::Response::new(bytes))
}

/// `invoke("remote_media_put", wavBytes)`: keeps a rendered WAV for a phone
/// and answers its media id.
#[tauri::command]
pub async fn remote_media_put(
    app: AppHandle,
    window: WebviewWindow,
    request: tauri::ipc::Request<'_>,
) -> Result<String, String> {
    require_main_window(&window)?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("remote_media_put: expected a raw byte body".to_string());
    };
    if bytes.len() > MEDIA_PUT_MAX_BYTES {
        return Err("The audio is larger than 64 MiB".to_string());
    }
    let bytes = bytes.clone();
    blocking(move || platform::media_put(&app, &bytes)).await?
}

pub fn autostart(app: &AppHandle) {
    platform::autostart(app);
}

pub fn shutdown(app: &AppHandle) {
    platform::shutdown(app);
}
