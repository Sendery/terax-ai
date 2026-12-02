//! A replica fed a host's stream ends in the host's state: the same text,
//! history included, and the same snapshot when it is itself serialized
//! (`docs/remote-peers.md`).

use super::shell::ShellToken;
use super::stream::StreamPoll;
use super::{
    start, start_replica, start_with_shell_options, Engine, EngineHandle, EngineInput,
    EngineOptions, ShellConfig,
};
use crate::modules::pty::wire::{self, Exit, Record};
use std::time::{Duration, Instant};

const WAIT: Duration = Duration::from_secs(5);

struct Pair {
    host: Engine,
    replica: Engine,
}

fn quiet_engine(cols: u16, rows: u16) -> Engine {
    start(cols, rows, Box::new(|_| true), Box::new(|_| {})).unwrap()
}

fn replica(cols: u16, rows: u16) -> Engine {
    start_replica(cols, rows, EngineOptions::default(), Box::new(|_| true)).unwrap()
}

/// Every byte queued before this call has been parsed: an encode request
/// travels the same queue as the bytes.
fn sync(input: &EngineInput) {
    let event = serde_json::from_value(serde_json::json!({"kind": "focus", "focused": true}))
        .unwrap();
    input
        .encode_input(event)
        .unwrap()
        .recv_timeout(WAIT)
        .unwrap()
        .unwrap();
}

fn text(handle: &EngineHandle) -> String {
    handle
        .read_text(1000)
        .unwrap()
        .recv_timeout(WAIT)
        .unwrap()
        .unwrap()
}

fn poll(handle: &EngineHandle, after: u64) -> (Vec<u8>, u64) {
    match handle.stream_poll(after, Duration::ZERO, true, || false) {
        StreamPoll::Records { body, offset } => (body, offset),
        other => panic!("expected records, got {other:?}"),
    }
}

fn has_snapshot(body: &[u8]) -> bool {
    wire::decode(body)
        .unwrap()
        .iter()
        .any(|record| matches!(record, Record::Snapshot { .. }))
}

/// What the client's stream thread does with each record.
fn apply(input: &EngineInput, body: &[u8]) {
    for record in wire::decode(body).unwrap() {
        match record {
            Record::Snapshot { header, vt } => {
                assert!(input.replica_reset(header.cols, header.rows));
                assert!(input.feed(vt.to_vec()));
            }
            Record::Output(bytes) => assert!(input.feed(bytes.to_vec())),
            Record::Resize(size) => assert!(input.replica_resize(size.cols, size.rows)),
            Record::Exit(_) => {}
        }
    }
}

/// The engine's own serialization of its current state.
fn state_vt(handle: &EngineHandle) -> Vec<u8> {
    handle.request_stream_snapshot();
    let deadline = Instant::now() + WAIT;
    loop {
        let (body, offset) = poll(handle, 0);
        // A snapshot with nothing after it stands for the state now.
        if let [Record::Snapshot { header, vt }] = wire::decode(&body).unwrap().as_slice() {
            if header.offset == offset {
                let mut out =
                    serde_json::to_vec(&(header.cols, header.rows, header.alt)).unwrap();
                out.extend_from_slice(vt);
                return out;
            }
        }
        assert!(Instant::now() < deadline, "no fresh snapshot");
        std::thread::sleep(Duration::from_millis(10));
    }
}

impl Pair {
    fn new(cols: u16, rows: u16) -> Self {
        Self {
            host: quiet_engine(cols, rows),
            replica: replica(80, 24),
        }
    }

    fn feed(&self, bytes: impl AsRef<[u8]>) {
        assert!(self.host.input.feed(bytes.as_ref().to_vec()));
    }

    /// Polls the host from `after`, applies the answer to the replica and
    /// answers the next offset and whether a snapshot came.
    fn follow(&self, after: u64) -> (u64, bool) {
        sync(&self.host.input);
        let (body, offset) = poll(&self.host.handle, after);
        apply(&self.replica.input, &body);
        (offset, has_snapshot(&body))
    }

    fn assert_same(&self) {
        sync(&self.host.input);
        sync(&self.replica.input);
        let host = text(&self.host.handle);
        assert_eq!(text(&self.replica.handle), host);
        assert_eq!(
            self.replica.handle.input_state().modes,
            self.host.handle.input_state().modes
        );
        assert_eq!(
            self.replica.handle.stats().scrollback_rows,
            self.host.handle.stats().scrollback_rows
        );
        assert_eq!(
            String::from_utf8_lossy(&state_vt(&self.replica.handle)),
            String::from_utf8_lossy(&state_vt(&self.host.handle))
        );
    }
}

fn history(pair: &Pair, lines: usize) {
    for line in 0..lines {
        pair.feed(format!(
            "\x1b[3{}mline {line}\x1b[0m \u{65e5}\u{672c} e\u{301}\r\n",
            line % 8
        ));
    }
}

