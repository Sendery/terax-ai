//! State and lifecycle of the remote bridge: what is running, who is paired,
//! and the pairing in progress. The lock is never held across a tailcat spawn
//! or a wait on the webview.

use super::{devices, files, grants, server, sidecar, DeviceView, PairingView, RemoteStatus};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex, MutexGuard,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};

const EVENT_CHANGED: &str = "terax:remote-changed";
const PAIRING_TTL: Duration = Duration::from_secs(300);
const MAX_PAIR_ATTEMPTS: u8 = 5;
const LAST_SEEN_GRANULARITY_MS: u64 = 60_000;
/// Lets the pairing answer cross the pairing tunnel before that tunnel dies.
/// Measured from the answer being handed to the socket, not from it arriving,
/// so it is generous: on a relayed path the token is still in flight.
const PAIRING_FLUSH_DELAY: Duration = Duration::from_secs(15);
const AUTOSTART_RETRY_FIRST: Duration = Duration::from_secs(15);
const AUTOSTART_RETRY_MAX: Duration = Duration::from_secs(300);
const WATCHDOG_TICK: Duration = Duration::from_secs(5);
const WATCHDOG_TICKS: u32 = 6;
const DEFAULT_DESKTOP_NAME: &str = "Terax";

static PAIRING_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Default)]
pub struct RemoteState {
    inner: Mutex<Inner>,
    /// Serialises tunnel restarts so the last allow list always wins.
    restart: Mutex<()>,
    /// The generation of the device store last written to disk. Writes happen
    /// outside `inner`, so a slow disk stalls only the writer, never every
    /// request; this keeps an older snapshot from landing over a newer one.
    saved: Mutex<u64>,
}

#[derive(Default)]
struct Inner {
    config: Option<devices::Config>,
    running: Option<Running>,
    pairing: Option<Pairing>,
    starting: bool,
    /// Bumped by every stop, so a start that was in flight can tell it lost.
    epoch: u64,
    error: Option<String>,
    /// Sessions each device attached; cleared whenever the bridge stops.
    grants: grants::Grants,
    /// Bumped by every change to `config` that must reach the disk.
    config_gen: u64,
}

/// A copy of the device store to write once the lock is released.
struct ConfigSnapshot {
    generation: u64,
    config: devices::Config,
}

struct Running {
    stop: Arc<AtomicBool>,
    socket: PathBuf,
    tailcat: PathBuf,
    tunnel: Option<sidecar::Tunnel>,
}

struct Pairing {
    id: u64,
    code: String,
    payload: String,
    desktop_name: String,
    expires_at: Instant,
    expires_at_ms: u64,
    attempts: u8,
    _tunnel: sidecar::Tunnel,
}

struct Paths {
    dir: PathBuf,
    config: PathBuf,
    key: PathBuf,
    socket: PathBuf,
}

pub(super) struct Paired {
    pub device_id: String,
    pub token: String,
    pub address: String,
    pub desktop_name: String,
}

pub(super) enum PairError {
    Inactive,
    Expired,
    TooManyAttempts,
    InvalidCode,
    Rejected(String),
    Unavailable,
    Storage(String),
}

impl PairError {
    pub fn describe(&self) -> (u16, &'static str, String) {
        match self {
            Self::Inactive => (
                409,
                "pairing_inactive",
                "No pairing is in progress on the desktop".to_string(),
            ),
            Self::Expired => (410, "pairing_expired", "The pairing code expired".to_string()),
            Self::TooManyAttempts => (
                429,
                "pairing_locked",
                "Too many attempts; start a new pairing on the desktop".to_string(),
            ),
            Self::InvalidCode => (403, "invalid_code", "The pairing code is not valid".to_string()),
            Self::Rejected(message) => (400, "pairing_rejected", message.clone()),
            Self::Unavailable => (
                503,
                "remote_unavailable",
                "Remote access is restarting; try again".to_string(),
            ),
            Self::Storage(message) => (500, "storage_error", message.clone()),
        }
    }
}

fn resolve_paths(app: &AppHandle) -> Result<Paths, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("remote");
    let socket = crate::modules::profile::cache_root()
        .ok_or_else(|| "Unable to resolve cache directory".to_string())?
        .join("remote.sock");
    Ok(Paths {
        config: dir.join("remote.json"),
        key: dir.join("server.private.json"),
        dir,
        socket,
    })
}

