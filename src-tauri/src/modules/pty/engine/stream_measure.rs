//! What a desktop peer's stream costs (`docs/remote-peers.md`), measured
//! in-process: a host engine, its stream hub with and without coalescing, the
//! answers with and without deflate, and a replica fed from them. Everything
//! but the tunnel. Not a regular test:
//!
//! `cargo test --features ghostty-engine --lib stream_measure -- --ignored --nocapture`

use super::stream::StreamPoll;
use super::{start, start_replica, Engine, EngineInput, EngineOptions};
use crate::modules::pty::wire::{self, Record};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

const COLS: u16 = 162;
const ROWS: u16 = 38;
const WAIT: Duration = Duration::from_secs(5);

fn sync(input: &EngineInput) {
    let event = serde_json::from_value(serde_json::json!({"kind": "focus", "focused": true}))
        .unwrap();
    input.encode_input(event).unwrap().recv_timeout(WAIT).unwrap().unwrap();
}

fn text(engine: &Engine) -> String {
    sync(&engine.input);
    engine
        .handle
        .read_text(1000)
        .unwrap()
        .recv_timeout(WAIT)
        .unwrap()
        .unwrap()
}

/// What a PTY with `onlcr` hands the engine for `text`.
fn pty(text: &str) -> Vec<u8> {
    text.replace('\n', "\r\n").into_bytes()
}

fn history() -> Vec<u8> {
    let mut out = String::from("\x1b[H\x1b[2J");
    for i in 1..=3000 {
        out.push_str(&format!(
            "\x1b[3{}mline {i:05}\x1b[0m the quick brown fox jumps over the lazy dog\n",
            i % 8
        ));
    }
    pty(&out)
}

fn ls_burst() -> Vec<u8> {
    let listing = std::process::Command::new("sh")
        .arg("-c")
        .arg("ls -laR /usr/share 2>/dev/null | head -n 30000")
        .output()
        .map(|out| String::from_utf8_lossy(&out.stdout).into_owned())
        .unwrap_or_default();
    pty(&listing)
}

/// 60 full-screen frames on the alternate screen, as `tui.sh` draws them.
fn tui_frames() -> Vec<Vec<u8>> {
    let pad = "0".repeat(120);
    let mut frames = vec![pty("\x1b[?1049h")];
    for frame in 1..=60 {
        let mut out = String::from("\x1b[H");
        for row in 1..=36 {
            out.push_str(&format!(
                "\x1b[4{};30m {row:4} frame {frame:3} {pad}\x1b[K\x1b[0m\n",
                row % 7
            ));
        }
        frames.push(pty(&out));
    }
    frames.push(pty("\x1b[?1049l"));
    frames
}

fn apply(input: &EngineInput, body: &[u8]) {
    let body = wire::inflate(body).unwrap();
    for record in wire::decode(&body).unwrap() {
        match record {
            Record::Snapshot { header, vt } => {
                input.replica_reset(header.cols, header.rows);
                input.feed(vt.to_vec());
            }
            Record::Output(bytes) => {
                input.feed(bytes.to_vec());
            }
            Record::Resize(size) => {
                input.replica_resize(size.cols, size.rows);
            }
            Record::Exit(_) => {}
        }
    }
}

fn kib(bytes: usize) -> String {
    format!("{:.1} KiB", bytes as f64 / 1024.0)
}

fn snapshot_cost() {
    let host = start(COLS, ROWS, Box::new(|_| true), Box::new(|_| {})).unwrap();
    for chunk in history().chunks(16 * 1024) {
        host.input.feed(chunk.to_vec());
    }
    sync(&host.input);
    let started = Instant::now();
    let StreamPoll::Records { body, .. } = host.handle.stream_poll(0, Duration::ZERO, true, || false)
    else {
        panic!("no snapshot");
    };
    let taken = started.elapsed();
    let started = Instant::now();
    let packed = wire::deflate(&body).unwrap_or_else(|| body.clone());
    let deflated = started.elapsed();
    let started = Instant::now();
    let inflated = wire::inflate(&packed).unwrap().len();
    let inflate = started.elapsed();
    assert_eq!(inflated, body.len());
    let replica = start_replica(80, 24, EngineOptions::default(), Box::new(|_| true)).unwrap();
    let started = Instant::now();
    apply(&replica.input, &packed);
    sync(&replica.input);
    let replayed = started.elapsed();
    assert_eq!(text(&replica), text(&host));
    let rows = host.handle.stats().scrollback_rows.unwrap_or(0);
    println!(
        "snapshot, {rows} history rows: plain {} | deflate {} ({:.1}%) | take {:?}, deflate {:?}, inflate {:?}, replica replay {:?}",
        kib(body.len()),
        kib(packed.len()),
        100.0 * packed.len() as f64 / body.len() as f64,
        taken,
        deflated,
        inflate,
        replayed
    );
}

