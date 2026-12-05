mod agent_detect;
mod terminal_signals;
#[path = "engine/colors.rs"]
pub mod colors;
mod da_filter;
#[cfg(any(test, feature = "ghostty-engine"))]
pub mod engine;
pub mod gterm;
pub mod peer;
#[cfg(feature = "ghostty-engine")]
pub mod replica;
mod session;
#[cfg(feature = "ghostty-engine")]
mod retained;
pub mod wire;
pub(crate) mod shell_init;

use std::collections::HashMap;
use std::io::Write;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, RwLock};
use std::thread;

use portable_pty::PtySize;
use tauri::ipc::{Channel, Response};

use crate::modules::workspace::{user_spawn_cwd_or_home, WorkspaceEnv, WorkspaceRegistry};
use session::Session;

pub struct PtyState {
    sessions: RwLock<HashMap<u32, Arc<Session>>>,
    #[cfg(feature = "ghostty-engine")]
    cores: RwLock<HashMap<u32, Arc<retained::CoreSlot>>>,
    // Starts at 1 so freshly-handed-out ids are never 0, which the frontend
    // sometimes treats as "unset". Increments monotonically; never reused.
    next_id: AtomicU32,
    // Engine sessions with no PTY. They share the id space so every `pty_*`
    // and `gterm_*` id names exactly one thing.
    #[cfg(feature = "ghostty-engine")]
    bench: std::sync::Mutex<HashMap<u32, gterm::BenchSession>>,
    // Engine sessions that replicate a desktop peer's terminal (`replica.rs`).
    // Their core is in `cores` like any other.
    #[cfg(feature = "ghostty-engine")]
    replicas: std::sync::Mutex<HashMap<u32, Arc<replica::ReplicaLink>>>,
}

impl Default for PtyState {
    fn default() -> Self {
        Self {
            sessions: RwLock::new(HashMap::new()),
            #[cfg(feature = "ghostty-engine")]
            cores: RwLock::new(HashMap::new()),
            next_id: AtomicU32::new(1),
            #[cfg(feature = "ghostty-engine")]
            bench: std::sync::Mutex::new(HashMap::new()),
            #[cfg(feature = "ghostty-engine")]
            replicas: std::sync::Mutex::new(HashMap::new()),
        }
    }
}

impl PtyState {
    pub(super) fn take(&self, id: u32) -> Option<Arc<Session>> {
        self.sessions.write().unwrap().remove(&id)
    }

    #[cfg(feature = "ghostty-engine")]
    fn core(&self, id: u32) -> Option<Arc<retained::CoreSlot>> {
        self.cores.read().unwrap().get(&id).cloned()
    }

    #[cfg(feature = "ghostty-engine")]
    fn reserve_core(&self, id: u32) -> Arc<retained::CoreSlot> {
        let slot = retained::CoreSlot::new();
        self.cores.write().unwrap().insert(id, slot.clone());
        slot
    }

    #[cfg(feature = "ghostty-engine")]
    fn close_core(&self, id: u32) -> Option<retained::CoreOwner> {
        let slot = self.cores.write().unwrap().remove(&id);
        slot.and_then(|slot| slot.close())
    }

    #[cfg(feature = "ghostty-engine")]
    pub(crate) fn is_replica(&self, id: u32) -> bool {
        self.replica(id).is_some()
    }

    #[cfg(feature = "ghostty-engine")]
    fn replica(&self, id: u32) -> Option<Arc<replica::ReplicaLink>> {
        self.replicas
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get(&id)
            .cloned()
    }

    /// Forgets a replica and stops what follows its peer.
    #[cfg(feature = "ghostty-engine")]
    fn close_replica(&self, id: u32) -> bool {
        let link = self
            .replicas
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(&id);
        link.map(|link| link.close()).is_some()
    }

    /// Closes a replica nobody will close through `pty_close`.
    #[cfg(feature = "ghostty-engine")]
    pub(crate) fn discard_replica(&self, id: u32) {
        drop(self.close_core(id));
        self.close_replica(id);
    }

    fn allocate_id(&self) -> u32 {
        self.next_id.fetch_add(1, Ordering::Relaxed)
    }