fn lock(state: &RemoteState) -> MutexGuard<'_, Inner> {
    state
        .inner
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0)
}

fn create_private_dir(dir: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())
}

fn loaded<'a>(inner: &'a mut Inner, paths: &Paths) -> &'a mut devices::Config {
    inner
        .config
        .get_or_insert_with(|| devices::load(&paths.config))
}

/// Takes a snapshot of the device store after a change, under the lock.
fn snapshot(inner: &mut Inner, paths: &Paths) -> ConfigSnapshot {
    inner.config_gen += 1;
    ConfigSnapshot {
        generation: inner.config_gen,
        config: loaded(inner, paths).clone(),
    }
}

/// Writes a snapshot of the device store, never while `inner` is held: a
/// slow or stuck write (a full disk, a busy volume) then delays only this
/// caller, not every request of the bridge. A snapshot older than the one on
/// disk is dropped, since the newer one already holds its change.
fn persist(state: &RemoteState, paths: &Paths, snapshot: ConfigSnapshot) -> Result<(), String> {
    let mut saved = state.saved.lock().unwrap_or_else(|p| p.into_inner());
    if snapshot.generation <= *saved {
        return Ok(());
    }
    devices::save(&paths.config, &snapshot.config)?;
    *saved = snapshot.generation;
    Ok(())
}

/// The machine's own name, which is how a phone tells its desktops apart.
fn hostname() -> Option<String> {
    let mut buf = [0_u8; 256];
    // SAFETY: the pointer and length describe `buf`, which outlives the call.
    let status = unsafe { libc::gethostname(buf.as_mut_ptr().cast(), buf.len()) };
    if status != 0 {
        return None;
    }
    let end = buf.iter().position(|byte| *byte == 0).unwrap_or(buf.len());
    let name = String::from_utf8_lossy(&buf[..end]);
    let name = name.trim_end_matches(".local").trim();
    (!name.is_empty()).then(|| name.to_string())
}

fn pairing_expired(pairing: &Pairing) -> bool {
    Instant::now() >= pairing.expires_at
}

