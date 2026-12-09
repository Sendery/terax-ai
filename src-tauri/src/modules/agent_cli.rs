//! Headless wrapper around installed coding-agent CLIs (Claude Code, Codex,
//! cursor-agent, OpenCode). The webview never spawns processes itself: it asks
//! this module to detect which binaries exist and to run one in headless
//! streaming mode, with stdout lines relayed verbatim over a Tauri `Channel`.
//! Per-CLI event parsing lives on the frontend (one parser per CLI); Rust stays
//! a generic, injection-safe spawner so adding a CLI never touches Rust.

use std::collections::HashMap;
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, UNIX_EPOCH};

use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use shared_child::SharedChild;
use tauri::ipc::Channel;

use crate::modules::workspace::{authorize_spawn_cwd, WorkspaceEnv, WorkspaceRegistry};

type ChildMap = Arc<Mutex<HashMap<u32, Arc<SharedChild>>>>;

#[derive(Default)]
pub struct AgentCliState {
    children: ChildMap,
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AgentCliEvent {
    /// One line of stdout (typically a single JSON event from the CLI).
    Stdout { line: String },
    /// One line of stderr (diagnostics, progress, auth prompts).
    Stderr { line: String },
    /// Process exited. `code` is None if terminated by signal.
    Exit { code: Option<i32> },
    /// Spawn or wiring failure before/while running.
    Error { message: String },
}

/// PATH as seen by the user's login shell. A GUI-launched app inherits a
/// minimal PATH that usually omits `~/.local/bin`, `~/.npm-global/bin`, nvm,
/// etc. We resolve the real PATH once and reuse it for both detection and
/// spawning so the agent (and the tools it shells out to) behave as in a
/// terminal. Falls back to the inherited PATH if the probe fails.
pub(crate) fn login_path() -> &'static str {
    static CACHE: OnceLock<String> = OnceLock::new();
    CACHE.get_or_init(|| {
        if let Some(p) = probe_login_path() {
            let trimmed = p.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
        std::env::var("PATH").unwrap_or_default()
    })
}

#[cfg(unix)]
fn probe_login_path() -> Option<String> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
    let out = Command::new(shell)
        .arg("-lc")
        .arg("printf %s \"$PATH\"")
        .stdin(Stdio::null())
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).into_owned())
}

#[cfg(windows)]
fn probe_login_path() -> Option<String> {
    // Windows GUI apps inherit the full user+system PATH already.
    None
}

#[cfg(windows)]
fn executable_exts() -> Vec<String> {
    std::env::var("PATHEXT")
        .unwrap_or_else(|_| ".EXE;.CMD;.BAT;.COM".into())
        .split(';')
        .filter(|s| !s.is_empty())
        .map(|s| s.trim_start_matches('.').to_ascii_lowercase())
        .collect()
}

/// Resolve a bare binary name to an absolute path by scanning `login_path()`.
/// Mirrors `command -v` semantics without spawning a shell per lookup.
///
/// On Windows a bare name only matches a `PATHEXT` file: npm drops an
/// extensionless POSIX `sh` shim (`claude`, `codex`) next to `claude.cmd`,
/// and handing that one to `CreateProcess` fails with os error 193
/// ("%1 is not a valid Win32 application").
pub(crate) fn resolve_bin(bin: &str) -> Option<PathBuf> {
    if bin.is_empty() {
        return None;
    }
    // An explicit path is used as-is when it points at a real file.
    if bin.contains('/') || bin.contains('\\') {
        let p = PathBuf::from(bin);
        return p.is_file().then_some(p);
    }
    resolve_in(bin, login_path())
}

fn resolve_in(bin: &str, search_path: &str) -> Option<PathBuf> {
    let sep = if cfg!(windows) { ';' } else { ':' };
    for dir in search_path.split(sep).filter(|s| !s.trim().is_empty()) {
        let dir = PathBuf::from(dir.trim().trim_matches('"'));
        #[cfg(windows)]
        {
            if PathBuf::from(bin).extension().is_some() && dir.join(bin).is_file() {
                return Some(dir.join(bin));
            }
            for ext in executable_exts() {
                let cand = dir.join(format!("{bin}.{ext}"));
                if cand.is_file() {
                    return Some(cand);
                }
            }
        }
        #[cfg(not(windows))]
        {
            let base = dir.join(bin);
            if base.is_file() {
                return Some(base);
            }
        }
    }
    None
}

