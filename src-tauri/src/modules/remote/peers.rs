//! Desktop peers: this Terax as the client of another one's remote bridge
//! (see `docs/remote-peers.md`). Each paired host is kept in
//! `<app data>/remote/peers.json` (0600) with its tailcat address and bearer
//! token; neither is ever logged. A connected peer runs one `tailcat forward`
//! on a free loopback port, watched and restarted like the Android client's
//! `ForwardPool`. The lock is never held across a network request.

use super::{
    devices,
    peer_http::{self, HttpRequest, HttpResponse},
    server, sidecar, PeerError, PeerStatus, PeerView,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io,
    net::{Shutdown, TcpListener, TcpStream},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, MutexGuard,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{ipc::Channel, AppHandle, Emitter, Manager};

const EVENT_CHANGED: &str = "terax:remote-peers-changed";
const STORE_VERSION: u32 = 1;
const MAX_PEERS: usize = 32;
const MAX_NAME_CHARS: usize = 80;
const PAIR_WINDOW: Duration = Duration::from_secs(45);
const PAIR_READ_TIMEOUT: Duration = Duration::from_secs(20);
const COMMAND_READ_TIMEOUT: Duration = Duration::from_secs(70);
const COMMAND_RETRY_WINDOW: Duration = Duration::from_secs(8);
const INPUT_READ_TIMEOUT: Duration = Duration::from_secs(10);
const INPUT_RETRY_WINDOW: Duration = Duration::from_secs(3);
const HELLO_READ_TIMEOUT: Duration = Duration::from_secs(10);
const RETRY_PAUSE: Duration = Duration::from_millis(500);
const SUPERVISOR_TICK: Duration = Duration::from_secs(1);
/// A peer that answered within this long needs no hello of its own.
const HEALTHY_FOR: Duration = Duration::from_secs(15);
/// A fresh forward gets this long to reach the peer before silence counts.
const STARTUP_GRACE: Duration = Duration::from_secs(20);
const FAILURES_BEFORE_RESTART: u32 = 3;
const LAST_SEEN_GRANULARITY_MS: u64 = 60_000;
const STREAM_WAIT_MS: u64 = 25_000;
const STREAM_READ_TIMEOUT: Duration = Duration::from_secs(35);
const MAX_JSON_REQUEST: usize = 64 * 1024;
/// Raw input bytes per request: base64 and JSON keep the body under the
/// host's 64 KiB cap.
const INPUT_CHUNK_BYTES: usize = 32 * 1024;
/// Input a replica may have waiting for the host before typing is refused.
const MAX_PENDING_INPUT: usize = 1024 * 1024;
const DEFAULT_PEER_NAME: &str = "Remote Terax";

/* ------------------------------ store ----------------------------------- */

/// One paired host. No `Debug`: the token and address are bearer secrets.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredPeer {
    id: String,
    name: String,
    #[serde(default)]
    desktop_name: String,
    #[serde(default)]
    device_id: String,
    address: String,
    token: String,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    created_at_ms: u64,
    #[serde(default)]
    last_seen_at_ms: u64,
    #[serde(default)]
    revoked: bool,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PeerStore {
    #[serde(default)]
    version: u32,
    /// The public half of `client.key`, which hosts allow.
    #[serde(default)]
    client_key: Option<String>,
    #[serde(default)]
    peers: Vec<StoredPeer>,
}

fn is_hex(value: &str, len: usize) -> bool {
    value.len() == len && value.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn header_safe(value: &str) -> bool {
    !value.is_empty() && value.len() <= 512 && value.bytes().all(|b| (0x21..=0x7e).contains(&b))
}

fn valid_color(value: &str) -> bool {
    value.len() == 7
        && value.starts_with('#')
        && value[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

fn valid_peer(peer: &StoredPeer) -> bool {
    is_hex(&peer.id, 32)
        && sidecar::valid_address(&peer.address)
        && header_safe(&peer.token)
        && peer.color.as_deref().is_none_or(valid_color)
}

fn load_store(path: &Path) -> PeerStore {
    let Ok(bytes) = fs::read(path) else {
        return PeerStore::default();
    };
    match serde_json::from_slice::<PeerStore>(&bytes) {
        Ok(mut store) => {
            store.peers.retain(valid_peer);
            store.peers.truncate(MAX_PEERS);
            if store
                .client_key
                .as_deref()
                .is_some_and(|key| !devices::valid_client_key(key))
            {
                store.client_key = None;
            }
            store
        }
        Err(err) => {
            // The error names a position, never the content.
            log::warn!("remote: ignoring an unreadable peer store: {err}");
            PeerStore::default()
        }
    }
}

fn save_store(path: &Path, store: &PeerStore) -> Result<(), String> {
    use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
    let bytes = serde_json::to_vec_pretty(store).map_err(|e| e.to_string())?;
    let tmp = path.with_extension(format!("json.tmp.{}", std::process::id()));
    let _ = fs::remove_file(&tmp);
    {
        use std::io::Write;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&tmp)
            .map_err(|e| e.to_string())?;
        file.write_all(&bytes).map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
    }
    let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/* --------------------------- pairing link ------------------------------- */

#[derive(Debug, PartialEq, Eq)]
struct PairingLink {
    address: String,
    code: String,
    desktop_name: String,
}

fn percent_decode(raw: &str) -> Option<String> {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' => {
                let hex = raw.get(i + 1..i + 3)?;
                out.push(u8::from_str_radix(hex, 16).ok()?);
                i += 3;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            byte => {
                out.push(byte);
                i += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

/// `terax://pair?v=1&a=<address>&c=<code>&n=<name>`, read as the Android
/// client's `PairingPayloadParser` reads it.
fn parse_pairing_link(text: &str) -> Result<PairingLink, &'static str> {
    const NOT_A_LINK: &str = "This is not a Terax pairing text.";
    let text = text.trim();
    let scheme_end = text.find("://").ok_or(NOT_A_LINK)?;
    if !text[..scheme_end].eq_ignore_ascii_case("terax") {
        return Err(NOT_A_LINK);
    }
    let rest = &text[scheme_end + 3..];
    let (authority, query) = rest.split_once('?').unwrap_or((rest, ""));
    let authority = authority.strip_suffix('/').unwrap_or(authority);
    if !authority.eq_ignore_ascii_case("pair") {
        return Err(NOT_A_LINK);
    }
    let query = query.split('#').next().unwrap_or_default();
    let mut fields: HashMap<String, String> = HashMap::new();
    for part in query.split('&').filter(|part| !part.is_empty()) {
        let (key, value) = part.split_once('=').unwrap_or((part, ""));
        let key = percent_decode(key).ok_or("The pairing text is malformed.")?;
        let value = percent_decode(value).ok_or("The pairing text is malformed.")?;
        fields.entry(key).or_insert(value);
    }
    let version = fields.get("v").ok_or("The pairing text is incomplete.")?;
    if version != "1" {
        return Err("This pairing text uses a version this Terax does not support.");
    }
    let address = fields.get("a").cloned().unwrap_or_default();
    if !sidecar::valid_address(&address) {
        return Err("The pairing text has an invalid address.");
    }
    let code = fields.get("c").cloned().unwrap_or_default();
    if !is_hex(&code, 32) {
        return Err("The pairing text has an invalid pairing code.");
    }
    let desktop_name = devices::sanitize_name(fields.get("n").map_or("", String::as_str), "");
    Ok(PairingLink {
        address,
        code,
        desktop_name,
    })
}

/* ------------------------------ state ----------------------------------- */

#[derive(Default)]
pub struct PeerState {
    inner: Mutex<Inner>,
    /// Serialises pairings, so the client key is created once.
    pairing: Mutex<()>,
}

#[derive(Default)]
struct Inner {
    store: Option<PeerStore>,
    conns: HashMap<String, Conn>,
    /// What follows each replica's peer, by replica id.
    subs: HashMap<u32, Arc<Subscription>>,
}

struct Conn {
    forward: Option<sidecar::Forward>,
    port: u16,
    status: PeerStatus,
    write: Option<bool>,
    error: Option<String>,
    host_version: Option<String>,
    host_protocol: Option<u32>,
    started_at: Instant,
    exits: u32,
    restart_at: Option<Instant>,
    failures: u32,
    last_ok: Option<Instant>,
    probing: bool,
    stop: Arc<AtomicBool>,
}

impl Drop for Conn {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

/// The threads that follow one replica's host session: its stream and its
/// input. Stopped when the replica closes or its peer disconnects.
struct Subscription {
    peer: String,
    stop: AtomicBool,
    stream: Mutex<Option<TcpStream>>,
    input: InputQueue,
}

impl Subscription {
    fn new(peer: &str) -> Self {
        Self {
            peer: peer.to_string(),
            stop: AtomicBool::new(false),
            stream: Mutex::new(None),
            input: InputQueue::default(),
        }
    }

    /// Breaks the poll in flight, so a stop applies at once.
    fn interrupt(&self) {
        if let Ok(stream) = self.stream.lock() {
            if let Some(stream) = stream.as_ref() {
                let _ = stream.shutdown(Shutdown::Both);
            }
        }
    }

    fn halt(&self) {
        self.stop.store(true, Ordering::SeqCst);
        self.interrupt();
        self.input.close();
    }
}

/// Bytes a replica's encoder produced, waiting for the host in order.
#[derive(Default)]
struct InputQueue {
    pending: Mutex<(Vec<u8>, bool)>,
    ready: std::sync::Condvar,
}

impl InputQueue {
    fn push(&self, bytes: &[u8]) -> Result<(), String> {
        let mut pending = self.pending.lock().unwrap_or_else(|p| p.into_inner());
        if pending.1 {
            return Err("The remote terminal is closed".to_string());
        }
        if pending.0.len() + bytes.len() > MAX_PENDING_INPUT {
            return Err("The remote Terax is not taking input fast enough".to_string());
        }
        pending.0.extend_from_slice(bytes);
        drop(pending);
        self.ready.notify_one();
        Ok(())
    }

    /// The next bytes to send, at most `INPUT_CHUNK_BYTES`; None once closed.
    fn take(&self) -> Option<Vec<u8>> {
        let mut pending = self.pending.lock().unwrap_or_else(|p| p.into_inner());
        loop {
            if pending.1 {
                return None;
            }
            if !pending.0.is_empty() {
                let end = pending.0.len().min(INPUT_CHUNK_BYTES);
                return Some(pending.0.drain(..end).collect());
            }
            pending = self
                .ready
                .wait(pending)
                .unwrap_or_else(|p| p.into_inner());
        }
    }

    fn close(&self) {
        self.pending.lock().unwrap_or_else(|p| p.into_inner()).1 = true;
        self.ready.notify_all();
    }
}

struct Paths {
    dir: PathBuf,
    store: PathBuf,
    key: PathBuf,
    pids: PathBuf,
}

/// Where the forwards to desktop peers record their tailcat pids, in the
/// profile's cache root.
pub(super) const FORWARD_PIDS_FILE: &str = "remote-peer-tailcat.pids";

fn resolve_paths(app: &AppHandle) -> Result<Paths, PeerError> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| PeerError::new("storage", e.to_string()))?
        .join("remote");
    let pids = crate::modules::profile::cache_root()
        .ok_or_else(|| PeerError::new("storage", "Unable to resolve the cache directory"))?
        .join(FORWARD_PIDS_FILE);
    Ok(Paths {
        store: dir.join("peers.json"),
        key: dir.join("client.key"),
        dir,
        pids,
    })
}

fn create_private_dir(dir: &Path) -> Result<(), PeerError> {
    use std::os::unix::fs::PermissionsExt;
    fs::create_dir_all(dir).map_err(|e| PeerError::new("storage", e.to_string()))?;
    fs::set_permissions(dir, fs::Permissions::from_mode(0o700))
        .map_err(|e| PeerError::new("storage", e.to_string()))
}

fn lock(state: &PeerState) -> MutexGuard<'_, Inner> {
    state.inner.lock().unwrap_or_else(|p| p.into_inner())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0)
}

fn store<'a>(inner: &'a mut Inner, paths: &Paths) -> &'a mut PeerStore {
    inner.store.get_or_insert_with(|| load_store(&paths.store))
}