fn encode_component(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn pairing_payload(address: &str, code: &str, desktop_name: &str) -> String {
    format!(
        "terax://pair?v=1&a={address}&c={code}&n={}",
        encode_component(desktop_name)
    )
}

pub fn status(app: &AppHandle) -> RemoteStatus {
    let tailcat_path = sidecar::resolve_tailcat().map(|path| path.display().to_string());
    let paths = match resolve_paths(app) {
        Ok(paths) => paths,
        Err(error) => {
            return RemoteStatus {
                supported: true,
                tailcat_path,
                error: Some(error),
                ..Default::default()
            }
        }
    };
    let state = app.state::<RemoteState>();
    let mut guard = lock(&state);
    let inner = &mut *guard;
    if inner.pairing.as_ref().is_some_and(pairing_expired) {
        inner.pairing = None;
    }
    let config = inner
        .config
        .get_or_insert_with(|| devices::load(&paths.config));
    RemoteStatus {
        supported: true,
        enabled: config.enabled,
        running: inner
            .running
            .as_ref()
            .and_then(|running| running.tunnel.as_ref())
            .is_some_and(sidecar::Tunnel::alive),
        starting: inner.starting,
        tailcat_path,
        error: inner.error.clone(),
        pairing: inner.pairing.as_ref().map(|pairing| PairingView {
            payload: pairing.payload.clone(),
            expires_at_ms: pairing.expires_at_ms,
        }),
        devices: config
            .devices
            .iter()
            .map(|device| DeviceView {
                id: device.id.clone(),
                name: device.name.clone(),
                created_at_ms: device.created_at_ms,
                last_seen_at_ms: device.last_seen_at_ms,
                write: device.write,
                kind: device.kind,
                app_version: device.app_version.clone(),
            })
            .collect(),
    }
}

pub fn set_enabled(app: &AppHandle, enabled: bool) -> Result<(), String> {
    let paths = resolve_paths(app)?;
    if enabled {
        start(app, &paths)?;
    } else {
        stop(app);
    }
    let state = app.state::<RemoteState>();
    let snapshot = {
        let mut guard = lock(&state);
        if !enabled {
            guard.error = None;
        }
        loaded(&mut guard, &paths).enabled = enabled;
        snapshot(&mut guard, &paths)
    };
    create_private_dir(&paths.dir)?;
    persist(&state, &paths, snapshot)
}

fn start(app: &AppHandle, paths: &Paths) -> Result<(), String> {
    let state = app.state::<RemoteState>();
    let epoch = {
        let mut guard = lock(&state);
        if guard.running.is_some() {
            return Ok(());
        }
        if guard.starting {
            return Err("Remote access is already starting".to_string());
        }
        guard.starting = true;
        guard.error = None;
        guard.epoch
    };
    let result = bring_up(app, paths);
    let mut guard = lock(&state);
    guard.starting = false;
    if guard.epoch != epoch {
        drop(guard);
        if let Ok(running) = result {
            server::halt(&running.stop, &running.socket);
        }
        return Err("Remote access was turned off while it started".to_string());
    }
    match result {
        Ok(running) => {
            let stop = Arc::clone(&running.stop);
            guard.running = Some(running);
            drop(guard);
            spawn_watchdog(app.clone(), stop);
            Ok(())
        }
        Err(message) => {
            guard.error = Some(message.clone());
            Err(message)
        }
    }
}

fn bring_up(app: &AppHandle, paths: &Paths) -> Result<Running, String> {
    let tailcat = sidecar::resolve_tailcat().ok_or_else(|| {
        "This build carries no tailcat and none is installed. Install it (for example with `brew install tailcat`) and turn remote access on again.".to_string()
    })?;
    create_private_dir(&paths.dir)?;
    files::prune_all(&paths.dir);
    if let Ok(root) = files_root() {
        files::prune_files(&root);
    }
    sidecar::ensure_server_key(&tailcat, &paths.key)?;
    let allow = {
        let state = app.state::<RemoteState>();
        let mut guard = lock(&state);
        devices::allow_arg(&loaded(&mut guard, paths).devices)
    };
    sidecar::reap_orphans_once(&sidecar::pid_file(&paths.socket));
    let stop = Arc::new(AtomicBool::new(false));
    server::spawn(app.clone(), &paths.socket, Arc::clone(&stop))?;
    match sidecar::serve(&tailcat, Some(&paths.key), Some(&allow), &paths.socket) {
        Ok(tunnel) => Ok(Running {
            stop,
            socket: paths.socket.clone(),
            tailcat,
            tunnel: Some(tunnel),
        }),
        Err(err) => {
            server::halt(&stop, &paths.socket);
            Err(err)
        }
    }
}

fn stop(app: &AppHandle) {
    let state = app.state::<RemoteState>();
    let (running, pairing) = {
        let mut guard = lock(&state);
        guard.epoch = guard.epoch.wrapping_add(1);
        guard.grants.clear();
        (guard.running.take(), guard.pairing.take())
    };
    drop(pairing);
    if let Some(running) = running {
        server::halt(&running.stop, &running.socket);
    }
}

/// Swap the long-lived tunnel for one that carries the current allow list.
/// With `only_if_dead`, a tunnel that is still up is left alone.
fn restart_tunnel(app: &AppHandle, paths: &Paths, only_if_dead: bool) {
    let state = app.state::<RemoteState>();
    let _serial = state
        .restart
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let (old, tailcat, allow) = {
        let mut guard = lock(&state);
        let inner = &mut *guard;
        let allow = devices::allow_arg(
            &inner
                .config
                .get_or_insert_with(|| devices::load(&paths.config))
                .devices,
        );
        let Some(running) = inner.running.as_mut() else {
            return;
        };
        if only_if_dead && running.tunnel.as_ref().is_some_and(sidecar::Tunnel::alive) {
            return;
        }
        (running.tunnel.take(), running.tailcat.clone(), allow)
    };
    let previous = old.as_ref().map(|tunnel| tunnel.address.clone());
    drop(old);
    let result = sidecar::serve(&tailcat, Some(&paths.key), Some(&allow), &paths.socket);
    let mut guard = lock(&state);
    let inner = &mut *guard;
    match result {
        Ok(tunnel) => {
            if let Some(running) = inner.running.as_mut() {
                if previous.is_some_and(|address| address != tunnel.address) {
                    log::warn!("remote: the tunnel address changed; paired devices must pair again");
                }
                running.tunnel = Some(tunnel);
                inner.error = None;
            }
        }
        Err(err) => {
            log::warn!("remote: tunnel restart failed: {err}");
            inner.error = Some(err);
        }
    }
}

fn spawn_watchdog(app: AppHandle, stop: Arc<AtomicBool>) {
    let spawned = thread::Builder::new()
        .name("remote-watchdog".to_string())
        .spawn(move || loop {
            for _ in 0..WATCHDOG_TICKS {
                if stop.load(Ordering::SeqCst) {
                    return;
                }
                thread::sleep(WATCHDOG_TICK);
            }
            if stop.load(Ordering::SeqCst) {
                return;
            }
            let Ok(paths) = resolve_paths(&app) else {
                return;
            };
            restart_tunnel(&app, &paths, true);
        });
    if let Err(err) = spawned {
        log::warn!("remote: watchdog could not start: {err}");
    }
}

pub fn pair_start(app: &AppHandle, desktop_name: &str) -> Result<(), String> {
    let paths = resolve_paths(app)?;
    let state = app.state::<RemoteState>();
    let tailcat = {
        let mut guard = lock(&state);
        let inner = &mut *guard;
        if inner.pairing.as_ref().is_some_and(pairing_expired) {
            inner.pairing = None;
        }
        if inner.pairing.is_some() {
            return Ok(());
        }
        let Some(running) = inner.running.as_ref() else {
            return Err("Turn remote access on first".to_string());
        };
        let tailcat = running.tailcat.clone();
        let paired = inner
            .config
            .get_or_insert_with(|| devices::load(&paths.config))
            .devices
            .len();
        if paired >= devices::MAX_DEVICES {
            return Err(format!(
                "At most {} devices can be paired; remove one first",
                devices::MAX_DEVICES
            ));
        }
        tailcat
    };

    let code = devices::random_hex(16)?;
    let fallback = hostname().unwrap_or_else(|| DEFAULT_DESKTOP_NAME.to_string());
    let name = devices::sanitize_name(desktop_name, &fallback);
    let tunnel = sidecar::serve(&tailcat, None, None, &paths.socket)?;
    let payload = pairing_payload(&tunnel.address, &code, &name);
    let id = PAIRING_SEQ.fetch_add(1, Ordering::Relaxed);

    let mut guard = lock(&state);
    if guard.running.is_none() {
        return Err("Remote access was turned off".to_string());
    }
    guard.pairing = Some(Pairing {
        id,
        code,
        payload,
        desktop_name: name,
        expires_at: Instant::now() + PAIRING_TTL,
        expires_at_ms: now_ms() + PAIRING_TTL.as_millis() as u64,
        attempts: 0,
        _tunnel: tunnel,
    });
    drop(guard);
    expire_later(app.clone(), id);
    Ok(())
}

fn expire_later(app: AppHandle, id: u64) {
    let spawned = thread::Builder::new()
        .name("remote-pairing-ttl".to_string())
        .spawn(move || {
            thread::sleep(PAIRING_TTL);
            let expired = {
                let state = app.state::<RemoteState>();
                let mut guard = lock(&state);
                if guard.pairing.as_ref().is_some_and(|p| p.id == id) {
                    guard.pairing.take()
                } else {
                    None
                }
            };
            if expired.is_some() {
                drop(expired);
                let _ = app.emit(EVENT_CHANGED, ());
            }
        });
    if let Err(err) = spawned {
        log::warn!("remote: pairing timer could not start: {err}");
    }
}

pub fn pair_cancel(app: &AppHandle) {
    let state = app.state::<RemoteState>();
    let pairing = lock(&state).pairing.take();
    drop(pairing);
}

pub(super) fn complete_pairing(
    app: &AppHandle,
    code: &str,
    name: &str,
    client_key: &str,
    kind: devices::DeviceKind,
    app_version: Option<String>,
) -> Result<Paired, PairError> {
    let paths = resolve_paths(app).map_err(PairError::Storage)?;
    let state = app.state::<RemoteState>();
    let mut guard = lock(&state);
    let inner = &mut *guard;

    let Some(pairing) = inner.pairing.as_mut() else {
        return Err(PairError::Inactive);
    };
    if pairing_expired(pairing) {
        inner.pairing = None;
        return Err(PairError::Expired);
    }
    pairing.attempts += 1;
    if pairing.attempts > MAX_PAIR_ATTEMPTS {
        inner.pairing = None;
        return Err(PairError::TooManyAttempts);
    }
    if !devices::constant_time_eq(code.as_bytes(), pairing.code.as_bytes()) {
        return Err(PairError::InvalidCode);
    }
    let desktop_name = pairing.desktop_name.clone();
    let address = inner
        .running
        .as_ref()
        .and_then(|running| running.tunnel.as_ref())
        .map(|tunnel| tunnel.address.clone())
        .ok_or(PairError::Unavailable)?;

    let config = inner
        .config
        .get_or_insert_with(|| devices::load(&paths.config));
    let mut next = config.clone();
    next.desktop_name = desktop_name.clone();
    let (device, token) =
        devices::enroll(&mut next, name, client_key, kind, app_version, now_ms())
            .map_err(PairError::Rejected)?;
    for replaced in config
        .devices
        .iter()
        .filter(|old| !next.devices.iter().any(|kept| kept.id == old.id))
    {
        inner.grants.revoke_device(&replaced.id);
    }
    *config = next;
    let saved = snapshot(inner, &paths);
    let finished = inner.pairing.take();
    drop(guard);
    if let Err(err) = persist(&state, &paths, saved) {
        // The device stays enrolled in memory, but its token never reaches
        // the phone, so it cannot be used; pairing again replaces it.
        drop(finished);
        return Err(PairError::Storage(err));
    }
    finish_pairing(app.clone(), paths, finished);
    Ok(Paired {
        device_id: device.id,
        token,
        address,
        desktop_name,
    })
}

fn finish_pairing(app: AppHandle, paths: Paths, finished: Option<Pairing>) {
    let spawned = thread::Builder::new()
        .name("remote-pairing-done".to_string())
        .spawn(move || {
            thread::sleep(PAIRING_FLUSH_DELAY);
            drop(finished);
            restart_tunnel(&app, &paths, false);
            let _ = app.emit(EVENT_CHANGED, ());
        });
    if let Err(err) = spawned {
        log::warn!("remote: could not finish pairing: {err}");
    }
}

/// The device behind a token, while the bridge is on.
pub(super) fn authenticate(app: &AppHandle, token: &str) -> Option<devices::Device> {
    let paths = resolve_paths(app).ok()?;
    let state = app.state::<RemoteState>();
    let (device, seen) = {
        let mut guard = lock(&state);
        let inner = &mut *guard;
        inner.running.as_ref()?;
        let config = loaded(inner, &paths);
        let index = devices::find_by_token(&config.devices, token)?;
        let now = now_ms();
        let stale =
            now.saturating_sub(config.devices[index].last_seen_at_ms) > LAST_SEEN_GRANULARITY_MS;
        if stale {
            config.devices[index].last_seen_at_ms = now;
        }
        let device = config.devices[index].clone();
        (device, stale.then(|| snapshot(inner, &paths)))
    };
    // Last seen is a hint for Settings; losing one write is harmless.
    if let Some(seen) = seen {
        if let Err(err) = persist(&state, &paths, seen) {
            log::warn!("remote: could not record when a device was last seen: {err}");
        }
    }
    Some(device)
}

/// Keeps the version a device reported in its hello, so Settings can say
/// which side is out of date. Only a change touches the store.
pub(super) fn record_app_version(app: &AppHandle, device_id: &str, version: &str) {
    let Ok(paths) = resolve_paths(app) else {
        return;
    };
    let state = app.state::<RemoteState>();
    let changed = {
        let mut guard = lock(&state);
        let config = loaded(&mut guard, &paths);
        devices::record_version(config, device_id, version).then(|| snapshot(&mut guard, &paths))
    };
    if let Some(changed) = changed {
        if let Err(err) = persist(&state, &paths, changed) {
            log::warn!("remote: could not record a device's version: {err}");
        }
        let _ = app.emit(EVENT_CHANGED, ());
    }
}

/// The bridge's private directory, which holds uploads and rendered media.
pub(super) fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    resolve_paths(app).map(|paths| paths.dir)
}