/// How to start a resolved binary without a shell in between.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Launch {
    pub program: PathBuf,
    /// Arguments that go before the caller's own (a script for `node`).
    pub prefix: Vec<OsString>,
}

impl Launch {
    pub(crate) fn command(&self) -> Command {
        let mut cmd = Command::new(&self.program);
        cmd.args(&self.prefix);
        cmd
    }
}

/// Resolve `bin` to something `CreateProcess` can start directly. npm's
/// `.cmd` shims are unwrapped to the `.exe` or `node script.js` they call:
/// running them through `cmd.exe` re-parses every argument, which mangles
/// JSON (`claude mcp add-json`), `%` and non-ASCII paths.
pub(crate) fn resolve_launch(bin: &str) -> Option<Launch> {
    let program = resolve_bin(bin)?;
    #[cfg(windows)]
    if let Some(launch) = unwrap_cmd_shim(&program) {
        return Some(launch);
    }
    Some(Launch { program, prefix: Vec::new() })
}

/// The target of an npm `cmd-shim`: the quoted `"%dp0%\..."` path on its
/// launch line, either an executable or a JavaScript file run by node.
#[cfg(any(windows, test))]
fn parse_cmd_shim(shim_dir: &std::path::Path, text: &str) -> Option<(PathBuf, bool)> {
    let line = text
        .lines()
        .rev()
        .find(|l| l.contains("%dp0%") && l.contains("%*"))?;
    let mut target = None;
    for quoted in line.split('"').skip(1).step_by(2) {
        let lower = quoted.to_ascii_lowercase();
        if let Some(rest) = lower.strip_prefix("%dp0%") {
            if rest.ends_with(".exe") || rest.ends_with(".js") || rest.ends_with(".cjs") || rest.ends_with(".mjs") {
                target = Some(quoted[5..].trim_start_matches(['\\', '/']).to_string());
            }
        }
    }
    let rel = target?;
    let path = rel
        .split(['\\', '/'])
        .filter(|p| !p.is_empty())
        .fold(shim_dir.to_path_buf(), |acc, part| acc.join(part));
    let is_script = !rel.to_ascii_lowercase().ends_with(".exe");
    Some((path, is_script))
}

#[cfg(windows)]
fn unwrap_cmd_shim(program: &std::path::Path) -> Option<Launch> {
    let ext = program.extension()?.to_string_lossy().to_ascii_lowercase();
    if ext != "cmd" && ext != "bat" {
        return None;
    }
    let meta = std::fs::metadata(program).ok()?;
    if meta.len() > 64 * 1024 {
        return None;
    }
    let text = std::fs::read_to_string(program).ok()?;
    let dir = program.parent()?;
    let (target, is_script) = parse_cmd_shim(dir, &text)?;
    if !target.is_file() {
        return None;
    }
    if !is_script {
        return Some(Launch { program: target, prefix: Vec::new() });
    }
    let bundled = dir.join("node.exe");
    let node = if bundled.is_file() { bundled } else { resolve_bin("node")? };
    Some(Launch { program: node, prefix: vec![target.into_os_string()] })
}

/// Map each requested binary name to its absolute path, or `None` if not found.
#[tauri::command]
pub async fn agent_cli_which(bins: Vec<String>) -> HashMap<String, Option<String>> {
    bins.into_iter()
        .map(|b| {
            let resolved = resolve_bin(&b).map(|p| p.to_string_lossy().into_owned());
            (b, resolved)
        })
        .collect()
}

/// Identifies the installed build of a CLI without running it: the resolved
/// binary with symlinks followed (a Homebrew upgrade changes the path), its
/// size and its modification time. A model list cached for one build is
/// fetched again when this changes. Only a bare binary name is accepted.
#[tauri::command]
pub async fn agent_cli_fingerprint(bin: String) -> Option<String> {
    if !is_bare_bin_name(&bin) {
        return None;
    }
    fingerprint_of(&resolve_bin(&bin)?)
}

fn is_bare_bin_name(bin: &str) -> bool {
    !bin.is_empty()
        && bin.len() <= 64
        && !bin.starts_with('.')
        && bin.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

fn fingerprint_of(path: &Path) -> Option<String> {
    let real = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let meta = std::fs::metadata(&real).ok()?;
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis());
    Some(format!("{}|{}|{}", real.display(), meta.len(), modified))
}

