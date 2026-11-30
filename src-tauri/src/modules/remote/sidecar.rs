//! The `tailcat` child processes: one that keeps this instance reachable by
//! its paired devices, and a short-lived one per pairing. Addresses are bearer
//! secrets, so nothing here logs a line without redacting them first.

use shared_child::SharedChild;
use std::{
    collections::VecDeque,
    ffi::OsString,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{mpsc, Arc, Mutex},
    thread,
    time::Duration,
};

const ADDRESS_TIMEOUT: Duration = Duration::from_secs(40);
const GENKEY_TIMEOUT: Duration = Duration::from_secs(30);
const STDERR_TAIL_LINES: usize = 8;
const MAX_LINE_BYTES: u64 = 4096;
const MAX_SOCKET_PATH_BYTES: usize = 100;
const REDACT_RUN_CHARS: usize = 40;

pub struct Tunnel {
    child: Arc<SharedChild>,
    pub address: String,
}

impl Tunnel {
    pub fn alive(&self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }
}

impl Drop for Tunnel {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub fn resolve_tailcat() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("TERAX_TAILCAT").map(PathBuf::from) {
        if path.is_absolute() && path.is_file() {
            return Some(path);
        }
    }
    if let Ok(path) = which::which("tailcat") {
        return Some(path);
    }
    // A GUI launch on macOS gets a bare PATH, so look where package managers
    // put it.
    let mut candidates = vec![
        PathBuf::from("/opt/homebrew/bin/tailcat"),
        PathBuf::from("/usr/local/bin/tailcat"),
        PathBuf::from("/usr/bin/tailcat"),
        PathBuf::from("/snap/bin/tailcat"),
    ];
    if let Some(home) = dirs::home_dir() {
        candidates.push(home.join(".local/bin/tailcat"));
        candidates.push(home.join("go/bin/tailcat"));
        candidates.push(home.join(".nix-profile/bin/tailcat"));
    }
    candidates.into_iter().find(|path| path.is_file())
}

pub fn valid_address(value: &str) -> bool {
    (40..=2048).contains(&value.len())
        && value.starts_with("tc")
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Blanks every long run of key material, wherever it sits in the line, so an
/// address or a key never reaches a log or an error shown in the UI.
fn redact(line: &str) -> String {
    fn flush(run: &mut String, out: &mut String) {
        if run.len() >= REDACT_RUN_CHARS {
            out.push_str("[redacted]");
        } else {
            out.push_str(run);
        }
        run.clear();
    }
    let mut out = String::with_capacity(line.len());
    let mut run = String::new();
    for c in line.chars() {
        if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
            run.push(c);
        } else {
            flush(&mut run, &mut out);
            out.push(c);
        }
    }
    flush(&mut run, &mut out);
    out
}

fn parse_listen_line(line: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(line).ok()?;
    let address = value.get("listenAddr")?.as_str()?;
    valid_address(address).then(|| address.to_string())
}

/// tailcat splits its serve arguments on commas and reads one that starts
/// with `/` as a socket path.
fn socket_arg(socket: &Path) -> Result<&str, String> {
    let text = socket
        .to_str()
        .ok_or_else(|| "The bridge socket path is not valid UTF-8".to_string())?;
    if !text.starts_with('/') || text.contains(',') || text != text.trim() {
        return Err(format!("The bridge socket path cannot be served: {text}"));
    }
    if text.len() > MAX_SOCKET_PATH_BYTES {
        return Err(format!("The bridge socket path is too long: {text}"));
    }
    Ok(text)
}

fn key_arg(key: Option<&Path>) -> OsString {
    let mut arg = OsString::from("--key=");
    match key {
        Some(path) => arg.push(path),
        None => arg.push("new"),
    }
    arg
}

fn for_each_line<R: Read>(pipe: R, mut each: impl FnMut(&str)) {
    let mut reader = BufReader::new(pipe);
    let mut line = Vec::new();
    loop {
        line.clear();
        match reader
            .by_ref()
            .take(MAX_LINE_BYTES)
            .read_until(b'\n', &mut line)
        {
            Ok(0) | Err(_) => break,
            Ok(_) => each(String::from_utf8_lossy(&line).trim_end()),
        }
    }
}

fn tail_text(tail: &Mutex<VecDeque<String>>) -> String {
    let lines = tail.lock().map(|t| t.iter().cloned().collect::<Vec<_>>());
    match lines {
        Ok(lines) if !lines.is_empty() => format!(": {}", lines.join(" | ")),
        _ => String::new(),
    }
}

/// Create the saved server key once. `--fixed-region` pins the relay region
/// into the key, so the address a phone stored stays valid across restarts.
pub fn ensure_server_key(tailcat: &Path, key: &Path) -> Result<(), String> {
    if key.is_file() {
        return Ok(());
    }
    let mut cmd = Command::new(tailcat);
    cmd.arg("genkey")
        .arg(key_arg(Some(key)))
        .arg("--fixed-region")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    crate::modules::proc::hide_console(&mut cmd);
    let child = SharedChild::spawn(&mut cmd).map_err(|e| format!("Could not start tailcat: {e}"))?;
    let stderr = child.take_stderr();
    let reader = thread::spawn(move || {
        let mut text = String::new();
        if let Some(pipe) = stderr {
            let _ = pipe.take(8 * 1024).read_to_string(&mut text);
        }
        text
    });
    match child.wait_timeout(GENKEY_TIMEOUT) {
        Ok(Some(status)) if status.success() && key.is_file() => Ok(()),
        Ok(Some(_)) => {
            let text = reader.join().unwrap_or_default();
            let last = text.lines().last().unwrap_or("no output");
            Err(format!("tailcat could not create its key: {}", redact(last)))
        }
        _ => {
            let _ = child.kill();
            let _ = child.wait();
            Err("tailcat timed out creating its key; check the network connection".to_string())
        }
    }
}