fn persist(inner: &mut Inner, paths: &Paths) -> Result<(), PeerError> {
    create_private_dir(&paths.dir)?;
    let store = store(inner, paths);
    store.version = STORE_VERSION;
    save_store(&paths.store, store).map_err(|e| PeerError::new("storage", e))
}

fn changed(app: &AppHandle) {
    let _ = app.emit(EVENT_CHANGED, ());
}

impl PeerError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.to_string(),
            message: message.into(),
        }
    }
}

fn not_found() -> PeerError {
    PeerError::new("not_found", "This remote Terax is not paired")
}

fn revoked_error() -> PeerError {
    PeerError::new(
        "revoked",
        "The remote Terax removed this device. Pair it again to reconnect.",
    )
}

fn view(peer: &StoredPeer, conn: Option<&Conn>) -> PeerView {
    let status = if peer.revoked {
        PeerStatus::Revoked
    } else {
        conn.map_or(PeerStatus::Offline, |c| c.status)
    };
    PeerView {
        id: peer.id.clone(),
        name: peer.name.clone(),
        desktop_name: peer.desktop_name.clone(),
        color: peer.color.clone(),
        created_at_ms: peer.created_at_ms,
        last_seen_at_ms: peer.last_seen_at_ms,
        status,
        write: conn.and_then(|c| c.write),
        error: conn.and_then(|c| c.error.clone()),
        host_version: conn.and_then(|c| c.host_version.clone()),
        host_protocol: conn.and_then(|c| c.host_protocol),
        protocol: server::PROTOCOL,
    }
}

/// `X-Terax-Client` for this Terax: `desktop/<version>`.
fn client_id(app: &AppHandle) -> String {
    format!("desktop/{}", app.package_info().version)
}

/// The host's version and protocol from its hello, when it sent them.
fn hello_version(hello: &Value) -> (Option<String>, Option<u32>) {
    let version = hello
        .get("version")
        .and_then(Value::as_str)
        .and_then(devices::sanitize_version);
    let protocol = hello
        .get("protocol")
        .and_then(Value::as_u64)
        .and_then(|p| u32::try_from(p).ok());
    (version, protocol)
}

/* ----------------------------- forwards --------------------------------- */

fn port_is_free(port: u16) -> bool {
    TcpListener::bind(peer_http::localhost(port)).is_ok()
}

fn free_port() -> Result<u16, PeerError> {
    TcpListener::bind(peer_http::localhost(0))
        .and_then(|listener| listener.local_addr())
        .map(|addr| addr.port())
        .map_err(|e| PeerError::new("tunnel", format!("Could not reserve a local port: {e}")))
}

/// 2 s, 4 s, 8 s ... capped at one minute, as `ForwardPool.backoffMs`.
fn backoff(attempt: u32) -> Duration {
    let shift = attempt.saturating_sub(1).min(5);
    Duration::from_millis((2_000_u64 << shift).min(60_000))
}

fn start_forward(
    paths: &Paths,
    address: &str,
    previous_port: u16,
    taken: &[u16],
) -> Result<sidecar::Forward, PeerError> {
    let tailcat = sidecar::resolve_tailcat().ok_or_else(no_tailcat)?;
    let port = if previous_port >= 1024 && !taken.contains(&previous_port) && port_is_free(previous_port) {
        previous_port
    } else {
        let mut port = free_port()?;
        for _ in 0..4 {
            if !taken.contains(&port) {
                break;
            }
            port = free_port()?;
        }
        port
    };
    sidecar::forward(&tailcat, &paths.key, address, port, &paths.pids)
        .map_err(|e| PeerError::new("tunnel", e))
}

