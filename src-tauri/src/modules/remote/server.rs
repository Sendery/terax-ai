//! The bridge listener: a Unix socket that only `tailcat` is meant to reach.
//! Static files need no credentials, since they are the app's own bundle; every
//! `/api` route but pairing needs a device token, and pairing needs the code.

use super::{
    devices, files, grants, host,
    http::{self, ByteRange, ParseError, Request, Response},
};
use crate::modules::pi;
use crate::modules::pty::{peer, PtyState};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    fs,
    io::BufReader,
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};
#[cfg(unix)]
use std::os::unix::{
    fs::PermissionsExt,
    net::{UnixListener, UnixStream},
};
use tauri::{AppHandle, Manager};
#[cfg(windows)]
use uds_windows::{UnixListener, UnixStream};

const EVENT_REMOTE_COMMAND: &str = "terax:remote-command";
pub(super) const PROTOCOL: u32 = 1;
/// `<kind>/<version>` a client sends with its hello (`docs/remote-access.md`).
const CLIENT_HEADER: &str = "x-terax-client";
const MAX_CONNECTIONS: usize = 48;
const MAX_REQUESTS_PER_CONNECTION: usize = 1000;
const IDLE_TIMEOUT: Duration = Duration::from_secs(30);
const WRITE_TIMEOUT: Duration = Duration::from_secs(20);
/// Speech and generation run in the webview before it can answer.
const SLOW_COMMAND_TIMEOUT: Duration = Duration::from_secs(120);
const MAX_ASSET_NAME_BYTES: usize = 160;
/// Tauri answers an unknown asset with the main window's `index.html`; the
/// remote page carries this marker so that fallback is never served for it.
const PAGE_MARKER: &[u8] = b"name=\"terax-remote\"";
/// Long polls a bridge holds at once; past this a stream poll answers at once,
/// so slow polls never take every connection from ordinary requests.
const MAX_LONG_POLLS: usize = 32;
const ATTACH_COMMAND: &str = "remote.terminal.attach";
/// `frame-src 'self'`: the GraphX frame (`/graphx/index.html`), sandboxed
/// without `allow-same-origin`, draws a diagram tab on the phone.
const PAGE_CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
/// The GraphX frame's files, served without a token as the page's assets are:
/// the desktop's own bundle, the same files its GraphX tabs load.
const GRAPHX_FILES: [&str; 3] = ["index.html", "frame.js", "engine.js"];
/// The frame's own policy, as strict as the meta tag in its `index.html`,
/// which also applies: its two scripts, inline styles, nothing to fetch.
const GRAPHX_CSP: &str = "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; font-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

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
        "remote.tabs" | "remote.chat.state" => (EVENT_REMOTE_COMMAND, false),
        // A read-only picture of a drawing or a diagram tab.
        "remote.tab.view" => (EVENT_REMOTE_COMMAND, false),
        // A desktop peer replicates a pane from the bytes its terminal
        // parses, which nothing can redact the way `terminal.read` redacts
        // text. So replicating needs Can type: a device that may type could
        // read anything anyway.
        "remote.terminal.attach" => (EVENT_REMOTE_COMMAND, true),
        // Starts the shell of a restored tab nobody opened yet, so a client
        // can attach to it; it runs a process on the desktop.
        "remote.terminal.start" => (EVENT_REMOTE_COMMAND, true),
        // Registry commands a desktop peer drives the host with. They go
        // through the webview's remote handlers first, which refuse private
        // and non-terminal tabs before calling the registry.
        "terminal.open" | "terminal.split" | "terminal.close" => (EVENT_REMOTE_COMMAND, true),
        "tab.close" | "tab.focus" | "tab.rename" | "tab.setColor" => (EVENT_REMOTE_COMMAND, true),
        // A new, empty drawing tab; the gate drops any source to draw.
        "sketch.open" => (EVENT_REMOTE_COMMAND, true),
        // Speaking renders audio for the phone; nothing plays on the desktop.
        "remote.voice.speak" => (EVENT_REMOTE_COMMAND, false),
        "remote.reader.list" | "remote.reader.document" => (EVENT_REMOTE_COMMAND, false),
        "remote.terminal.input" | "remote.terminal.paste" => (EVENT_REMOTE_COMMAND, true),
        "remote.chat.send" | "remote.chat.configure" => (EVENT_REMOTE_COMMAND, true),
        "remote.chat.approve" | "remote.chat.stop" => (EVENT_REMOTE_COMMAND, true),
        "remote.chat.new" | "remote.chat.switch" => (EVENT_REMOTE_COMMAND, true),
        "remote.chat.rename" | "remote.chat.delete" => (EVENT_REMOTE_COMMAND, true),
        "remote.voice.transcribe" => (EVENT_REMOTE_COMMAND, true),
        "remote.reader.open" | "remote.reader.prepare" => (EVENT_REMOTE_COMMAND, true),
        "remote.reader.progress" | "remote.reader.delete" => (EVENT_REMOTE_COMMAND, true),
        _ => return None,
    };
    Some(CommandRoute { event, write })
}

