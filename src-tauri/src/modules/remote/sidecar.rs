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
    child: ManagedChild,
    pub address: String,
}

impl Tunnel {
    pub fn alive(&self) -> bool {
        self.child.alive()
    }
}

/// A `tailcat forward` to a desktop peer: a loopback port that reaches the
/// peer's bridge. Dropping it stops the process, like a [`Tunnel`].
pub struct Forward {
    child: ManagedChild,
    tail: Arc<Mutex<VecDeque<String>>>,
    pub port: u16,
}

impl Forward {
    pub fn alive(&self) -> bool {
        self.child.alive()
    }

    /// The last stderr lines, already redacted.
    pub fn diagnostics(&self) -> String {
        tail_text(&self.tail)
            .trim_start_matches(": ")
            .to_string()
    }
}

struct ManagedChild {
    process: Arc<SharedChild>,
    #[cfg(unix)]
    pids: PathBuf,
    #[cfg(windows)]
    _job: crate::modules::proc::job::ProcessJob,
}

impl ManagedChild {
    fn spawn(cmd: &mut Command, pids: PathBuf) -> Result<Self, String> {
        let process = Arc::new(
            SharedChild::spawn(cmd).map_err(|e| format!("Could not start tailcat: {e}"))?,
        );
        #[cfg(unix)]
        remember_pid(&pids, process.id());
        #[cfg(windows)]
        let _ = pids;
        #[cfg(windows)]
        let job = crate::modules::proc::job::ProcessJob::create_for(process.id())
            .map_err(|e| {
                let _ = process.kill();
                let _ = process.wait();
                format!("Could not supervise the tailcat process: {e}")
            })?;
        Ok(Self {
            process,
            #[cfg(unix)]
            pids,
            #[cfg(windows)]
            _job: job,
        })
    }

    fn alive(&self) -> bool {
        matches!(self.process.try_wait(), Ok(None))
    }
}

/// Callers drop tunnels under a state lock, so leave the wait to a thread.
impl Drop for ManagedChild {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let process = Arc::clone(&self.process);
        #[cfg(unix)]
        let pids = self.pids.clone();
        let reaped = thread::Builder::new()
            .name("remote-tailcat-reap".to_string())
            .spawn(move || {
                let _ = process.wait();
                #[cfg(unix)]
                forget_pid(&pids, process.id());
            });
        #[cfg(unix)]
        if reaped.is_err() {
            forget_pid(&self.pids, self.process.id());
        }
        #[cfg(windows)]
        let _ = reaped;
    }
}

#[cfg(unix)]
static PID_REGISTRY: Mutex<()> = Mutex::new(());
#[cfg(unix)]
static REAPED: std::sync::Once = std::sync::Once::new();
#[cfg(unix)]
static REAPED_FORWARDS: std::sync::Once = std::sync::Once::new();

/// Where the tunnels of this profile record their process ids. A Terax that
/// dies without running its exit path (a crash, a SIGKILL) cannot stop its
/// children, and a leftover `serve` with the same key fights the next one for
/// the same identity at the relay; the next start reaps them from here.
pub fn pid_file(socket: &Path) -> PathBuf {
    socket.with_file_name("remote-tailcat.pids")
}

#[cfg(unix)]
fn read_pids(file: &Path) -> Vec<u32> {
    std::fs::read_to_string(file)
        .unwrap_or_default()
        .lines()
        .filter_map(|line| line.trim().parse().ok())
        .collect()
}

#[cfg(unix)]
fn write_pids(file: &Path, pids: &[u32]) {
    if pids.is_empty() {
        let _ = std::fs::remove_file(file);
        return;
    }
    let text: String = pids.iter().map(|pid| format!("{pid}\n")).collect();
    let _ = std::fs::write(file, text);
}

#[cfg(unix)]
fn remember_pid(file: &Path, pid: u32) {
    let _guard = PID_REGISTRY.lock().unwrap_or_else(|p| p.into_inner());
    let mut pids = read_pids(file);
    if !pids.contains(&pid) {
        pids.push(pid);
    }
    write_pids(file, &pids);
}

#[cfg(unix)]
fn forget_pid(file: &Path, pid: u32) {
    let _guard = PID_REGISTRY.lock().unwrap_or_else(|p| p.into_inner());
    let mut pids = read_pids(file);
    pids.retain(|known| *known != pid);
    write_pids(file, &pids);
}

/// Pids are reused, so only a process that is still a tailcat is stopped.
#[cfg(unix)]
fn is_tailcat(pid: u32) -> bool {
    Command::new("/bin/ps")
        .args(["-o", "comm=", "-p", &pid.to_string()])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()
        .filter(|out| out.status.success())
        .is_some_and(|out| {
            String::from_utf8_lossy(&out.stdout)
                .trim()
                .rsplit('/')
                .next()
                .is_some_and(|name| name == "tailcat")
        })
}