fn no_tailcat() -> PeerError {
    PeerError::new(
        "no_tailcat",
        "This build carries no tailcat and none is installed. Install it (for example `brew install tailcat`) to connect to a remote Terax.",
    )
}

/* ------------------------------ queries --------------------------------- */

pub fn list(app: &AppHandle) -> Result<Vec<PeerView>, PeerError> {
    let paths = resolve_paths(app)?;
    let state = app.state::<PeerState>();
    let mut inner = lock(&state);
    let peers = store(&mut inner, &paths).peers.clone();
    Ok(peers
        .iter()
        .map(|peer| view(peer, inner.conns.get(&peer.id)))
        .collect())
}

fn find_view(app: &AppHandle, id: &str) -> Result<PeerView, PeerError> {
    list(app)?
        .into_iter()
        .find(|peer| peer.id == id)
        .ok_or_else(not_found)
}

pub fn update(
    app: &AppHandle,
    id: &str,
    name: Option<String>,
    color: Option<String>,
) -> Result<PeerView, PeerError> {
    let paths = resolve_paths(app)?;
    {
        let state = app.state::<PeerState>();
        let mut inner = lock(&state);
        let peer = store(&mut inner, &paths)
            .peers
            .iter_mut()
            .find(|peer| peer.id == id)
            .ok_or_else(not_found)?;
        if let Some(name) = name {
            let name = devices::sanitize_name(&name, "");
            if name.is_empty() {
                return Err(PeerError::new("invalid", "The name is empty"));
            }
            peer.name = name;
        }
        if let Some(color) = color {
            if color.is_empty() {
                peer.color = None;
            } else if valid_color(&color) {
                peer.color = Some(color.to_ascii_lowercase());
            } else {
                return Err(PeerError::new("invalid", "The colour is not a #rrggbb value"));
            }
        }
        persist(&mut inner, &paths)?;
    }
    changed(app);
    find_view(app, id)
}

pub fn remove(app: &AppHandle, id: &str) -> Result<(), PeerError> {
    let paths = resolve_paths(app)?;
    {
        let state = app.state::<PeerState>();
        let mut inner = lock(&state);
        drop_connection(&mut inner, id);
        let peers = &mut store(&mut inner, &paths).peers;
        let before = peers.len();
        peers.retain(|peer| peer.id != id);
        if peers.len() == before {
            return Err(not_found());
        }
        persist(&mut inner, &paths)?;
    }
    changed(app);
    Ok(())
}

/// Stops the forward and every replica stream of one peer.
fn drop_connection(inner: &mut Inner, id: &str) {
    inner.conns.remove(id);
    inner.subs.retain(|_, sub| {
        if sub.peer == id {
            sub.halt();
            false
        } else {
            true
        }
    });
}

fn mark_revoked(app: &AppHandle, id: &str) {
    let Ok(paths) = resolve_paths(app) else {
        return;
    };
    {
        let state = app.state::<PeerState>();
        let mut inner = lock(&state);
        drop_connection(&mut inner, id);
        let Some(peer) = store(&mut inner, &paths)
            .peers
            .iter_mut()
            .find(|peer| peer.id == id)
        else {
            return;
        };
        if peer.revoked {
            return;
        }
        peer.revoked = true;
        let _ = persist(&mut inner, &paths);
    }
    log::info!("remote: a desktop peer removed this device");
    changed(app);
}

/* ---------------------------- connections ------------------------------- */

pub fn connect(app: &AppHandle, id: &str) -> Result<PeerView, PeerError> {
    let paths = resolve_paths(app)?;
    sidecar::reap_forward_orphans_once(&paths.pids);
    let state = app.state::<PeerState>();
    let stop = {
        let mut inner = lock(&state);
        let peer = store(&mut inner, &paths)
            .peers
            .iter()
            .find(|peer| peer.id == id)
            .cloned()
            .ok_or_else(not_found)?;
        if peer.revoked {
            return Err(revoked_error());
        }
        if inner.conns.contains_key(id) {
            return Ok(view(&peer, inner.conns.get(id)));
        }
        let taken: Vec<u16> = inner.conns.values().map(|c| c.port).collect();
        let forward = start_forward(&paths, &peer.address, 0, &taken)?;
        let stop = Arc::new(AtomicBool::new(false));
        inner.conns.insert(
            id.to_string(),
            Conn {
                port: forward.port,
                forward: Some(forward),
                status: PeerStatus::Connecting,
                write: None,
                error: None,
                host_version: None,
                host_protocol: None,
                started_at: Instant::now(),
                exits: 0,
                restart_at: None,
                failures: 0,
                last_ok: None,
                probing: false,
                stop: Arc::clone(&stop),
            },
        );
        stop
    };
    spawn_supervisor(app.clone(), id.to_string(), stop);
    changed(app);
    find_view(app, id)
}

pub fn disconnect(app: &AppHandle, id: &str) -> Result<PeerView, PeerError> {
    {
        let state = app.state::<PeerState>();
        let mut inner = lock(&state);
        drop_connection(&mut inner, id);
    }
    changed(app);
    find_view(app, id)
}

enum Endpoint {
    Ready { port: u16, token: String },
    /// The forward is restarting; try again shortly.
    Pending,
}

fn endpoint(app: &AppHandle, id: &str) -> Result<Endpoint, PeerError> {
    let paths = resolve_paths(app)?;
    let state = app.state::<PeerState>();
    let mut inner = lock(&state);
    let peer = store(&mut inner, &paths)
        .peers
        .iter()
        .find(|peer| peer.id == id)
        .ok_or_else(not_found)?;
    if peer.revoked {
        return Err(revoked_error());
    }
    let token = peer.token.clone();
    let conn = inner
        .conns
        .get(id)
        .ok_or_else(|| PeerError::new("offline", "This remote Terax is not connected"))?;
    match conn.forward.as_ref() {
        Some(forward) if forward.alive() => Ok(Endpoint::Ready {
            port: conn.port,
            token,
        }),
        _ => Ok(Endpoint::Pending),
    }
}

fn report_ok(app: &AppHandle, id: &str, hello: Option<&Value>) {
    let Ok(paths) = resolve_paths(app) else {
        return;
    };
    let state = app.state::<PeerState>();
    let mut notify = false;
    {
        let mut inner = lock(&state);
        let Some(conn) = inner.conns.get_mut(id) else {
            return;
        };
        conn.failures = 0;
        conn.exits = 0;
        conn.last_ok = Some(Instant::now());
        if conn.error.take().is_some() {
            notify = true;
        }
        if conn.status != PeerStatus::Connected {
            conn.status = PeerStatus::Connected;
            notify = true;
        }
        if let Some(write) = hello
            .and_then(|h| h.get("device"))
            .and_then(|d| d.get("write"))
            .and_then(Value::as_bool)
        {
            if conn.write != Some(write) {
                conn.write = Some(write);
                notify = true;
            }
        }
        if let Some((version, protocol)) = hello.map(hello_version) {
            if conn.host_version != version || conn.host_protocol != protocol {
                conn.host_version = version;
                conn.host_protocol = protocol;
                notify = true;
            }
        }
        let desktop_name = hello
            .and_then(|h| h.get("desktopName"))
            .and_then(Value::as_str)
            .map(|name| devices::sanitize_name(name, ""));
        let now = now_ms();
        let mut dirty = false;
        if let Some(peer) = store(&mut inner, &paths)
            .peers
            .iter_mut()
            .find(|peer| peer.id == id)
        {
            if let Some(name) = desktop_name.filter(|n| !n.is_empty() && *n != peer.desktop_name) {
                peer.desktop_name = name;
                dirty = true;
                notify = true;
            }
            if now.saturating_sub(peer.last_seen_at_ms) > LAST_SEEN_GRANULARITY_MS {
                peer.last_seen_at_ms = now;
                dirty = true;
            }
        }
        if dirty {
            let _ = persist(&mut inner, &paths);
        }
    }
    if notify {
        changed(app);
    }
}

