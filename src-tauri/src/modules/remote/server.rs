//! The bridge listener: a Unix socket that only `tailcat` is meant to reach.
//! Static files need no credentials, since they are the app's own bundle; every
//! `/api` route but pairing needs a device token, and pairing needs the code.

use super::{
    devices, host,
    http::{self, ParseError, Request, Response},
};
use crate::modules::pi;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    fs,
    io::BufReader,
    os::unix::{
        fs::PermissionsExt,
        net::{UnixListener, UnixStream},
    },
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};
use tauri::AppHandle;

const EVENT_REMOTE_COMMAND: &str = "terax:remote-command";
const PROTOCOL: u8 = 1;
const MAX_CONNECTIONS: usize = 48;
const MAX_REQUESTS_PER_CONNECTION: usize = 1000;
const IDLE_TIMEOUT: Duration = Duration::from_secs(30);
const WRITE_TIMEOUT: Duration = Duration::from_secs(20);
const MAX_ASSET_NAME_BYTES: usize = 160;
/// Tauri answers an unknown asset with the main window's `index.html`; the
/// remote page carries this marker so that fallback is never served for it.
const PAGE_MARKER: &[u8] = b"name=\"terax-remote\"";
const PAGE_CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

struct Slot(Arc<AtomicUsize>);

