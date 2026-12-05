//! A replica of a desktop peer's terminal (`docs/remote-peers.md`): an engine
//! session with no process. It lives in `PtyState` under its own id like any
//! engine session, so the webview drives it with the ordinary `gterm_*` and
//! `pty_*` commands; the differences are here and in those commands:
//!
//! - its output comes from the peer's stream (`ReplicaFeed`), not a PTY;
//! - `pty_write` hands the bytes its encoder produced to `ReplicaLink::write`,
//!   which forwards them to the host;
//! - `gterm_resize` only updates its cell metrics: its grid follows the
//!   host's, never the pane's.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, PoisonError};

use tauri::ipc::{Channel, Response};

use super::engine::{self, EngineInput, EngineOptions};
use super::retained::CoreSlot;
use super::PtyState;

/// Takes the bytes the replica's encoder produced (keys, paste, focus,
/// mouse) for the host.
pub type ReplicaWriter = Box<dyn Fn(&[u8]) -> Result<(), String> + Send + Sync>;

pub struct ReplicaLink {
    write: ReplicaWriter,
    /// Stops whatever follows the peer for this replica.
    close: Box<dyn Fn() + Send + Sync>,
}

impl ReplicaLink {
    pub fn write(&self, bytes: &[u8]) -> Result<(), String> {
        (self.write)(bytes)
    }

    pub fn close(&self) {
        (self.close)();
    }
}

/// What the peer's stream thread drives the replica with.
pub struct ReplicaFeed {
    id: u32,
    input: EngineInput,
    slot: Arc<CoreSlot>,
    exit: Arc<ExitOnce>,
}

struct ExitOnce {
    sent: AtomicBool,
    channel: Channel<i32>,
}

impl ExitOnce {
    fn send(&self, code: i32) {
        if !self.sent.swap(true, Ordering::AcqRel) {
            let _ = self.channel.send(code);
        }
    }
}

impl ReplicaFeed {
    pub fn id(&self) -> u32 {
        self.id
    }

    /// Starts over from the host's state: an empty terminal of its size, then
    /// the snapshot's VT bytes. False once the replica is closed.
    pub fn snapshot(&self, cols: u16, rows: u16, vt: &[u8]) -> bool {
        self.input.replica_reset(cols, rows) && self.input.feed(vt.to_vec())
    }

    pub fn output(&self, bytes: &[u8]) -> bool {
        self.input.feed(bytes.to_vec())
    }

    pub fn resize(&self, cols: u16, rows: u16) -> bool {
        self.input.replica_resize(cols, rows)
    }

    /// The host's session ended. The replica keeps its screen and history,
    /// readable and selectable, until its pane closes it.
    pub fn exit(&self, code: i32) {
        if let Ok(receipt) = self.input.finish() {
            let _ = receipt.recv();
        }
        self.slot.finish_process(true);
        self.exit.send(code);
    }
}

pub struct ReplicaChannels {
    pub on_frame: Channel<Response>,
    pub on_exit: Channel<i32>,
    pub on_failure: Channel<String>,
    pub on_state: Channel<engine::state::EngineState>,
}

/// Opens a replica at `cols` x `rows` (the host's grid as attach reported
/// it; the first snapshot sets it again) and registers it in `state`.
pub fn open(
    state: &PtyState,
    cols: u16,
    rows: u16,
    options: EngineOptions,
    channels: ReplicaChannels,
    write: ReplicaWriter,
    close: Box<dyn Fn() + Send + Sync>,
) -> Result<ReplicaFeed, String> {
    engine::validate_size(cols, rows)?;
    if let Some(rows) = options.scrollback_rows {
        engine::validate_scrollback_rows(rows)?;
    }
    let ReplicaChannels {
        on_frame,
        on_exit,
        on_failure,
        on_state,
    } = channels;
    let id = state.allocate_id();
    let slot = state.reserve_core(id);
    let started = engine::start_replica(
        cols,
        rows,
        options,
        Box::new(move |frame| on_frame.send(Response::new(frame)).is_ok()),
    );
    let engine = match started {
        Ok(engine) => engine,
        Err(error) => {
            drop(state.close_core(id));
            return Err(error);
        }
    };
    engine.handle.on_state(move |value| on_state.send(value).is_ok());
    let exit = Arc::new(ExitOnce {
        sent: AtomicBool::new(false),
        channel: on_exit,
    });
    let failure_exit = exit.clone();
    let failure_slot = Arc::downgrade(&slot);
    engine.handle.on_failure(move |failure| {
        log::warn!("replica id={id}: terminal engine failed: {failure:?}");
        if let Some(slot) = failure_slot.upgrade() {
            if slot.record_failure().notify {
                let _ = on_failure.send(format!("terminal engine failed: {failure:?}"));
            }
        }
        failure_exit.send(engine::ENGINE_FAILED_EXIT);
    });
    let core = match slot.install(engine) {
        Ok(core) => core,
        Err(error) => {
            drop(state.close_core(id));
            return Err(error);
        }
    };
    state
        .replicas
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .insert(id, Arc::new(ReplicaLink { write, close }));
    log::info!("replica opened id={id} cols={cols} rows={rows}");
    Ok(ReplicaFeed {
        id,
        input: core.input,
        slot,
        exit,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[test]
    fn a_replica_link_forwards_writes_and_closes_once_removed() {
        let state = PtyState::default();
        let written = Arc::new(Mutex::new(Vec::new()));
        let closed = Arc::new(AtomicBool::new(false));
        let link = {
            let written = written.clone();
            let closed = closed.clone();
            ReplicaLink {
                write: Box::new(move |bytes| {
                    written.lock().unwrap().extend_from_slice(bytes);
                    Ok(())
                }),
                close: Box::new(move || closed.store(true, Ordering::SeqCst)),
            }
        };
        state.replicas.lock().unwrap().insert(9, Arc::new(link));
        assert!(state.is_replica(9));
        assert!(!state.is_replica(10));
        state.replica(9).unwrap().write(b"\x1b[A").unwrap();
        assert_eq!(written.lock().unwrap().as_slice(), b"\x1b[A");
        assert!(state.close_replica(9));
        assert!(closed.load(Ordering::SeqCst));
        assert!(!state.is_replica(9));
        assert!(!state.close_replica(9));
    }
}