/// Silence from the peer. Repeated silence after the grace period restarts
/// the forward: a tailcat client does not find its way back to a host that
/// restarted its own tunnel.
fn report_failure(app: &AppHandle, id: &str, message: Option<String>) {
    let state = app.state::<PeerState>();
    let mut notify = false;
    {
        let mut inner = lock(&state);
        let Some(conn) = inner.conns.get_mut(id) else {
            return;
        };
        conn.failures += 1;
        if let Some(message) = message {
            if conn.error.as_deref() != Some(message.as_str()) {
                conn.error = Some(message);
                notify = true;
            }
        }
        if conn.failures >= 2 && conn.status == PeerStatus::Connected {
            conn.status = PeerStatus::Connecting;
            notify = true;
        }
        if conn.failures >= FAILURES_BEFORE_RESTART && conn.started_at.elapsed() >= STARTUP_GRACE {
            log::info!("remote: restarting a silent forward to a desktop peer");
            conn.forward = None;
            conn.restart_at = Some(Instant::now());
            conn.status = PeerStatus::Connecting;
            notify = true;
        }
    }
    if notify {
        changed(app);
    }
}

enum Tick {
    Stop,
    Idle,
    Probe { port: u16, token: String },
}

fn supervise_once(app: &AppHandle, id: &str, stop: &AtomicBool) -> Tick {
    if stop.load(Ordering::SeqCst) {
        return Tick::Stop;
    }
    let Ok(paths) = resolve_paths(app) else {
        return Tick::Stop;
    };
    let state = app.state::<PeerState>();
    let mut inner = lock(&state);
    let Some(peer) = store(&mut inner, &paths)
        .peers
        .iter()
        .find(|peer| peer.id == id)
        .cloned()
    else {
        return Tick::Stop;
    };
    let taken: Vec<u16> = inner
        .conns
        .iter()
        .filter(|(key, _)| key.as_str() != id)
        .map(|(_, c)| c.port)
        .collect();
    let Some(conn) = inner.conns.get_mut(id) else {
        return Tick::Stop;
    };
    // A reconnect replaces the connection; its old supervisor stops here.
    if !std::ptr::eq(Arc::as_ptr(&conn.stop), stop) || stop.load(Ordering::SeqCst) {
        return Tick::Stop;
    }
    let mut notify = false;
    let alive = conn.forward.as_ref().is_some_and(sidecar::Forward::alive);
    if !alive {
        if let Some(forward) = conn.forward.take() {
            let diagnostics = forward.diagnostics();
            if !diagnostics.is_empty() {
                conn.error = Some(diagnostics);
            }
        }
        match conn.restart_at {
            None => {
                conn.exits += 1;
                conn.restart_at = Some(Instant::now() + backoff(conn.exits));
                conn.status = PeerStatus::Connecting;
                notify = true;
            }
            Some(at) if Instant::now() >= at => {
                match start_forward(&paths, &peer.address, conn.port, &taken) {
                    Ok(forward) => {
                        conn.port = forward.port;
                        conn.forward = Some(forward);
                        conn.restart_at = None;
                        conn.started_at = Instant::now();
                        conn.failures = 0;
                    }
                    Err(err) => {
                        conn.exits += 1;
                        conn.restart_at = Some(Instant::now() + backoff(conn.exits));
                        conn.error = Some(err.message);
                        notify = true;
                    }
                }
            }
            Some(_) => {}
        }
    }
    let tick = match conn.forward.as_ref() {
        Some(forward)
            if forward.alive()
                && !conn.probing
                && conn.last_ok.is_none_or(|at| at.elapsed() >= HEALTHY_FOR) =>
        {
            conn.probing = true;
            Tick::Probe {
                port: conn.port,
                token: peer.token.clone(),
            }
        }
        _ => Tick::Idle,
    };
    drop(inner);
    if notify {
        changed(app);
    }
    tick
}

fn spawn_supervisor(app: AppHandle, id: String, stop: Arc<AtomicBool>) {
    let spawned = thread::Builder::new()
        .name("remote-peer-watch".to_string())
        .spawn(move || loop {
            match supervise_once(&app, &id, &stop) {
                Tick::Stop => break,
                Tick::Idle => {}
                Tick::Probe { port, token } => {
                    let client = client_id(&app);
                    let result = peer_http::send(
                        port,
                        &HttpRequest {
                            method: "GET",
                            path: "/api/hello",
                            token: Some(&token),
                            json: None,
                            read_timeout: HELLO_READ_TIMEOUT,
                            max_body: peer_http::MAX_JSON_BODY,
                            client: Some(&client),
                        },
                    );
                    if let Some(conn) = lock(&app.state::<PeerState>()).conns.get_mut(&id) {
                        conn.probing = false;
                    }
                    match result {
                        Ok(response) if response.status == 200 => {
                            let hello = serde_json::from_slice::<Value>(&response.body).ok();
                            report_ok(&app, &id, hello.as_ref());
                        }
                        Ok(response) if response.status == 401 => {
                            mark_revoked(&app, &id);
                            break;
                        }
                        Ok(response) => {
                            let (_, message) = peer_http::error_of(&response.body);
                            report_failure(
                                &app,
                                &id,
                                Some(message.unwrap_or_else(|| {
                                    format!("The remote Terax answered with HTTP {}", response.status)
                                })),
                            );
                        }
                        Err(_) => report_failure(&app, &id, None),
                    }
                }
            }
            if sleep_unless(&stop, SUPERVISOR_TICK) {
                break;
            }
        });
    if let Err(err) = spawned {
        log::warn!("remote: could not watch a desktop peer: {err}");
    }
}

/// Sleeps in short slices; answers true when `stop` was raised meanwhile.
fn sleep_unless(stop: &AtomicBool, total: Duration) -> bool {
    let deadline = Instant::now() + total;
    while Instant::now() < deadline {
        if stop.load(Ordering::SeqCst) {
            return true;
        }
        thread::sleep(Duration::from_millis(100).min(deadline.saturating_duration_since(Instant::now())));
    }
    stop.load(Ordering::SeqCst)
}

/* ------------------------------ requests -------------------------------- */

fn retryable(err: &io::Error) -> bool {
    matches!(
        err.kind(),
        io::ErrorKind::ConnectionRefused
            | io::ErrorKind::ConnectionReset
            | io::ErrorKind::ConnectionAborted
            | io::ErrorKind::UnexpectedEof
            | io::ErrorKind::BrokenPipe
    )
}

/// One request through the peer's forward, retried while the tunnel comes up.
fn call(
    app: &AppHandle,
    id: &str,
    method: &str,
    path: &str,
    json: Option<&[u8]>,
    read_timeout: Duration,
    window: Duration,
) -> Result<HttpResponse, PeerError> {
    let deadline = Instant::now() + window;
    loop {
        let failure = match endpoint(app, id)? {
            Endpoint::Pending => "The tunnel to the remote Terax is restarting".to_string(),
            Endpoint::Ready { port, token } => {
                let request = HttpRequest {
                    method,
                    path,
                    token: Some(&token),
                    json,
                    read_timeout,
                    max_body: peer_http::MAX_JSON_BODY,
                    client: None,
                };
                match peer_http::send(port, &request) {
                    Ok(response) if response.status == 401 => {
                        mark_revoked(app, id);
                        return Err(revoked_error());
                    }
                    Ok(response) => {
                        if response.status < 500 {
                            report_ok(app, id, None);
                        }
                        return Ok(response);
                    }
                    Err(err) if retryable(&err) => {
                        report_failure(app, id, None);
                        format!("The remote Terax did not answer ({err})")
                    }
                    Err(err) => {
                        return Err(PeerError::new(
                            "protocol",
                            format!("The remote Terax sent an answer this Terax does not understand ({err})"),
                        ))
                    }
                }
            }
        };
        if Instant::now() >= deadline {
            return Err(PeerError::new("unreachable", failure));
        }
        thread::sleep(RETRY_PAUSE);
    }
}