/// How long the exit event waits for the output readers to drain.
const READER_DRAIN_TIMEOUT: Duration = Duration::from_secs(2);

/// Lines a child wrote just before exiting can still be in its pipes when
/// `wait` returns, and the exit event would then overtake them (a model list
/// printed as one line arrives after the caller stopped listening). A
/// grandchild that inherited a pipe can hold it open indefinitely, so the
/// wait is bounded.
fn wait_for_readers(done: &Receiver<()>, readers: usize, timeout: Duration) {
    let deadline = Instant::now() + timeout;
    for _ in 0..readers {
        let left = deadline.saturating_duration_since(Instant::now());
        if done.recv_timeout(left).is_err() {
            break;
        }
    }
}

/// Upper bound for a prompt handed over stdin. A flattened chat transcript can
/// be large, but nothing a chat composes comes near this.
const MAX_STDIN_BYTES: usize = 8 * 1024 * 1024;
const MAX_CLAUDE_JSON_BYTES: usize = 24 * 1024 * 1024;
const MAX_CLI_IMAGE_BYTES: usize = 10 * 1024 * 1024;
const MAX_CLI_IMAGES: usize = 20;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AgentCliImage {
    media_type: String,
    data: String,
}

pub(crate) fn image_extension(media_type: &str, bytes: &[u8]) -> Option<&'static str> {
    match media_type {
        "image/png" if bytes.starts_with(b"\x89PNG\r\n\x1a\n") => Some("png"),
        "image/jpeg" if bytes.starts_with(b"\xff\xd8\xff") => Some("jpg"),
        "image/gif" if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") => Some("gif"),
        "image/webp" if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") => Some("webp"),
        _ => None,
    }
}

fn stage_cli_images(
    bin: &str,
    args: &[String],
    images: Vec<AgentCliImage>,
) -> Result<Option<(tempfile::TempDir, Vec<OsString>)>, String> {
    if images.is_empty() {
        return Ok(None);
    }
    let prefix = match bin {
        "pi" => "@",
        "codex" if args.first().is_some_and(|arg| arg == "exec") => "--image=",
        _ => return Err("This CLI does not support image files.".into()),
    };
    if images.len() > MAX_CLI_IMAGES {
        return Err("Attach up to 20 images per message.".into());
    }
    let directory = tempfile::tempdir().map_err(|e| e.to_string())?;
    let mut image_args = Vec::with_capacity(images.len());
    let mut total = 0;
    for (index, image) in images.into_iter().enumerate() {
        if image.data.len() > (MAX_CLI_IMAGE_BYTES - total).div_ceil(3) * 4 {
            return Err("Image attachments must total 10 MB or less.".into());
        }
        let bytes = STANDARD.decode(image.data).map_err(|_| "Invalid image data.")?;
        total += bytes.len();
        if total > MAX_CLI_IMAGE_BYTES {
            return Err("Image attachments must total 10 MB or less.".into());
        }
        let extension = image_extension(&image.media_type, &bytes).ok_or("Unsupported or invalid image file.")?;
        let path = directory.path().join(format!("image-{}.{}", index + 1, extension));
        std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
        let mut arg = OsString::from(prefix);
        arg.push(path);
        image_args.push(arg);
    }
    Ok(Some((directory, image_args)))
}

/// Environment that lets a spawned agent reach this instance's Pi bridge. The
/// Pi-Terax extension only registers its control tools inside a Terax
/// terminal or under `TERAX_FORCE=1`; the discovery path pins it to this
/// instance rather than whichever one last wrote the shared file.
fn bridge_env(discovery: Option<PathBuf>) -> Vec<(&'static str, String)> {
    let mut env = vec![("TERAX_FORCE", "1".to_string()), ("TERAX_SURFACE", "chat".to_string())];
    if let Some(path) = discovery {
        env.push(("TERAX_PI_DISCOVERY", path.to_string_lossy().into_owned()));
    }
    env
}

/// Optional extras for one spawn, grouped so the command signature stays small.
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentCliSpawnOptions {
    /// Written to the child's stdin, then closed. Absent means stdin is null.
    #[serde(default)]
    pub stdin: Option<String>,
    #[serde(default)]
    images: Vec<AgentCliImage>,
    /// Hand the child this instance's Pi bridge (see `bridge_env`).
    #[serde(default)]
    pub bridge: bool,
}

