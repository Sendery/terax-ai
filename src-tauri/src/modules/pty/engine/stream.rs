//! The host side of a terminal replica (`docs/remote-peers.md`). While a
//! desktop peer follows a session, the engine appends every byte its terminal
//! parses, and every resize, to a bounded log of encoded records
//! (`super::super::wire`). A peer that is in step reads the records after its
//! offset; one that is new or fell behind the log first gets a snapshot the
//! engine took between two feeds, so the snapshot and its offset agree.
//!
//! Offsets count bytes of the encoded record stream and only grow. With no
//! peer the engine checks one atomic per feed and copies nothing. Pure and
//! engine-free, so it is tested without libghostty.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use super::super::wire;

/// Encoded records kept for peers that are behind.
pub const LOG_BYTES: usize = 2 * 1024 * 1024;
/// The log stops (and frees itself) once nobody has polled for this long.
pub const IDLE_TIMEOUT: Duration = Duration::from_secs(60);
/// How long a poll that needs a snapshot waits for the engine to take one.
pub const SNAPSHOT_WAIT: Duration = Duration::from_secs(10);
/// A cached snapshot is handed out again while the output after it stays
/// under this; past it a fresh one is cheaper to replay.
pub const SNAPSHOT_REUSE_BYTES: u64 = 256 * 1024;
/// A poll that waited for output answers this long after the first new
/// byte, and again after each later one, so a repaint goes as one answer.
pub const LINGER_STEP: Duration = Duration::from_millis(3);
/// A poll never lingers longer than this after the first new byte.
pub const LINGER_MAX: Duration = Duration::from_millis(16);
/// Nor once this much output is waiting.
pub const LINGER_BYTES: u64 = 64 * 1024;
/// How often a waiting poll looks at its cancel flag.
const CANCEL_SLICE: Duration = Duration::from_millis(500);

/// The full terminal state as VT bytes, taken on the engine thread.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Snapshot {
    pub cols: u16,
    pub rows: u16,
    pub alt: bool,
    pub vt: Vec<u8>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum StreamPoll {
    /// Encoded records to apply in order; `offset` is where the next poll
    /// continues.
    Records { body: Vec<u8>, offset: u64 },
    /// Nothing new within the wait.
    Unchanged,
    /// The session ended and the peer has every record.
    Ended,
}

struct Chunk {
    start: u64,
    bytes: Vec<u8>,
}

#[derive(Default)]
struct State {
    active: bool,
    chunks: VecDeque<Chunk>,
    /// Offset of the oldest record still kept.
    start: u64,
    /// Offset after the newest record.
    end: u64,
    buffered: usize,
    /// The newest snapshot, encoded, and the offset it stands for.
    snapshot: Option<(u64, std::sync::Arc<Vec<u8>>)>,
    /// The snapshot was taken on the alternate screen, so the primary screen
    /// is missing on the peer until a snapshot taken on it.
    primary_missing: bool,
    exit_code: Option<i32>,
    ended: bool,
    last_poll: Option<Instant>,
}

impl State {
    fn deactivate(&mut self) {
        self.active = false;
        self.chunks.clear();
        self.buffered = 0;
        self.start = self.end;
        self.snapshot = None;
        self.primary_missing = false;
    }

    fn push(&mut self, record: Vec<u8>) {
        let len = record.len();
        self.chunks.push_back(Chunk {
            start: self.end,
            bytes: record,
        });
        self.end += len as u64;
        self.buffered += len;
        while self.buffered > LOG_BYTES && self.chunks.len() > 1 {
            if let Some(old) = self.chunks.pop_front() {
                self.buffered -= old.bytes.len();
            }
            self.start = self.chunks.front().map_or(self.end, |chunk| chunk.start);
        }
        if self
            .snapshot
            .as_ref()
            .is_some_and(|(offset, _)| *offset < self.start)
        {
            self.snapshot = None;
        }
    }

    /// Whether `after` is a record boundary still in the log.
    fn continues(&self, after: u64) -> bool {
        self.active
            && after != 0
            && after >= self.start
            && after <= self.end
            && (after == self.end || self.index_of(after).is_some())
    }

    fn index_of(&self, offset: u64) -> Option<usize> {
        let index = self.chunks.partition_point(|chunk| chunk.start < offset);
        (self.chunks.get(index)?.start == offset).then_some(index)
    }