impl Drop for Slot {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct CommandRoute {
    event: &'static str,
    /// Types into a terminal or moves the desktop's focus.
    write: bool,
}

/// Every command a paired device may send. Registry commands take the same
/// path a Pi request does; `remote.*` ones exist only for this bridge.
fn classify_command(command: &str) -> Option<CommandRoute> {
    let (event, write) = match command {
        "terminal.list" | "terminal.read" | "space.list" => (pi::EVENT_EXTERNAL_COMMAND, false),
        "terminal.focus" => (pi::EVENT_EXTERNAL_COMMAND, true),
        "remote.agents"
        | "remote.flow.snapshot"
        | "remote.flow.trace"
        | "remote.terminal.read" => {
            (EVENT_REMOTE_COMMAND, false)
        }
        "remote.terminal.input" => (EVENT_REMOTE_COMMAND, true),
        _ => return None,
    };
    Some(CommandRoute { event, write })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairBody {
    code: String,
    #[serde(default)]
    name: String,
    client_key: String,
}

#[derive(Deserialize)]
struct CommandBody {
    command: String,
    #[serde(default)]
    payload: Value,
}

pub fn spawn(app: AppHandle, socket: &Path, stop: Arc<AtomicBool>) -> Result<(), String> {
    if let Some(parent) = socket.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let _ = fs::remove_file(socket);
    let listener = UnixListener::bind(socket)
        .map_err(|e| format!("Could not open the bridge socket: {e}"))?;
    fs::set_permissions(socket, fs::Permissions::from_mode(0o600)).map_err(|e| e.to_string())?;
    thread::Builder::new()
        .name("remote-bridge".to_string())
        .spawn(move || accept_loop(app, listener, stop))
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn halt(stop: &AtomicBool, socket: &Path) {
    stop.store(true, Ordering::SeqCst);
    // Unblocks the accept loop so it sees the flag.
    let _ = UnixStream::connect(socket);
    let _ = fs::remove_file(socket);
}

fn accept_loop(app: AppHandle, listener: UnixListener, stop: Arc<AtomicBool>) {
    let active = Arc::new(AtomicUsize::new(0));
    for stream in listener.incoming() {
        if stop.load(Ordering::SeqCst) {
            break;
        }
        let stream = match stream {
            Ok(stream) => stream,
            Err(err) => {
                log::warn!("remote bridge accept failed: {err}");
                thread::sleep(Duration::from_millis(200));
                continue;
            }
        };
        if active.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
            active.fetch_sub(1, Ordering::SeqCst);
            let mut stream = stream;
            let _ = stream.set_write_timeout(Some(WRITE_TIMEOUT));
            let _ = Response::error(503, "busy", "Too many connections").write_to(&mut stream, false);
            continue;
        }
        let slot = Slot(Arc::clone(&active));
        let app = app.clone();
        let stop = Arc::clone(&stop);
        let _ = thread::Builder::new()
            .name("remote-bridge-conn".to_string())
            .spawn(move || {
                let _slot = slot;
                serve_connection(&app, stream, &stop);
            });
    }
}

fn serve_connection(app: &AppHandle, stream: UnixStream, stop: &AtomicBool) {
    let _ = stream.set_read_timeout(Some(IDLE_TIMEOUT));
    let _ = stream.set_write_timeout(Some(WRITE_TIMEOUT));
    let Ok(mut writer) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(stream);
    for _ in 0..MAX_REQUESTS_PER_CONNECTION {
        if stop.load(Ordering::SeqCst) {
            break;
        }
        let request = match http::read_request(&mut reader) {
            Ok(request) => request,
            Err(ParseError::Closed | ParseError::Io(_)) => break,
            Err(err) => {
                let _ = parse_failure(&err).write_to(&mut writer, false);
                break;
            }
        };
        let keep_alive = request.keep_alive;
        let response = route(app, &request);
        if response.write_to(&mut writer, keep_alive).is_err() || !keep_alive {
            break;
        }
    }
}

fn parse_failure(err: &ParseError) -> Response {
    match err {
        ParseError::HeadTooLarge => Response::error(431, "head_too_large", "Request head is too large"),
        ParseError::BodyTooLarge => Response::error(413, "body_too_large", "Request body is too large"),
        ParseError::Unsupported => Response::error(501, "unsupported", "Chunked bodies are not supported"),
        _ => Response::error(400, "bad_request", "Malformed request"),
    }
}

fn not_found() -> Response {
    Response::error(404, "not_found", "Not found")
}

fn is_json(request: &Request) -> bool {
    request.header("content-type").is_some_and(|value| {
        value
            .split(';')
            .next()
            .is_some_and(|kind| kind.trim().eq_ignore_ascii_case("application/json"))
    })
}

fn bearer(request: &Request) -> Option<&str> {
    request.header("authorization")?.strip_prefix("Bearer ")
}

fn route(app: &AppHandle, request: &Request) -> Response {
    if !request.header("host").is_some_and(http::is_loopback_host) {
        return Response::error(421, "bad_host", "Unexpected Host header");
    }
    match (request.method.as_str(), request.path.as_str()) {
        ("GET", "/") | ("GET", "/remote.html") => page(app),
        ("GET", path) if path.starts_with("/assets/") => asset(app, &path["/assets/".len()..]),
        ("POST", "/api/pair") if is_json(request) => pair(app, request),
        ("GET", "/api/hello") => match authenticated(app, request) {
            Ok(device) => hello(app, &device),
            Err(response) => response,
        },
        ("POST", "/api/command") if is_json(request) => match authenticated(app, request) {
            Ok(device) => command(app, &device, request),
            Err(response) => response,
        },
        ("POST", "/api/pair" | "/api/command") => {
            Response::error(400, "bad_request", "Expected an application/json body")
        }
        (_, "/" | "/remote.html" | "/api/pair" | "/api/hello" | "/api/command") => {
            Response::error(405, "method_not_allowed", "Method not allowed")
        }
        _ => not_found(),
    }
}

fn authenticated(app: &AppHandle, request: &Request) -> Result<devices::Device, Response> {
    bearer(request)
        .and_then(|token| host::authenticate(app, token))
        .ok_or_else(|| Response::error(401, "unauthorized", "This device is not paired"))
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|window| window == needle)
}

fn page(app: &AppHandle) -> Response {
    match app.asset_resolver().get("remote.html".to_string()) {
        Some(asset) if contains(&asset.bytes, PAGE_MARKER) => Response {
            status: 200,
            content_type: "text/html; charset=utf-8".to_string(),
            cache_control: "no-cache",
            csp: Some(PAGE_CSP),
            body: asset.bytes,
        },
        _ => Response::error(
            503,
            "ui_missing",
            "This build does not bundle the remote interface",
        ),
    }
}

/// A flat, hashed file name as the bundler emits it: no separators, no dots at
/// the start, nothing that could walk out of the assets directory.
fn valid_asset_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= MAX_ASSET_NAME_BYTES
        && !name.starts_with('.')
        && !name.contains("..")
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

fn asset(app: &AppHandle, name: &str) -> Response {
    if !valid_asset_name(name) {
        return not_found();
    }
    match app.asset_resolver().get(format!("assets/{name}")) {
        Some(asset) if !asset.mime_type.starts_with("text/html") => Response {
            status: 200,
            content_type: asset.mime_type,
            cache_control: "public, max-age=31536000, immutable",
            csp: None,
            body: asset.bytes,
        },
        _ => not_found(),
    }
}

fn pair(app: &AppHandle, request: &Request) -> Response {
    let Ok(body) = serde_json::from_slice::<PairBody>(&request.body) else {
        return Response::error(400, "invalid_json", "Expected code and clientKey");
    };
    match host::complete_pairing(app, &body.code, &body.name, &body.client_key) {
        Ok(paired) => Response::json(
            200,
            &json!({
                "deviceId": paired.device_id,
                "token": paired.token,
                "address": paired.address,
                "desktopName": paired.desktop_name,
                "protocol": PROTOCOL,
            }),
        ),
        Err(err) => {
            let (status, code, message) = err.describe();
            Response::error(status, code, &message)
        }
    }
}

fn hello(app: &AppHandle, device: &devices::Device) -> Response {
    Response::json(
        200,
        &json!({
            "ok": true,
            "desktopName": host::desktop_name(app),
            "version": app.package_info().version.to_string(),
            "protocol": PROTOCOL,
            "device": { "id": device.id, "name": device.name, "write": device.write },
        }),
    )
}

fn command(app: &AppHandle, device: &devices::Device, request: &Request) -> Response {
    let Ok(body) = serde_json::from_slice::<CommandBody>(&request.body) else {
        return Response::error(400, "invalid_json", "Expected a command");
    };
    let Some(route) = classify_command(&body.command) else {
        return Response::error(
            403,
            "unknown_command",
            "Command is not available to remote devices",
        );
    };
    if route.write && !device.write {
        return Response::error(403, "read_only", "This device is paired as read-only");
    }
    match pi::dispatch_to_ui(app, route.event, body.command, body.payload) {
        Ok(result) => Response::json(
            200,
            &serde_json::to_value(result).unwrap_or_else(|_| json!({ "ok": false })),
        ),
        Err(err) => {
            let status = match err {
                pi::ProtocolError::Timeout => 504,
                pi::ProtocolError::UiUnavailable => 503,
                _ => 500,
            };
            Response::error(status, err.code(), &err.message())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_commands_need_no_write_permission() {
        for command in [
            "terminal.list",
            "terminal.read",
            "space.list",
            "remote.agents",
            "remote.flow.snapshot",
            "remote.flow.trace",
            "remote.terminal.read",
        ] {
            let route = classify_command(command).unwrap_or_else(|| panic!("{command} must be allowed"));
            assert!(!route.write, "{command}");
        }
    }

    #[test]
    fn typing_and_focus_need_write_permission() {
        for command in ["terminal.focus", "remote.terminal.input"] {
            let route = classify_command(command).unwrap_or_else(|| panic!("{command} must be allowed"));
            assert!(route.write, "{command}");
        }
    }

    #[test]
    fn registry_and_remote_commands_take_separate_events() {
        assert_eq!(
            classify_command("terminal.read").map(|r| r.event),
            Some(pi::EVENT_EXTERNAL_COMMAND)
        );
        assert_eq!(
            classify_command("remote.terminal.input").map(|r| r.event),
            Some(EVENT_REMOTE_COMMAND)
        );
    }

    #[test]
    fn everything_else_the_registry_offers_is_refused() {
        for command in [
            "terminal.send",
            "terminal.open",
            "terminal.split",
            "terminal.close",
            "tab.close",
            "app.snapshot",
            "app.capture",
            "tasks.run",
            "watch.add",
            "settings.open",
            "remote.unknown",
            "",
        ] {
            assert_eq!(classify_command(command), None, "{command}");
        }
    }

    #[test]
    fn asset_names_cannot_leave_the_assets_directory() {
        for name in ["remote-BxYz12_a.js", "jetbrains-mono-latin-400-normal-C1x2.woff2", "a.css"] {
            assert!(valid_asset_name(name), "{name}");
        }
        for name in [
            "",
            "..",
            "../index.html",
            "a/../b.js",
            "sub/a.js",
            ".hidden",
            "a..js",
            "a%2e%2e.js",
            "a b.js",
            "a\\b.js",
        ] {
            assert!(!valid_asset_name(name), "{name}");
        }
        assert!(!valid_asset_name(&"a".repeat(MAX_ASSET_NAME_BYTES + 1)));
    }

    #[test]
    fn only_json_bodies_reach_the_post_routes() {
        let request = |content_type: &str| Request {
            method: "POST".to_string(),
            path: "/api/pair".to_string(),
            headers: vec![("content-type".to_string(), content_type.to_string())],
            body: Vec::new(),
            keep_alive: false,
        };
        assert!(is_json(&request("application/json")));
        assert!(is_json(&request("Application/JSON; charset=utf-8")));
        assert!(!is_json(&request("text/plain")));
        assert!(!is_json(&request("application/x-www-form-urlencoded")));
    }

    #[test]
    fn the_token_comes_from_a_bearer_header_only() {
        let request = |value: &str| Request {
            method: "GET".to_string(),
            path: "/api/hello".to_string(),
            headers: vec![("authorization".to_string(), value.to_string())],
            body: Vec::new(),
            keep_alive: false,
        };
        assert_eq!(bearer(&request("Bearer abc")), Some("abc"));
        assert_eq!(bearer(&request("Basic abc")), None);
        assert_eq!(bearer(&request("bearer abc")), None);
    }

    #[test]
    fn the_page_marker_is_found_in_a_built_page() {
        assert!(contains(b"<meta name=\"terax-remote\" content=\"1\" />", PAGE_MARKER));
        assert!(!contains(b"<title>Terax</title>", PAGE_MARKER));
    }
}
