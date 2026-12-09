//! Durable storage for what a relaunch restores: the spaces with their tabs and
//! panes (`spaces`) and the agent sessions to resume (`agents`).
//!
//! The webview sends each document whenever it changes; Rust writes it
//! atomically, reads it back, and keeps rotating generations (see `disk`). The
//! files on disk are therefore always the last state the webview sent, which
//! is what survives a crash or a kill. Every way out of the app that can wait
//! asks the main webview for one last save first and waits for it, bounded by
//! `FLUSH_TIMEOUT`: an exit requested through Tauri (window close, `app.exit`,
//! a SIGTERM through `exit_signals`), and on macOS Cmd-Q, the Dock's Quit, and
//! logout or shutdown, which reach `applicationShouldTerminate:`. An update
//! asks for the same save, through `session_vault_save_all`, before installing.
//! See `docs/session-restore.md`.

pub mod core;
pub mod disk;
#[cfg(target_os = "macos")]
mod mac;

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, Runtime};

use self::core::Kind;
use self::disk::{KindState, LoadReport, Vault, WriteReport};

/// How long a quit waits for the webview's last save. Under the four seconds
/// `exit_signals` grants the exit path before it forces one.
pub const FLUSH_TIMEOUT: Duration = Duration::from_millis(2500);
/// An update waits longer: nothing forces it, and losing state to it is worse.
const SAVE_ALL_TIMEOUT: Duration = Duration::from_secs(6);
pub const FLUSH_EVENT: &str = "terax://session-flush";

const REASONS: &[&str] = &["change", "quit", "update", "manual", "restore", "close"];

#[derive(Default)]
pub struct SessionVaultState {
    kinds: Arc<Mutex<HashMap<Kind, KindState>>>,
    gate: Arc<ExitGate>,
}

#[derive(Default)]
struct ExitGate {
    flush: Mutex<FlushState>,
    acked: Condvar,
    /// Set once the last save is done (or timed out): the next exit request
    /// goes through.
    released: AtomicBool,
    /// A quit is waiting for its last save.
    leaving: AtomicBool,
    /// macOS answered `applicationShouldTerminate:` with "later" and is
    /// waiting for a reply.
    terminate_pending: AtomicBool,
}

#[derive(Default)]
struct FlushState {
    next_id: u64,
    ack: Option<(u64, FlushAck)>,
    last: Option<FlushRecord>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlushAck {
    pub ok: bool,
    #[serde(default)]
    pub detail: Value,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlushRecord {
    pub reason: String,
    pub at: u64,
    /// False when the webview did not answer in time; the files then hold the
    /// last state it sent before.
    pub acked: bool,
    pub ok: bool,
    pub detail: Value,
    pub duration_ms: u64,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn vault<R: Runtime>(app: &AppHandle<R>) -> Result<Vault, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(Vault::new(dir, app.package_info().version.to_string()))
}

fn ensure_main<R: Runtime>(window: &tauri::WebviewWindow<R>) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("session storage is only reachable from the main window".into())
    }
}