    fn records_from(&self, offset: u64, prefix: Option<&[u8]>) -> Vec<u8> {
        let index = self.chunks.partition_point(|chunk| chunk.start < offset);
        let mut body = Vec::with_capacity(
            prefix.map_or(0, <[u8]>::len) + (self.end - offset.min(self.end)) as usize,
        );
        if let Some(prefix) = prefix {
            body.extend_from_slice(prefix);
        }
        for chunk in self.chunks.range(index..) {
            body.extend_from_slice(&chunk.bytes);
        }
        body
    }

    fn usable_snapshot(&self) -> Option<(u64, std::sync::Arc<Vec<u8>>)> {
        let (offset, record) = self.snapshot.as_ref()?;
        (self.active && *offset >= self.start && self.end - offset <= SNAPSHOT_REUSE_BYTES)
            .then(|| (*offset, record.clone()))
    }
}

struct Waiting<'a>(&'a AtomicUsize);

impl<'a> Waiting<'a> {
    fn new(count: &'a AtomicUsize) -> Self {
        count.fetch_add(1, Ordering::AcqRel);
        Self(count)
    }
}

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

#[derive(Default)]
pub struct StreamHub {
    state: Mutex<State>,
    changed: Condvar,
    active: AtomicBool,
    waiters: AtomicUsize,
}

impl StreamHub {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// One atomic load: the engine's only cost while nobody follows.
    pub fn is_active(&self) -> bool {
        self.active.load(Ordering::Acquire)
    }

    /// Bytes the terminal is about to parse, in parse order.
    pub fn output(&self, bytes: &[u8]) {
        if bytes.is_empty() || !self.is_active() {
            return;
        }
        let mut state = self.lock();
        if !state.active {
            return;
        }
        let idle = state
            .last_poll
            .is_some_and(|at| at.elapsed() > IDLE_TIMEOUT);
        if idle && self.waiters.load(Ordering::Acquire) == 0 {
            state.deactivate();
            self.active.store(false, Ordering::Release);
            return;
        }
        state.push(wire::encode(wire::OUTPUT, bytes));
        drop(state);
        self.changed.notify_all();
    }

    /// The terminal changed its grid; ordered with the output around it.
    pub fn resize(&self, cols: u16, rows: u16) {
        if !self.is_active() {
            return;
        }
        let mut state = self.lock();
        if !state.active {
            return;
        }
        state.push(wire::encode_resize(cols, rows));
        drop(state);
        self.changed.notify_all();
    }

    /// The terminal changed in a way no record describes (a host clear, a
    /// return to a primary screen the peer never received): every peer
    /// starts again from a snapshot.
    pub fn discontinue(&self) {
        let mut state = self.lock();
        if !state.active {
            return;
        }
        state.chunks.clear();
        state.buffered = 0;
        // Skipping an offset makes every earlier `after` fall outside the log.
        state.end += 1;
        state.start = state.end;
        state.snapshot = None;
        state.primary_missing = false;
        drop(state);
        self.changed.notify_all();
    }

    /// Whether the peer lacks the primary screen (see `Snapshot::alt`).
    pub fn primary_missing(&self) -> bool {
        self.is_active() && self.lock().primary_missing
    }

    /// A snapshot taken now, between two feeds: it stands for the current end
    /// of the log. Starts the log if it was idle.
    pub fn publish(&self, snapshot: Snapshot) {
        let mut state = self.lock();
        if !state.active {
            // Offset 0 means "no offset yet" on the wire, so the log never
            // hands it out.
            state.end = state.end.max(1);
            state.deactivate();
            state.active = true;
            state.last_poll = Some(Instant::now());
            self.active.store(true, Ordering::Release);
        }
        let header = wire::SnapshotHeader {
            cols: snapshot.cols,
            rows: snapshot.rows,
            offset: state.end,
            alt: snapshot.alt,
        };
        let record = wire::encode_snapshot(&header, &snapshot.vt);
        state.snapshot = Some((state.end, std::sync::Arc::new(record)));
        state.primary_missing = snapshot.alt;
        drop(state);
        self.changed.notify_all();
    }

    pub fn set_exit_code(&self, code: i32) {
        self.lock().exit_code = Some(code);
    }

    /// The session's input is finished: peers get an exit record after the
    /// last output, then `Ended`.
    pub fn end(&self) {
        let mut state = self.lock();
        if state.ended {
            return;
        }
        state.ended = true;
        if state.active {
            let code = state.exit_code;
            state.push(wire::encode_exit(code));
        }
        drop(state);
        self.changed.notify_all();
    }

    pub fn ended(&self) -> bool {
        self.lock().ended
    }

