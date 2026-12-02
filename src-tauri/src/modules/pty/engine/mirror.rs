//! Frame mirror for remote viewers (`docs/remote-peers.md`). The engine hands
//! every frame it has already sent to the local webview to this hub, which
//! keeps a short queue per subscriber, so a viewer that is caught up receives
//! the same deltas the local pane drew. A viewer that falls behind, or has just
//! arrived, waits for a full frame the engine builds for the mirror alone.
//!
//! The local credit channel never waits on anything here: publishing takes one
//! short lock and never blocks on a viewer. Pure and engine-free, so it is
//! tested without libghostty.

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use super::frame::FLAG_FULL;

/// A subscriber that has not polled for this long is dropped.
pub const IDLE_TIMEOUT: Duration = Duration::from_secs(60);
/// Queued deltas past this many bytes collapse into one full frame.
pub const MAX_QUEUED_BYTES: usize = 512 * 1024;
pub const MAX_QUEUED_FRAMES: usize = 64;
pub const MAX_SUBSCRIBERS: usize = 8;
/// How often a waiting poll looks at its cancel flag.
const CANCEL_SLICE: Duration = Duration::from_millis(500);
const SEQ_OFFSET: usize = 4;

type FrameBytes = Arc<[u8]>;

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

#[derive(Debug, PartialEq, Eq)]
pub enum Poll {
    /// Frames to apply in order; `seq` is the last one's.
    Frames { seq: u32, frames: Vec<Vec<u8>> },
    /// Nothing new within the wait.
    Unchanged,
    /// The session ended and every queued frame has been delivered.
    Ended,
}

/// What a poll asks of the engine before it waits.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Need {
    /// The subscriber has no baseline: build a full frame for the mirror.
    Full,
    /// The subscriber is in step and waits: show it changes the local pane
    /// is not drawing (its window hidden, its credits held).
    Updates,
}

pub fn is_full(frame: &[u8]) -> bool {
    frame.get(17).is_some_and(|flags| flags & FLAG_FULL != 0)
}

fn with_seq(frame: &[u8], seq: u32) -> Vec<u8> {
    let mut out = frame.to_vec();
    if out.len() >= SEQ_OFFSET + 4 {
        out[SEQ_OFFSET..SEQ_OFFSET + 4].copy_from_slice(&seq.to_le_bytes());
    }
    out
}

struct Queued {
    wire: u32,
    bytes: FrameBytes,
}

struct Subscriber {
    /// Engine seq of the newest frame queued or delivered; `None` until the
    /// next full frame, because a delta needs the frame before it.
    head: Option<u32>,
    queue: VecDeque<Queued>,
    queued_bytes: usize,
    /// Wire seq of the last frame handed out, which the next poll names.
    delivered: Option<u32>,
    last_seen: Instant,
}

impl Subscriber {
    fn new(now: Instant) -> Self {
        Self {
            head: None,
            queue: VecDeque::new(),
            queued_bytes: 0,
            delivered: None,
            last_seen: now,
        }
    }

    fn reset(&mut self) {
        self.head = None;
        self.queue.clear();
        self.queued_bytes = 0;
    }

    fn replace(&mut self, engine_seq: u32, wire: u32, bytes: &FrameBytes) {
        self.queue.clear();
        self.queued_bytes = bytes.len();
        self.queue.push_back(Queued {
            wire,
            bytes: bytes.clone(),
        });
        self.head = Some(engine_seq);
    }

    fn push(&mut self, engine_seq: u32, wire: u32, bytes: &FrameBytes) {
        if self.queue.len() >= MAX_QUEUED_FRAMES
            || self.queued_bytes + bytes.len() > MAX_QUEUED_BYTES
        {
            self.reset();
            return;
        }
        self.queued_bytes += bytes.len();
        self.queue.push_back(Queued {
            wire,
            bytes: bytes.clone(),
        });
        self.head = Some(engine_seq);
    }
}

#[derive(Default)]
struct State {
    subscribers: HashMap<String, Subscriber>,
    /// Wire seqs are the hub's own, strictly increasing per session, so a
    /// mirror-only full frame never repeats the seq of the frame before it.
    wire: u32,
    ended: bool,
}

