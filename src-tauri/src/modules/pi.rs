use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Mutex,
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, State};

// Mirrors packages/pi-terax: a 48 KiB source can expand sixfold when JSON
// escapes control characters, plus the authenticated request envelope.
pub const MAX_FRAME_BYTES: usize = 384 * 1024;
const FRAME_TIMEOUT: Duration = Duration::from_secs(5);
const UI_RESPONSE_TIMEOUT: Duration = Duration::from_secs(15);
pub(crate) const EVENT_EXTERNAL_COMMAND: &str = "terax:external-command";
const PROTOCOL_VERSION: u8 = 1;

static REQUEST_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Default)]
pub struct PiBridgeState {
    pending: Mutex<HashMap<String, mpsc::Sender<UiCommandResult>>>,
    discovery_path: Mutex<Option<PathBuf>>,
}

impl Drop for PiBridgeState {
    fn drop(&mut self) {
        let Ok(path) = self.discovery_path.get_mut() else {
            return;
        };
        if let Some(path) = path.take() {
            let _ = fs::remove_file(path);
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct ClientRequest {
    pub version: u8,
    pub id: String,
    pub token: String,
    pub command: String,
    #[serde(default)]
    pub payload: Value,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct UiCommandRequest {
    request_id: String,
    command: String,
    payload: Value,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct CommandError {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct UiCommandResult {
    pub ok: bool,
    #[serde(default)]
    pub value: Option<Value>,
    #[serde(default)]
    pub error: Option<CommandError>,
}

#[derive(Debug, Serialize)]
struct ClientResponse<'a> {
    version: u8,
    id: &'a str,
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    value: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<CommandError>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiscoveryFile {
    version: u8,
    pid: u32,
    port: u16,
    token: String,
    started_at_ms: u128,
}

/// Endpoint of a running instance, for in-process callers that need to reach the
/// app they are not part of, such as the `--wake` invocation. The discovery file
/// is the same one Pi reads and stays 0600 in the user cache directory.
pub(crate) struct RunningInstance {
    pub port: u16,
    pub token: String,
    pub pid: u32,
}

pub(crate) fn read_running_instance() -> Option<RunningInstance> {
    read_instance_at(&cache_file_path().ok()?)
}

/// Read a discovery file at an explicit path, such as the one a Terax terminal
/// advertises through `TERAX_PI_DISCOVERY`. A successful request is the
/// liveness proof; the pid is informational.
pub(crate) fn read_instance_at(path: &std::path::Path) -> Option<RunningInstance> {
    let bytes = std::fs::read(path).ok()?;
    let discovery: DiscoveryFile = serde_json::from_slice(&bytes).ok()?;
    if discovery.version != PROTOCOL_VERSION || discovery.token.is_empty() {
        return None;
    }
    Some(RunningInstance {
        port: discovery.port,
        token: discovery.token,
        pid: discovery.pid,
    })
}

#[derive(Debug)]
pub enum ProtocolError {
    Io(String),
    FrameTooLarge,
    InvalidJson,
    UnsupportedVersion,
    Unauthorized,
    UnknownCommand,
    UiUnavailable,
    Timeout,
}

impl ProtocolError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Io(_) => "io_error",
            Self::FrameTooLarge => "frame_too_large",
            Self::InvalidJson => "invalid_json",
            Self::UnsupportedVersion => "unsupported_version",
            Self::Unauthorized => "unauthorized",
            Self::UnknownCommand => "unknown_command",
            Self::UiUnavailable => "ui_unavailable",
            Self::Timeout => "timeout",
        }
    }

    pub(crate) fn message(&self) -> String {
        match self {
            Self::Io(message) => message.clone(),
            Self::FrameTooLarge => "Frame exceeds maximum size".to_string(),
            Self::InvalidJson => "Frame is not valid JSON".to_string(),
            Self::UnsupportedVersion => "Unsupported protocol version".to_string(),
            Self::Unauthorized => "Invalid bridge token".to_string(),
            Self::UnknownCommand => "Command is not allowlisted".to_string(),
            Self::UiUnavailable => "Terax UI is unavailable".to_string(),
            Self::Timeout => "Bridge request timed out".to_string(),
        }
    }
}

fn is_allowed_command(command: &str) -> bool {
    matches!(
        command,
        "app.snapshot"
            | "app.commands"
            | "app.buildInfo"
            | "app.capture"
            | "sidebar.show"
            | "sidebar.hide"
            | "tab.openFile"
            | "preview.open"
            | "mermaid.open"
            | "mermaid.update"
            | "graphx.open"
            | "graphx.read"
            | "graphx.update"
            | "graphx.place"
            | "tab.focus"
            | "tab.close"
            | "tab.rename"
            | "tab.resetTitle"
            | "tab.setColor"
            | "tab.move"
            | "tab.setPinned"
            | "git.diff.open"
            | "git.history.open"
            | "git.compare.open"
            | "git.commitFile.open"
            | "search.content"
            | "settings.open"
            | "agent-monitor.show"
            | "agent-monitor.hide"
            | "agent-monitor.toggle"
            | "notes.show"
            | "notes.hide"
            | "notes.toggle"
            | "notes.detach"
            | "notes.attach"
            | "notes.add"
            | "notes.remove"
            | "notes.update"
            | "notes.list"
            | "tasks.show"
            | "tasks.hide"
            | "tasks.toggle"
            | "history.show"
            | "history.hide"
            | "history.toggle"
            | "tasks.openEditor"
            | "tasks.list"
            | "tasks.add"
            | "tasks.update"
            | "tasks.clone"
            | "tasks.reseed"
            | "tasks.remove"
            | "tasks.run"
            | "tasks.setEnabled"
            | "tasks.pauseAll"
            | "tasks.resumeAll"
            | "tasks.wake"
            | "tts.status"
            | "tts.start"
            | "tts.stop"
            | "tts.install"
            | "tts.download"
            | "tts.voices"
            | "tts.speak"
            | "tts.stopSpeaking"
            | "dictation.status"
            | "dictation.install"
            | "dictation.start"
            | "dictation.stop"
            | "dictation.transcribe"
            | "terminal.list"
            | "terminal.read"
            | "terminal.open"
            | "terminal.split"
            | "terminal.focus"
            | "terminal.close"
            | "terminal.send"
            | "space.list"
            | "space.focus"
            | "tab.moveToSpace"
            | "watch.list"
            | "watch.read"
            | "watch.add"
            | "watch.update"
            | "watch.remove"
            | "watch.setEnabled"
            | "watch.run"
            | "chat.layout"
            | "reader.open"
            | "reader.list"
            | "reader.state"
            | "reader.control"
            | "reader.mark"
            | "reader.export"
            | "reader.dock"
            | "reader.delete"
            | "reader.generate"
            | "tab.link"
            | "tab.unlink"
            | "tab.resizeLinked"
            | "agent-flow.show"
            | "agent-flow.filter"
            | "agent-flow.replay"
            | "chat.attachFile"
            | "chat.responses"
            | "chat.readResponse"
            | "space.create"
            | "space.rename"
            | "space.remove"
            | "git.status"
            | "git.stage"
            | "git.unstage"
            | "git.commit"
            | "git.push"
            | "app.guide"
            | "palette.list"
            | "palette.run"
            | "sketch.list"
            | "sketch.read"
            | "sketch.open"
            | "sketch.import"
            | "sketch.convert"
            | "sketch.detach"
            | "sketch.inspect"
            | "sketch.export"
            | "sketch.exportFile"
            | "sketch.edit"
            | "sketch.library"
            | "sketch.copies"
            | "sketch.restore"
            | "sketch.recordings"
            | "sketch.recording"
            | "graphx.convert"
            | "graphx.applyText"
            | "graphx.patch"
            | "theme.list"
            | "theme.set"
            | "remote.status"
            | "remote.peers"
            | "remote.focusPeer"
            | "chat.state"
            | "chat.send"
            | "chat.new"
            | "chat.switch"
            | "chat.stop"
            | "chat.configure"
            | "media.inspect"
            | "session.status"
            | "session.save"
            | "app.quit"
    )
}

pub fn read_frame<R: Read>(reader: &mut R) -> Result<Vec<u8>, ProtocolError> {
    let mut frame = Vec::new();
    let mut byte = [0_u8; 1];
    loop {
        match reader.read(&mut byte) {
            Ok(0) => {
                if frame.is_empty() {
                    return Err(ProtocolError::Io("Connection closed".to_string()));
                }
                break;
            }
            Ok(_) => {
                if byte[0] == b'\n' {
                    break;
                }
                frame.push(byte[0]);
                if frame.len() > MAX_FRAME_BYTES {
                    return Err(ProtocolError::FrameTooLarge);
                }
            }
            Err(err) => return Err(ProtocolError::Io(err.to_string())),
        }
    }
    Ok(frame)
}

pub fn decode_request_line(line: &[u8], token: &str) -> Result<ClientRequest, ProtocolError> {
    let request: ClientRequest =
        serde_json::from_slice(line).map_err(|_| ProtocolError::InvalidJson)?;
    if request.version != PROTOCOL_VERSION {
        return Err(ProtocolError::UnsupportedVersion);
    }
    if request.token != token {
        return Err(ProtocolError::Unauthorized);
    }
    if !is_allowed_command(&request.command) {
        return Err(ProtocolError::UnknownCommand);
    }
    Ok(request)
}

/// Where this instance advertises its bridge. Scoped by profile, so a sandbox
/// never takes the bridge over from the installed app.
pub(crate) fn cache_file_path() -> Result<PathBuf, String> {
    let base = super::profile::cache_root()
        .ok_or_else(|| "Unable to resolve cache directory".to_string())?;
    Ok(base.join("pi-bridge.json"))
}

pub(crate) fn random_token() -> Result<String, String> {
    let mut bytes = [0_u8; 32];
    fill_random(&mut bytes)?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

#[cfg(unix)]
fn fill_random(bytes: &mut [u8]) -> Result<(), String> {
    use std::io::Read;
    let mut file = fs::File::open("/dev/urandom").map_err(|e| e.to_string())?;
    file.read_exact(bytes).map_err(|e| e.to_string())
}

#[cfg(windows)]
fn fill_random(bytes: &mut [u8]) -> Result<(), String> {
    use windows_sys::Win32::Security::Cryptography::{
        BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG,
    };
    let status = unsafe {
        BCryptGenRandom(
            std::ptr::null_mut(),
            bytes.as_mut_ptr(),
            bytes.len() as u32,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    };
    if status == 0 {
        Ok(())
    } else {
        Err(format!("BCryptGenRandom failed with status {status}"))
    }
}

fn write_discovery(path: &PathBuf, port: u16, token: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let _ = fs::remove_file(path);
    let discovery = DiscoveryFile {
        version: PROTOCOL_VERSION,
        pid: std::process::id(),
        port,
        token: token.to_string(),
        started_at_ms: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_millis(),
    };
    let tmp = path.with_extension(format!("json.tmp.{}", std::process::id()));
    let bytes = serde_json::to_vec_pretty(&discovery).map_err(|e| e.to_string())?;
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, path).map_err(|e| e.to_string())?;
    Ok(())
}

fn next_request_id() -> String {
    let seq = REQUEST_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("pi-{seq}")
}

fn send_error(stream: &mut TcpStream, id: &str, error: ProtocolError) {
    let response = ClientResponse {
        version: PROTOCOL_VERSION,
        id,
        ok: false,
        value: None,
        error: Some(CommandError {
            code: error.code().to_string(),
            message: error.message(),
        }),
    };
    let _ = serde_json::to_writer(&mut *stream, &response);
    let _ = stream.write_all(b"\n");
}

fn send_result(stream: &mut TcpStream, id: &str, result: UiCommandResult) {
    let response = ClientResponse {
        version: PROTOCOL_VERSION,
        id,
        ok: result.ok,
        value: result.value,
        error: result.error,
    };
    let _ = serde_json::to_writer(&mut *stream, &response);
    let _ = stream.write_all(b"\n");
}

fn handle_client(app: AppHandle, mut stream: TcpStream, token: String) {
    let _ = stream.set_read_timeout(Some(FRAME_TIMEOUT));
    let _ = stream.set_write_timeout(Some(FRAME_TIMEOUT));

    let frame = match read_frame(&mut stream) {
        Ok(frame) => frame,
        Err(err) => {
            send_error(&mut stream, "", err);
            return;
        }
    };

    let request = match decode_request_line(&frame, &token) {
        Ok(request) => request,
        Err(err) => {
            let id = serde_json::from_slice::<Value>(&frame)
                .ok()
                .and_then(|v| v.get("id").and_then(Value::as_str).map(str::to_string))
                .unwrap_or_default();
            send_error(&mut stream, &id, err);
            return;
        }
    };

    match dispatch_to_ui(
        &app,
        EVENT_EXTERNAL_COMMAND,
        request.command,
        request.payload,
    ) {
        Ok(result) => send_result(&mut stream, &request.id, result),
        Err(err) => send_error(&mut stream, &request.id, err),
    }
}

/// Hand one command to the main window and wait for its answer. The caller has
/// already decided the command is allowed; this only carries it across.
pub(crate) fn dispatch_to_ui(
    app: &AppHandle,
    event: &str,
    command: String,
    payload: Value,
) -> Result<UiCommandResult, ProtocolError> {
    dispatch_to_ui_within(app, event, command, payload, UI_RESPONSE_TIMEOUT)
}

/// `dispatch_to_ui` for commands whose answer takes longer than the default
/// window, such as speech the webview renders before it can reply.
pub(crate) fn dispatch_to_ui_within(
    app: &AppHandle,
    event: &str,
    command: String,
    payload: Value,
    timeout: Duration,
) -> Result<UiCommandResult, ProtocolError> {
    let bridge_id = next_request_id();
    let (tx, rx) = mpsc::channel();
    let state = app.state::<PiBridgeState>();
    state
        .pending
        .lock()
        .map_err(|_| ProtocolError::UiUnavailable)?
        .insert(bridge_id.clone(), tx);

    let request = UiCommandRequest {
        request_id: bridge_id.clone(),
        command,
        payload,
    };
    if app.emit_to("main", event, request).is_err() {
        let _ = state.pending.lock().map(|mut p| p.remove(&bridge_id));
        return Err(ProtocolError::UiUnavailable);
    }

    match rx.recv_timeout(timeout) {
        Ok(result) => Ok(result),
        Err(mpsc::RecvTimeoutError::Timeout) => {
            let _ = state.pending.lock().map(|mut p| p.remove(&bridge_id));
            Err(ProtocolError::Timeout)
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => Err(ProtocolError::UiUnavailable),
    }
}

pub fn start_bridge(app: AppHandle) -> Result<(), String> {
    let token = random_token()?;
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let discovery_path = cache_file_path()?;
    write_discovery(&discovery_path, port, &token)?;
    if let Ok(mut path) = app.state::<PiBridgeState>().discovery_path.lock() {
        *path = Some(discovery_path);
    }

    thread::Builder::new()
        .name("pi-bridge".to_string())
        .spawn(move || {
            for stream in listener.incoming() {
                match stream {
                    Ok(stream) => {
                        let app = app.clone();
                        let token = token.clone();
                        let _ = thread::Builder::new()
                            .name("pi-bridge-client".to_string())
                            .spawn(move || handle_client(app, stream, token));
                    }
                    Err(err) => {
                        log::warn!("pi bridge accept failed: {err}");
                    }
                }
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn external_command_respond(
    state: State<'_, PiBridgeState>,
    request_id: String,
    result: UiCommandResult,
) -> Result<(), String> {
    let sender = state
        .pending
        .lock()
        .map_err(|_| "Pi bridge pending map poisoned".to_string())?
        .remove(&request_id)
        .ok_or_else(|| "Unknown external command request".to_string())?;
    sender.send(result).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_authenticated_request_frame() {
        let line =
            br#"{"version":1,"id":"r1","token":"tok","command":"app.snapshot","payload":null}"#;
        let request = decode_request_line(line, "tok").expect("valid frame");

        assert_eq!(request.id, "r1");
        assert_eq!(request.command, "app.snapshot");
        assert_eq!(request.payload, serde_json::Value::Null);
    }

    #[test]
    fn rejects_wrong_token() {
        let line = br#"{"version":1,"id":"r1","token":"bad","command":"app.snapshot"}"#;
        let err = decode_request_line(line, "tok").expect_err("auth failure");

        assert_eq!(err.code(), "unauthorized");
    }

    #[test]
    fn rejects_oversized_frames() {
        let mut input = vec![b'a'; MAX_FRAME_BYTES + 1];
        input.push(b'\n');
        let err = read_frame(&mut &input[..]).expect_err("frame cap");

        assert_eq!(err.code(), "frame_too_large");
    }

    #[test]
    fn accepts_an_exact_cap_frame_excluding_the_newline_delimiter() {
        let mut input = vec![b'a'; MAX_FRAME_BYTES];
        input.push(b'\n');

        let frame = read_frame(&mut &input[..]).expect("exact-cap frame");
        assert_eq!(frame.len(), MAX_FRAME_BYTES);
    }

    #[test]
    fn accepts_worst_case_maximum_mermaid_source_frame() {
        let source = "\u{1}".repeat(48 * 1024);
        let mut frame = serde_json::to_vec(&serde_json::json!({
            "version": 1,
            "id": "r-max",
            "token": "tok",
            "command": "mermaid.open",
            "payload": { "source": source },
        }))
        .expect("serialize request");
        frame.push(b'\n');

        let decoded = read_frame(&mut &frame[..]).expect("accepted Mermaid request frame");
        let request = decode_request_line(&decoded, "tok").expect("valid Mermaid request");
        assert_eq!(request.command, "mermaid.open");
    }

    #[test]
    fn allows_agent_monitor_commands() {
        for command in ["agent-monitor.show", "agent-monitor.hide", "agent-monitor.toggle"] {
            let line = format!(r#"{{"version":1,"id":"r","token":"tok","command":"{command}"}}"#);
            let request = decode_request_line(line.as_bytes(), "tok")
                .unwrap_or_else(|_| panic!("{command} must be allowed"));
            assert_eq!(request.command, command);
        }
    }

    #[test]
    fn allows_tab_set_color_command() {
        let line = br#"{"version":1,"id":"r2","token":"tok","command":"tab.setColor","payload":{"tabId":1,"color":"blue"}}"#;
        let request = decode_request_line(line, "tok").expect("tab.setColor must be allowed");

        assert_eq!(request.command, "tab.setColor");
    }

    #[test]
    fn passes_terminal_relay_arguments_to_the_command_registry() {
        let line = br#"{"version":1,"id":"relay","token":"tok","command":"terminal.send","payload":{"leafId":3,"sourceLeafId":2,"text":"fixture","submit":false}}"#;
        let request = decode_request_line(line, "tok").expect("terminal relay must be allowed");
        assert_eq!(request.command, "terminal.send");
        assert_eq!(request.payload["sourceLeafId"], 2);
        assert_eq!(request.payload["leafId"], 3);
    }

    #[test]
    fn allows_graphx_control_commands() {
        for command in [
            "graphx.open",
            "graphx.read",
            "graphx.update",
            "graphx.patch",
            "graphx.place",
        ] {
            let line = serde_json::json!({"version": 1, "id": "graph", "token": "tok", "command": command, "payload": {}});
            let encoded = serde_json::to_vec(&line).unwrap();
            let request =
                decode_request_line(&encoded, "tok").expect("GraphX command must be allowed");
            assert_eq!(request.command, command);
        }
    }

    #[test]
    fn allows_mermaid_open_command() {
        let line = br#"{"version":1,"id":"r3","token":"tok","command":"mermaid.open","payload":{"source":"flowchart LR\nA-->B"}}"#;
        let request = decode_request_line(line, "tok").expect("mermaid.open must be allowed");

        assert_eq!(request.command, "mermaid.open");
    }

    #[test]
    fn allows_mermaid_update_command() {
        let line = br#"{"version":1,"id":"r4","token":"tok","command":"mermaid.update","payload":{"tabId":3,"source":"flowchart LR\nA-->C"}}"#;
        let request =
            decode_request_line(line, "tok").expect("mermaid.update must be allowed");

        assert_eq!(request.command, "mermaid.update");
    }

    #[test]
    fn allows_every_scheduled_task_command() {
        for command in [
            "tasks.show",
            "tasks.hide",
            "tasks.toggle",
            "history.show",
            "history.hide",
            "history.toggle",
            "tasks.openEditor",
            "tasks.list",
            "tasks.add",
            "tasks.update",
            "tasks.clone",
            "tasks.reseed",
            "tasks.remove",
            "tasks.run",
            "tasks.setEnabled",
            "tasks.pauseAll",
            "tasks.resumeAll",
            "tasks.wake",
        ] {
            let line = format!(
                r#"{{"version":1,"id":"r","token":"tok","command":"{command}"}}"#
            );
            let request = decode_request_line(line.as_bytes(), "tok")
                .unwrap_or_else(|_| panic!("{command} must be allowed"));

            assert_eq!(request.command, command);
        }
    }

    #[test]
    fn allows_every_tts_command() {
        for command in [
            "tts.status",
            "tts.start",
            "tts.stop",
            "tts.install",
            "tts.download",
            "tts.voices",
            "tts.speak",
            "tts.stopSpeaking",
            "dictation.status",
            "dictation.install",
            "dictation.start",
            "dictation.stop",
            "dictation.transcribe",
        ] {
            let line = format!(r#"{{"version":1,"id":"r","token":"tok","command":"{command}"}}"#);
            let request = decode_request_line(line.as_bytes(), "tok")
                .unwrap_or_else(|_| panic!("{command} must be allowed"));

            assert_eq!(request.command, command);
        }
    }

    #[test]
    fn rejects_a_task_command_that_is_not_allowlisted() {
        let line = br#"{"version":1,"id":"r","token":"tok","command":"tasks.wipe"}"#;
        let err = decode_request_line(line, "tok").expect_err("unlisted command blocked");

        assert_eq!(err.code(), "unknown_command");
    }

    #[test]
    fn rejects_unknown_command_at_bridge() {
        let line = br#"{"version":1,"id":"r3","token":"tok","command":"ai.diff.approve"}"#;
        let err = decode_request_line(line, "tok").expect_err("unlisted command blocked");

        assert_eq!(err.code(), "unknown_command");
    }
}