fn http_error(response: &HttpResponse) -> PeerError {
    let (code, message) = peer_http::error_of(&response.body);
    let code = match (response.status, code.as_deref()) {
        (403, Some("read_only")) => "read_only".to_string(),
        (_, Some(code)) => code.to_string(),
        (status, None) => format!("http_{status}"),
    };
    PeerError::new(
        &code,
        message.unwrap_or_else(|| format!("The remote Terax answered with HTTP {}", response.status)),
    )
}

fn valid_command(command: &str) -> bool {
    (1..=64).contains(&command.len())
        && command.as_bytes()[0].is_ascii_lowercase()
        && command
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_')
}

/// `POST /api/command`. Answers the host's `{ok, value}` or `{ok, error}` as
/// it came, so the webview reads it like a local registry reply.
pub fn command(app: &AppHandle, id: &str, command: &str, payload: Value) -> Result<Value, PeerError> {
    if !valid_command(command) {
        return Err(PeerError::new("invalid", "Invalid command name"));
    }
    let body = serde_json::to_vec(&json!({ "command": command, "payload": payload }))
        .map_err(|e| PeerError::new("invalid", e.to_string()))?;
    if body.len() > MAX_JSON_REQUEST {
        return Err(PeerError::new("invalid", "The command payload is larger than 64 KiB"));
    }
    let response = call(
        app,
        id,
        "POST",
        "/api/command",
        Some(&body),
        COMMAND_READ_TIMEOUT,
        COMMAND_RETRY_WINDOW,
    )?;
    if response.status != 200 {
        return Err(http_error(&response));
    }
    serde_json::from_slice(&response.body)
        .map_err(|_| PeerError::new("protocol", "The remote Terax sent a reply this Terax does not understand"))
}

/// `[{kind: "bytes", data: <base64>}]`, the body of `/input`.
fn input_body(bytes: &[u8]) -> Vec<u8> {
    use base64::Engine as _;
    serde_json::to_vec(&json!([{
        "kind": "bytes",
        "data": base64::engine::general_purpose::STANDARD.encode(bytes),
    }]))
    .unwrap_or_default()
}

/// `POST /api/terminal/<session>/input`: bytes the replica encoded.
fn input(app: &AppHandle, id: &str, session: u64, bytes: &[u8]) -> Result<(), PeerError> {
    let body = input_body(bytes);
    if body.len() > MAX_JSON_REQUEST {
        return Err(PeerError::new("invalid", "The input is larger than 64 KiB"));
    }
    let path = format!("/api/terminal/{session}/input");
    let response = call(
        app,
        id,
        "POST",
        &path,
        Some(&body),
        INPUT_READ_TIMEOUT,
        INPUT_RETRY_WINDOW,
    )?;
    match response.status {
        200..=299 => Ok(()),
        410 => Err(PeerError::new("ended", "The remote terminal has ended")),
        _ => Err(http_error(&response)),
    }
}

/* -------------------------- terminal replicas --------------------------- */

/// What a replica's stream tells the webview besides the terminal itself.
fn status_event(kind: &str, code: Option<&str>, message: Option<&str>) -> Value {
    json!({ "kind": kind, "code": code, "message": message })
}

enum Poll {
    Records { body: Vec<u8>, offset: u64 },
    Unchanged,
    Ended,
    Revoked,
    Denied(String),
    Retry(String),
}

fn poll_stream(sub: &Subscription, port: u16, token: &str, session: u64, after: u64) -> Poll {
    let enc = if super::server::stream_test_flag("TERAX_REMOTE_TEST_STREAM_BASELINE") {
        ""
    } else {
        "&enc=deflate"
    };
    let path = format!("/api/terminal/{session}/stream?after={after}&wait={STREAM_WAIT_MS}{enc}");
    let stream = match peer_http::connect(port, STREAM_READ_TIMEOUT) {
        Ok(stream) => stream,
        Err(err) => return Poll::Retry(format!("The remote Terax did not answer ({err})")),
    };
    if let Ok(mut slot) = sub.stream.lock() {
        *slot = stream.try_clone().ok();
    }
    if sub.stop.load(Ordering::SeqCst) {
        return Poll::Retry(String::new());
    }
    let result = peer_http::exchange(
        stream,
        port,
        &HttpRequest {
            method: "GET",
            path: &path,
            token: Some(token),
            json: None,
            read_timeout: STREAM_READ_TIMEOUT,
            max_body: peer_http::MAX_STREAM_BODY,
            client: None,
        },
    );
    if let Ok(mut slot) = sub.stream.lock() {
        *slot = None;
    }
    let response = match result {
        Ok(response) => response,
        Err(err) => return Poll::Retry(format!("The remote Terax did not answer ({err})")),
    };
    match response.status {
        200 => match response
            .header("x-terax-offset")
            .and_then(|value| value.trim().parse::<u64>().ok())
        {
            Some(offset) => Poll::Records {
                body: response.body,
                offset,
            },
            None => Poll::Retry("The remote Terax sent a stream without an offset".to_string()),
        },
        204 => Poll::Unchanged,
        410 => Poll::Ended,
        401 => Poll::Revoked,
        400 | 403 | 404 => Poll::Denied(http_error(&response).message),
        _ => Poll::Retry(http_error(&response).message),
    }
}

/// Where the records of one answer go: the replica, or a test double.
trait ReplicaSink {
    fn snapshot(&self, cols: u16, rows: u16, vt: &[u8]) -> bool;
    fn output(&self, bytes: &[u8]) -> bool;
    fn resize(&self, cols: u16, rows: u16) -> bool;
}

#[derive(Debug, PartialEq, Eq)]
enum Applied {
    Continue,
    /// The host's session ended, with its exit status when known.
    Ended(Option<i32>),
    /// The replica is gone (its pane closed it).
    Closed,
}

/// Applies one answer's records in order, deflate records expanded.
fn apply_records(sink: &impl ReplicaSink, body: &[u8]) -> Result<Applied, String> {
    use crate::modules::pty::wire::{self, Record};
    let body = wire::inflate(body)?;
    for record in wire::decode(&body)? {
        let alive = match record {
            Record::Snapshot { header, vt } => sink.snapshot(header.cols, header.rows, vt),
            Record::Output(bytes) => sink.output(bytes),
            Record::Resize(size) => sink.resize(size.cols, size.rows),
            Record::Exit(exit) => return Ok(Applied::Ended(exit.code)),
        };
        if !alive {
            return Ok(Applied::Closed);
        }
    }
    Ok(Applied::Continue)
}

#[cfg(feature = "ghostty-engine")]
impl ReplicaSink for crate::modules::pty::replica::ReplicaFeed {
    fn snapshot(&self, cols: u16, rows: u16, vt: &[u8]) -> bool {
        crate::modules::pty::replica::ReplicaFeed::snapshot(self, cols, rows, vt)
    }
    fn output(&self, bytes: &[u8]) -> bool {
        crate::modules::pty::replica::ReplicaFeed::output(self, bytes)
    }
    fn resize(&self, cols: u16, rows: u16) -> bool {
        crate::modules::pty::replica::ReplicaFeed::resize(self, cols, rows)
    }
}