    // The shell can exit before this insert (instant failure, `exit` in an rc
    // file); the waiter's reap then ran with the id absent. Re-check and reap
    // so the pseudoconsole isn't stranded.
    fn register(&self, id: u32, session: Arc<Session>) {
        self.sessions.write().unwrap().insert(id, session);
        let exited = self
            .sessions
            .read()
            .unwrap()
            .get(&id)
            .map(|s| s.exited.load(Ordering::Acquire))
            .unwrap_or(false);
        if exited {
            if let Some(s) = self.take(id) {
                thread::Builder::new()
                    .name(format!("terax-pty-drop-{id}"))
                    .spawn(move || session::drop_session(s))
                    .expect("spawn pty drop thread");
            }
        }
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn pty_open(
    app: tauri::AppHandle,
    state: tauri::State<'_, PtyState>,
    registry: tauri::State<'_, WorkspaceRegistry>,
    cols: u16,
    rows: u16,
    cwd: Option<String>,
    workspace: Option<WorkspaceEnv>,
    blocks: Option<bool>,
    on_data: Channel<Response>,
    on_exit: Channel<i32>,
) -> Result<u32, String> {
    let workspace = WorkspaceEnv::from_option(workspace);
    let blocks = blocks.unwrap_or(false);
    let cwd = user_spawn_cwd_or_home(&registry, cwd.as_deref(), &workspace);
    let id = state.allocate_id();
    let sink = session::OutputSink::Raw(on_data);
    let session = tauri::async_runtime::spawn_blocking(move || {
        session::spawn(id, app, cols, rows, cwd, workspace, blocks, sink, on_exit).map(|(s, _)| s)
    })
    .await
    .map_err(|e| {
        log::error!("pty_open join failed: {e}");
        e.to_string()
    })?
    .map_err(|e| {
        log::error!("pty_open failed: {e}");
        e
    })?;
    state.register(id, session);
    log::info!("pty opened id={id} cols={cols} rows={rows}");
    Ok(id)
}

// Input is the latency-critical path: raw body + id header skips JSON
// serialization of every keystroke on both sides of the IPC boundary.
#[tauri::command]
pub fn pty_write(
    state: tauri::State<PtyState>,
    request: tauri::ipc::Request,
) -> Result<(), String> {
    let id: u32 = request
        .headers()
        .get("x-pty-id")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse().ok())
        .ok_or_else(|| "pty_write: missing x-pty-id header".to_string())?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("pty_write: expected raw body".to_string());
    };
    let session = state.sessions.read().unwrap().get(&id).cloned();
    #[cfg(feature = "ghostty-engine")]
    if session.is_none() {
        // A replica's input goes to the host it follows.
        if let Some(link) = state.replica(id) {
            return link.write(bytes);
        }
    }
    let session = session.ok_or_else(|| {
        log::warn!("pty_write: unknown id={id}");
        "no session".to_string()
    })?;
    // Bind to a local so the MutexGuard temporary drops before `session` —
    // see rustc note on tail-expression temporary drop order.
    let result = session
        .writer
        .lock()
        .unwrap()
        .write_all(bytes)
        .map_err(|e| {
            // EPIPE is expected if the child already exited.
            log::debug!("pty_write id={id} failed: {e}");
            e.to_string()
        });
    result
}

#[tauri::command]
pub fn pty_resize(
    state: tauri::State<PtyState>,
    id: u32,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let session = state
        .sessions
        .read()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| {
            log::warn!("pty_resize: unknown id={id}");
            "no session".to_string()
        })?;
    // The PTY and the engine must never disagree on the size, so an engine
    // session refuses one the engine would.
    #[cfg(feature = "ghostty-engine")]
    if session.engine.is_some() {
        engine::validate_size(cols, rows)?;
    }
    let result = session
        .master
        .lock()
        .unwrap()
        .resize(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| {
            log::warn!("pty_resize id={id} failed: {e}");
            e.to_string()
        });
    #[cfg(feature = "ghostty-engine")]
    if let (Ok(()), Some(engine)) = (&result, &session.engine) {
        engine.resize(cols, rows);
    }
    result
}

