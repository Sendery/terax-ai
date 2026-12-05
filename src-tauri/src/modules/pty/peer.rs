//! What a desktop peer may do with an engine session: follow its terminal
//! stream (`engine/stream.rs`) and write the bytes its replica encoded, as a
//! local pane writes what its engine encoded. The remote bridge has already
//! checked the device and its grant; this side checks the session.
//! See `docs/remote-peers.md`.

use std::io::Write;
use std::time::Duration;

use base64::Engine as _;
use serde::Deserialize;

use super::PtyState;

/// Longest a stream poll may wait.
pub const MAX_WAIT: Duration = Duration::from_secs(25);
/// Decoded input bytes one request may carry.
pub const MAX_INPUT_BYTES: usize = 48 * 1024;
/// Chunks one input request may carry.
pub const MAX_INPUT_CHUNKS: usize = 256;

#[derive(Debug, PartialEq, Eq)]
pub enum StreamPoll {
    /// Encoded records (`super::wire`); `offset` is the next `after`.
    Records { body: Vec<u8>, offset: u64 },
    Unchanged,
    /// The session ended or never was an engine session.
    Gone,
}

/// `RemoteTerminalInput` in `src/modules/remote/lib/protocol.ts`: bytes the
/// peer's replica encoded for the program's current modes.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum RemoteInput {
    Bytes { data: String },
}

#[derive(Debug, PartialEq, Eq)]
pub enum InputError {
    Invalid(String),
    Gone,
    Failed(String),
}

/// The bytes of a JSON array of `{kind: "bytes", data: <base64>}`, in order.
pub fn parse_input(body: &[u8]) -> Result<Vec<u8>, InputError> {
    let chunks: Vec<RemoteInput> = serde_json::from_slice(body)
        .map_err(|_| InputError::Invalid("Expected an array of input chunks".into()))?;
    if chunks.is_empty() || chunks.len() > MAX_INPUT_CHUNKS {
        return Err(InputError::Invalid(format!(
            "Send between 1 and {MAX_INPUT_CHUNKS} input chunks"
        )));
    }
    let mut bytes = Vec::new();
    for RemoteInput::Bytes { data } in chunks {
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(data.as_bytes())
            .map_err(|_| InputError::Invalid("Input data must be base64".into()))?;
        bytes.extend_from_slice(&decoded);
        if bytes.len() > MAX_INPUT_BYTES {
            return Err(InputError::Invalid("The input is too large".into()));
        }
    }
    if bytes.is_empty() {
        return Err(InputError::Invalid("The input is empty".into()));
    }
    Ok(bytes)
}

/// Whether `id` names a live engine session whose process has not ended.
pub fn session_open(state: &PtyState, id: u32) -> bool {
    #[cfg(feature = "ghostty-engine")]
    {
        state
            .sessions
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .contains_key(&id)
            && state
                .core(id)
                .and_then(|slot| slot.handle().ok())
                .is_some_and(|handle| !handle.stream_ended())
    }
    #[cfg(not(feature = "ghostty-engine"))]
    {
        let _ = (state, id);
        false
    }
}

/// Stream records after `after` (0: none yet), waiting up to `wait` (capped
/// at `MAX_WAIT`) unless `cancel` says stop.
pub fn poll_stream(
    state: &PtyState,
    id: u32,
    after: u64,
    wait: Duration,
    coalesce: bool,
    cancel: impl Fn() -> bool,
) -> StreamPoll {
    #[cfg(feature = "ghostty-engine")]
    {
        use super::engine::stream::StreamPoll as Engine;
        // A replica follows another Terax; it is never shared onwards.
        if state.is_replica(id) {
            return StreamPoll::Gone;
        }
        let Some(handle) = state.core(id).and_then(|slot| slot.handle().ok()) else {
            return StreamPoll::Gone;
        };
        match handle.stream_poll(after, wait.min(MAX_WAIT), coalesce, cancel) {
            Engine::Records { body, offset } => StreamPoll::Records { body, offset },
            Engine::Unchanged => StreamPoll::Unchanged,
            Engine::Ended => StreamPoll::Gone,
        }
    }
    #[cfg(not(feature = "ghostty-engine"))]
    {
        let _ = (state, id, after, wait, coalesce, cancel);
        StreamPoll::Gone
    }
}

/// Writes `bytes` to the session's PTY, as `pty_write` does for a local pane.
pub fn write_input(state: &PtyState, id: u32, bytes: &[u8]) -> Result<(), InputError> {
    let session = state
        .sessions
        .read()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .get(&id)
        .cloned()
        .ok_or(InputError::Gone)?;
    let written = session
        .writer
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .write_all(bytes);
    written.map_err(|error| InputError::Failed(error.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chunk(data: &[u8]) -> String {
        format!(
            r#"{{"kind":"bytes","data":"{}"}}"#,
            base64::engine::general_purpose::STANDARD.encode(data)
        )
    }

    #[test]
    fn input_is_the_concatenated_bytes_in_order() {
        let body = format!("[{},{}]", chunk(b"ls -la\r"), chunk(b"\x1b[A"));
        assert_eq!(parse_input(body.as_bytes()).unwrap(), b"ls -la\r\x1b[A");
    }

    #[test]
    fn input_refuses_what_a_peer_may_not_send() {
        let too_big = format!("[{}]", chunk(&vec![b'x'; MAX_INPUT_BYTES + 1]));
        let too_many = format!("[{}]", vec![chunk(b"x"); MAX_INPUT_CHUNKS + 1].join(","));
        for body in [
            r#"{"kind":"bytes","data":"eA=="}"#.to_string(),
            "[]".to_string(),
            format!("[{}]", chunk(b"")),
            r#"[{"kind":"bytes","data":"not base64!"}]"#.to_string(),
            r#"[{"kind":"key","event":{"code":"KeyA"}}]"#.to_string(),
            r#"[{"kind":"paste","text":"x"}]"#.to_string(),
            r#"[{"kind":"scroll","delta":1}]"#.to_string(),
            r#"[{"kind":"bytes","data":"eA==","extra":1}]"#.to_string(),
            "not json".to_string(),
            too_big,
            too_many,
        ] {
            assert!(
                matches!(parse_input(body.as_bytes()), Err(InputError::Invalid(_))),
                "{body}"
            );
        }
    }

    #[test]
    fn an_unknown_session_is_gone() {
        let state = PtyState::default();
        assert!(!session_open(&state, 42));
        assert_eq!(
            poll_stream(&state, 42, 0, Duration::from_secs(5), true, || false),
            StreamPoll::Gone
        );
        assert_eq!(write_input(&state, 42, b"x"), Err(InputError::Gone));
    }
}