/// Follows the host session into the replica until it ends, the replica
/// closes or the peer goes away.
#[cfg(feature = "ghostty-engine")]
fn run_replica(
    app: AppHandle,
    id: String,
    session: u64,
    sub: Arc<Subscription>,
    feed: crate::modules::pty::replica::ReplicaFeed,
    status: Channel<Value>,
) {
    let mut after: u64 = 0;
    let mut failures: u32 = 0;
    let mut live = false;
    let stats = super::server::stream_test_flag("TERAX_REMOTE_TEST_STREAM_STATS");
    let epoch = Instant::now();
    loop {
        if sub.stop.load(Ordering::SeqCst) {
            break;
        }
        let asked = Instant::now();
        let endpoint = match endpoint(&app, &id) {
            Ok(endpoint) => endpoint,
            Err(err) => {
                let kind = if err.code == "revoked" { "revoked" } else { "offline" };
                let _ = status.send(status_event(kind, None, Some(&err.message)));
                break;
            }
        };
        let poll = match endpoint {
            Endpoint::Pending => Poll::Retry("The tunnel to the remote Terax is restarting".to_string()),
            Endpoint::Ready { port, token } => poll_stream(&sub, port, &token, session, after),
        };
        if sub.stop.load(Ordering::SeqCst) {
            break;
        }
        match poll {
            Poll::Records { body, offset } => {
                failures = 0;
                report_ok(&app, &id, None);
                if !live {
                    live = true;
                    let _ = status.send(status_event("live", None, None));
                }
                let applying = Instant::now();
                let applied = apply_records(&feed, &body);
                if stats {
                    log::info!(
                        "remote stream client: replica={} received_ms={} wire={} raw={} snapshot={} http_ms={} apply_us={}",
                        feed.id(),
                        applying.duration_since(epoch).as_millis(),
                        body.len(),
                        crate::modules::pty::wire::inflate(&body).map_or(0, |raw| raw.len()),
                        after == 0,
                        applying.duration_since(asked).as_millis(),
                        applying.elapsed().as_micros()
                    );
                }
                match applied {
                    Ok(Applied::Continue) => after = offset,
                    Ok(Applied::Ended(code)) => {
                        feed.exit(code.unwrap_or(-1));
                        let _ = status.send(status_event("ended", None, None));
                        break;
                    }
                    Ok(Applied::Closed) => break,
                    Err(message) => {
                        // Start again from a snapshot.
                        log::warn!("remote: a replica stream was unreadable: {message}");
                        after = 0;
                    }
                }
            }
            Poll::Unchanged => {
                failures = 0;
                report_ok(&app, &id, None);
                if !live {
                    live = true;
                    let _ = status.send(status_event("live", None, None));
                }
            }
            Poll::Ended => {
                feed.exit(-1);
                let _ = status.send(status_event("ended", None, None));
                break;
            }
            Poll::Revoked => {
                mark_revoked(&app, &id);
                let _ = status.send(status_event("revoked", None, Some(&revoked_error().message)));
                break;
            }
            Poll::Denied(message) => {
                let _ = status.send(status_event("denied", None, Some(&message)));
                break;
            }
            Poll::Retry(message) => {
                failures += 1;
                if !message.is_empty() {
                    report_failure(&app, &id, None);
                    if live || failures == 1 {
                        live = false;
                        let _ = status.send(status_event("retrying", None, Some(&message)));
                    }
                }
                let shift = failures.saturating_sub(1).min(4);
                sleep_unless(&sub.stop, Duration::from_millis((500_u64 << shift).min(8_000)));
            }
        }
    }
    sub.halt();
    let state = app.state::<PeerState>();
    lock(&state).subs.retain(|_, other| !Arc::ptr_eq(other, &sub));
}

/// Sends what the replica's encoder produced to the host, in order, one
/// request in flight. A refused request is reported and its bytes dropped.
fn run_input(app: AppHandle, id: String, session: u64, sub: Arc<Subscription>, status: Channel<Value>) {
    while let Some(bytes) = sub.input.take() {
        if let Err(err) = input(&app, &id, session, &bytes) {
            if sub.stop.load(Ordering::SeqCst) {
                break;
            }
            let _ = status.send(status_event("input", Some(&err.code), Some(&err.message)));
        }
    }
}

/// Opens a replica of an attached host session: a local engine session with
/// no process, fed from `/stream` and typing into `/input`. Answers its id,
/// which the webview uses with the `gterm_*` and `pty_*` commands; `status`
/// gets `{kind, code, message}`: `live`, `retrying`, `ended`, `denied`,
/// `revoked`, `offline`, and `input` for refused input.
#[cfg(feature = "ghostty-engine")]
#[allow(clippy::too_many_arguments)]
pub fn replica_open(
    app: &AppHandle,
    id: &str,
    session: u64,
    cols: u16,
    rows: u16,
    options: crate::modules::pty::engine::EngineOptions,
    channels: crate::modules::pty::replica::ReplicaChannels,
    status: Channel<Value>,
) -> Result<u32, PeerError> {
    use crate::modules::pty::PtyState;
    // Fails early for a peer that is unknown, revoked or not connected.
    endpoint(app, id)?;
    let sub = Arc::new(Subscription::new(id));
    let writer = {
        let sub = Arc::clone(&sub);
        Box::new(move |bytes: &[u8]| sub.input.push(bytes))
    };
    let close = {
        let sub = Arc::clone(&sub);
        Box::new(move || sub.halt())
    };
    let feed = crate::modules::pty::replica::open(
        &app.state::<PtyState>(),
        cols,
        rows,
        options,
        channels,
        writer,
        close,
    )
    .map_err(|message| PeerError::new("replica", message))?;
    let replica = feed.id();
    lock(&app.state::<PeerState>())
        .subs
        .insert(replica, Arc::clone(&sub));
    let spawned = {
        let (app, id, sub, status) = (app.clone(), id.to_string(), Arc::clone(&sub), status.clone());
        thread::Builder::new()
            .name("remote-peer-input".to_string())
            .spawn(move || run_input(app, id, session, sub, status))
    }
    .and_then(|_| {
        let (app, id, sub) = (app.clone(), id.to_string(), Arc::clone(&sub));
        thread::Builder::new()
            .name("remote-peer-stream".to_string())
            .spawn(move || run_replica(app, id, session, sub, feed, status))
    });
    if let Err(err) = spawned {
        sub.halt();
        lock(&app.state::<PeerState>()).subs.remove(&replica);
        app.state::<PtyState>().discard_replica(replica);
        return Err(PeerError::new(
            "internal",
            format!("Could not follow the remote terminal: {err}"),
        ));
    }
    Ok(replica)
}


/* ------------------------------- pairing -------------------------------- */

/// The machine's own name, which the host lists the new device under.
fn device_name() -> String {
    let mut buf = [0_u8; 256];
    // SAFETY: the pointer and length describe `buf`, which outlives the call.
    let status = unsafe { libc::gethostname(buf.as_mut_ptr().cast(), buf.len()) };
    if status != 0 {
        return "Terax".to_string();
    }
    let end = buf.iter().position(|byte| *byte == 0).unwrap_or(buf.len());
    let name = String::from_utf8_lossy(&buf[..end]);
    let name = name.trim_end_matches(".local").trim();
    devices::sanitize_name(name, "Terax")
}

fn ensure_client_key(app: &AppHandle, tailcat: &Path, paths: &Paths) -> Result<String, PeerError> {
    let state = app.state::<PeerState>();
    let known = {
        let mut inner = lock(&state);
        store(&mut inner, paths).client_key.clone()
    };
    if let Some(key) = known.filter(|_| paths.key.is_file()) {
        return Ok(key);
    }
    let key = sidecar::generate_client_key(tailcat, &paths.key)
        .map_err(|e| PeerError::new("tunnel", e))?;
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&paths.key, fs::Permissions::from_mode(0o600));
    }
    let mut inner = lock(&state);
    if !store(&mut inner, paths).peers.is_empty() {
        log::warn!("remote: created a new client key; earlier desktop peers must be paired again");
    }
    store(&mut inner, paths).client_key = Some(key.clone());
    persist(&mut inner, paths)?;
    Ok(key)
}

struct PairAnswer {
    device_id: String,
    token: String,
    address: String,
    desktop_name: String,
}