/// How long the bridge waits for the webview's answer to `command`.
fn ui_timeout(command: &str) -> Option<Duration> {
    matches!(
        command,
        "remote.voice.transcribe"
            | "remote.voice.speak"
            | "remote.reader.prepare"
            | "remote.tab.view"
    )
    .then_some(SLOW_COMMAND_TIMEOUT)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairBody {
    code: String,
    #[serde(default)]
    name: String,
    client_key: String,
    #[serde(default)]
    kind: devices::DeviceKind,
    #[serde(default)]
    app_version: Option<String>,
}

#[derive(Deserialize)]
struct CommandBody {
    command: String,
    #[serde(default)]
    payload: Value,
}

fn bind(socket: &Path) -> std::io::Result<UnixListener> {
    if let Some(parent) = socket.parent() {
        #[cfg(unix)]
        fs::create_dir_all(parent)?;
        #[cfg(windows)]
        super::private_fs::create_dir(parent)?;
    }
    remove_socket(socket)?;
    let listener = UnixListener::bind(socket)?;
    #[cfg(unix)]
    fs::set_permissions(socket, fs::Permissions::from_mode(0o600))?;
    Ok(listener)
}

fn remove_socket(socket: &Path) -> std::io::Result<()> {
    let metadata = match fs::symlink_metadata(socket) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    #[cfg(unix)]
    let is_socket = std::os::unix::fs::FileTypeExt::is_socket(&metadata.file_type());
    #[cfg(windows)]
    let is_socket = std::os::windows::fs::MetadataExt::file_attributes(&metadata)
        & windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT
        != 0
        && !metadata.is_dir();
    if !is_socket {
        return Err(std::io::Error::other("The bridge socket path is occupied"));
    }
    fs::remove_file(socket)
}

pub fn spawn(app: AppHandle, socket: &Path, stop: Arc<AtomicBool>) -> Result<(), String> {
    let listener = bind(socket).map_err(|e| format!("Could not open the bridge socket: {e}"))?;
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
    let _ = remove_socket(socket);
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
        let request = match http::read_request_with(&mut reader, |method, path, headers| {
            body_limit(app, method, path, headers)
        }) {
            Ok(request) => request,
            Err(ParseError::Closed | ParseError::Io(_)) => break,
            Err(err) => {
                let _ = parse_failure(&err).write_to(&mut writer, false);
                break;
            }
        };
        let keep_alive = request.keep_alive;
        let response = route(app, &request, stop);
        if response.write_to(&mut writer, keep_alive).is_err() || !keep_alive {
            break;
        }
    }
}