#[test]
fn a_replica_reproduces_the_host_from_a_snapshot_and_the_output_after_it() {
    let pair = Pair::new(20, 5);
    pair.feed("\x1b]2;remote title\x07");
    history(&pair, 30);
    pair.feed("a line long enough to wrap past twenty columns");
    let (offset, snapshot) = pair.follow(0);
    assert!(snapshot);
    pair.assert_same();

    pair.feed("\r\nafter the snapshot\x1b[1;31m bold red");
    pair.host.handle.resize(24, 6);
    pair.feed("\r\nafter the resize, also long enough to wrap");
    let (next, snapshot) = pair.follow(offset);
    assert!(!snapshot, "a peer in step gets records, not a snapshot");
    assert!(next > offset);
    pair.assert_same();
    assert!(text(&pair.replica.handle).contains("after the resize"));
}

#[test]
fn trailing_blank_rows_and_history_split_where_the_host_splits_them() {
    let pair = Pair::new(10, 5);
    history(&pair, 12);
    pair.feed("\x1b[2J\x1b[Htop");
    pair.follow(0);
    pair.assert_same();

    let pair = Pair::new(10, 5);
    pair.feed("one\r\ntwo\x1b[5;8H");
    pair.follow(0);
    pair.assert_same();
}

#[test]
fn modes_margins_tabstops_and_the_cursor_survive_a_snapshot() {
    let pair = Pair::new(16, 8);
    history(&pair, 10);
    pair.feed(concat!(
        "\x1b[?2004h\x1b[?1000h\x1b[?1006h\x1b[?1004h\x1b[?25l",
        "\x1b[3g\x1b[1;5H\x1bH\x1b[1;11H\x1bH",
        "\x1b[>1u\x1b[>4;2m",
        "\x1b[2;6r\x1b[?7l\x1b[4h\x1b[1;4;32m\x1b(0",
        "\x1b[4;3H",
    ));
    let (offset, _) = pair.follow(0);
    pair.assert_same();

    // Output that depends on that state: the scrolling region, autowrap
    // off, insert mode, the tabstops and the charset.
    pair.feed("\x1b[6;1Hqqq\n\n\nend of region\tx\x1b[3;1Hinsert here");
    pair.follow(offset);
    pair.assert_same();
}

#[test]
fn the_alternate_screen_and_the_return_to_the_primary() {
    let pair = Pair::new(20, 5);
    history(&pair, 15);
    pair.feed("\x1b[?1049h\x1b[Hfull screen app\x1b[3;3Hstatus");
    let (offset, _) = pair.follow(0);
    pair.assert_same();

    pair.feed("\x1b[?1049lback at the prompt");
    let (_, snapshot) = pair.follow(offset);
    assert!(snapshot, "the primary screen the peer never had comes as a snapshot");
    pair.assert_same();
    assert!(text(&pair.replica.handle).contains("line 3"));
}

#[test]
fn a_host_clear_restarts_peers_from_a_snapshot() {
    let pair = Pair::new(20, 5);
    history(&pair, 15);
    let (offset, _) = pair.follow(0);
    pair.assert_same();
    sync(&pair.host.input);
    assert!(pair
        .host
        .handle
        .clear()
        .unwrap()
        .recv_timeout(WAIT)
        .unwrap()
        .unwrap());
    let (_, snapshot) = pair.follow(offset);
    assert!(snapshot);
    pair.assert_same();
}

#[test]
fn a_prompt_erased_before_a_reflow_is_erased_on_the_replica_too() {
    const TOKEN: &str = "1234567890abcdef1234567890abcdef";
    let host = start_with_shell_options(
        30,
        6,
        EngineOptions::default(),
        ShellConfig {
            token: ShellToken::for_test(),
            blocks: false,
        },
        Box::new(|_| true),
        Box::new(|_| {}),
    )
    .unwrap();
    let pair = Pair {
        host,
        replica: replica(80, 24),
    };
    history(&pair, 3);
    let (offset, _) = pair.follow(0);
    pair.feed(format!(
        "\x1b]133;A;aid={TOKEN};terax_redraw=1\x1b\\user@host ~/a/rather/long/path % ls -la"
    ));
    let (offset, _) = pair.follow(offset);
    pair.host.handle.resize(20, 6);
    let (_, snapshot) = pair.follow(offset);
    assert!(!snapshot);
    pair.assert_same();
}

#[test]
fn the_end_of_the_session_reaches_peers_as_an_exit_record() {
    let pair = Pair::new(20, 5);
    pair.feed("bye");
    let (offset, _) = pair.follow(0);
    pair.feed(" now");
    pair.host.handle.stream_exit_code(3);
    pair.host.input.finish().unwrap().recv_timeout(WAIT).unwrap().unwrap();
    assert!(pair.host.handle.stream_ended());
    let (body, next) = poll(&pair.host.handle, offset);
    let records = wire::decode(&body).unwrap();
    assert_eq!(records.last(), Some(&Record::Exit(Exit { code: Some(3) })));
    assert_eq!(
        pair.host.handle.stream_poll(next, Duration::ZERO, true, || false),
        StreamPoll::Ended
    );
}

#[test]
fn nothing_is_recorded_while_no_peer_follows() {
    let pair = Pair::new(20, 5);
    history(&pair, 40);
    sync(&pair.host.input);
    // The first poll starts the log with a snapshot of everything so far.
    let (body, _) = poll(&pair.host.handle, 0);
    let records = wire::decode(&body).unwrap();
    assert_eq!(records.len(), 1);
    assert!(matches!(records[0], Record::Snapshot { .. }));
}
