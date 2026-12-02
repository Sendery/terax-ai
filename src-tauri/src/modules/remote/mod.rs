//! Remote bridge: a paired phone reaches this instance through a `tailcat`
//! tunnel that ends at a Unix socket served here. Off by default, and while it
//! is off nothing is bound and no process runs. See `docs/remote-access.md`.
//!
//! The same bridge also works the other way round: `peers` pairs this Terax
//! as a desktop client of another one (`docs/remote-peers.md`).

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{
    ipc::{Channel, Response},
    AppHandle, WebviewWindow,
};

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
mod peer_http;
#[cfg(unix)]
mod peers;
#[cfg(unix)]
mod server;
#[cfg(unix)]
mod sidecar;
#[cfg(not(unix))]
mod unsupported;

#[cfg(unix)]
use host as platform;
#[cfg(unix)]
use peers as peer_platform;
#[cfg(not(unix))]
use unsupported as platform;
#[cfg(not(unix))]
use unsupported as peer_platform;

pub use peer_platform::PeerState;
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

/// Where a paired desktop peer stands. `offline` is a peer that is not
/// connected; `revoked` is one whose host removed this device.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PeerStatus {
    Offline,
    Connecting,
    Connected,
    Revoked,
}

/// A paired desktop peer as the webview sees it: never its address or token.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerView {
    pub id: String,
    pub name: String,
    pub desktop_name: String,
    pub color: Option<String>,
    pub created_at_ms: u64,
    pub last_seen_at_ms: u64,
    pub status: PeerStatus,
    /// Whether the host gave this device **Can type**, once it said so.
    pub write: Option<bool>,
    pub error: Option<String>,
}

/// The rejection of a peer command: a stable code and a sentence for the UI.
#[derive(Debug, Clone, Serialize)]
pub struct PeerError {
    pub code: String,
    pub message: String,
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

/* ----------------------------- desktop peers ---------------------------- */

fn require_main_window_for_peers(window: &WebviewWindow) -> Result<(), PeerError> {
    require_main_window(window).map_err(|_| PeerError {
        code: "forbidden".to_string(),
        message: "Remote Terax spaces are only available to the main window".to_string(),
    })
}

async fn peer_blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, PeerError> + Send + 'static,
) -> Result<T, PeerError> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| PeerError {
            code: "internal".to_string(),
            message: format!("Remote Terax task failed: {e}"),
        })?
}

/// Pairs with another Terax from the text its Settings > Remote copies.
#[tauri::command]
pub async fn remote_peer_pair(
    app: AppHandle,
    window: WebviewWindow,
    text: String,
    name: String,
) -> Result<PeerView, PeerError> {
    require_main_window_for_peers(&window)?;
    peer_blocking(move || peer_platform::pair(&app, &text, &name)).await
}

#[tauri::command]
pub async fn remote_peer_list(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Vec<PeerView>, PeerError> {
    require_main_window_for_peers(&window)?;
    peer_blocking(move || peer_platform::list(&app)).await
}

/// `color` of `""` clears the colour; `None` leaves a field as it is.
#[tauri::command]
pub async fn remote_peer_update(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    name: Option<String>,
    color: Option<String>,
) -> Result<PeerView, PeerError> {
    require_main_window_for_peers(&window)?;
    peer_blocking(move || peer_platform::update(&app, &id, name, color)).await
}

#[tauri::command]
pub async fn remote_peer_remove(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
) -> Result<(), PeerError> {
    require_main_window_for_peers(&window)?;
    peer_blocking(move || peer_platform::remove(&app, &id)).await
}

#[tauri::command]
pub async fn remote_peer_connect(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
) -> Result<PeerView, PeerError> {
    require_main_window_for_peers(&window)?;
    peer_blocking(move || peer_platform::connect(&app, &id)).await
}

#[tauri::command]
pub async fn remote_peer_disconnect(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
) -> Result<PeerView, PeerError> {
    require_main_window_for_peers(&window)?;
    peer_blocking(move || peer_platform::disconnect(&app, &id)).await
}

/// `POST /api/command` on the peer; answers its `{ok, value}` or `{ok, error}`.
#[tauri::command]
pub async fn remote_peer_command(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    command: String,
    payload: Option<Value>,
) -> Result<Value, PeerError> {
    require_main_window_for_peers(&window)?;
    let payload = payload.unwrap_or_else(|| Value::Object(Default::default()));
    peer_blocking(move || peer_platform::command(&app, &id, &command, payload)).await
}

/// A batch of `RemoteTerminalInput` events for an attached host session.
#[tauri::command]
pub async fn remote_peer_input(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    session: u64,
    events: Value,
) -> Result<(), PeerError> {
    require_main_window_for_peers(&window)?;
    peer_blocking(move || peer_platform::input(&app, &id, session, events)).await
}

/// Streams an attached host session's engine frames into `frames`, each as
/// the raw bytes a local engine channel delivers; `status` carries
/// `{kind, message}` (`live`, `retrying`, `ended`, `denied`, `revoked`,
/// `offline`). Answers the subscription id.
#[tauri::command]
pub async fn remote_peer_frames(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    session: u64,
    after: Option<u64>,
    frames: Channel<Response>,
    status: Channel<Value>,
) -> Result<u64, PeerError> {
    require_main_window_for_peers(&window)?;
    peer_blocking(move || {
        peer_platform::frames_subscribe(&app, &id, session, after.unwrap_or(0), frames, status)
    })
    .await
}

#[tauri::command]
pub async fn remote_peer_frames_stop(
    app: AppHandle,
    window: WebviewWindow,
    subscription: u64,
) -> Result<(), PeerError> {
    require_main_window_for_peers(&window)?;
    peer_platform::frames_unsubscribe(&app, subscription);
    Ok(())
}

/// Asks for a full frame: the next poll of the subscription starts over.
#[tauri::command]
pub async fn remote_peer_frames_reset(
    app: AppHandle,
    window: WebviewWindow,
    subscription: u64,
) -> Result<(), PeerError> {
    require_main_window_for_peers(&window)?;
    peer_platform::frames_reset(&app, subscription);
    Ok(())
}

pub fn autostart(app: &AppHandle) {
    platform::autostart(app);
}

pub fn shutdown(app: &AppHandle) {
    peer_platform::shutdown_peers(app);
    platform::shutdown(app);
}