impl State {
    fn next_wire(&mut self) -> u32 {
        self.wire = self.wire.wrapping_add(1).max(1);
        self.wire
    }

    fn sweep(&mut self, now: Instant) {
        self.subscribers
            .retain(|_, sub| now.saturating_duration_since(sub.last_seen) < IDLE_TIMEOUT);
    }
}

#[derive(Default)]
pub struct MirrorHub {
    state: Mutex<State>,
    changed: Condvar,
    active: AtomicBool,
    want_full: AtomicBool,
    waiters: AtomicUsize,
}

impl MirrorHub {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn refresh_flags(&self, state: &State) {
        self.active
            .store(!state.subscribers.is_empty(), Ordering::Release);
        self.want_full.store(
            state.subscribers.values().any(|sub| sub.head.is_none()),
            Ordering::Release,
        );
    }

    /// Whether anyone watches; the engine copies a frame only then.
    pub fn is_active(&self) -> bool {
        self.active.load(Ordering::Acquire)
    }

    /// Some subscriber waits for a full frame.
    pub fn wants_full(&self) -> bool {
        self.want_full.load(Ordering::Acquire)
    }

    /// Some poll is blocked with nothing to send.
    pub fn has_waiters(&self) -> bool {
        self.waiters.load(Ordering::Acquire) > 0
    }

    /// A frame the local pane was sent, `previous` being the engine seq of the
    /// local frame before it. Deltas reach only subscribers whose newest frame
    /// is that one; everyone else waits for a full frame.
    pub fn publish(&self, previous: u32, engine_seq: u32, frame: Vec<u8>, now: Instant) {
        let mut state = self.lock();
        state.sweep(now);
        if state.subscribers.is_empty() {
            self.refresh_flags(&state);
            return;
        }
        let full = is_full(&frame);
        let wire = state.next_wire();
        let bytes: FrameBytes = frame.into();
        for sub in state.subscribers.values_mut() {
            if full {
                sub.replace(engine_seq, wire, &bytes);
            } else if sub.head == Some(previous) {
                sub.push(engine_seq, wire, &bytes);
            } else {
                sub.reset();
            }
        }
        self.refresh_flags(&state);
        drop(state);
        self.changed.notify_all();
    }

    /// A full frame built for the mirror only, showing at least everything up
    /// to the local frame `engine_seq`. It goes to whoever has no baseline or
    /// nothing queued; a subscriber with deltas queued keeps them.
    pub fn publish_full(&self, engine_seq: u32, frame: Vec<u8>, now: Instant) {
        let mut state = self.lock();
        state.sweep(now);
        if state.subscribers.is_empty() {
            self.refresh_flags(&state);
            return;
        }
        let wire = state.next_wire();
        let bytes: FrameBytes = frame.into();
        for sub in state.subscribers.values_mut() {
            if sub.head.is_none() || sub.queue.is_empty() {
                sub.replace(engine_seq, wire, &bytes);
            }
        }
        self.refresh_flags(&state);
        drop(state);
        self.changed.notify_all();
    }

    /// The session is over. Queued frames are still delivered, then `Ended`.
    pub fn end(&self) {
        self.lock().ended = true;
        self.changed.notify_all();
    }

    pub fn ended(&self) -> bool {
        self.lock().ended
    }