/// Bytes of a file a phone uploaded, for the webview to attach or transcribe.
pub fn upload_read(app: &AppHandle, id: &str) -> Result<Vec<u8>, String> {
    files::read_upload(&data_dir(app)?, id)
}

/// Where files a phone hands to a terminal are kept: the profile's cache,
/// whose path has no spaces.
pub(super) fn files_root() -> Result<PathBuf, String> {
    crate::modules::profile::cache_root()
        .map(|dir| dir.join("remote"))
        .ok_or_else(|| "Unable to resolve cache directory".to_string())
}

/// Absolute path of an upload or a terminal file, for pasting into a pane.
pub fn upload_path(app: &AppHandle, id: &str) -> Result<String, String> {
    files::upload_path(&data_dir(app)?, &files_root()?, id)
        .map(|path| path.to_string_lossy().into_owned())
        .ok_or_else(|| "That upload does not exist or has expired".to_string())
}

/// Keeps audio the webview rendered for a phone, served at `/api/media/<id>`.
pub fn media_put(app: &AppHandle, bytes: &[u8]) -> Result<String, String> {
    let dir = data_dir(app)?;
    create_private_dir(&dir)?;
    files::store_media(&dir, bytes)
}

/// `device` attached `session` through the pane `leaf_id`.
pub(super) fn grant(app: &AppHandle, device: &str, session: u32, leaf_id: u64) {
    let state = app.state::<RemoteState>();
    let mut guard = lock(&state);
    if guard.running.is_some() {
        guard.grants.grant(device, session, leaf_id, Instant::now());
    }
}

