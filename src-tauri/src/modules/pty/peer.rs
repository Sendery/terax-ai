//! What a remote viewer may do with an engine session: read its frames from
//! the mirror and send it the input a local pane sends. The remote bridge has
//! already checked the device and its grant; this side checks the session.
//! See `docs/remote-peers.md`.

use std::time::Duration;

use serde::Deserialize;

use super::PtyState;

/// Longest a frame poll may wait.
pub const MAX_WAIT: Duration = Duration::from_secs(25);
/// Events one input request may carry.
pub const MAX_INPUT_EVENTS: usize = 256;
/// Bound on one scroll event, in rows.
pub const MAX_SCROLL_ROWS: i32 = 10_000;

#[derive(Debug, PartialEq, Eq)]
pub enum FramePoll {
    /// Frames in order, each in the engine's own frame format.
    Frames { seq: u32, frames: Vec<Vec<u8>> },
    Unchanged,
    /// The session ended or never was an engine session.
    Gone,
}

#[cfg(feature = "ghostty-engine")]
type KeyEvent = super::engine::input::KeyEvent;
#[cfg(not(feature = "ghostty-engine"))]
type KeyEvent = serde_json::Value;

/// `RemoteTerminalInput` in `src/modules/remote/lib/protocol.ts`: the shapes a
/// local pane sends, minus the mouse, which is not forwarded yet.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum RemoteInput {
    Key { event: KeyEvent },
    Paste { text: String },
    Scroll { delta: i32 },
    Focus { focused: bool },
}

#[derive(Debug, PartialEq, Eq)]
pub enum InputError {
    Invalid(String),
    Gone,
    Failed(String),
}

pub fn parse_input(body: &[u8]) -> Result<Vec<RemoteInput>, InputError> {
    let events: Vec<RemoteInput> = serde_json::from_slice(body)
        .map_err(|_| InputError::Invalid("Expected an array of input events".into()))?;
    if events.is_empty() || events.len() > MAX_INPUT_EVENTS {
        return Err(InputError::Invalid(format!(
            "Send between 1 and {MAX_INPUT_EVENTS} input events"
        )));
    }
    for event in &events {
        if let RemoteInput::Scroll { delta } = event {
            if delta.unsigned_abs() > MAX_SCROLL_ROWS.unsigned_abs() {
                return Err(InputError::Invalid("scroll delta is too large".into()));
            }
        }
    }
    Ok(events)
}

/// Whether `id` names a live engine session whose process has not ended.
pub fn session_open(state: &PtyState, id: u32) -> bool {
    #[cfg(feature = "ghostty-engine")]
    {
        state
            .core(id)
            .and_then(|slot| slot.handle().ok())
            .is_some_and(|handle| !handle.mirror_ended())
    }
    #[cfg(not(feature = "ghostty-engine"))]
    {
        let _ = (state, id);
        false
    }
}

/// Frames after the wire seq `after` for the subscriber `key`, waiting up to
/// `wait` (capped at `MAX_WAIT`) unless `cancel` says stop.
pub fn poll_frames(
    state: &PtyState,
    id: u32,
    key: &str,
    after: Option<u32>,
    wait: Duration,
    cancel: impl Fn() -> bool,
) -> FramePoll {
    #[cfg(feature = "ghostty-engine")]
    {
        use super::engine::mirror::Poll;
        let Some(handle) = state.core(id).and_then(|slot| slot.handle().ok()) else {
            return FramePoll::Gone;
        };
        match handle.mirror_poll(key, after, wait.min(MAX_WAIT), cancel) {
            Poll::Frames { seq, frames } => FramePoll::Frames { seq, frames },
            Poll::Unchanged => FramePoll::Unchanged,
            Poll::Ended => FramePoll::Gone,
        }
    }
    #[cfg(not(feature = "ghostty-engine"))]
    {
        let _ = (state, id, key, after, wait, cancel);
        FramePoll::Gone
    }
}

/// Applies `events` in order, as the local pane would: keys, pastes and focus
/// are encoded by the engine for its current modes (bracketed paste, keyboard
/// protocol, focus reporting) and written to the PTY; scrolling moves the
/// engine's viewport.
pub fn apply_input(state: &PtyState, id: u32, events: Vec<RemoteInput>) -> Result<(), InputError> {
    #[cfg(feature = "ghostty-engine")]
    {
        use super::engine::input::InputEvent;
        use std::io::Write;
        let slot = state.core(id).ok_or(InputError::Gone)?;
        for event in events {
            let encoded = match event {
                RemoteInput::Scroll { delta } => {
                    slot.handle().map_err(|_| InputError::Gone)?.scroll(delta);
                    continue;
                }
                RemoteInput::Key { event } => InputEvent::Key { event },
                RemoteInput::Paste { text } => InputEvent::Paste { text },
                RemoteInput::Focus { focused } => InputEvent::Focus { focused },
            };
            encoded.validate().map_err(InputError::Invalid)?;
            let bytes = slot
                .reserve_input()
                .map_err(|_| InputError::Gone)?
                .encode(encoded)
                .map_err(InputError::Failed)?;
            if bytes.is_empty() {
                continue;
            }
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
                .write_all(&bytes);
            written.map_err(|error| InputError::Failed(error.to_string()))?;
        }
        Ok(())
    }
    #[cfg(not(feature = "ghostty-engine"))]
    {
        let _ = (state, id, events);
        Err(InputError::Gone)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn input_takes_the_documented_shapes() {
        let events = parse_input(
            br#"[{"kind":"key","event":{"code":"KeyA","text":"a"}},
                 {"kind":"paste","text":"two\nlines"},
                 {"kind":"scroll","delta":-3},
                 {"kind":"focus","focused":true}]"#,
        )
        .expect("valid input");
        assert_eq!(events.len(), 4);
        assert!(matches!(events[2], RemoteInput::Scroll { delta: -3 }));
    }

    #[test]
    fn input_refuses_what_a_remote_may_not_send() {
        for body in [
            &br#"{"kind":"paste","text":"x"}"#[..],
            br#"[]"#,
            br#"[{"kind":"mouse","event":{}}]"#,
            br#"[{"kind":"moveCursor","event":{}}]"#,
            br#"[{"kind":"paste","text":"x","extra":1}]"#,
            br#"[{"kind":"scroll","delta":100000}]"#,
            br#"[{"kind":"scroll","delta":-2147483648}]"#,
            br#"not json"#,
        ] {
            assert!(
                matches!(parse_input(body), Err(InputError::Invalid(_))),
                "{}",
                String::from_utf8_lossy(body)
            );
        }
        let many = format!(
            "[{}]",
            vec![r#"{"kind":"focus","focused":true}"#; MAX_INPUT_EVENTS + 1].join(",")
        );
        assert!(parse_input(many.as_bytes()).is_err());
    }

    #[test]
    fn an_unknown_session_is_gone() {
        let state = PtyState::default();
        assert!(!session_open(&state, 42));
        assert_eq!(
            poll_frames(&state, 42, "d", None, Duration::from_secs(5), || false),
            FramePoll::Gone
        );
        assert_eq!(
            apply_input(&state, 42, vec![RemoteInput::Focus { focused: true }]),
            Err(InputError::Gone)
        );
    }
}