/// Start `tailcat serve` in front of the bridge socket and wait for the
/// address it listens on. `key` of `None` is an ephemeral identity; `allow` of
/// `None` admits any client that holds the address.
pub fn serve(
    tailcat: &Path,
    key: Option<&Path>,
    allow: Option<&str>,
    socket: &Path,
) -> Result<Tunnel, String> {
    let socket = socket_arg(socket)?;
    let mut cmd = Command::new(tailcat);
    cmd.arg("serve").arg("--json").arg(key_arg(key));
    if let Some(allow) = allow {
        cmd.arg(format!("--allow={allow}"));
    }
    cmd.arg(socket)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    crate::modules::proc::hide_console(&mut cmd);
    let child = Arc::new(
        SharedChild::spawn(&mut cmd).map_err(|e| format!("Could not start tailcat: {e}"))?,
    );

    let (tx, rx) = mpsc::channel::<String>();
    if let Some(stdout) = child.take_stdout() {
        let _ = thread::Builder::new()
            .name("remote-tailcat-out".to_string())
            .spawn(move || {
                let mut pending = Some(tx);
                for_each_line(stdout, |line| {
                    if pending.is_none() {
                        return;
                    }
                    if let Some(address) = parse_listen_line(line) {
                        if let Some(sender) = pending.take() {
                            let _ = sender.send(address);
                        }
                    }
                });
            });
    }
    let tail = Arc::new(Mutex::new(VecDeque::<String>::new()));
    let errors = child.take_stderr().and_then(|stderr| {
        let tail = Arc::clone(&tail);
        thread::Builder::new()
            .name("remote-tailcat-err".to_string())
            .spawn(move || {
                for_each_line(stderr, |line| {
                    if line.is_empty() {
                        return;
                    }
                    if let Ok(mut tail) = tail.lock() {
                        if tail.len() == STDERR_TAIL_LINES {
                            tail.pop_front();
                        }
                        tail.push_back(redact(line));
                    }
                });
            })
            .ok()
    });

    match rx.recv_timeout(ADDRESS_TIMEOUT) {
        Ok(address) => Ok(Tunnel { child, address }),
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            if let Some(handle) = errors {
                let _ = handle.join();
            }
            Err(format!("tailcat did not start{}", tail_text(&tail)))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ADDRESS: &str = "tcomFwWCCcjS5nKNqAod034nWoJZW0LZqDhhC8U_dKdnDRYQ8uNGFpGQEu";

    #[test]
    fn recognises_a_tailcat_address() {
        assert!(valid_address(ADDRESS));
        for bad in ["", "tc", "tcshort", "xx0123456789012345678901234567890123456789", &format!("{ADDRESS}!"), &format!("{ADDRESS} ")] {
            assert!(!valid_address(bad), "{bad}");
        }
    }

    #[test]
    fn reads_the_address_from_the_json_line_only() {
        let line = format!(r#"{{"listenAddr":"{ADDRESS}"}}"#);
        assert_eq!(parse_listen_line(&line).as_deref(), Some(ADDRESS));
        assert_eq!(parse_listen_line("# Server listening with new address"), None);
        assert_eq!(parse_listen_line(r#"{"listenAddr":"not-an-address"}"#), None);
        assert_eq!(parse_listen_line(r#"{"other":1}"#), None);
    }

    #[test]
    fn never_keeps_an_address_in_a_diagnostic_line() {
        let line = format!("# Server listening with new address: {ADDRESS}");
        let redacted = redact(&line);
        assert!(!redacted.contains(ADDRESS));
        assert!(redacted.ends_with("address: [redacted]"));
        assert_eq!(redact("derpmap fetch: timeout"), "derpmap fetch: timeout");
        assert!(!redact(&format!("addr=\"{ADDRESS}\",")).contains(ADDRESS));
    }

    #[test]
    fn serves_only_a_plain_absolute_socket_path() {
        assert_eq!(
            socket_arg(Path::new("/tmp/terax/remote.sock")),
            Ok("/tmp/terax/remote.sock")
        );
        for bad in ["relative/remote.sock", "/tmp/a,b/remote.sock", "/tmp/remote.sock "] {
            assert!(socket_arg(Path::new(bad)).is_err(), "{bad}");
        }
        let long = format!("/{}", "a".repeat(MAX_SOCKET_PATH_BYTES));
        assert!(socket_arg(Path::new(&long)).is_err());
    }

    #[test]
    fn an_ephemeral_identity_is_spelled_new() {
        assert_eq!(key_arg(None), OsString::from("--key=new"));
        assert_eq!(
            key_arg(Some(Path::new("/data/remote/server.private.json"))),
            OsString::from("--key=/data/remote/server.private.json")
        );
    }
}