fn parse_pair_answer(body: &[u8]) -> Option<PairAnswer> {
    let value: Value = serde_json::from_slice(body).ok()?;
    let text = |key: &str| value.get(key).and_then(Value::as_str).unwrap_or_default();
    let answer = PairAnswer {
        device_id: text("deviceId").to_string(),
        token: text("token").to_string(),
        address: text("address").to_string(),
        desktop_name: devices::sanitize_name(text("desktopName"), ""),
    };
    (!answer.device_id.is_empty()
        && answer.device_id.len() <= 128
        && header_safe(&answer.token)
        && sidecar::valid_address(&answer.address))
    .then_some(answer)
}

/// Pairs with a host from its pairing text, stores it and connects to it.
pub fn pair(app: &AppHandle, text: &str, name: &str) -> Result<PeerView, PeerError> {
    let link = parse_pairing_link(text).map_err(|message| PeerError::new("invalid_link", message))?;
    let state = app.state::<PeerState>();
    let _pairing = state.pairing.lock().unwrap_or_else(|p| p.into_inner());
    let paths = resolve_paths(app)?;
    create_private_dir(&paths.dir)?;
    {
        let mut inner = lock(&state);
        if store(&mut inner, &paths).peers.len() >= MAX_PEERS {
            return Err(PeerError::new("limit", "Remove a remote Terax before pairing another"));
        }
    }
    let tailcat = sidecar::resolve_tailcat().ok_or_else(no_tailcat)?;
    sidecar::reap_forward_orphans_once(&paths.pids);
    let client_key = ensure_client_key(app, &tailcat, &paths)?;
    let port = free_port()?;
    let forward = sidecar::forward(&tailcat, &paths.key, &link.address, port, &paths.pids)
        .map_err(|e| PeerError::new("tunnel", e))?;
    let body = serde_json::to_vec(&json!({
        "code": link.code,
        "name": device_name(),
        "clientKey": client_key,
        "kind": "desktop",
        "appVersion": app.package_info().version.to_string(),
    }))
    .map_err(|e| PeerError::new("internal", e.to_string()))?;
    let client = client_id(app);
    let deadline = Instant::now() + PAIR_WINDOW;
    let response = loop {
        if !forward.alive() {
            let detail = forward.diagnostics();
            return Err(PeerError::new(
                "unreachable",
                if detail.is_empty() {
                    "The tailcat tunnel stopped before the remote Terax answered".to_string()
                } else {
                    format!("The tailcat tunnel stopped: {detail}")
                },
            ));
        }
        let request = HttpRequest {
            method: "POST",
            path: "/api/pair",
            token: None,
            json: Some(&body),
            read_timeout: PAIR_READ_TIMEOUT,
            max_body: peer_http::MAX_JSON_BODY,
            client: Some(&client),
        };
        match peer_http::send(port, &request) {
            Ok(response) => break response,
            Err(err) if Instant::now() < deadline && retryable(&err) => thread::sleep(Duration::from_secs(1)),
            Err(err) => {
                return Err(PeerError::new(
                    "unreachable",
                    format!("The remote Terax did not answer through the tunnel ({err})"),
                ))
            }
        }
    };
    drop(forward);
    if response.status != 200 {
        return Err(http_error(&response));
    }
    let answer = parse_pair_answer(&response.body).ok_or_else(|| {
        PeerError::new("protocol", "The remote Terax sent a pairing answer this Terax does not understand")
    })?;
    let desktop_name = if answer.desktop_name.is_empty() {
        link.desktop_name.clone()
    } else {
        answer.desktop_name.clone()
    };
    let fallback = if desktop_name.is_empty() {
        DEFAULT_PEER_NAME
    } else {
        desktop_name.as_str()
    };
    let label: String = devices::sanitize_name(name, fallback)
        .chars()
        .take(MAX_NAME_CHARS)
        .collect();
    let now = now_ms();
    let peer = StoredPeer {
        id: devices::random_hex(16).map_err(|e| PeerError::new("internal", e))?,
        name: label,
        desktop_name,
        device_id: answer.device_id,
        address: answer.address,
        token: answer.token,
        color: None,
        created_at_ms: now,
        last_seen_at_ms: now,
        revoked: false,
    };
    let id = peer.id.clone();
    {
        let mut inner = lock(&state);
        let peers = &mut store(&mut inner, &paths).peers;
        // Pairing the same host again replaces its old entry, whose token the
        // host just dropped.
        let replaced: Vec<String> = peers
            .iter()
            .filter(|old| !old.device_id.is_empty() && old.device_id == peer.device_id)
            .map(|old| old.id.clone())
            .collect();
        for old in &replaced {
            drop_connection(&mut inner, old);
        }
        let peers = &mut store(&mut inner, &paths).peers;
        peers.retain(|old| !replaced.contains(&old.id));
        peers.push(peer);
        persist(&mut inner, &paths)?;
    }
    changed(app);
    // The host keeps the pairing tunnel a little and then restarts its own
    // with this device allowed; the supervisor retries until it answers.
    connect(app, &id)
}

pub fn shutdown_peers(app: &AppHandle) {
    let Some(state) = app.try_state::<PeerState>() else {
        return;
    };
    let mut inner = lock(&state);
    for sub in inner.subs.values() {
        sub.halt();
    }
    inner.subs.clear();
    inner.conns.clear();
}

#[cfg(test)]
mod tests {
    use super::*;

    const ADDRESS: &str = "tcomFwWCCcjS5nKNqAod034nWoJZW0LZqDhhC8U_dKdnDRYQ8uNGFpGQEu";
    const CODE: &str = "0123456789abcdef0123456789abcdef";

    fn peer(id: &str) -> StoredPeer {
        StoredPeer {
            id: id.to_string(),
            name: "Studio".to_string(),
            desktop_name: "studio-mac".to_string(),
            device_id: "dev1".to_string(),
            address: ADDRESS.to_string(),
            token: "a".repeat(64),
            color: Some("#3b82f6".to_string()),
            created_at_ms: 1,
            last_seen_at_ms: 2,
            revoked: false,
        }
    }

    #[test]
    fn parses_the_pairing_text_the_host_copies() {
        let text = format!("  terax://pair?v=1&a={ADDRESS}&c={CODE}&n=Andr%C3%A9s%27%20Mac%20%26%20co%2F1\n");
        let link = parse_pairing_link(&text).expect("valid");
        assert_eq!(link.address, ADDRESS);
        assert_eq!(link.code, CODE);
        assert_eq!(link.desktop_name, "Andrés' Mac & co/1");
        let upper = format!("TERAX://PAIR/?v=1&a={ADDRESS}&c={CODE}");
        assert_eq!(parse_pairing_link(&upper).expect("valid").desktop_name, "");
    }

    #[test]
    fn refuses_pairing_texts_that_are_not_valid() {
        for text in [
            String::new(),
            "https://example.com".to_string(),
            format!("terax://other?v=1&a={ADDRESS}&c={CODE}"),
            format!("terax://pair?v=2&a={ADDRESS}&c={CODE}"),
            format!("terax://pair?a={ADDRESS}&c={CODE}"),
            format!("terax://pair?v=1&a=tcshort&c={CODE}"),
            format!("terax://pair?v=1&a={ADDRESS}&c=XYZ"),
            format!("terax://pair?v=1&a={ADDRESS}&c={}", CODE.to_uppercase()),
            format!("terax://pair?v=1&a={ADDRESS}&c={CODE}&n=%ZZ"),
        ] {
            assert!(parse_pairing_link(&text).is_err(), "{text}");
        }
    }

    #[test]
    fn the_first_value_of_a_repeated_field_wins() {
        let text = format!("terax://pair?v=1&a={ADDRESS}&c={CODE}&c=ffffffffffffffffffffffffffffffff");
        assert_eq!(parse_pairing_link(&text).expect("valid").code, CODE);
    }