pub(super) fn grant_check(app: &AppHandle, device: &str, session: u32) -> grants::Check {
    lock(&app.state::<RemoteState>())
        .grants
        .check(device, session, Instant::now())
}

pub(super) fn grant_confirm(app: &AppHandle, device: &str, session: u32) {
    lock(&app.state::<RemoteState>())
        .grants
        .confirm(device, session, Instant::now());
}

pub(super) fn grant_revoke(app: &AppHandle, device: &str, session: u32) {
    lock(&app.state::<RemoteState>())
        .grants
        .revoke(device, session);
}

pub(super) fn grants_end_session(app: &AppHandle, session: u32) {
    lock(&app.state::<RemoteState>()).grants.end_session(session);
}

pub(super) fn desktop_name(app: &AppHandle) -> String {
    let Ok(paths) = resolve_paths(app) else {
        return DEFAULT_DESKTOP_NAME.to_string();
    };
    let state = app.state::<RemoteState>();
    let mut guard = lock(&state);
    let name = loaded(&mut guard, &paths).desktop_name.clone();
    if name.is_empty() {
        DEFAULT_DESKTOP_NAME.to_string()
    } else {
        name
    }
}

fn update_devices(
    app: &AppHandle,
    paths: &Paths,
    change: impl FnOnce(&mut devices::Config) -> Result<(), String>,
) -> Result<(), String> {
    let state = app.state::<RemoteState>();
    let saved = {
        let mut guard = lock(&state);
        let config = loaded(&mut guard, paths);
        let mut next = config.clone();
        change(&mut next)?;
        *config = next;
        snapshot(&mut guard, paths)
    };
    persist(&state, paths, saved)
}