/// Runs once per process: later starts must not stop this run's own tunnels.
#[cfg(unix)]
pub fn reap_orphans_once(file: &Path) {
    REAPED.call_once(|| reap_orphans(file));
}

/// The same for the forwards to desktop peers, which keep their own registry
/// so the bridge's reaping and theirs never stop each other's children.
#[cfg(unix)]
pub fn reap_forward_orphans_once(file: &Path) {
    REAPED_FORWARDS.call_once(|| reap_orphans(file));
}

#[cfg(unix)]
fn reap_orphans(file: &Path) {
    let _guard = PID_REGISTRY.lock().unwrap_or_else(|p| p.into_inner());
    stop_listed(file);
    let _ = std::fs::remove_file(file);
}

/// Stops every tailcat a registry lists, for a process about to exit without
/// its normal exit path. It never waits for the registry lock, which a stuck
/// thread may hold, and leaves the file for the next start to check again.
#[cfg(unix)]
pub fn stop_registered_now(file: &Path) {
    let _guard = PID_REGISTRY.try_lock();
    stop_listed(file);
}

#[cfg(unix)]
fn stop_listed(file: &Path) {
    for pid in read_pids(file) {
        let Ok(raw) = i32::try_from(pid) else {
            continue;
        };
        if raw > 1 && is_tailcat(pid) {
            log::warn!("remote: stopping a tailcat left by a previous run (pid {pid})");
            // SAFETY: plain syscall on a pid that was just checked to be tailcat.
            unsafe {
                libc::kill(raw, libc::SIGTERM);
            }
        }
    }
}

/// The tailcat a built app carries next to its own executable
/// (`bundle.externalBin`, see scripts/tailcat.mjs): `Contents/MacOS/tailcat`
/// on macOS, beside the binary on Linux and Windows.
const TAILCAT_BINARY: &str = if cfg!(windows) { "tailcat.exe" } else { "tailcat" };

fn bundled_tailcat() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let path = exe.parent()?.join(TAILCAT_BINARY);
    path.is_file().then_some(path)
}