    /// Records after `after` (0: none yet), waiting up to `wait` for new
    /// ones. A peer without a usable offset gets a snapshot first:
    /// `request_snapshot` asks the engine for one, and the poll waits for it
    /// up to `SNAPSHOT_WAIT`. With `coalesce`, a poll that had to wait for
    /// output lingers a few milliseconds after it arrives (`LINGER_STEP`), so
    /// a burst goes as one answer; one that finds output waiting answers at
    /// once, which grows the batches under load. Blocks the caller only.
    pub fn poll(
        &self,
        after: u64,
        wait: Duration,
        coalesce: bool,
        request_snapshot: impl Fn(),
        cancel: impl Fn() -> bool,
    ) -> StreamPoll {
        let started = Instant::now();
        let deadline = started + wait;
        let snapshot_deadline = started + SNAPSHOT_WAIT.max(wait);
        let mut asked = false;
        let mut waited = false;
        // Hard limit, current deadline and the end it was set for.
        let mut linger: Option<(Instant, Instant, u64)> = None;
        let mut waiting: Option<Waiting<'_>> = None;
        let mut state = self.lock();
        state.last_poll = Some(started);
        loop {
            let until = if state.continues(after) {
                if after < state.end && coalesce && waited && !state.ended {
                    let now = Instant::now();
                    let (limit, mut until, seen) =
                        linger.unwrap_or((now + LINGER_MAX, now + LINGER_STEP, state.end));
                    if state.end != seen {
                        until = (now + LINGER_STEP).min(limit);
                    }
                    linger = Some((limit, until, state.end));
                    if now < until && state.end - after < LINGER_BYTES && !cancel() {
                        state = self
                            .changed
                            .wait_timeout(state, until - now)
                            .unwrap_or_else(PoisonError::into_inner)
                            .0;
                        continue;
                    }
                }
                if after < state.end {
                    let body = state.records_from(after, None);
                    return StreamPoll::Records {
                        body,
                        offset: state.end,
                    };
                }
                if state.ended {
                    return StreamPoll::Ended;
                }
                deadline
            } else if let Some((offset, record)) = state.usable_snapshot() {
                let body = state.records_from(offset, Some(&record));
                return StreamPoll::Records {
                    body,
                    offset: state.end,
                };
            } else {
                if !asked {
                    asked = true;
                    // Counted before the engine is asked, so the log cannot
                    // go idle between the question and the wait.
                    waiting.get_or_insert_with(|| Waiting::new(&self.waiters));
                    drop(state);
                    request_snapshot();
                    state = self.lock();
                    continue;
                }
                snapshot_deadline
            };
            let now = Instant::now();
            if now >= until || cancel() {
                return if state.ended && !state.continues(after) && asked {
                    StreamPoll::Ended
                } else {
                    StreamPoll::Unchanged
                };
            }
            waiting.get_or_insert_with(|| Waiting::new(&self.waiters));
            let slice = (until - now).min(CANCEL_SLICE);
            state = self
                .changed
                .wait_timeout(state, slice)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
            state.last_poll = Some(Instant::now());
            waited = true;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::pty::wire::{decode, Exit, Record, Size};
    use std::cell::Cell;
    use std::sync::Arc;

    fn snapshot(vt: &[u8]) -> Snapshot {
        Snapshot {
            cols: 10,
            rows: 3,
            alt: false,
            vt: vt.to_vec(),
        }
    }

    /// A poll that never waits, answering a snapshot request at once.
    fn now(hub: &StreamHub, after: u64, vt: &[u8]) -> (StreamPoll, usize) {
        let asked = Cell::new(0);
        let poll = hub.poll(
            after,
            Duration::ZERO,
            true,
            || {
                asked.set(asked.get() + 1);
                hub.publish(snapshot(vt));
            },
            || false,
        );
        (poll, asked.get())
    }

    fn records(poll: &StreamPoll) -> (Vec<Record<'_>>, u64) {
        match poll {
            StreamPoll::Records { body, offset } => (decode(body).unwrap(), *offset),
            other => panic!("expected records, got {other:?}"),
        }
    }

    #[test]
    fn nothing_is_kept_until_a_peer_asks() {
        let hub = StreamHub::default();
        assert!(!hub.is_active());
        hub.output(b"before");
        hub.resize(5, 5);
        let (poll, asked) = now(&hub, 0, b"state");
        assert_eq!(asked, 1);
        let (got, offset) = records(&poll);
        assert_eq!(
            got,
            vec![Record::Snapshot {
                header: wire::SnapshotHeader {
                    cols: 10,
                    rows: 3,
                    offset: 1,
                    alt: false
                },
                vt: b"state"
            }]
        );
        assert_eq!(offset, 1, "the log never hands out offset 0");
        assert!(hub.is_active());
    }

    #[test]
    fn a_peer_in_step_gets_output_and_resizes_in_order() {
        let hub = StreamHub::default();
        hub.publish(snapshot(b"s"));
        hub.output(b"one");
        hub.resize(80, 24);
        hub.output(b"two");
        let (poll, asked) = now(&hub, 0, b"unused");
        assert_eq!(asked, 0, "a fresh cached snapshot is reused");
        let (got, offset) = records(&poll);
        assert!(matches!(got[0], Record::Snapshot { .. }));
        assert_eq!(
            &got[1..],
            &[
                Record::Output(b"one"),
                Record::Resize(Size { cols: 80, rows: 24 }),
                Record::Output(b"two"),
            ]
        );
        hub.output(b"three");
        let (poll, asked) = now(&hub, offset, b"unused");
        assert_eq!(asked, 0);
        let (got, next) = records(&poll);
        assert_eq!(got, vec![Record::Output(b"three")]);
        assert!(next > offset);
        assert_eq!(now(&hub, next, b"unused"), (StreamPoll::Unchanged, 0));
    }

    #[test]
    fn offsets_count_encoded_bytes_and_only_grow() {
        let hub = StreamHub::default();
        hub.publish(snapshot(b""));
        let start = hub.lock().end;
        hub.output(b"abc");
        assert_eq!(hub.lock().end, start + (wire::HEADER_BYTES + 3) as u64);
        hub.resize(1, 1);
        let size = wire::encode_resize(1, 1).len() as u64;
        assert_eq!(hub.lock().end, start + (wire::HEADER_BYTES + 3) as u64 + size);
    }

    #[test]
    fn an_offset_inside_a_record_or_past_the_end_restarts_from_a_snapshot() {
        let hub = StreamHub::default();
        hub.publish(snapshot(b"s"));
        hub.output(b"0123456789");
        let end = hub.lock().end;
        for after in [2, end + 5] {
            let (_, asked) = now(&hub, after, b"again");
            assert_eq!(asked, 0, "the cached snapshot is reused while fresh");
        }
        let (poll, _) = now(&hub, 3, b"again");
        assert!(matches!(records(&poll).0[0], Record::Snapshot { .. }));
    }

    #[test]
    fn a_peer_that_fell_out_of_the_ring_gets_a_new_snapshot() {
        let hub = StreamHub::default();
        hub.publish(snapshot(b"old"));
        let block = vec![b'x'; 64 * 1024];
        hub.output(b"first");
        let (_, after_first) = records(&now(&hub, 0, b"unused").0);
        for _ in 0..(LOG_BYTES / block.len() + 2) {
            hub.output(&block);
        }
        {
            let state = hub.lock();
            assert!(state.buffered <= LOG_BYTES);
            assert!(state.start > after_first);
            assert!(state.snapshot.is_none(), "an unreachable snapshot is dropped");
        }
        let (poll, asked) = now(&hub, after_first, b"fresh");
        assert_eq!(asked, 1);
        let (got, _) = records(&poll);
        assert_eq!(got.len(), 1);
        assert!(matches!(got[0], Record::Snapshot { vt: b"fresh", .. }));
    }

    #[test]
    fn a_stale_snapshot_is_replaced_instead_of_replaying_much_output() {
        let hub = StreamHub::default();
        hub.publish(snapshot(b"old"));
        hub.output(&vec![b'y'; SNAPSHOT_REUSE_BYTES as usize + 1]);
        let (poll, asked) = now(&hub, 0, b"new");
        assert_eq!(asked, 1);
        assert!(matches!(
            records(&poll).0.as_slice(),
            [Record::Snapshot { vt: b"new", .. }]
        ));
    }

    #[test]
    fn a_discontinuity_sends_every_peer_back_to_a_snapshot() {
        let hub = StreamHub::default();
        hub.publish(snapshot(b"s"));
        hub.output(b"x");
        let (_, offset) = records(&now(&hub, 0, b"unused").0);
        hub.discontinue();
        let (poll, asked) = now(&hub, offset, b"after clear");
        assert_eq!(asked, 1);
        assert!(matches!(
            records(&poll).0.as_slice(),
            [Record::Snapshot { vt: b"after clear", .. }]
        ));
    }

    #[test]
    fn an_alternate_screen_snapshot_is_flagged_until_the_next_one() {
        let hub = StreamHub::default();
        hub.publish(Snapshot {
            alt: true,
            ..snapshot(b"alt")
        });
        assert!(hub.primary_missing());
        hub.discontinue();
        assert!(!hub.primary_missing());
    }

    #[test]
    fn the_end_follows_the_last_output_with_the_exit_code() {
        let hub = StreamHub::default();
        hub.publish(snapshot(b"s"));
        let (_, offset) = records(&now(&hub, 0, b"unused").0);
        hub.output(b"bye");
        hub.set_exit_code(7);
        hub.end();
        hub.end();
        let (poll, _) = now(&hub, offset, b"unused");
        let (got, next) = records(&poll);
        assert_eq!(
            got,
            vec![Record::Output(b"bye"), Record::Exit(Exit { code: Some(7) })]
        );
        assert_eq!(now(&hub, next, b"unused").0, StreamPoll::Ended);
        assert!(hub.ended());
    }

    #[test]
    fn an_idle_log_frees_itself_on_the_next_output() {
        let hub = StreamHub::default();
        hub.publish(snapshot(b"s"));
        hub.lock().last_poll = Instant::now().checked_sub(IDLE_TIMEOUT + Duration::from_secs(1));
        hub.output(b"late");
        assert!(!hub.is_active());
        assert!(hub.lock().chunks.is_empty());
        assert!(hub.lock().snapshot.is_none());
    }

    #[test]
    fn a_waiting_poll_wakes_on_output_and_honours_cancel() {
        let hub = Arc::new(StreamHub::default());
        hub.publish(snapshot(b"s"));
        let (_, offset) = records(&now(&hub, 0, b"unused").0);
        let writer = {
            let hub = hub.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(50));
                hub.output(b"late");
            })
        };
        let started = Instant::now();
        let poll = hub.poll(offset, Duration::from_secs(5), true, || {}, || false);
        writer.join().unwrap();
        assert!(started.elapsed() < Duration::from_secs(4));
        assert_eq!(records(&poll).0, vec![Record::Output(b"late")]);
        let (_, offset) = records(&poll);
        let started = Instant::now();
        assert_eq!(
            hub.poll(offset, Duration::from_secs(5), true, || {}, || true),
            StreamPoll::Unchanged
        );
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn a_burst_after_a_wait_goes_as_one_answer() {
        let hub = Arc::new(StreamHub::default());
        hub.publish(snapshot(b"s"));
        let (_, offset) = records(&now(&hub, 0, b"unused").0);
        let writer = {
            let hub = hub.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(30));
                for line in [&b"one"[..], b"two", b"three"] {
                    hub.output(line);
                    std::thread::sleep(Duration::from_millis(1));
                }
            })
        };
        let started = Instant::now();
        let poll = hub.poll(offset, Duration::from_secs(5), true, || {}, || false);
        writer.join().unwrap();
        assert_eq!(
            records(&poll).0,
            vec![Record::Output(b"one"), Record::Output(b"two"), Record::Output(b"three")]
        );
        assert!(started.elapsed() < Duration::from_millis(30) + LINGER_MAX + Duration::from_millis(200));
    }

    #[test]
    fn without_coalescing_the_first_output_answers_alone() {
        let hub = Arc::new(StreamHub::default());
        hub.publish(snapshot(b"s"));
        let (_, offset) = records(&now(&hub, 0, b"unused").0);
        let writer = {
            let hub = hub.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(30));
                hub.output(b"one");
                std::thread::sleep(Duration::from_millis(100));
                hub.output(b"two");
            })
        };
        let poll = hub.poll(offset, Duration::from_secs(5), false, || {}, || false);
        assert_eq!(records(&poll).0, vec![Record::Output(b"one")]);
        writer.join().unwrap();
    }

    #[test]
    fn output_already_waiting_is_answered_without_lingering() {
        let hub = StreamHub::default();
        hub.publish(snapshot(b"s"));
        let (_, offset) = records(&now(&hub, 0, b"unused").0);
        hub.output(b"ready");
        let poll = hub.poll(offset, Duration::from_secs(5), true, || {}, || false);
        assert_eq!(records(&poll).0, vec![Record::Output(b"ready")]);
    }

    #[test]
    fn a_snapshot_requested_from_another_thread_is_awaited() {
        let hub = Arc::new(StreamHub::default());
        let engine = hub.clone();
        let poll = hub.poll(
            0,
            Duration::ZERO,
            true,
            move || {
                let engine = engine.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(30));
                    engine.publish(snapshot(b"later"));
                });
            },
            || false,
        );
        assert!(matches!(
            records(&poll).0.as_slice(),
            [Record::Snapshot { vt: b"later", .. }]
        ));
    }
}