#[tauri::command]
pub async fn pty_close(state: tauri::State<'_, PtyState>, id: u32) -> Result<(), String> {
    #[cfg(feature = "ghostty-engine")]
    let owner = state.close_core(id);
    let session = state.sessions.write().unwrap().remove(&id);
    if let Some(s) = session {
        if let Err(e) = s.killer.lock().unwrap().kill() {
            // Non-fatal: the child may already have exited on its own (e.g. the
            // user ran `exit`). Log so this isn't invisible during debugging.
            log::debug!("pty_close: kill id={id} returned {e}");
        }
        log::info!("pty closed id={id}");
        // Detached: on Windows `ClosePseudoConsole` can block until conhost
        // drains, which would freeze this Tauri worker thread and stall IPC.
        thread::Builder::new()
            .name(format!("terax-pty-drop-{id}"))
            .spawn(move || {
                let t0 = std::time::Instant::now();
                session::drop_session(s);
                log::info!(
                    "pty session id={id} dropped in {}ms",
                    t0.elapsed().as_millis()
                );
            })
            .expect("spawn pty drop thread");
    } else if !gterm::close_bench(&state, id) && !close_replica(&state, id) {
        log::debug!("pty_close: unknown id={id}");
    }
    #[cfg(feature = "ghostty-engine")]
    if let Some(owner) = owner {
        tauri::async_runtime::spawn_blocking(move || {
            if let Err(error) = owner.join() {
                log::debug!("terminal core id={id} retired after {error:?}");
            }
        }).await.map_err(|error| format!("terminal core retirement failed: {error}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn pty_has_foreground_process(state: tauri::State<PtyState>, id: u32) -> Result<bool, String> {
    let sessions = state.sessions.read().unwrap();
    let session = sessions.get(&id).ok_or_else(|| {
        log::warn!("pty_has_foreground_process: unknown session id={id}");
        "no session".to_string()
    })?;
    let shell_pid = session.shell_pid;
    if shell_pid == 0 {
        return Ok(false);
    }
    Ok(shell_has_children(shell_pid))
}

// Foreground-only check for the renderer hibernation path: true while a job
// owns the tty (tcgetpgrp != shell pgid). Stricter and cheaper than
// pty_has_foreground_process, which counts background children too.
#[tauri::command]
pub fn pty_has_foreground_job(state: tauri::State<PtyState>, id: u32) -> Result<bool, String> {
    let sessions = state.sessions.read().unwrap();
    let session = sessions.get(&id).ok_or_else(|| {
        log::warn!("pty_has_foreground_job: unknown session id={id}");
        "no session".to_string()
    })?;
    let shell_pid = session.shell_pid;
    if shell_pid == 0 {
        return Ok(false);
    }
    #[cfg(unix)]
    {
        let leader = session.master.lock().unwrap().process_group_leader();
        Ok(matches!(leader, Some(pid) if pid > 0 && pid as u32 != shell_pid))
    }
    #[cfg(windows)]
    {
        Ok(shell_has_children(shell_pid))
    }
}

// pgrep -P exits 0 when shell_pid has at least one child, 1 when none.
#[cfg(unix)]
fn shell_has_children(shell_pid: u32) -> bool {
    std::process::Command::new("pgrep")
        .args(["-P", &shell_pid.to_string()])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[cfg(windows)]
fn shell_has_children(shell_pid: u32) -> bool {
    use std::mem::{size_of, zeroed};
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32First, Process32Next, PROCESSENTRY32,
        TH32CS_SNAPPROCESS,
    };
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return false;
        }
        let mut entry: PROCESSENTRY32 = zeroed();
        entry.dwSize = size_of::<PROCESSENTRY32>() as u32;
        let mut found = false;
        if Process32First(snapshot, &mut entry) != 0 {
            loop {
                if entry.th32ParentProcessID == shell_pid {
                    found = true;
                    break;
                }
                if Process32Next(snapshot, &mut entry) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snapshot);
        found
    }
}

// A fresh webview load orphans the previous frontend's sessions in this still
// running process; reap them on boot before any new tab spawns.
#[tauri::command]
pub fn pty_close_all(state: tauri::State<PtyState>) -> Result<usize, String> {
    #[cfg(feature = "ghostty-engine")]
    let mut cores = state.cores.write().unwrap();
    #[cfg(feature = "ghostty-engine")]
    let native_ids: std::collections::HashSet<u32> = cores.keys().copied().collect();
    #[cfg(feature = "ghostty-engine")]
    let owners: Vec<_> = cores.drain().filter_map(|(_, slot)| slot.close()).collect();
    let drained: Vec<(u32, Arc<Session>)> = {
        let mut sessions = state.sessions.write().unwrap();
        sessions.drain().collect()
    };
    #[cfg(feature = "ghostty-engine")]
    drop(cores);
    let count = drained.len();
    #[cfg(feature = "ghostty-engine")]
    let count = count + native_ids.iter().filter(|id| !drained.iter().any(|(live, _)| live == *id)).count();
    for (id, s) in drained {
        if let Err(e) = s.killer.lock().unwrap().kill() {
            log::debug!("pty_close_all: kill id={id} returned {e}");
        }
        thread::Builder::new()
            .name(format!("terax-pty-drop-{id}"))
            .spawn(move || session::drop_session(s))
            .expect("spawn pty drop thread");
    }
    #[cfg(feature = "ghostty-engine")]
    for owner in owners {
        thread::Builder::new().name("terax-core-drop".into()).spawn(move || {
            if let Err(error) = owner.join() {
                log::debug!("terminal core retired after {error:?}");
            }
        }).expect("spawn terminal core drop thread");
    }
    #[cfg(feature = "ghostty-engine")]
    {
        let ids: Vec<u32> = state
            .replicas
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .keys()
            .copied()
            .collect();
        for id in ids {
            state.close_replica(id);
        }
    }
    let count = count + gterm::close_all_bench(&state);
    if count > 0 {
        log::info!("pty_close_all: reaped {count} orphaned session(s)");
    }
    Ok(count)
}

fn close_replica(state: &PtyState, id: u32) -> bool {
    #[cfg(feature = "ghostty-engine")]
    {
        state.close_replica(id)
    }
    #[cfg(not(feature = "ghostty-engine"))]
    {
        let _ = (state, id);
        false
    }
}

#[tauri::command]
pub fn pty_shell_name() -> String {
    shell_init::detect_shell_name()
}