/// Where tailcat is: `TERAX_TAILCAT` when set, else the one bundled with the
/// app (pinned, the version the Android app carries too), else one installed
/// on the system.
pub fn resolve_tailcat() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("TERAX_TAILCAT").map(PathBuf::from) {
        if path.is_absolute() && path.is_file() {
            return Some(path);
        }
    }
    if let Some(path) = bundled_tailcat() {
        return Some(path);
    }
    if let Ok(path) = which::which(TAILCAT_BINARY) {
        return Some(path);
    }
    #[cfg(windows)]
    {
        None
    }
    // A GUI launch on macOS gets a bare PATH, so look where package managers
    // put it.
    #[cfg(unix)]
    {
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
pub fn redact(line: &str) -> String {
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

/// tailcat splits targets on commas. The explicit scheme accepts drive paths.
fn socket_arg(socket: &Path) -> Result<String, String> {
    let text = socket
        .to_str()
        .ok_or_else(|| "The bridge socket path is not valid UTF-8".to_string())?;
    if !socket.is_absolute() || text.contains(',') || text != text.trim() {
        return Err(format!("The bridge socket path cannot be served: {text}"));
    }
    if text.len() > MAX_SOCKET_PATH_BYTES {
        return Err(format!("The bridge socket path is too long: {text}"));
    }
    Ok(format!("unix:{text}"))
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
    let mut cmd = Command::new(tailcat);
    cmd.arg("serve").arg("--json").arg(key_arg(key));
    if let Some(allow) = allow {
        cmd.arg(format!("--allow={allow}"));
    }
    cmd.arg(socket_arg(socket)?)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    crate::modules::proc::hide_console(&mut cmd);
    let child = ManagedChild::spawn(&mut cmd, pid_file(socket))?;

    let (tx, rx) = mpsc::channel::<String>();
    if let Some(stdout) = child.process.take_stdout() {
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
    let errors = child.process.take_stderr().and_then(|stderr| {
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
            let _ = child.process.kill();
            let _ = child.process.wait();
            if let Some(handle) = errors {
                let _ = handle.join();
            }
            Err(format!("tailcat did not start{}", tail_text(&tail)))
        }
    }
}

/// `tailcat genkey --client --key=<file>`: a new client identity for the
/// forwards to desktop peers. Answers the public key it prints, which a host
/// puts in its `--allow` list. Any file already at `key` is replaced.
pub fn generate_client_key(tailcat: &Path, key: &Path) -> Result<String, String> {
    if key.exists() {
        std::fs::remove_file(key).map_err(|e| format!("Could not replace the client key: {e}"))?;
    }
    let mut cmd = Command::new(tailcat);
    cmd.arg("genkey")
        .arg("--client")
        .arg(key_arg(Some(key)))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    crate::modules::proc::hide_console(&mut cmd);
    let child = SharedChild::spawn(&mut cmd).map_err(|e| format!("Could not start tailcat: {e}"))?;
    let stdout = child.take_stdout();
    let stderr = child.take_stderr();
    let out_reader = thread::spawn(move || {
        let mut text = String::new();
        if let Some(pipe) = stdout {
            let _ = pipe.take(8 * 1024).read_to_string(&mut text);
        }
        text
    });
    let err_reader = thread::spawn(move || {
        let mut text = String::new();
        if let Some(pipe) = stderr {
            let _ = pipe.take(8 * 1024).read_to_string(&mut text);
        }
        text
    });
    match child.wait_timeout(GENKEY_TIMEOUT) {
        Ok(Some(status)) if status.success() && key.is_file() => {
            let text = out_reader.join().unwrap_or_default();
            text.lines()
                .map(str::trim)
                .find(|line| super::devices::valid_client_key(line))
                .map(str::to_string)
                .ok_or_else(|| {
                    let _ = std::fs::remove_file(key);
                    "tailcat did not print the client key".to_string()
                })
        }
        Ok(Some(_)) => {
            let _ = std::fs::remove_file(key);
            let text = err_reader.join().unwrap_or_default();
            let last = text.lines().last().unwrap_or("no output");
            Err(format!("tailcat could not create the client key: {}", redact(last)))
        }
        _ => {
            let _ = child.kill();
            let _ = child.wait();
            let _ = std::fs::remove_file(key);
            Err("tailcat timed out creating the client key".to_string())
        }
    }
}

/// Start `tailcat forward --key=<key> <address> <port>:80`. It does not wait
/// for the tunnel: callers retry their first request while it comes up, as the
/// Android client does.
pub fn forward(
    tailcat: &Path,
    key: &Path,
    address: &str,
    port: u16,
    pids: &Path,
) -> Result<Forward, String> {
    if !valid_address(address) {
        return Err("The peer address is not a valid tailcat address".to_string());
    }
    if port == 0 {
        return Err("No local port for the tunnel".to_string());
    }
    if !key.is_file() {
        return Err("This Terax has no client key; pair the peer again".to_string());
    }
    let mut cmd = Command::new(tailcat);
    cmd.arg("forward")
        .arg(key_arg(Some(key)))
        .arg(address)
        .arg(format!("{port}:80"))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    crate::modules::proc::hide_console(&mut cmd);
    let child = ManagedChild::spawn(&mut cmd, pids.to_path_buf())?;
    let tail = Arc::new(Mutex::new(VecDeque::<String>::new()));
    if let Some(stderr) = child.process.take_stderr() {
        let tail = Arc::clone(&tail);
        let _ = thread::Builder::new()
            .name("remote-forward-err".to_string())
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
            });
    }
    Ok(Forward {
        child,
        tail,
        port,
    })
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
        #[cfg(unix)]
        let path = "/tmp/terax/remote.sock";
        #[cfg(windows)]
        let path = r"C:\Users\Andrés\AppData\Local\terax-ai\remote\bridge.sock";
        assert_eq!(
            socket_arg(Path::new(path)),
            Ok(format!("unix:{path}"))
        );
        for bad in ["relative/remote.sock".to_string(), format!("{path},"), format!("{path} ")] {
            assert!(socket_arg(Path::new(&bad)).is_err(), "{bad}");
        }
        let long = format!("{path}{}", "a".repeat(MAX_SOCKET_PATH_BYTES));
        assert!(socket_arg(Path::new(&long)).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn the_pid_registry_adds_and_removes_each_tunnel_once() {
        let dir = tempfile::tempdir().expect("tempdir");
        let file = pid_file(&dir.path().join("remote.sock"));
        remember_pid(&file, 10);
        remember_pid(&file, 11);
        remember_pid(&file, 10);
        assert_eq!(read_pids(&file), vec![10, 11]);
        forget_pid(&file, 10);
        assert_eq!(read_pids(&file), vec![11]);
        forget_pid(&file, 11);
        assert!(!file.exists());
    }

    #[cfg(unix)]
    #[test]
    fn reaping_never_stops_a_process_that_is_not_tailcat() {
        let dir = tempfile::tempdir().expect("tempdir");
        let file = pid_file(&dir.path().join("remote.sock"));
        let mut child = Command::new("/bin/sleep").arg("30").spawn().expect("sleep");
        write_pids(&file, &[child.id(), 0, 1]);
        reap_orphans(&file);
        assert!(matches!(child.try_wait(), Ok(None)), "sleep must survive");
        assert!(!file.exists());
        let _ = child.kill();
        let _ = child.wait();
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