#[tauri::command]
pub async fn session_vault_load(
    app: AppHandle,
    window: tauri::WebviewWindow,
    kind: String,
    skip: Option<Vec<String>>,
) -> Result<LoadReport, String> {
    ensure_main(&window)?;
    let kind = Kind::parse(&kind)?;
    let vault = vault(&app)?;
    let kinds = app.state::<SessionVaultState>().kinds.clone();
    let skip = skip.unwrap_or_default();
    if skip.len() > 64 {
        return Err("too many files to skip".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut kinds = kinds.lock().map_err(|_| "session state is poisoned".to_string())?;
        Ok(vault.load(kinds.entry(kind).or_default(), kind, &skip, now_ms()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn session_vault_write(
    app: AppHandle,
    window: tauri::WebviewWindow,
    kind: String,
    payload: Value,
    reason: Option<String>,
) -> Result<WriteReport, String> {
    ensure_main(&window)?;
    let kind = Kind::parse(&kind)?;
    let reason = reason
        .filter(|reason| REASONS.contains(&reason.as_str()))
        .unwrap_or_else(|| "change".into());
    let vault = vault(&app)?;
    let kinds = app.state::<SessionVaultState>().kinds.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut kinds = kinds.lock().map_err(|_| "session state is poisoned".to_string())?;
        let result = vault.write(kinds.entry(kind).or_default(), kind, &payload, &reason, now_ms());
        if let Err(err) = &result {
            log::warn!("session vault: {err}");
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn session_vault_status(app: AppHandle) -> Result<Value, String> {
    let vault = vault(&app)?;
    let state = app.state::<SessionVaultState>();
    let kinds = state.kinds.clone();
    let last_flush = state.gate.flush.lock().ok().and_then(|flush| flush.last.clone());
    tauri::async_runtime::spawn_blocking(move || {
        let kinds = kinds.lock().map_err(|_| "session state is poisoned".to_string())?;
        let mut documents = serde_json::Map::new();
        for kind in Kind::ALL {
            let state = kinds.get(&kind).cloned().unwrap_or_default();
            let primary = vault.primary(kind);
            documents.insert(
                kind.name().into(),
                serde_json::json!({
                    "path": primary.display().to_string(),
                    "exists": primary.exists(),
                    "bytes": std::fs::metadata(&primary).map(|meta| meta.len()).unwrap_or(0),
                    "lastSeq": state.last_seq,
                    "lastWrite": state.last_write,
                    "lastError": state.last_error,
                    "lastLoad": state.last_load,
                    "mirroredSeq": state.mirrored_seq,
                    "generations": vault.generations(kind),
                }),
            );
        }
        Ok(serde_json::json!({
            "dir": vault.dir().display().to_string(),
            "documents": documents,
            "lastFlush": last_flush,
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn session_vault_flush_ack(
    app: AppHandle,
    window: tauri::WebviewWindow,
    id: u64,
    ack: FlushAck,
) -> Result<(), String> {
    ensure_main(&window)?;
    let gate = app.state::<SessionVaultState>().gate.clone();
    let mut flush = gate.flush.lock().map_err(|_| "session state is poisoned".to_string())?;
    flush.ack = Some((id, ack));
    gate.acked.notify_all();
    Ok(())
}

/// Asks the main webview to save everything now and waits for its answer.
/// Called by the updater (which runs in the Settings window) before it
/// installs, and by agents through `session.save`.
#[tauri::command]
pub async fn session_vault_save_all(app: AppHandle, reason: Option<String>) -> Result<FlushRecord, String> {
    let reason = reason
        .filter(|reason| REASONS.contains(&reason.as_str()))
        .unwrap_or_else(|| "manual".into());
    tauri::async_runtime::spawn_blocking(move || request_flush(&app, &reason, SAVE_ALL_TIMEOUT))
        .await
        .map_err(|e| e.to_string())
}

/// Quits the way Cmd-Q does, or relaunches the way an update does, saving
/// first either way. Backs the `app.quit` command.
#[tauri::command]
pub fn session_vault_quit(app: AppHandle, window: tauri::WebviewWindow, relaunch: bool) -> Result<(), String> {
    ensure_main(&window)?;
    if relaunch {
        let gate = app.state::<SessionVaultState>().gate.clone();
        if gate.leaving.swap(true, Ordering::SeqCst) {
            return Ok(());
        }
        std::thread::spawn(move || {
            request_flush(&app, "update", FLUSH_TIMEOUT);
            gate.released.store(true, Ordering::SeqCst);
            app.restart();
        });
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        mac::terminate(&app);
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        begin_leaving(&app, 0);
        Ok(())
    }
}

/// Emits the flush request and waits for the matching ack. Never call it on the
/// main thread: the webview needs that thread to answer.
fn request_flush(app: &AppHandle, reason: &str, timeout: Duration) -> FlushRecord {
    let started = Instant::now();
    let gate = app.state::<SessionVaultState>().gate.clone();
    let id = match gate.flush.lock() {
        Ok(mut flush) => {
            flush.next_id += 1;
            flush.next_id
        }
        Err(_) => 0,
    };
    let sent = match app.get_webview_window("main") {
        Some(main) => main.emit(FLUSH_EVENT, serde_json::json!({ "id": id, "reason": reason })).is_ok(),
        None => false,
    };
    let mut record = FlushRecord {
        reason: reason.to_string(),
        at: now_ms(),
        acked: false,
        ok: false,
        detail: Value::Null,
        duration_ms: 0,
    };
    if sent {
        if let Ok(flush) = gate.flush.lock() {
            let waited = gate.acked.wait_timeout_while(flush, timeout, |flush| {
                !flush.ack.as_ref().is_some_and(|(acked, _)| *acked == id)
            });
            if let Ok((mut flush, _)) = waited {
                if let Some((acked, ack)) = flush.ack.take() {
                    if acked == id {
                        record.acked = true;
                        record.ok = ack.ok;
                        record.detail = ack.detail;
                    }
                }
            }
        }
    } else {
        record.detail = Value::String("the main window is not open".into());
    }
    record.duration_ms = started.elapsed().as_millis() as u64;
    if record.acked && record.ok {
        log::info!("session saved for {reason} in {} ms", record.duration_ms);
    } else {
        log::warn!(
            "session save for {reason} did not complete (acked {}, ok {}); the files keep the last state the window sent",
            record.acked,
            record.ok
        );
    }
    if let Ok(mut flush) = gate.flush.lock() {
        flush.last = Some(record.clone());
    }
    record
}

/// Saves, then exits with `code`, on a thread of its own.
pub(crate) fn begin_leaving(app: &AppHandle, code: i32) {
    let gate = app.state::<SessionVaultState>().gate.clone();
    if gate.leaving.swap(true, Ordering::SeqCst) {
        return;
    }
    let leaving = app.clone();
    let spawned = std::thread::Builder::new().name("session-quit".into()).spawn(move || {
        request_flush(&leaving, "quit", FLUSH_TIMEOUT);
        finish_leaving(&leaving, code);
    });
    if spawned.is_err() {
        finish_leaving(app, code);
    }
}

fn finish_leaving(app: &AppHandle, code: i32) {
    let gate = app.state::<SessionVaultState>().gate.clone();
    gate.released.store(true, Ordering::SeqCst);
    #[cfg(target_os = "macos")]
    if gate.terminate_pending.swap(false, Ordering::SeqCst) {
        mac::reply_terminate(app);
        return;
    }
    app.exit(code);
}

/// Hooks the app's exit path. Call from the `run` callback before anything
/// else reacts to the event.
pub fn on_run_event(app: &AppHandle, event: &tauri::RunEvent) {
    match event {
        tauri::RunEvent::ExitRequested { code, api, .. } => {
            // A restart cannot be held back; every caller saves before it.
            if *code == Some(tauri::RESTART_EXIT_CODE) {
                return;
            }
            let Some(state) = app.try_state::<SessionVaultState>() else { return };
            if state.gate.released.load(Ordering::SeqCst) || app.get_webview_window("main").is_none() {
                return;
            }
            api.prevent_exit();
            begin_leaving(app, code.unwrap_or(0));
        }
        tauri::RunEvent::Exit => {
            // Older builds read the legacy spaces store; bring it up to date.
            let Some(state) = app.try_state::<SessionVaultState>() else { return };
            let Ok(vault) = vault(app) else { return };
            if let Ok(mut kinds) = state.kinds.lock() {
                if let Some(spaces) = kinds.get_mut(&Kind::Spaces) {
                    if let Err(err) = vault.write_legacy_mirror(spaces) {
                        log::warn!("session vault: the legacy spaces mirror was not written: {err}");
                    }
                }
            }
        }
        _ => {}
    }
}

/// Installs the macOS terminate hook. Call once from `setup`.
pub fn install(_app: &AppHandle) {
    #[cfg(target_os = "macos")]
    mac::install(_app);
}