pub fn revoke(app: &AppHandle, id: &str) -> Result<(), String> {
    let paths = resolve_paths(app)?;
    update_devices(app, &paths, |config| {
        let before = config.devices.len();
        config.devices.retain(|device| device.id != id);
        if config.devices.len() == before {
            return Err("That device is not paired".to_string());
        }
        Ok(())
    })?;
    lock(&app.state::<RemoteState>()).grants.revoke_device(id);
    restart_tunnel(app, &paths, false);
    Ok(())
}

pub fn set_write(app: &AppHandle, id: &str, write: bool) -> Result<(), String> {
    let paths = resolve_paths(app)?;
    update_devices(app, &paths, |config| {
        let device = config
            .devices
            .iter_mut()
            .find(|device| device.id == id)
            .ok_or_else(|| "That device is not paired".to_string())?;
        device.write = write;
        Ok(())
    })
}

/// Bring the bridge back for a user who left it on. A profile that never
/// enabled it has no store, and then this does nothing at all.
pub fn autostart(app: &AppHandle) {
    #[cfg(debug_assertions)]
    test_peer_from_file(app);
    let Ok(paths) = resolve_paths(app) else {
        return;
    };
    if !paths.config.is_file() {
        return;
    }
    let enabled = {
        let state = app.state::<RemoteState>();
        let mut guard = lock(&state);
        loaded(&mut guard, &paths).enabled
    };
    if !enabled {
        return;
    }
    let app = app.clone();
    let spawned = thread::Builder::new()
        .name("remote-autostart".to_string())
        .spawn(move || {
            // The network or tailcat may not be ready at login; keep trying
            // while the user still wants it on.
            let mut wait = AUTOSTART_RETRY_FIRST;
            loop {
                match start(&app, &paths) {
                    Ok(()) => break,
                    Err(err) => log::warn!("remote: could not start: {err}"),
                }
                let _ = app.emit(EVENT_CHANGED, ());
                thread::sleep(wait);
                wait = (wait * 2).min(AUTOSTART_RETRY_MAX);
                let state = app.state::<RemoteState>();
                let mut guard = lock(&state);
                let wanted = loaded(&mut guard, &paths).enabled;
                if !wanted || guard.running.is_some() || guard.starting {
                    break;
                }
            }
            // Test hook for driving pairing on a machine nobody can click on.
            #[cfg(debug_assertions)]
            if std::env::var_os("TERAX_REMOTE_TEST_PAIR").is_some() {
                if let Err(err) = pair_start(&app, "") {
                    log::warn!("remote: test pairing could not start: {err}");
                }
                let payload = {
                    let state = app.state::<RemoteState>();
                    let guard = lock(&state);
                    guard.pairing.as_ref().map(|p| p.payload.clone())
                };
                // TERAX_REMOTE_TEST_PAIR_FILE=<absolute path> leaves the
                // pairing text there for another instance to pair with (see
                // `test_peer_from_file`).
                if let (Some(path), Some(payload)) =
                    (std::env::var_os("TERAX_REMOTE_TEST_PAIR_FILE"), payload.as_ref())
                {
                    if let Err(err) = test_write_private(Path::new(&path), payload) {
                        log::warn!("remote: test pairing text not written: {err}");
                    }
                }
                // TERAX_REMOTE_TEST_SELF_PEER=1 pairs this instance with itself
                // as a desktop peer and opens it, so the peer path runs end to
                // end with nobody at the screen.
                if std::env::var_os("TERAX_REMOTE_TEST_SELF_PEER").is_some() {
                    if let Some(payload) = payload {
                        match super::peers::pair(&app, &payload, "Self test") {
                            Ok(peer) => test_open_peer(&app, peer.id),
                            Err(err) => {
                                log::warn!("remote: self peer failed: {}", err.message)
                            }
                        }
                    }
                }
            }
            let _ = app.emit(EVENT_CHANGED, ());
        });
    if let Err(err) = spawned {
        log::warn!("remote: autostart thread could not start: {err}");
    }
}