    /// Waits up to `wait` for frames after the wire seq `after` (`None` or 0:
    /// the subscriber has nothing). An `after` that is not what this hub last
    /// handed the subscriber means a lost answer, so it starts again from a
    /// full frame. `need` tells the engine what to build; `cancel` ends the
    /// wait early.
    pub fn poll(
        &self,
        key: &str,
        after: Option<u32>,
        wait: Duration,
        need: impl Fn(Need),
        cancel: impl Fn() -> bool,
    ) -> Poll {
        let started = Instant::now();
        let after = after.filter(|seq| *seq != 0);
        let mut state = self.lock();
        state.sweep(started);
        if !state.subscribers.contains_key(key) {
            if state.ended {
                return Poll::Ended;
            }
            if state.subscribers.len() >= MAX_SUBSCRIBERS {
                let oldest = state
                    .subscribers
                    .iter()
                    .min_by_key(|(_, sub)| sub.last_seen)
                    .map(|(key, _)| key.clone());
                if let Some(oldest) = oldest {
                    state.subscribers.remove(&oldest);
                }
            }
            state
                .subscribers
                .insert(key.to_string(), Subscriber::new(started));
        }
        {
            let sub = state.subscribers.get_mut(key).expect("inserted above");
            sub.last_seen = started;
            if after != sub.delivered {
                sub.reset();
                sub.delivered = None;
            }
        }
        self.refresh_flags(&state);
        let mut waiting: Option<Waiting<'_>> = None;
        loop {
            let Some(sub) = state.subscribers.get_mut(key) else {
                // Evicted by a newer subscriber while waiting.
                return Poll::Unchanged;
            };
            sub.last_seen = Instant::now();
            let needs_full = sub.head.is_none();
            if let Some(seq) = sub.queue.back().map(|queued| queued.wire) {
                let frames: Vec<Vec<u8>> = sub
                    .queue
                    .drain(..)
                    .map(|queued| with_seq(&queued.bytes, queued.wire))
                    .collect();
                sub.queued_bytes = 0;
                sub.delivered = Some(seq);
                return Poll::Frames { seq, frames };
            }
            if state.ended {
                return Poll::Ended;
            }
            if waiting.is_none() {
                let wanted = if needs_full {
                    Need::Full
                } else {
                    Need::Updates
                };
                // Counted before the engine is asked, so the engine cannot
                // look between the question and the wait and see nobody.
                waiting = Some(Waiting::new(&self.waiters));
                drop(state);
                need(wanted);
                state = self.lock();
                continue;
            }
            let elapsed = started.elapsed();
            if elapsed >= wait || cancel() {
                return Poll::Unchanged;
            }
            let slice = (wait - elapsed).min(CANCEL_SLICE);
            let (next, _) = self
                .changed
                .wait_timeout(state, slice)
                .unwrap_or_else(PoisonError::into_inner);
            state = next;
        }
    }