/// Spawn a CLI agent in headless mode. `argv[0]` is the binary (bare name or
/// absolute path); the remaining entries are passed verbatim as separate
/// arguments (no shell, so the prompt cannot inject). Streams stdout/stderr
/// lines over `on_event` and resolves once the child has been launched; the
/// `Exit` event marks completion. `id` is a frontend-chosen handle for cancel.
// Two of the arguments are Tauri-injected state, not caller input.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn agent_cli_spawn(
    id: u32,
    argv: Vec<String>,
    cwd: Option<String>,
    workspace: Option<WorkspaceEnv>,
    options: Option<AgentCliSpawnOptions>,
    on_event: Channel<AgentCliEvent>,
    registry: tauri::State<'_, WorkspaceRegistry>,
    state: tauri::State<'_, AgentCliState>,
) -> Result<(), String> {
    let Some((bin, args)) = argv.split_first() else {
        return Err("empty argv".into());
    };
    if bin.trim().is_empty() {
        return Err("empty binary".into());
    }

    let AgentCliSpawnOptions { stdin, bridge, images } = options.unwrap_or_default();
    let stdin_limit = if bin == "claude" && args.windows(2).any(|pair| pair == ["--input-format", "stream-json"]) {
        MAX_CLAUDE_JSON_BYTES
    } else {
        MAX_STDIN_BYTES
    };
    if stdin.as_ref().is_some_and(|text| text.len() > stdin_limit) {
        return Err("prompt is too large".into());
    }

    let workspace = WorkspaceEnv::from_option(workspace);
    authorize_spawn_cwd(&registry, cwd.as_deref(), &workspace)?;

    let launch = resolve_launch(bin).ok_or_else(|| format!("{bin} not found on PATH"))?;

    let attachments = stage_cli_images(bin, args, images)?;
    let mut cmd = launch.command();
    match &attachments {
        Some((_, image_args)) if bin == "codex" => {
            cmd.arg(&args[0]).args(image_args).args(&args[1..]);
        }
        Some((_, image_args)) => {
            cmd.args(args).args(image_args);
        }
        None => {
            cmd.args(args);
        }
    }
    cmd.env("PATH", login_path())
        .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(dir) = cwd.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        cmd.current_dir(dir);
    }
    if bridge {
        for (key, value) in bridge_env(crate::modules::pi::cache_file_path().ok()) {
            cmd.env(key, value);
        }
    }
    crate::modules::proc::hide_console(&mut cmd);

    let child = Arc::new(SharedChild::spawn(&mut cmd).map_err(|e| {
        log::warn!("agent_cli_spawn failed for {bin}: {e}");
        e.to_string()
    })?);

    if let (Some(text), Some(mut pipe)) = (stdin, child.take_stdin()) {
        // Written off-thread so a child that reads slowly never blocks the
        // command; dropping the pipe closes stdin, which ends the prompt.
        thread::spawn(move || {
            let _ = pipe.write_all(text.as_bytes());
        });
    }

    let stdout_pipe = child.take_stdout();
    let stderr_pipe = child.take_stderr();
    state.children.lock().unwrap().insert(id, Arc::clone(&child));

    let (done_tx, done_rx) = mpsc::channel::<()>();
    let mut readers = 0;
    for (pipe, stdout) in [
        (stdout_pipe.map(|p| Box::new(p) as Box<dyn std::io::Read + Send>), true),
        (stderr_pipe.map(|p| Box::new(p) as Box<dyn std::io::Read + Send>), false),
    ] {
        let Some(pipe) = pipe else { continue };
        readers += 1;
        let ch = on_event.clone();
        let done = done_tx.clone();
        thread::spawn(move || {
            stream_lines(pipe, &ch, stdout);
            let _ = done.send(());
        });
    }
    drop(done_tx);

    let waiter = Arc::clone(&child);
    let children = Arc::clone(&state.children);
    thread::spawn(move || {
        let code = waiter.wait().ok().and_then(|s| s.code());
        wait_for_readers(&done_rx, readers, READER_DRAIN_TIMEOUT);
        drop(attachments);
        let _ = on_event.send(AgentCliEvent::Exit { code });
        children.lock().unwrap().remove(&id);
    });

    Ok(())
}

/// Kill a running agent by its spawn `id`. No-op if already gone.
#[tauri::command]
pub async fn agent_cli_kill(id: u32, state: tauri::State<'_, AgentCliState>) -> Result<(), String> {
    let child = state.children.lock().unwrap().remove(&id);
    if let Some(child) = child {
        let _ = child.kill();
    }
    Ok(())
}