/// Opens a test peer once the webview can show it, then, with
/// `TERAX_REMOTE_TEST_SELECT_DELAY=<seconds>`, after leaving time to fill a host
/// pane, and with `TERAX_REMOTE_TEST_TYPE=<text>` types that line into the
/// shown remote pane through its replica's encoder and input path.
#[cfg(debug_assertions)]
fn test_open_peer(app: &AppHandle, peer: String) {
    if let Some(delay) = std::env::var("TERAX_REMOTE_TEST_SELECT_DELAY")
        .ok()
        .and_then(|value| value.parse::<u64>().ok())
    {
        thread::sleep(Duration::from_secs(delay.min(600)));
    }
    let _ = app.emit("terax:remote-peer-test-select", peer);
    if let Ok(text) = std::env::var("TERAX_REMOTE_TEST_TYPE") {
        thread::sleep(Duration::from_secs(10));
        let _ = app.emit("terax:remote-peer-test-type", text);
    }
}

#[cfg(debug_assertions)]
fn test_write_private(path: &Path, text: &str) -> std::io::Result<()> {
    use std::io::Write;
    #[cfg(unix)]
    use std::os::unix::fs::OpenOptionsExt;
    let tmp = path.with_extension("tmp");
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    options.mode(0o600);
    options.open(&tmp)?.write_all(text.as_bytes())?;
    fs::rename(&tmp, path)
}