    #[test]
    fn the_store_survives_a_round_trip_with_private_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("peers.json");
        let id = "0123456789abcdef0123456789abcdef";
        let mut bad = peer("not-hex");
        bad.address = "nope".to_string();
        let store = PeerStore {
            version: STORE_VERSION,
            client_key: Some(format!("nodekey:{}", "ab".repeat(32))),
            peers: vec![peer(id), bad],
        };
        save_store(&path, &store).expect("save");
        let mode = fs::metadata(&path).expect("meta").permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
        let loaded = load_store(&path);
        assert_eq!(loaded.peers.len(), 1);
        assert_eq!(loaded.peers[0].id, id);
        assert_eq!(loaded.peers[0].token, "a".repeat(64));
        assert_eq!(loaded.peers[0].color.as_deref(), Some("#3b82f6"));
        assert_eq!(loaded.client_key, store.client_key);
        save_store(&path, &loaded).expect("save again");
        assert!(!dir.path().read_dir().expect("dir").any(|e| {
            e.expect("entry").file_name().to_string_lossy().contains(".tmp.")
        }));
    }

    #[test]
    fn the_hello_carries_the_host_version_and_protocol() {
        let hello = json!({"ok": true, "version": "0.9.0-dev.33", "protocol": 1});
        assert_eq!(
            hello_version(&hello),
            (Some("0.9.0-dev.33".to_string()), Some(1))
        );
        assert_eq!(hello_version(&json!({"ok": true})), (None, None));
        assert_eq!(
            hello_version(&json!({"version": "<script>", "protocol": -1})),
            (None, None)
        );
    }

    #[test]
    fn an_unreadable_store_is_empty() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("peers.json");
        fs::write(&path, b"{not json").expect("write");
        assert!(load_store(&path).peers.is_empty());
        assert!(load_store(&dir.path().join("missing.json")).peers.is_empty());
    }

    #[test]
    fn reads_only_a_complete_pair_answer() {
        let good = format!(
            r#"{{"deviceId":"d1","token":"{}","address":"{ADDRESS}","desktopName":"Studio\u0007","protocol":1}}"#,
            "f".repeat(64)
        );
        let answer = parse_pair_answer(good.as_bytes()).expect("valid");
        assert_eq!(answer.desktop_name, "Studio");
        for bad in [
            format!(r#"{{"deviceId":"","token":"t","address":"{ADDRESS}"}}"#),
            format!(r#"{{"deviceId":"d","token":"two words","address":"{ADDRESS}"}}"#),
            r#"{"deviceId":"d","token":"t","address":"tcshort"}"#.to_string(),
            "[]".to_string(),
        ] {
            assert!(parse_pair_answer(bad.as_bytes()).is_none(), "{bad}");
        }
    }

    #[test]
    fn a_view_says_revoked_before_anything_else() {
        let mut stored = peer("0123456789abcdef0123456789abcdef");
        assert_eq!(view(&stored, None).status, PeerStatus::Offline);
        stored.revoked = true;
        assert_eq!(view(&stored, None).status, PeerStatus::Revoked);
    }

    #[test]
    fn the_restart_backoff_doubles_up_to_a_minute() {
        assert_eq!(backoff(1), Duration::from_secs(2));
        assert_eq!(backoff(2), Duration::from_secs(4));
        assert_eq!(backoff(6), Duration::from_secs(60));
        assert_eq!(backoff(40), Duration::from_secs(60));
    }

    #[test]
    fn command_names_are_plain_registry_ids() {
        assert!(valid_command("remote.terminal.attach"));
        assert!(valid_command("tab.setColor"));
        for bad in ["", "Remote.tabs", "tab close", "../x", &"a".repeat(65)] {
            assert!(!valid_command(bad), "{bad}");
        }
    }

    /// What the stream thread asked of the replica, in order.
    #[derive(Default)]
    struct Recorder {
        calls: std::cell::RefCell<Vec<String>>,
        closed_after: Option<usize>,
    }

    impl Recorder {
        fn note(&self, call: String) -> bool {
            let mut calls = self.calls.borrow_mut();
            calls.push(call);
            self.closed_after.is_none_or(|limit| calls.len() < limit)
        }
    }

    impl ReplicaSink for Recorder {
        fn snapshot(&self, cols: u16, rows: u16, vt: &[u8]) -> bool {
            self.note(format!("snapshot {cols}x{rows} {}", String::from_utf8_lossy(vt)))
        }
        fn output(&self, bytes: &[u8]) -> bool {
            self.note(format!("output {}", String::from_utf8_lossy(bytes)))
        }
        fn resize(&self, cols: u16, rows: u16) -> bool {
            self.note(format!("resize {cols}x{rows}"))
        }
    }

    #[test]
    fn stream_records_reach_the_replica_in_order() {
        use crate::modules::pty::wire;
        let header = wire::SnapshotHeader {
            cols: 80,
            rows: 24,
            offset: 1,
            alt: false,
        };
        let mut body = wire::encode_snapshot(&header, b"state");
        body.extend(wire::encode(wire::OUTPUT, b"ls"));
        body.extend(wire::encode_resize(100, 30));
        body.extend(wire::encode(wire::OUTPUT, b"\r\n"));
        let replica = Recorder::default();
        assert_eq!(apply_records(&replica, &body), Ok(Applied::Continue));
        assert_eq!(
            replica.calls.borrow().as_slice(),
            ["snapshot 80x24 state", "output ls", "resize 100x30", "output \r\n"]
        );

        let mut long = body.clone();
        long.extend(wire::encode(wire::OUTPUT, "x".repeat(4096).as_bytes()));
        let packed = wire::deflate(&long).expect("deflates");
        let (plain, deflated) = (Recorder::default(), Recorder::default());
        assert_eq!(apply_records(&plain, &long), Ok(Applied::Continue));
        assert_eq!(apply_records(&deflated, &packed), Ok(Applied::Continue));
        assert_eq!(*deflated.calls.borrow(), *plain.calls.borrow());

        let mut ended = wire::encode(wire::OUTPUT, b"bye");
        ended.extend(wire::encode_exit(Some(2)));
        ended.extend(wire::encode(wire::OUTPUT, b"never"));
        let replica = Recorder::default();
        assert_eq!(apply_records(&replica, &ended), Ok(Applied::Ended(Some(2))));
        assert_eq!(replica.calls.borrow().as_slice(), ["output bye"]);

        let replica = Recorder {
            closed_after: Some(1),
            ..Recorder::default()
        };
        assert_eq!(apply_records(&replica, &body), Ok(Applied::Closed));
        assert!(apply_records(&Recorder::default(), &body[..3]).is_err());
    }

    #[test]
    fn input_goes_as_one_base64_chunk() {
        let body: Value = serde_json::from_slice(&input_body(b"\x1b[A\r")).unwrap();
        assert_eq!(body, json!([{ "kind": "bytes", "data": "G1tBDQ==" }]));
        let largest = input_body(&vec![0xff; INPUT_CHUNK_BYTES]);
        assert!(largest.len() < MAX_JSON_REQUEST);
    }

    #[test]
    fn the_input_queue_keeps_order_chunks_and_bounds() {
        let queue = InputQueue::default();
        queue.push(b"one").unwrap();
        queue.push(b"two").unwrap();
        assert_eq!(queue.take().as_deref(), Some(&b"onetwo"[..]));
        queue.push(&vec![b'x'; INPUT_CHUNK_BYTES + 5]).unwrap();
        assert_eq!(queue.take().map(|chunk| chunk.len()), Some(INPUT_CHUNK_BYTES));
        assert_eq!(queue.take().map(|chunk| chunk.len()), Some(5));
        assert!(queue.push(&vec![0; MAX_PENDING_INPUT + 1]).is_err());
        queue.close();
        assert!(queue.push(b"late").is_err());
        assert_eq!(queue.take(), None);
    }

    #[test]
    fn colours_are_hex_triplets() {
        assert!(valid_color("#3B82f6"));
        for bad in ["", "3b82f6", "#3b82f", "#3b82fg", "#3b82f6ff"] {
            assert!(!valid_color(bad), "{bad}");
        }
    }
}
