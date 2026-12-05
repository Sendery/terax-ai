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

#[cfg(any(unix, windows))]
mod devices;
#[cfg(any(unix, windows))]
mod files;
#[cfg(any(unix, windows))]
mod grants;
#[cfg(any(unix, windows))]
mod host;
#[cfg(any(unix, windows))]
mod http;
#[cfg(any(unix, windows))]
mod peer_http;
#[cfg(any(unix, windows))]
mod peers;
#[cfg(any(unix, windows))]
mod private_fs;
#[cfg(any(unix, windows))]
mod server;
#[cfg(any(unix, windows))]
mod sidecar;
#[cfg(not(any(unix, windows)))]
mod unsupported;

#[cfg(any(unix, windows))]
use host as platform;
#[cfg(any(unix, windows))]
use peers as peer_platform;
#[cfg(not(any(unix, windows)))]
use unsupported as platform;
#[cfg(not(any(unix, windows)))]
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
    /// The app version the device last reported; `None` for clients older
    /// than the version exchange.
    pub app_version: Option<String>,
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
    /// The host's app version and bridge protocol from its last hello.
    pub host_version: Option<String>,
    pub host_protocol: Option<u32>,
    /// This Terax's bridge protocol, so the webview compares without a call.
    pub protocol: u32,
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

/// Where an upload is on disk, so the webview can paste it into a terminal.
#[tauri::command]
pub async fn remote_upload_path(
    app: AppHandle,
    window: WebviewWindow,
    upload_id: String,
) -> Result<String, String> {
    require_main_window(&window)?;
    blocking(move || platform::upload_path(&app, &upload_id)).await?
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

#[cfg(feature = "ghostty-engine")]
type ReplicaState = crate::modules::pty::engine::state::EngineState;
#[cfg(not(feature = "ghostty-engine"))]
type ReplicaState = ();

/// Opens a replica of an attached host session (`docs/remote-peers.md`): a
/// local engine session with no process, fed from the host's `/stream` and
/// typing into its `/input`. Takes the channels `gterm_open` takes, so the
/// webview's engine session drives it like a local one, and answers its id.
/// `on_status` carries `{kind, code, message}`: `live`, `retrying`, `ended`,
/// `denied`, `revoked`, `offline`, and `input` for refused input.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn remote_peer_replica_open(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    session: u64,
    cols: u16,
    rows: u16,
    colors: Option<crate::modules::pty::colors::TerminalColors>,
    cursor_blink: Option<bool>,
    scrollback_rows: Option<u32>,
    on_frame: Channel<Response>,
    on_exit: Channel<i32>,
    on_failure: Channel<String>,
    on_state: Channel<ReplicaState>,
    on_status: Channel<Value>,
    on_clipboard: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<u32, PeerError> {
    require_main_window_for_peers(&window)?;
    // A replica never writes the clipboard (see `EngineOptions::replica`).
    let _ = on_clipboard;
    #[cfg(all(any(unix, windows), feature = "ghostty-engine"))]
    {
        use crate::modules::pty::engine;
        let colors = colors
            .map(crate::modules::pty::colors::Colors::try_from)
            .transpose()
            .map_err(|message| PeerError {
                code: "invalid".to_string(),
                message,
            })?;
        let options = engine::EngineOptions {
            appearance: engine::Appearance {
                colors,
                cursor_blink: cursor_blink.unwrap_or(false),
            },
            scrollback_rows: Some(scrollback_rows.unwrap_or(engine::DEFAULT_SCROLLBACK_ROWS)),
            replica: true,
        };
        let channels = crate::modules::pty::replica::ReplicaChannels {
            on_frame,
            on_exit,
            on_failure,
            on_state,
        };
        peer_blocking(move || {
            peers::replica_open(&app, &id, session, cols, rows, options, channels, on_status)
        })
        .await
    }
    #[cfg(not(all(any(unix, windows), feature = "ghostty-engine")))]
    {
        let _ = (
            app, id, session, cols, rows, colors, cursor_blink, scrollback_rows, on_frame,
            on_exit, on_failure, on_state, on_status,
        );
        Err(PeerError {
            code: "unsupported".to_string(),
            message: "Remote terminals are not available in this build".to_string(),
        })
    }
}

pub fn autostart(app: &AppHandle) {
    platform::autostart(app);
}

pub fn shutdown(app: &AppHandle) {
    peer_platform::shutdown_peers(app);
    platform::shutdown(app);
}

/// See `host::stop_tunnels_now`.
#[cfg(unix)]
pub fn stop_tunnels_now() {
    host::stop_tunnels_now();
}