/// Debug builds only: `TERAX_REMOTE_TEST_PEER_FILE=<absolute path>` waits for
/// another instance to leave its pairing text there
/// (`TERAX_REMOTE_TEST_PAIR_FILE`), pairs with it as a desktop peer and opens
/// it, so two instances on one machine can drive each other with nobody at the
/// screen. The file is removed once read, so a stale one from an earlier run
/// is never paired with twice.
#[cfg(debug_assertions)]
fn test_peer_from_file(app: &AppHandle) {
    const WAIT: Duration = Duration::from_secs(600);
    let Some(path) = std::env::var_os("TERAX_REMOTE_TEST_PEER_FILE") else {
        return;
    };
    let path = PathBuf::from(path);
    let app = app.clone();
    let spawned = thread::Builder::new()
        .name("remote-test-peer".to_string())
        .spawn(move || {
            let deadline = Instant::now() + WAIT;
            let payload = loop {
                match fs::read_to_string(&path) {
                    Ok(text) if !text.trim().is_empty() => break text.trim().to_string(),
                    _ if Instant::now() >= deadline => {
                        log::warn!("remote: no test pairing text appeared at {}", path.display());
                        return;
                    }
                    _ => thread::sleep(Duration::from_secs(2)),
                }
            };
            let _ = fs::remove_file(&path);
            match super::peers::pair(&app, &payload, "Test host") {
                Ok(peer) => test_open_peer(&app, peer.id),
                Err(err) => log::warn!("remote: test peer failed: {}", err.message),
            }
        });
    if let Err(err) = spawned {
        log::warn!("remote: test peer thread could not start: {err}");
    }
}

/// Stops this profile's tailcat children from their pid registries alone,
/// without any lock of the bridge or the peers: the last resort of a process
/// that must exit although its exit path did not finish.
pub fn stop_tunnels_now() {
    let Some(root) = crate::modules::profile::cache_root() else {
        return;
    };
    sidecar::stop_registered_now(&sidecar::pid_file(&root.join("remote.sock")));
    sidecar::stop_registered_now(&root.join(super::peers::FORWARD_PIDS_FILE));
}

pub fn shutdown(app: &AppHandle) {
    if app.try_state::<RemoteState>().is_some() {
        stop(app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_paths(name: &str) -> Paths {
        let dir = std::env::temp_dir().join(format!("terax-remote-host-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Paths {
            config: dir.join("remote.json"),
            key: dir.join("server.private.json"),
            socket: dir.join("remote.sock"),
            dir,
        }
    }

    #[test]
    fn an_older_device_store_snapshot_never_lands_over_a_newer_one() {
        let paths = test_paths("persist");
        let state = RemoteState::default();
        let (older, newer) = {
            let mut guard = lock(&state);
            loaded(&mut guard, &paths).desktop_name = "older".into();
            let older = snapshot(&mut guard, &paths);
            loaded(&mut guard, &paths).desktop_name = "newer".into();
            (older, snapshot(&mut guard, &paths))
        };
        // The newer writer got there first; the older one is dropped.
        persist(&state, &paths, newer).unwrap();
        persist(&state, &paths, older).unwrap();
        assert_eq!(devices::load(&paths.config).desktop_name, "newer");
        let _ = fs::remove_dir_all(&paths.dir);
    }

    #[test]
    fn the_device_store_is_written_without_holding_the_bridge_lock() {
        let paths = test_paths("unlocked");
        let state = RemoteState::default();
        let pending = {
            let mut guard = lock(&state);
            loaded(&mut guard, &paths).enabled = true;
            snapshot(&mut guard, &paths)
        };
        // A writer stuck on the disk holds only the save gate: requests that
        // need the bridge state still get it.
        let gate = state.saved.lock().unwrap();
        assert!(state.inner.try_lock().is_ok());
        drop(gate);
        persist(&state, &paths, pending).unwrap();
        assert!(devices::load(&paths.config).enabled);
        let _ = fs::remove_dir_all(&paths.dir);
    }

    #[test]
    fn the_pairing_payload_survives_an_awkward_desktop_name() {
        let payload = pairing_payload("tcADDRESS", "00ff", "Andrés' Mac & co/1");
        assert_eq!(
            payload,
            "terax://pair?v=1&a=tcADDRESS&c=00ff&n=Andr%C3%A9s%27%20Mac%20%26%20co%2F1"
        );
    }

    #[test]
    fn unreserved_characters_are_left_alone() {
        assert_eq!(encode_component("Mac-mini_2.local~"), "Mac-mini_2.local~");
    }

    #[test]
    fn every_pairing_failure_names_a_distinct_code() {
        let errors = [
            PairError::Inactive,
            PairError::Expired,
            PairError::TooManyAttempts,
            PairError::InvalidCode,
            PairError::Rejected("x".to_string()),
            PairError::Unavailable,
            PairError::Storage("x".to_string()),
        ];
        let mut codes: Vec<&str> = errors.iter().map(|e| e.describe().1).collect();
        let total = codes.len();
        codes.sort_unstable();
        codes.dedup();
        assert_eq!(codes.len(), total);
        assert!(errors.iter().all(|e| (400..600).contains(&e.describe().0)));
    }
}