/// The provider, model and thinking level Pi starts with when no `--model` is
/// given, as recorded in its global settings.
#[derive(Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PiDefaults {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_thinking_level: Option<String>,
}

const MAX_PI_SETTINGS_BYTES: u64 = 256 * 1024;
const MAX_PI_DEFAULT_LEN: usize = 200;

fn clean_pi_default(value: Option<String>) -> Option<String> {
    let value = value?.trim().to_string();
    let printable = value.chars().all(|c| !c.is_control());
    (!value.is_empty() && value.len() <= MAX_PI_DEFAULT_LEN && printable).then_some(value)
}

/// Pull the three default fields out of Pi's settings file, ignoring every
/// other key (package sources, tokens, paths) so nothing else leaves the file.
fn parse_pi_defaults(raw: &str) -> Option<PiDefaults> {
    let parsed: PiDefaults = serde_json::from_str(raw).ok()?;
    let cleaned = PiDefaults {
        default_provider: clean_pi_default(parsed.default_provider),
        default_model: clean_pi_default(parsed.default_model),
        default_thinking_level: clean_pi_default(parsed.default_thinking_level),
    };
    (cleaned != PiDefaults::default()).then_some(cleaned)
}

fn pi_settings_path() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("PI_CODING_AGENT_DIR").filter(|d| !d.is_empty()) {
        return Some(PathBuf::from(dir).join("settings.json"));
    }
    Some(dirs::home_dir()?.join(".pi").join("agent").join("settings.json"))
}

/// Pi's own default model, so the chat can say which model "Pi default" means.
/// `None` when Pi is not set up or the file is unreadable.
#[tauri::command]
pub async fn agent_cli_pi_defaults() -> Option<PiDefaults> {
    let path = pi_settings_path()?;
    let meta = std::fs::metadata(&path).ok()?;
    if !meta.is_file() || meta.len() > MAX_PI_SETTINGS_BYTES {
        return None;
    }
    parse_pi_defaults(&std::fs::read_to_string(&path).ok()?)
}

const MAX_AGY_SETTINGS_BYTES: u64 = 1024 * 1024;

fn agy_settings_path() -> Option<PathBuf> {
    Some(
        dirs::home_dir()?
            .join(".gemini")
            .join("antigravity-cli")
            .join("settings.json"),
    )
}

/// The `permissions` block of Antigravity's settings, reduced to its lists of
/// rule strings. `agy --settings` replaces that block for the session, so the
/// chat must start from the user's own rules and only add Terax's.
pub fn parse_agy_permissions(raw: &str) -> Option<serde_json::Value> {
    let doc: serde_json::Value = serde_json::from_str(raw).ok()?;
    let doc = doc.as_object()?;
    let Some(perms) = doc.get("permissions") else {
        return Some(serde_json::json!({}));
    };
    let perms = perms.as_object()?;
    let mut out = serde_json::Map::new();
    for (key, value) in perms {
        let list = value.as_array()?;
        let rules: Option<Vec<serde_json::Value>> = list
            .iter()
            .map(|rule| rule.as_str().map(|s| serde_json::Value::String(s.to_string())))
            .collect();
        out.insert(key.clone(), serde_json::Value::Array(rules?));
    }
    Some(serde_json::Value::Object(out))
}

/// `Some({})` when Antigravity has no settings yet; `None` when they exist
/// but cannot be read safely, so the caller leaves them untouched.
#[tauri::command]
pub async fn agent_cli_agy_permissions() -> Option<serde_json::Value> {
    let path = agy_settings_path()?;
    let Ok(meta) = std::fs::metadata(&path) else {
        return Some(serde_json::json!({}));
    };
    if !meta.is_file() || meta.len() > MAX_AGY_SETTINGS_BYTES {
        return None;
    }
    let raw = std::fs::read_to_string(&path).ok()?;
    if raw.trim().is_empty() {
        return Some(serde_json::json!({}));
    }
    parse_agy_permissions(&raw)
}