    #[cfg(test)]
    fn subscribers(&self) -> usize {
        self.lock().subscribers.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicU32;
    use std::thread;

    /// A frame the codec would emit: header only, `full` in the flags.
    fn frame(seq: u32, full: bool, size: usize) -> Vec<u8> {
        let mut bytes = vec![0u8; size.max(36)];
        bytes[0..4].copy_from_slice(b"TXF1");
        bytes[4..8].copy_from_slice(&seq.to_le_bytes());
        if full {
            bytes[17] = FLAG_FULL;
        }
        bytes
    }

    fn seq_of(frame: &[u8]) -> u32 {
        u32::from_le_bytes(frame[4..8].try_into().unwrap())
    }

    fn now_poll(hub: &MirrorHub, key: &str, after: Option<u32>) -> (Poll, Vec<Need>) {
        let needs = Mutex::new(Vec::new());
        let poll = hub.poll(
            key,
            after,
            Duration::ZERO,
            |need| needs.lock().unwrap().push(need),
            || false,
        );
        (poll, needs.into_inner().unwrap())
    }

    fn frames(poll: Poll) -> (u32, Vec<Vec<u8>>) {
        match poll {
            Poll::Frames { seq, frames } => (seq, frames),
            other => panic!("expected frames, got {other:?}"),
        }
    }

    #[test]
    fn nobody_watching_costs_nothing_and_queues_nothing() {
        let hub = MirrorHub::default();
        assert!(!hub.is_active());
        hub.publish(0, 1, frame(1, true, 64), Instant::now());
        hub.publish(1, 2, frame(2, false, 64), Instant::now());
        assert!(!hub.is_active());
        assert_eq!(hub.subscribers(), 0);
    }

    #[test]
    fn a_new_subscriber_asks_for_a_full_frame_and_ignores_deltas_until_then() {
        let hub = MirrorHub::default();
        let (poll, needs) = now_poll(&hub, "a", None);
        assert_eq!(poll, Poll::Unchanged);
        assert_eq!(needs, vec![Need::Full]);
        assert!(hub.is_active() && hub.wants_full());

        hub.publish(4, 5, frame(5, false, 40), Instant::now());
        assert_eq!(now_poll(&hub, "a", None).0, Poll::Unchanged);

        hub.publish_full(5, frame(5, true, 80), Instant::now());
        assert!(!hub.wants_full());
        let (seq, got) = frames(now_poll(&hub, "a", None).0);
        assert_eq!(got.len(), 1);
        assert!(is_full(&got[0]));
        assert_eq!(seq_of(&got[0]), seq);
    }

    #[test]
    fn a_caught_up_subscriber_gets_every_delta_in_order() {
        let hub = MirrorHub::default();
        now_poll(&hub, "a", None);
        hub.publish_full(3, frame(3, true, 80), Instant::now());
        let (first, _) = frames(now_poll(&hub, "a", None).0);

        for seq in 4..=6_u32 {
            hub.publish(seq.wrapping_sub(1), seq, frame(seq, false, 40), Instant::now());
        }
        let (last, got) = frames(now_poll(&hub, "a", Some(first)).0);
        assert_eq!(got.len(), 3);
        assert!(got.iter().all(|f| !is_full(f)));
        let wires: Vec<u32> = got.iter().map(|f| seq_of(f)).collect();
        assert_eq!(wires, vec![first + 1, first + 2, first + 3]);
        assert_eq!(last, first + 3);

        let (poll, needs) = now_poll(&hub, "a", Some(last));
        assert_eq!(poll, Poll::Unchanged);
        assert_eq!(needs, vec![Need::Updates], "in step: no full frame asked");
    }

    #[test]
    fn a_gap_in_the_engine_sequence_drops_the_baseline() {
        let hub = MirrorHub::default();
        now_poll(&hub, "a", None);
        hub.publish_full(3, frame(3, true, 80), Instant::now());
        let (first, _) = frames(now_poll(&hub, "a", None).0);
        // Frame 4 went to the local pane while the hub was not told.
        hub.publish(4, 5, frame(5, false, 40), Instant::now());
        let (poll, needs) = now_poll(&hub, "a", Some(first));
        assert_eq!(poll, Poll::Unchanged);
        assert_eq!(needs, vec![Need::Full]);
    }

    #[test]
    fn a_lost_answer_restarts_from_a_full_frame() {
        let hub = MirrorHub::default();
        now_poll(&hub, "a", None);
        hub.publish_full(1, frame(1, true, 80), Instant::now());
        let (first, _) = frames(now_poll(&hub, "a", None).0);
        hub.publish(1, 2, frame(2, false, 40), Instant::now());
        // The client never saw `first` and still names the one before.
        let (poll, needs) = now_poll(&hub, "a", Some(first.wrapping_sub(1)));
        assert_eq!(poll, Poll::Unchanged);
        assert_eq!(needs, vec![Need::Full]);
    }

    #[test]
    fn a_full_local_frame_replaces_whatever_was_queued() {
        let hub = MirrorHub::default();
        now_poll(&hub, "a", None);
        hub.publish(0, 1, frame(1, true, 80), Instant::now());
        hub.publish(1, 2, frame(2, false, 40), Instant::now());
        hub.publish(2, 3, frame(3, true, 90), Instant::now());
        let (_, got) = frames(now_poll(&hub, "a", None).0);
        assert_eq!(got.len(), 1);
        assert!(is_full(&got[0]));
        assert_eq!(got[0].len(), 90);
    }

    #[test]
    fn a_subscriber_that_falls_too_far_behind_waits_for_a_full_frame() {
        let hub = MirrorHub::default();
        now_poll(&hub, "a", None);
        hub.publish(0, 1, frame(1, true, 64), Instant::now());
        let big = MAX_QUEUED_BYTES / 4;
        for seq in 2..=6_u32 {
            hub.publish(seq.wrapping_sub(1), seq, frame(seq, false, big), Instant::now());
        }
        assert!(hub.wants_full());
        let (poll, needs) = now_poll(&hub, "a", None);
        assert_eq!(poll, Poll::Unchanged);
        assert_eq!(needs, vec![Need::Full]);
    }

    #[test]
    fn the_frame_count_is_bounded_too() {
        let hub = MirrorHub::default();
        now_poll(&hub, "a", None);
        hub.publish(0, 1, frame(1, true, 64), Instant::now());
        for seq in 2..=(MAX_QUEUED_FRAMES as u32 + 2) {
            hub.publish(seq.wrapping_sub(1), seq, frame(seq, false, 36), Instant::now());
        }
        assert!(hub.wants_full());
    }

    #[test]
    fn a_mirror_full_frame_leaves_queued_deltas_alone() {
        let hub = MirrorHub::default();
        now_poll(&hub, "busy", None);
        now_poll(&hub, "new", None);
        hub.publish(0, 1, frame(1, true, 64), Instant::now());
        hub.publish(1, 2, frame(2, false, 40), Instant::now());
        now_poll(&hub, "late", None);
        hub.publish_full(2, frame(2, true, 70), Instant::now());

        let (_, busy) = frames(now_poll(&hub, "busy", None).0);
        assert_eq!(busy.len(), 2, "full then delta, as the local pane drew them");
        let (_, late) = frames(now_poll(&hub, "late", None).0);
        assert_eq!(late.len(), 1);
        assert_eq!(late[0].len(), 70);
    }

    #[test]
    fn wire_seqs_never_repeat_even_when_the_engine_seq_does() {
        let hub = MirrorHub::default();
        now_poll(&hub, "a", None);
        hub.publish_full(7, frame(7, true, 64), Instant::now());
        let (one, _) = frames(now_poll(&hub, "a", None).0);
        hub.publish_full(7, frame(7, true, 64), Instant::now());
        let (two, got) = frames(now_poll(&hub, "a", Some(one)).0);
        assert!(two > one);
        assert_eq!(seq_of(&got[0]), two);
    }

    #[test]
    fn idle_subscribers_are_dropped_after_a_minute() {
        let hub = MirrorHub::default();
        now_poll(&hub, "a", None);
        assert!(hub.is_active());
        let later = Instant::now() + IDLE_TIMEOUT + Duration::from_secs(1);
        hub.publish(0, 1, frame(1, true, 64), later);
        assert_eq!(hub.subscribers(), 0);
        assert!(!hub.is_active());
    }

    #[test]
    fn subscribers_are_capped_by_evicting_the_oldest() {
        let hub = MirrorHub::default();
        for index in 0..MAX_SUBSCRIBERS + 3 {
            now_poll(&hub, &format!("s{index}"), None);
        }
        assert_eq!(hub.subscribers(), MAX_SUBSCRIBERS);
    }

    #[test]
    fn an_ended_session_delivers_what_is_queued_then_says_so() {
        let hub = MirrorHub::default();
        now_poll(&hub, "a", None);
        hub.publish(0, 1, frame(1, true, 64), Instant::now());
        hub.end();
        let (seq, _) = frames(now_poll(&hub, "a", None).0);
        assert_eq!(now_poll(&hub, "a", Some(seq)).0, Poll::Ended);
        assert_eq!(now_poll(&hub, "b", None).0, Poll::Ended);
    }

    #[test]
    fn a_waiting_poll_wakes_on_a_frame_and_counts_as_a_waiter() {
        let hub = Arc::new(MirrorHub::default());
        now_poll(&hub, "a", None);
        hub.publish(0, 1, frame(1, true, 64), Instant::now());
        let (seq, _) = frames(now_poll(&hub, "a", None).0);
        let asked = Arc::new(AtomicU32::new(0));
        let waiter = {
            let hub = hub.clone();
            let asked = asked.clone();
            thread::spawn(move || {
                hub.poll(
                    "a",
                    Some(seq),
                    Duration::from_secs(10),
                    |_| {
                        asked.fetch_add(1, Ordering::SeqCst);
                    },
                    || false,
                )
            })
        };
        let deadline = Instant::now() + Duration::from_secs(5);
        while !hub.has_waiters() {
            assert!(Instant::now() < deadline, "poll never waited");
            thread::sleep(Duration::from_millis(5));
        }
        hub.publish(1, 2, frame(2, false, 40), Instant::now());
        let (_, got) = frames(waiter.join().unwrap());
        assert_eq!(got.len(), 1);
        assert_eq!(asked.load(Ordering::SeqCst), 1);
        assert!(!hub.has_waiters());
    }

    #[test]
    fn cancel_ends_a_long_wait_early() {
        let hub = MirrorHub::default();
        let started = Instant::now();
        let poll = hub.poll("a", None, Duration::from_secs(20), |_| {}, || true);
        assert_eq!(poll, Poll::Unchanged);
        assert!(started.elapsed() < Duration::from_secs(2));
    }
}