struct Totals {
    answers: usize,
    raw: usize,
    wire: usize,
    elapsed: Duration,
    deflate: Duration,
}

/// Feeds `chunks` to a host (`pace` apart) while a peer long-polls it, the
/// way `peers.rs` and `server.rs` do, and applies every answer to a replica.
fn follow(chunks: &[Vec<u8>], pace: Duration, coalesce: bool, deflate: bool) -> Totals {
    let host = start(COLS, ROWS, Box::new(|_| true), Box::new(|_| {})).unwrap();
    let replica = start_replica(80, 24, EngineOptions::default(), Box::new(|_| true)).unwrap();
    let StreamPoll::Records { body, offset } =
        host.handle.stream_poll(0, Duration::ZERO, coalesce, || false)
    else {
        panic!("no snapshot");
    };
    apply(&replica.input, &body);
    let done = Arc::new(AtomicBool::new(false));
    let started = Instant::now();
    let (answers, raw, wire_bytes, deflate_time) = std::thread::scope(|scope| {
        let feeder = {
            let done = done.clone();
            let input = host.input.clone();
            scope.spawn(move || {
                for chunk in chunks {
                    for piece in chunk.chunks(16 * 1024) {
                        input.feed(piece.to_vec());
                    }
                    if !pace.is_zero() {
                        std::thread::sleep(pace);
                    }
                }
                sync(&input);
                done.store(true, Ordering::SeqCst);
            })
        };
        let mut after = offset;
        let (mut answers, mut raw, mut wire_bytes) = (0, 0, 0);
        let mut deflate_time = Duration::ZERO;
        loop {
            let finished = done.load(Ordering::SeqCst);
            match host
                .handle
                .stream_poll(after, Duration::from_millis(200), coalesce, || false)
            {
                StreamPoll::Records { body, offset } => {
                    let started = Instant::now();
                    let sent = if deflate {
                        wire::deflate(&body).unwrap_or_else(|| body.clone())
                    } else {
                        body.clone()
                    };
                    deflate_time += started.elapsed();
                    answers += 1;
                    raw += body.len();
                    wire_bytes += sent.len();
                    apply(&replica.input, &sent);
                    after = offset;
                }
                _ if finished => break,
                _ => {}
            }
        }
        feeder.join().unwrap();
        (answers, raw, wire_bytes, deflate_time)
    });
    let elapsed = started.elapsed();
    assert_eq!(text(&replica), text(&host), "the replica ends where the host is");
    Totals {
        answers,
        raw,
        wire: wire_bytes,
        elapsed,
        deflate: deflate_time,
    }
}

fn report(name: &str, chunks: &[Vec<u8>], pace: Duration) {
    for (label, coalesce, deflate) in [("before", false, false), ("after", true, true)] {
        let totals = follow(chunks, pace, coalesce, deflate);
        println!(
            "{name}, {label}: {} answers | plain {} | on the wire {} ({:.1}%) | {:?} end to end, deflate {:?}",
            totals.answers,
            kib(totals.raw),
            kib(totals.wire),
            100.0 * totals.wire as f64 / totals.raw.max(1) as f64,
            totals.elapsed,
            totals.deflate
        );
    }
}

#[test]
#[ignore = "measurement, run by hand"]
fn stream_measure() {
    snapshot_cost();
    let burst = ls_burst();
    report(
        "ls -laR burst",
        &burst.chunks(16 * 1024).map(<[u8]>::to_vec).collect::<Vec<_>>(),
        Duration::ZERO,
    );
    // A TUI that repaints at about 60 frames per second.
    report("full-screen repaint", &tui_frames(), Duration::from_millis(16));
    // The same repaint as fast as the program can write it.
    report("full-screen repaint, unpaced", &tui_frames(), Duration::ZERO);
}