fn stream_lines<R: std::io::Read>(pipe: R, ch: &Channel<AgentCliEvent>, stdout: bool) {
    let reader = BufReader::new(pipe);
    for line in reader.lines() {
        let Ok(line) = line else { break };
        let event = if stdout {
            AgentCliEvent::Stdout { line }
        } else {
            AgentCliEvent::Stderr { line }
        };
        if ch.send(event).is_err() {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fingerprint_changes_when_the_binary_is_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let bin = dir.path().join("codex");
        std::fs::write(&bin, b"v1").unwrap();
        let first = fingerprint_of(&bin).unwrap();
        assert_eq!(fingerprint_of(&bin).unwrap(), first);
        std::fs::write(&bin, b"version two").unwrap();
        assert_ne!(fingerprint_of(&bin).unwrap(), first);
        assert!(fingerprint_of(&dir.path().join("missing")).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn fingerprint_follows_a_symlinked_install() {
        let dir = tempfile::tempdir().unwrap();
        let cellar = dir.path().join("0.175.0");
        std::fs::create_dir(&cellar).unwrap();
        std::fs::write(cellar.join("codex"), b"bin").unwrap();
        let link = dir.path().join("codex");
        std::os::unix::fs::symlink(cellar.join("codex"), &link).unwrap();
        assert!(fingerprint_of(&link).unwrap().contains("0.175.0"));
    }

    #[test]
    fn fingerprint_takes_only_a_bare_binary_name() {
        assert!(is_bare_bin_name("codex"));
        assert!(is_bare_bin_name("cursor-agent"));
        for bad in ["", "../codex", "/usr/bin/codex", ".hidden", "a b", "c:\\x"] {
            assert!(!is_bare_bin_name(bad), "{bad}");
        }
    }

    #[test]
    fn exit_waits_for_readers_that_finish() {
        let (tx, rx) = mpsc::channel();
        let late = tx.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(50));
            let _ = late.send(());
        });
        tx.send(()).unwrap();
        let start = Instant::now();
        wait_for_readers(&rx, 2, Duration::from_secs(5));
        assert!(start.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn exit_does_not_wait_forever_for_a_pipe_held_open() {
        let (tx, rx) = mpsc::channel::<()>();
        let start = Instant::now();
        wait_for_readers(&rx, 1, Duration::from_millis(100));
        assert!(start.elapsed() >= Duration::from_millis(100));
        drop(tx);
    }

    #[test]
    fn stages_only_validated_image_bytes_in_a_scoped_directory() {
        let image = || AgentCliImage {
            media_type: "image/png".into(),
            data: "iVBORw0KGgo=".into(),
        };
        let (directory, args) = stage_cli_images("pi", &[], vec![image()]).unwrap().unwrap();
        let path = directory.path().join("image-1.png");
        assert_eq!(std::fs::read(&path).unwrap(), b"\x89PNG\r\n\x1a\n");
        assert_eq!(args, [OsString::from(format!("@{}", path.display()))]);
        drop(directory);
        assert!(!path.exists());
        assert!(stage_cli_images("claude", &[], vec![image()]).is_err());
        let invalid = AgentCliImage { media_type: "image/jpeg".into(), ..image() };
        assert!(stage_cli_images("codex", &["exec".into()], vec![invalid]).is_err());
    }

    #[test]
    fn agy_permissions_keep_only_rule_lists() {
        let raw = r#"{"model":"x","trustedWorkspaces":["/a"],"permissions":{"allow":["command(ls)"],"deny":[]}}"#;
        assert_eq!(
            parse_agy_permissions(raw),
            Some(serde_json::json!({"allow": ["command(ls)"], "deny": []}))
        );
        assert_eq!(
            parse_agy_permissions(r#"{"model":"x"}"#),
            Some(serde_json::json!({}))
        );
    }

    #[test]
    fn agy_permissions_of_an_unexpected_shape_are_left_alone() {
        assert_eq!(parse_agy_permissions("not json"), None);
        assert_eq!(parse_agy_permissions(r#"{"permissions":{"allow":"ls"}}"#), None);
        assert_eq!(parse_agy_permissions(r#"{"permissions":{"allow":[1]}}"#), None);
        assert_eq!(parse_agy_permissions("[]"), None);
    }

    #[test]
    fn login_path_is_non_empty() {
        // Either the login-shell probe or the inherited PATH must yield something.
        assert!(!login_path().is_empty());
    }

    #[test]
    fn resolve_bin_rejects_missing() {
        assert!(resolve_bin("definitely-not-a-real-binary-zzz-9000").is_none());
        assert!(resolve_bin("").is_none());
    }

    #[test]
    fn bridge_env_forces_the_extension_and_pins_this_instance() {
        let env = bridge_env(Some(PathBuf::from("/cache/terax-ai/pi-bridge.json")));
        assert!(env.contains(&("TERAX_FORCE", "1".to_string())));
        assert!(env.contains(&("TERAX_SURFACE", "chat".to_string())));
        assert!(env.contains(&(
            "TERAX_PI_DISCOVERY",
            "/cache/terax-ai/pi-bridge.json".to_string()
        )));
        assert!(!env.iter().any(|(k, _)| *k == "TERAX_TERMINAL"));
    }

    #[test]
    fn bridge_env_without_discovery_still_opts_in() {
        let env = bridge_env(None);
        assert!(env.contains(&("TERAX_FORCE", "1".to_string())));
        assert!(!env.iter().any(|(k, _)| *k == "TERAX_PI_DISCOVERY"));
    }

    #[test]
    fn pi_defaults_reads_only_the_default_fields() {
        let raw = r#"{"defaultProvider":"anthropic","defaultModel":"claude-opus-5","defaultThinkingLevel":"high","packages":["npm:x"],"token":"secret"}"#;
        let parsed = parse_pi_defaults(raw).expect("defaults");
        assert_eq!(parsed.default_provider.as_deref(), Some("anthropic"));
        assert_eq!(parsed.default_model.as_deref(), Some("claude-opus-5"));
        assert_eq!(parsed.default_thinking_level.as_deref(), Some("high"));
        let json = serde_json::to_string(&parsed).unwrap();
        assert!(!json.contains("secret"));
        assert!(!json.contains("packages"));
    }

    #[test]
    fn pi_defaults_rejects_garbage_and_empty_settings() {
        assert_eq!(parse_pi_defaults("not json"), None);
        assert_eq!(parse_pi_defaults("{}"), None);
        assert_eq!(parse_pi_defaults(r#"{"defaultModel":"  "}"#), None);
        assert_eq!(parse_pi_defaults(r#"{"defaultModel":42}"#), None);
        let long = "x".repeat(MAX_PI_DEFAULT_LEN + 1);
        assert_eq!(
            parse_pi_defaults(&format!(r#"{{"defaultModel":"{long}"}}"#)),
            None
        );
        assert_eq!(parse_pi_defaults(r#"{"defaultModel":"a
b"}"#), None);
    }

    #[test]
    fn cmd_shim_to_native_exe() {
        let shim = "@ECHO off\r\nGOTO start\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe\"   %*\r\n";
        let dir = PathBuf::from("npm");
        let (path, script) = parse_cmd_shim(&dir, shim).expect("target");
        assert!(!script);
        assert_eq!(
            path,
            dir.join("node_modules").join("@anthropic-ai").join("claude-code").join("bin").join("claude.exe")
        );
    }

    #[test]
    fn cmd_shim_to_node_script() {
        let shim = "endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & \"%_prog%\"  \"%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js\" %*\r\n";
        let dir = PathBuf::from("npm");
        let (path, script) = parse_cmd_shim(&dir, shim).expect("target");
        assert!(script);
        assert_eq!(path, dir.join("node_modules").join("@openai").join("codex").join("bin").join("codex.js"));
        assert!(parse_cmd_shim(&dir, "@echo off\r\nnode foo.js %*\r\n").is_none());
    }

    #[cfg(windows)]
    #[test]
    fn resolve_bin_never_returns_an_extensionless_shim() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("zzshim"), "#!/bin/sh\n").unwrap();
        let search = dir.path().to_str().unwrap();
        assert_eq!(resolve_in("zzshim", search), None);
        std::fs::write(dir.path().join("zzshim.cmd"), "@echo off\r\n").unwrap();
        assert_eq!(resolve_in("zzshim", search), Some(dir.path().join("zzshim.cmd")));
    }

    #[cfg(unix)]
    #[test]
    fn resolve_bin_finds_path_binary() {
        let p = resolve_bin("sh").expect("sh should resolve on PATH");
        assert!(p.is_absolute());
        assert!(p.is_file());
    }

    #[cfg(unix)]
    #[test]
    fn resolve_bin_honors_explicit_path() {
        assert_eq!(resolve_bin("/bin/sh"), Some(PathBuf::from("/bin/sh")));
        assert!(resolve_bin("/nonexistent/dir/nope").is_none());
    }
}