/// Only an upload from a device that may write gets past the small JSON cap,
/// and the token is checked before a byte of that body is read.
fn body_limit(app: &AppHandle, method: &str, path: &str, headers: &[(String, String)]) -> usize {
    let upload = method == "POST" && path == "/api/upload";
    let writer = || {
        http::find_header(headers, "authorization")
            .and_then(|value| value.strip_prefix("Bearer "))
            .and_then(|token| host::authenticate(app, token))
            .is_some_and(|device| device.write)
    };
    if upload && writer() {
        files::UPLOAD_MAX_BYTES
    } else {
        http::MAX_BODY_BYTES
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

fn route(app: &AppHandle, request: &Request, stop: &AtomicBool) -> Response {
    if !request.header("host").is_some_and(http::is_loopback_host) {
        return Response::error(421, "bad_host", "Unexpected Host header");
    }
    match (request.method.as_str(), request.path.as_str()) {
        ("GET", "/") | ("GET", "/remote.html") => page(app),
        ("GET", path) if path.starts_with("/assets/") => asset(app, &path["/assets/".len()..]),
        ("GET", path) if path.starts_with("/graphx/") => {
            graphx_file(app, &path["/graphx/".len()..], request)
        }
        ("POST", "/api/pair") if is_json(request) => pair(app, request),
        ("GET", "/api/hello") => match authenticated(app, request) {
            Ok(device) => hello(app, &device, request),
            Err(response) => response,
        },
        ("POST", "/api/command") if is_json(request) => match authenticated(app, request) {
            Ok(device) => command(app, &device, request),
            Err(response) => response,
        },
        ("POST", "/api/upload") => match authenticated(app, request) {
            Ok(device) => upload(app, &device, request),
            Err(response) => response,
        },
        ("GET", path) if path.starts_with("/api/media/") => match authenticated(app, request) {
            Ok(_) => media(app, &path["/api/media/".len()..], request),
            Err(response) => response,
        },
        ("GET", path) if path.starts_with("/api/reader/") => match authenticated(app, request) {
            Ok(_) => reader_audio(app, &path["/api/reader/".len()..], request),
            Err(response) => response,
        },
        (method, path) if path.starts_with("/api/terminal/") => {
            let Some((session, part)) = terminal_route(path) else {
                return not_found();
            };
            match (method, part) {
                ("GET", TerminalPart::Stream) => match authenticated(app, request) {
                    Ok(device) => terminal_stream(app, &device, session, request, stop),
                    Err(response) => response,
                },
                ("POST", TerminalPart::Input) if is_json(request) => {
                    match authenticated(app, request) {
                        Ok(device) => terminal_input(app, &device, session, request),
                        Err(response) => response,
                    }
                }
                ("POST", TerminalPart::Input) => {
                    Response::error(400, "bad_request", "Expected an application/json body")
                }
                _ => Response::error(405, "method_not_allowed", "Method not allowed"),
            }
        }
        ("POST", "/api/pair" | "/api/command") => {
            Response::error(400, "bad_request", "Expected an application/json body")
        }
        (
            _,
            "/" | "/remote.html" | "/api/pair" | "/api/hello" | "/api/command" | "/api/upload",
        ) => {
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
            extra_headers: Vec::new(),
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
            extra_headers: Vec::new(),
            body: asset.bytes,
        },
        _ => not_found(),
    }
}

/// A validator for a GraphX file: the app's version and the file's bytes, so
/// a phone keeps the 2 MB engine between visits and fetches it again only
/// after the desktop changed it.
fn graphx_etag(version: &str, bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("\"{version}-{:x}-{hash:016x}\"", bytes.len())
}

/// Whether an `If-None-Match` list names this validator.
fn etag_matches(header: Option<&str>, etag: &str) -> bool {
    header.is_some_and(|value| {
        value
            .split(',')
            .map(|item| item.trim().trim_start_matches("W/"))
            .any(|item| item == etag || item == "*")
    })
}

fn graphx_file(app: &AppHandle, name: &str, request: &Request) -> Response {
    if !GRAPHX_FILES.contains(&name) {
        return not_found();
    }
    let Some(asset) = app.asset_resolver().get(format!("graphx/{name}")) else {
        return not_found();
    };
    let html = name.ends_with(".html");
    // Tauri answers a file it lacks with the main window's index.html.
    if html != asset.mime_type.starts_with("text/html") {
        return not_found();
    }
    let etag = graphx_etag(&app.package_info().version.to_string(), &asset.bytes);
    let fresh = etag_matches(request.header("if-none-match"), &etag);
    Response {
        status: if fresh { 304 } else { 200 },
        content_type: asset.mime_type,
        cache_control: "no-cache",
        csp: html.then_some(GRAPHX_CSP),
        extra_headers: vec![("ETag", etag)],
        body: if fresh { Vec::new() } else { asset.bytes },
    }
}

fn pair(app: &AppHandle, request: &Request) -> Response {
    let Ok(body) = serde_json::from_slice::<PairBody>(&request.body) else {
        return Response::error(400, "invalid_json", "Expected code and clientKey");
    };
    let app_version = body.app_version.as_deref().and_then(devices::sanitize_version);
    match host::complete_pairing(
        app,
        &body.code,
        &body.name,
        &body.client_key,
        body.kind,
        app_version,
    ) {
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

/// The version a client reports in its hello, when it sends one.
fn client_version(request: &Request) -> Option<String> {
    request
        .header(CLIENT_HEADER)
        .and_then(devices::parse_client_header)
        .map(|(_, version)| version)
}

fn hello(app: &AppHandle, device: &devices::Device, request: &Request) -> Response {
    if let Some(version) = client_version(request) {
        if device.app_version.as_deref() != Some(version.as_str()) {
            host::record_app_version(app, &device.id, &version);
        }
    }
    Response::json(
        200,
        &json!({
            "ok": true,
            "desktopName": host::desktop_name(app),
            "version": app.package_info().version.to_string(),
            "protocol": PROTOCOL,
            "device": {
                "id": device.id,
                "name": device.name,
                "write": device.write,
                "kind": device.kind,
            },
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
    let attach = body.command == ATTACH_COMMAND;
    let dispatched = match ui_timeout(&body.command) {
        Some(timeout) => {
            pi::dispatch_to_ui_within(app, route.event, body.command, body.payload, timeout)
        }
        None => pi::dispatch_to_ui(app, route.event, body.command, body.payload),
    };
    match dispatched {
        Ok(result) => {
            if attach {
                if let Some((session, leaf_id)) = attached(&result) {
                    host::grant(app, &device.id, session, leaf_id);
                }
            }
            Response::json(
                200,
                &serde_json::to_value(result).unwrap_or_else(|_| json!({ "ok": false })),
            )
        }
        Err(err) => ui_failure(&err),
    }
}

/// The session and pane of a successful `remote.terminal.attach` answer.
fn attached(result: &pi::UiCommandResult) -> Option<(u32, u64)> {
    if !result.ok {
        return None;
    }
    let value = result.value.as_ref()?;
    let session = u32::try_from(value.get("session")?.as_u64()?).ok()?;
    let leaf_id = value.get("leafId")?.as_u64()?;
    Some((session, leaf_id))
}

fn ui_failure(err: &pi::ProtocolError) -> Response {
    let status = match err {
        pi::ProtocolError::Timeout => 504,
        pi::ProtocolError::UiUnavailable => 503,
        _ => 500,
    };
    Response::error(status, err.code(), &err.message())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TerminalPart {
    Stream,
    Input,
}

/// `/api/terminal/<session>/stream|input`, the session a plain decimal id.
fn terminal_route(path: &str) -> Option<(u32, TerminalPart)> {
    let rest = path.strip_prefix("/api/terminal/")?;
    let (id, part) = rest.split_once('/')?;
    let part = match part {
        "stream" => TerminalPart::Stream,
        "input" => TerminalPart::Input,
        _ => return None,
    };
    Some((parse_decimal(id)?, part))
}

fn parse_decimal(text: &str) -> Option<u32> {
    if text.is_empty()
        || text.len() > 10
        || (text.len() > 1 && text.starts_with('0'))
        || !text.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    text.parse().ok()
}

/// Debug builds only: `TERAX_REMOTE_TEST_STREAM_BASELINE` serves and asks for
/// the stream without deflate or coalescing, and `TERAX_REMOTE_TEST_STREAM_STATS`
/// logs every answer, so the two can be measured against each other.
pub(super) fn stream_test_flag(name: &str) -> bool {
    cfg!(debug_assertions) && std::env::var_os(name).is_some()
}

#[derive(Debug, PartialEq, Eq)]
struct StreamQuery {
    after: u64,
    wait: Duration,
    /// The client takes deflate records (`enc=deflate`).
    deflate: bool,
}

/// `after` (a stream offset, 0 or absent for none yet), `wait` (in
/// milliseconds, at most 25 s) and `enc` of a stream poll.
fn stream_query(request: &Request) -> Result<StreamQuery, Response> {
    let bad = |what: &str| Response::error(400, "bad_request", &format!("{what} must be a number"));
    let after = match request.query_param("after") {
        None => 0,
        Some(value) => parse_offset(value).ok_or_else(|| bad("after"))?,
    };
    let wait = match request.query_param("wait") {
        None => Duration::ZERO,
        Some(value) => Duration::from_millis(u64::from(parse_decimal(value).ok_or_else(|| bad("wait"))?)),
    };
    // Unknown encodings are ignored: the client then gets plain records.
    let deflate = request
        .query_param("enc")
        .is_some_and(|value| value.split(',').any(|enc| enc == "deflate"));
    Ok(StreamQuery {
        after,
        wait: wait.min(peer::MAX_WAIT),
        deflate,
    })
}

fn parse_offset(text: &str) -> Option<u64> {
    if text.is_empty()
        || text.len() > 19
        || (text.len() > 1 && text.starts_with('0'))
        || !text.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    text.parse().ok()
}

/// Whether `device` may use `session` now. A grant older than a few seconds
/// is confirmed with the webview, which alone knows whether the pane is still
/// public; a pane that turned private or closed loses its grant here. Stream
/// polls skip the open check so the last records still reach the peer; the
/// stream answers `Gone` after them.
fn authorize_session(
    app: &AppHandle,
    device: &devices::Device,
    session: u32,
    must_be_open: bool,
) -> Result<(), Response> {
    let refused = || Response::error(403, "not_attached", "Attach this terminal first");
    if must_be_open && !peer::session_open(&app.state::<PtyState>(), session) {
        host::grants_end_session(app, session);
        return Err(Response::error(410, "session_ended", "The terminal session ended"));
    }
    match host::grant_check(app, &device.id, session) {
        grants::Check::Valid => Ok(()),
        grants::Check::Missing => Err(refused()),
        grants::Check::Recheck { leaf_id } => {
            let answer = pi::dispatch_to_ui(
                app,
                EVENT_REMOTE_COMMAND,
                ATTACH_COMMAND.to_string(),
                json!({ "leafId": leaf_id }),
            )
            .map_err(|err| ui_failure(&err))?;
            if attached(&answer) == Some((session, leaf_id)) {
                host::grant_confirm(app, &device.id, session);
                Ok(())
            } else {
                host::grant_revoke(app, &device.id, session);
                Err(refused())
            }
        }
    }
}

struct LongPoll;

static LONG_POLLS: AtomicUsize = AtomicUsize::new(0);

impl LongPoll {
    fn try_start() -> Option<Self> {
        let previous = LONG_POLLS.fetch_add(1, Ordering::AcqRel);
        if previous >= MAX_LONG_POLLS {
            LONG_POLLS.fetch_sub(1, Ordering::AcqRel);
            return None;
        }
        Some(Self)
    }
}

impl Drop for LongPoll {
    fn drop(&mut self) {
        LONG_POLLS.fetch_sub(1, Ordering::AcqRel);
    }
}

fn binary(status: u16, body: Vec<u8>) -> Response {
    Response {
        status,
        content_type: "application/octet-stream".to_string(),
        cache_control: "no-store",
        csp: None,
        extra_headers: Vec::new(),
        body,
    }
}

fn terminal_stream(
    app: &AppHandle,
    device: &devices::Device,
    session: u32,
    request: &Request,
    stop: &AtomicBool,
) -> Response {
    let StreamQuery { after, wait, deflate } = match stream_query(request) {
        Ok(query) => query,
        Err(response) => return response,
    };
    let baseline = stream_test_flag("TERAX_REMOTE_TEST_STREAM_BASELINE");
    // The stream is unredacted (see `classify_command`); a device that lost
    // Can type after attaching stops here.
    if !device.write {
        return Response::error(403, "read_only", "This device is paired as read-only");
    }
    if let Err(response) = authorize_session(app, device, session, false) {
        return response;
    }
    // Each poll holds its connection's thread; the cap keeps connections free
    // for everything else.
    let slot = (wait > Duration::ZERO).then(LongPoll::try_start).flatten();
    let wait = if slot.is_some() { wait } else { Duration::ZERO };
    let cancel = || {
        stop.load(Ordering::SeqCst)
            || host::grant_check(app, &device.id, session) == grants::Check::Missing
    };
    let polled =
        peer::poll_stream(&app.state::<PtyState>(), session, after, wait, !baseline, cancel);
    drop(slot);
    match polled {
        peer::StreamPoll::Records { body, offset } => {
            let started = std::time::Instant::now();
            let raw = body.len();
            let body = if deflate && !baseline {
                crate::modules::pty::wire::deflate(&body).unwrap_or(body)
            } else {
                body
            };
            if stream_test_flag("TERAX_REMOTE_TEST_STREAM_STATS") {
                log::info!(
                    "remote stream host: session={session} raw={raw} wire={} deflate_us={}",
                    body.len(),
                    started.elapsed().as_micros()
                );
            }
            let mut response = binary(200, body);
            response.extra_headers.push(("X-Terax-Offset", offset.to_string()));
            response
        }
        peer::StreamPoll::Unchanged => binary(204, Vec::new()),
        peer::StreamPoll::Gone => {
            host::grants_end_session(app, session);
            Response::error(410, "session_ended", "The terminal session ended")
        }
    }
}

fn terminal_input(app: &AppHandle, device: &devices::Device, session: u32, request: &Request) -> Response {
    if !device.write {
        return Response::error(403, "read_only", "This device is paired as read-only");
    }
    let bytes = match peer::parse_input(&request.body) {
        Ok(bytes) => bytes,
        Err(peer::InputError::Invalid(message)) => {
            return Response::error(400, "invalid_payload", &message)
        }
        Err(_) => return Response::error(400, "invalid_payload", "Invalid input"),
    };
    if let Err(response) = authorize_session(app, device, session, true) {
        return response;
    }
    match peer::write_input(&app.state::<PtyState>(), session, &bytes) {
        Ok(()) => Response::json(200, &json!({ "ok": true })),
        Err(peer::InputError::Invalid(message)) => Response::error(400, "invalid_payload", &message),
        Err(peer::InputError::Gone) => {
            host::grants_end_session(app, session);
            Response::error(410, "session_ended", "The terminal session ended")
        }
        Err(peer::InputError::Failed(message)) => {
            log::debug!("remote: terminal input failed: {message}");
            Response::error(500, "input_failed", "The terminal did not take the input")
        }
    }
}

fn upload(app: &AppHandle, device: &devices::Device, request: &Request) -> Response {
    if !device.write {
        return Response::error(403, "read_only", "This device is paired as read-only");
    }
    if let Some(raw) = request.header(files::FILE_NAME_HEADER) {
        return upload_file(raw, request);
    }
    let ext = match files::validate_upload(request.header("content-type"), &request.body) {
        Ok(ext) => ext,
        Err(err) => {
            let (status, code, message) = err.describe();
            return Response::error(status, code, message);
        }
    };
    let stored = host::data_dir(app).and_then(|dir| files::store_upload(&dir, ext, &request.body));
    match stored {
        Ok(id) => Response::json(
            200,
            &json!({ "uploadId": id, "mime": files::mime_of(ext), "bytes": request.body.len() }),
        ),
        Err(err) => {
            log::warn!("remote: could not store an upload: {err}");
            Response::error(500, "storage_error", "Could not store the upload")
        }
    }
}

/// A file for a terminal, of any type: the phone names it, the desktop pastes
/// its path. A device that may type could write the same bytes anyway.
fn upload_file(raw_name: &str, request: &Request) -> Response {
    let Some(name) = files::file_name_from_header(raw_name) else {
        return Response::error(400, "invalid_name", "The file name is not valid");
    };
    let stored = host::files_root()
        .map_err(files::UploadError::Storage)
        .and_then(|root| files::store_file(&root, &name, &request.body));
    match stored {
        Ok(id) => Response::json(
            200,
            &json!({
                "uploadId": id,
                "name": name,
                "mime": request.header("content-type").unwrap_or("application/octet-stream"),
                "bytes": request.body.len(),
            }),
        ),
        Err(err) => {
            if let files::UploadError::Storage(message) = &err {
                log::warn!("remote: could not store a terminal file: {message}");
            }
            let (status, code, message) = err.describe();
            Response::error(status, code, message)
        }
    }
}

fn media(app: &AppHandle, id: &str, request: &Request) -> Response {
    match host::data_dir(app)
        .ok()
        .and_then(|dir| files::media_path(&dir, id))
    {
        Some(path) => serve_file(&path, request),
        None => not_found(),
    }
}

fn reader_audio(app: &AppHandle, rest: &str, request: &Request) -> Response {
    let Some((doc, voice, segment)) = files::reader_parts(rest) else {
        return not_found();
    };
    let path = crate::modules::reader::reader_store(app)
        .and_then(|store| store.chunk_file(doc, voice, segment));
    match path {
        Ok(path) => serve_file(&path, request),
        Err(_) => not_found(),
    }
}

/// A WAV file whole or, for a `Range` request, the part asked for.
fn serve_file(path: &Path, request: &Request) -> Response {
    let Ok(total) = fs::metadata(path).map(|meta| meta.len()) else {
        return not_found();
    };
    let (status, start, end) = match http::parse_range(request.header("range"), total) {
        ByteRange::Unsatisfiable => {
            let mut response = Response::error(416, "range_not_satisfiable", "Range not satisfiable");
            response
                .extra_headers
                .push(("Content-Range", format!("bytes */{total}")));
            return response;
        }
        ByteRange::Partial(start, end) => (206, start, end),
        ByteRange::Full if total == 0 => (200, 0, 0),
        ByteRange::Full => (200, 0, total - 1),
    };
    let body = if total == 0 {
        Ok(Vec::new())
    } else {
        files::read_slice(path, start, end)
    };
    let Ok(body) = body else {
        return not_found();
    };
    let mut extra_headers = vec![("Accept-Ranges", "bytes".to_string())];
    if status == 206 {
        extra_headers.push(("Content-Range", format!("bytes {start}-{end}/{total}")));
    }
    Response {
        status,
        content_type: "audio/wav".to_string(),
        cache_control: "no-store",
        csp: None,
        extra_headers,
        body,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_socket_carries_bytes_and_can_be_rebound() {
        use std::io::{Read, Write};

        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("terax é").join("bridge.sock");
        let listener = bind(&path).expect("bind");
        let mut client = UnixStream::connect(&path).expect("connect");
        let (mut connection, _) = listener.accept().expect("accept");
        connection
            .set_read_timeout(Some(IDLE_TIMEOUT))
            .expect("timeout");
        client.write_all(b"hello").expect("write");
        let mut bytes = [0; 5];
        connection.read_exact(&mut bytes).expect("read");
        assert_eq!(&bytes, b"hello");
        drop(connection);
        drop(client);
        drop(listener);
        drop(bind(&path).expect("rebind"));
        remove_socket(&path).expect("remove");
    }

    #[test]
    fn socket_cleanup_preserves_a_regular_file() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("bridge.sock");
        fs::write(&path, "keep").expect("write");
        assert!(bind(&path).is_err());
        assert_eq!(fs::read_to_string(path).expect("read"), "keep");
    }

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
    fn companion_reads_need_no_write_permission() {
        for command in [
            "remote.tabs",
            "remote.tab.view",
            "remote.chat.state",
            "remote.voice.speak",
            "remote.reader.list",
            "remote.reader.document",
        ] {
            let route = classify_command(command).unwrap_or_else(|| panic!("{command} must be allowed"));
            assert!(!route.write, "{command}");
            assert_eq!(route.event, EVENT_REMOTE_COMMAND);
        }
    }

    #[test]
    fn companion_actions_need_write_permission() {
        for command in [
            "remote.chat.send",
            "remote.chat.configure",
            "remote.chat.approve",
            "remote.chat.stop",
            "remote.chat.new",
            "remote.chat.switch",
            "remote.chat.rename",
            "remote.chat.delete",
            "remote.voice.transcribe",
            "remote.reader.open",
            "remote.reader.prepare",
            "remote.reader.progress",
            "remote.reader.delete",
            "remote.terminal.paste",
        ] {
            let route = classify_command(command).unwrap_or_else(|| panic!("{command} must be allowed"));
            assert!(route.write, "{command}");
        }
    }

    #[test]
    fn graphx_files_revalidate_by_version_and_content() {
        let etag = graphx_etag("0.9.0-dev.39", b"engine");
        assert_eq!(etag, graphx_etag("0.9.0-dev.39", b"engine"));
        assert_ne!(etag, graphx_etag("0.9.0-dev.40", b"engine"));
        assert_ne!(etag, graphx_etag("0.9.0-dev.39", b"engin3"));
        assert!(etag.starts_with('"') && etag.ends_with('"'));
        assert!(etag_matches(Some(&etag), &etag));
        assert!(etag_matches(Some(&format!("\"x\", W/{etag}")), &etag));
        assert!(etag_matches(Some("*"), &etag));
        assert!(!etag_matches(Some("\"other\""), &etag));
        assert!(!etag_matches(None, &etag));
    }

    #[test]
    fn the_page_may_frame_only_its_own_graphx_frame() {
        assert!(PAGE_CSP.contains("frame-src 'self'"));
        assert!(PAGE_CSP.contains("frame-ancestors 'none'"));
        assert!(GRAPHX_CSP.contains("connect-src 'none'"));
        assert!(GRAPHX_CSP.contains("frame-ancestors 'self'"));
        assert_eq!(GRAPHX_FILES, ["index.html", "frame.js", "engine.js"]);
    }

    #[test]
    fn only_speech_and_generation_wait_longer() {
        assert_eq!(ui_timeout("remote.voice.speak"), Some(SLOW_COMMAND_TIMEOUT));
        assert_eq!(ui_timeout("remote.reader.prepare"), Some(SLOW_COMMAND_TIMEOUT));
        assert_eq!(ui_timeout("remote.tab.view"), Some(SLOW_COMMAND_TIMEOUT));
        assert_eq!(ui_timeout("remote.chat.state"), None);
        assert_eq!(ui_timeout("terminal.read"), None);
    }

    #[test]
    fn typing_and_focus_need_write_permission() {
        for command in ["terminal.focus", "remote.terminal.input", "remote.terminal.start"] {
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
            "tab.openFile",
            "tab.move",
            "space.remove",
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
    fn desktop_peer_commands_need_write_permission_and_pass_the_remote_gate() {
        for command in [
            "terminal.open",
            "terminal.split",
            "terminal.close",
            "tab.close",
            "tab.focus",
            "tab.rename",
            "tab.setColor",
            "sketch.open",
        ] {
            let route = classify_command(command).unwrap_or_else(|| panic!("{command} must be allowed"));
            assert!(route.write, "{command}");
            assert_eq!(route.event, EVENT_REMOTE_COMMAND, "{command} skips the remote gate");
        }
        let attach = classify_command(ATTACH_COMMAND).expect("attach is allowed");
        assert!(attach.write);
        assert_eq!(attach.event, EVENT_REMOTE_COMMAND);
    }

    #[test]
    fn terminal_routes_take_a_plain_session_id() {
        assert_eq!(
            terminal_route("/api/terminal/42/stream"),
            Some((42, TerminalPart::Stream))
        );
        assert_eq!(
            terminal_route("/api/terminal/4294967295/input"),
            Some((u32::MAX, TerminalPart::Input))
        );
        for path in [
            "/api/terminal/",
            "/api/terminal/42",
            "/api/terminal/42/",
            "/api/terminal/42/stream/x",
            "/api/terminal/42/frames",
            "/api/terminal/042/stream",
            "/api/terminal/-1/stream",
            "/api/terminal/+1/stream",
            "/api/terminal/4294967296/stream",
            "/api/terminal/abc/stream",
            "/api/terminal/1/other",
            "/api/terminal/1%2F/stream",
        ] {
            assert_eq!(terminal_route(path), None, "{path}");
        }
    }

    fn poll_request(query: &str) -> Request {
        Request {
            method: "GET".to_string(),
            path: "/api/terminal/1/stream".to_string(),
            query: query.to_string(),
            headers: Vec::new(),
            body: Vec::new(),
            keep_alive: true,
        }
    }

    #[test]
    fn a_stream_poll_takes_a_wide_offset_and_waits_at_most_twenty_five_seconds() {
        let parsed = |query: &str| {
            stream_query(&poll_request(query))
                .ok()
                .map(|q| (q.after, q.wait))
        };
        assert_eq!(parsed(""), Some((0, Duration::ZERO)));
        assert_eq!(parsed("after=7&wait=1500"), Some((7, Duration::from_millis(1500))));
        assert_eq!(
            parsed("after=99999999999"),
            Some((99_999_999_999, Duration::ZERO)),
            "offsets outgrow u32"
        );
        assert_eq!(parsed("wait=600000"), Some((0, peer::MAX_WAIT)));
        let deflate = |query: &str| stream_query(&poll_request(query)).unwrap().deflate;
        assert!(deflate("after=1&enc=deflate"));
        assert!(deflate("enc=br,deflate"));
        assert!(!deflate("after=1"), "an older client gets plain records");
        assert!(!deflate("enc=zstd"));
        for query in [
            "after=-1",
            "after=x",
            "after=07",
            "after=99999999999999999999",
            "wait=1.5",
            "wait=",
        ] {
            let response = stream_query(&poll_request(query)).expect_err(query);
            assert_eq!(response.status, 400, "{query}");
        }
    }

    #[test]
    fn only_a_successful_attach_answer_records_a_grant() {
        let answer = |ok: bool, value: Value| pi::UiCommandResult {
            ok,
            value: Some(value),
            error: None,
        };
        let good = json!({ "leafId": 3, "tabId": 1, "session": 17, "cols": 80, "rows": 24 });
        assert_eq!(attached(&answer(true, good.clone())), Some((17, 3)));
        assert_eq!(attached(&answer(false, good)), None);
        assert_eq!(attached(&answer(true, json!({ "leafId": 3 }))), None);
        assert_eq!(
            attached(&answer(true, json!({ "leafId": 3, "session": 4_294_967_296_u64 }))),
            None
        );
        assert_eq!(
            attached(&answer(true, json!({ "leafId": "3", "session": 1 }))),
            None
        );
    }

    #[test]
    fn long_polls_are_capped() {
        let held: Vec<_> = std::iter::from_fn(LongPoll::try_start).take(MAX_LONG_POLLS + 4).collect();
        assert!(held.len() <= MAX_LONG_POLLS);
        assert!(LongPoll::try_start().is_none());
        drop(held);
        assert!(LongPoll::try_start().is_some());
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
            query: String::new(),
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
            query: String::new(),
            headers: vec![("authorization".to_string(), value.to_string())],
            body: Vec::new(),
            keep_alive: false,
        };
        assert_eq!(bearer(&request("Bearer abc")), Some("abc"));
        assert_eq!(bearer(&request("Basic abc")), None);
        assert_eq!(bearer(&request("bearer abc")), None);
    }

    #[test]
    fn the_hello_reads_the_client_version_and_tolerates_its_absence() {
        let request = |headers: Vec<(&str, &str)>| Request {
            method: "GET".to_string(),
            path: "/api/hello".to_string(),
            query: String::new(),
            headers: headers
                .into_iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect(),
            body: Vec::new(),
            keep_alive: false,
        };
        assert_eq!(
            client_version(&request(vec![("x-terax-client", "companion-android/0.9.0-dev.33")]))
                .as_deref(),
            Some("0.9.0-dev.33")
        );
        assert_eq!(client_version(&request(vec![])), None);
        assert_eq!(client_version(&request(vec![("x-terax-client", "garbage")])), None);
    }

    #[test]
    fn a_pair_body_may_carry_the_app_version() {
        let body: PairBody = serde_json::from_str(
            r#"{"code":"c","clientKey":"k","kind":"desktop","appVersion":"0.9.0-dev.33"}"#,
        )
        .expect("parse");
        assert_eq!(body.app_version.as_deref(), Some("0.9.0-dev.33"));
        let old: PairBody = serde_json::from_str(r#"{"code":"c","clientKey":"k"}"#).expect("parse");
        assert_eq!(old.app_version, None);
    }

    #[test]
    fn the_page_marker_is_found_in_a_built_page() {
        assert!(contains(b"<meta name=\"terax-remote\" content=\"1\" />", PAGE_MARKER));
        assert!(!contains(b"<title>Terax</title>", PAGE_MARKER));
    }
}
