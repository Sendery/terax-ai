//! Recordings made over a drawing: the GIF of what was on the canvas, the
//! microphone audio, the transcript and the action log.
//!
//! Each recording is a folder `sketch-recordings/rec-<secs>-<nanos>-<pid>/`
//! under this profile's cache root (0o700, files 0o600). The webview writes
//! only the file names below, each checked by content, and reads them back
//! the same way; agents list them through `sketch.recordings`. Old and
//! abandoned recordings are pruned whenever a new one begins.

use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde::Serialize;
use serde_json::Value;

pub const RECORDING_DIR: &str = "sketch-recordings";
pub const MAX_FILE_BYTES: usize = 64 * 1024 * 1024;
/// Newest recordings kept; older ones go first when a new one begins.
pub const KEEP_RECORDINGS: usize = 30;
pub const MAX_TOTAL_BYTES: u64 = 1024 * 1024 * 1024;
pub const MAX_AGE: Duration = Duration::from_secs(30 * 24 * 60 * 60);
/// A recording never finished (the app quit while recording) after this long.
pub const PARTIAL_AGE: Duration = Duration::from_secs(60 * 60);
const MAX_LIST: usize = 100;

const PNG_MAGIC: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileKind {
    Json,
    Text,
    Gif,
    Png,
    Wav,
}

/// The files a recording holds, by the key the webview and agents name them with.
pub const FILES: [(&str, &str, FileKind); 9] = [
    ("manifest", "manifest.json", FileKind::Json),
    ("gif", "recording.gif", FileKind::Gif),
    ("audio", "audio.wav", FileKind::Wav),
    ("first", "first.png", FileKind::Png),
    ("last", "last.png", FileKind::Png),
    ("actions", "actions.json", FileKind::Json),
    ("actionsText", "actions.txt", FileKind::Text),
    ("transcript", "transcript.json", FileKind::Json),
    ("transcriptText", "transcript.txt", FileKind::Text),
];

pub fn file_kind(name: &str) -> Option<FileKind> {
    FILES.iter().find(|(_, file, _)| *file == name).map(|(_, _, kind)| *kind)
}

/// Checks that the bytes are what the file name says, before they touch disk.
pub fn validate_file(kind: FileKind, bytes: &[u8]) -> Result<(), String> {
    if bytes.is_empty() {
        return Err("The file is empty".into());
    }
    if bytes.len() > MAX_FILE_BYTES {
        return Err("The file exceeds the 64 MiB limit".into());
    }
    match kind {
        FileKind::Gif if !(bytes.starts_with(b"GIF89a") || bytes.starts_with(b"GIF87a")) => {
            Err("The file is not a GIF".into())
        }
        FileKind::Png if !bytes.starts_with(&PNG_MAGIC) => Err("The file is not a PNG".into()),
        FileKind::Wav if bytes.len() < 12 || &bytes[..4] != b"RIFF" || &bytes[8..12] != b"WAVE" => {
            Err("The file is not a WAV".into())
        }
        FileKind::Json => match serde_json::from_slice::<Value>(bytes) {
            Ok(value) if value.is_object() || value.is_array() => Ok(()),
            _ => Err("The file is not a JSON object or list".into()),
        },
        FileKind::Text => std::str::from_utf8(bytes)
            .map(|_| ())
            .map_err(|_| "The file is not UTF-8 text".to_string()),
        _ => Ok(()),
    }
}

/// Only ids this module made: `rec-<secs>-<nanos>-<pid>`. Returns the start time.
pub fn parse_recording_id(id: &str) -> Option<(u64, u32)> {
    let rest = id.strip_prefix("rec-")?;
    let parts: Vec<&str> = rest.split('-').collect();
    if parts.len() != 3
        || !parts
            .iter()
            .all(|p| !p.is_empty() && p.len() <= 20 && p.bytes().all(|b| b.is_ascii_digit()))
    {
        return None;
    }
    let secs = parts[0].parse().ok()?;
    let nanos: u32 = parts[1].parse().ok()?;
    parts[2].parse::<u32>().ok()?;
    (nanos < 1_000_000_000).then_some((secs, nanos))
}

fn new_id(now: SystemTime) -> String {
    let at = now.duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default();
    format!("rec-{}-{:09}-{}", at.as_secs(), at.subsec_nanos(), std::process::id())
}

pub fn recordings_root_in(cache_root: &Path) -> PathBuf {
    cache_root.join(RECORDING_DIR)
}

fn set_mode(path: &Path, mode: u32) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(mode));
    }
    #[cfg(not(unix))]
    let _ = (path, mode);
}

fn recordings_root() -> Result<PathBuf, String> {
    let root = crate::modules::profile::cache_root()
        .ok_or_else(|| "Unable to resolve the cache directory".to_string())?;
    let dir = recordings_root_in(&root);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    set_mode(&dir, 0o700);
    Ok(dir)
}

fn recording_dir_in(root: &Path, id: &str) -> Result<PathBuf, String> {
    parse_recording_id(id).ok_or_else(|| "Unknown recording".to_string())?;
    let dir = root.join(id);
    let meta = fs::symlink_metadata(&dir).map_err(|_| "The recording is no longer there".to_string())?;
    if !meta.is_dir() {
        return Err("Unknown recording".into());
    }
    Ok(dir)
}

#[derive(Debug, Clone)]
pub struct PruneEntry {
    pub id: String,
    pub started: SystemTime,
    pub bytes: u64,
    pub ready: bool,
}

/// Which recordings to delete: abandoned ones, ones past the age limit, and
/// the oldest beyond the count and size limits. Newest first wins.
pub fn prune_plan(entries: &[PruneEntry], now: SystemTime) -> Vec<String> {
    let mut sorted: Vec<&PruneEntry> = entries.iter().collect();
    sorted.sort_by_key(|entry| std::cmp::Reverse(entry.started));
    let age = |e: &PruneEntry| now.duration_since(e.started).unwrap_or_default();
    let mut remove = Vec::new();
    let mut kept = 0usize;
    let mut total = 0u64;
    for entry in sorted {
        let stale = (!entry.ready && age(entry) > PARTIAL_AGE) || age(entry) > MAX_AGE;
        if stale || kept >= KEEP_RECORDINGS || total + entry.bytes > MAX_TOTAL_BYTES {
            remove.push(entry.id.clone());
            continue;
        }
        kept += 1;
        total += entry.bytes;
    }
    remove
}

fn dir_bytes(dir: &Path) -> u64 {
    fs::read_dir(dir)
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|entry| entry.metadata().ok())
                .filter(|meta| meta.is_file())
                .map(|meta| meta.len())
                .sum()
        })
        .unwrap_or(0)
}

fn read_manifest(dir: &Path) -> Option<Value> {
    let file = fs::File::open(dir.join("manifest.json")).ok()?;
    let mut bytes = Vec::new();
    file.take(MAX_FILE_BYTES as u64).read_to_end(&mut bytes).ok()?;
    serde_json::from_slice::<Value>(&bytes).ok().filter(Value::is_object)
}

fn scan(root: &Path) -> Vec<(String, (u64, u32), PathBuf)> {
    let Ok(entries) = fs::read_dir(root) else {
        return Vec::new();
    };
    let mut out: Vec<(String, (u64, u32), PathBuf)> = entries
        .flatten()
        .filter(|entry| entry.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let at = parse_recording_id(&name)?;
            Some((name, at, entry.path()))
        })
        .collect();
    out.sort_by_key(|entry| std::cmp::Reverse(entry.1));
    out
}

pub fn prune_recordings(root: &Path, now: SystemTime) {
    let entries: Vec<PruneEntry> = scan(root)
        .into_iter()
        .map(|(id, (secs, nanos), dir)| PruneEntry {
            id,
            started: SystemTime::UNIX_EPOCH + Duration::new(secs, nanos),
            bytes: dir_bytes(&dir),
            ready: read_manifest(&dir)
                .is_some_and(|manifest| manifest["status"] == "ready"),
        })
        .collect();
    for id in prune_plan(&entries, now) {
        let _ = fs::remove_dir_all(root.join(id));
    }
}

#[derive(Debug, Serialize)]
pub struct RecordingDir {
    pub id: String,
    pub dir: String,
}

#[derive(Debug, Serialize)]
pub struct RecordingEntry {
    pub id: String,
    pub dir: String,
    pub manifest: Option<Value>,
    /// Absolute paths of the files present, by key (`gif`, `audio`, ...).
    pub files: BTreeMap<String, String>,
    pub bytes: u64,
}

pub fn entry_for(id: &str, dir: &Path) -> RecordingEntry {
    let files = FILES
        .iter()
        .filter_map(|(key, name, _)| {
            let path = dir.join(name);
            fs::symlink_metadata(&path)
                .ok()
                .filter(|meta| meta.is_file())
                .map(|_| (key.to_string(), path.to_string_lossy().into_owned()))
        })
        .collect();
    RecordingEntry {
        id: id.to_string(),
        dir: dir.to_string_lossy().into_owned(),
        manifest: read_manifest(dir),
        files,
        bytes: dir_bytes(dir),
    }
}

fn write_private_atomic(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target.parent().ok_or_else(|| "The path has no folder".to_string())?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    tmp.as_file_mut().write_all(bytes).map_err(|e| e.to_string())?;
    set_mode(tmp.path(), 0o600);
    tmp.persist(target).map_err(|e| e.error.to_string())?;
    Ok(())
}

fn header<'a>(request: &'a tauri::ipc::Request<'_>, name: &str) -> Result<&'a str, String> {
    request
        .headers()
        .get(name)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| format!("Missing {name} header"))
}

/// Starts a recording folder, after pruning old and abandoned ones.
#[tauri::command]
pub async fn sketch_recording_begin() -> Result<RecordingDir, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let root = recordings_root()?;
        let now = SystemTime::now();
        prune_recordings(&root, now);
        let id = new_id(now);
        let dir = root.join(&id);
        fs::create_dir(&dir).map_err(|e| e.to_string())?;
        set_mode(&dir, 0o700);
        Ok(RecordingDir {
            id,
            dir: dir.to_string_lossy().into_owned(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// `invoke("sketch_recording_write", bytes, { headers: { "x-recording-id": id, "x-recording-file": "recording.gif" } })`.
#[tauri::command]
pub fn sketch_recording_write(request: tauri::ipc::Request<'_>) -> Result<usize, String> {
    let id = header(&request, "x-recording-id")?;
    let name = header(&request, "x-recording-file")?;
    let kind = file_kind(name).ok_or_else(|| "Unknown recording file".to_string())?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("The file must be raw bytes".into());
    };
    validate_file(kind, bytes)?;
    let dir = recording_dir_in(&recordings_root()?, id)?;
    write_private_atomic(&dir.join(name), bytes)?;
    Ok(bytes.len())
}

/// Reads one of a recording's files back.
#[tauri::command]
pub async fn sketch_recording_read(id: String, file: String) -> Result<tauri::ipc::Response, String> {
    file_kind(&file).ok_or_else(|| "Unknown recording file".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = recording_dir_in(&recordings_root()?, &id)?.join(&file);
        let meta = fs::symlink_metadata(&path).map_err(|_| "The recording has no such file".to_string())?;
        if !meta.is_file() || meta.len() > MAX_FILE_BYTES as u64 {
            return Err("The recording has no such file".into());
        }
        let bytes = fs::read(&path).map_err(|e| e.to_string())?;
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Deletes a recording and everything in it.
#[tauri::command]
pub async fn sketch_recording_discard(id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = recordings_root()?;
        match recording_dir_in(&root, &id) {
            Ok(dir) => fs::remove_dir_all(dir).map_err(|e| e.to_string()),
            // Already gone is what discarding asks for.
            Err(_) if parse_recording_id(&id).is_some() => Ok(()),
            Err(error) => Err(error),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Recordings, newest first.
#[tauri::command]
pub async fn sketch_recording_list(limit: Option<usize>) -> Result<Vec<RecordingEntry>, String> {
    let limit = limit.unwrap_or(20).clamp(1, MAX_LIST);
    tauri::async_runtime::spawn_blocking(move || {
        let root = recordings_root()?;
        Ok(scan(&root)
            .into_iter()
            .take(limit)
            .map(|(id, _, dir)| entry_for(&id, &dir))
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// One recording, with the paths of its files.
#[tauri::command]
pub async fn sketch_recording_get(id: String) -> Result<RecordingEntry, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = recording_dir_in(&recordings_root()?, &id)?;
        Ok(entry_for(&id, &dir))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "terax-sketch-recording-{tag}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn accepts_only_the_files_a_recording_holds_checked_by_content() {
        assert_eq!(file_kind("recording.gif"), Some(FileKind::Gif));
        assert_eq!(file_kind("../recording.gif"), None);
        assert_eq!(file_kind("notes.txt"), None);
        assert!(validate_file(FileKind::Gif, b"GIF89a\x01\x00").is_ok());
        assert!(validate_file(FileKind::Gif, b"\x89PNG").is_err());
        let mut png = PNG_MAGIC.to_vec();
        png.push(0);
        assert!(validate_file(FileKind::Png, &png).is_ok());
        assert!(validate_file(FileKind::Png, b"GIF89a").is_err());
        assert!(validate_file(FileKind::Wav, b"RIFF\x00\x00\x00\x00WAVEfmt ").is_ok());
        assert!(validate_file(FileKind::Wav, b"RIFF\x00\x00\x00\x00AVI ").is_err());
        assert!(validate_file(FileKind::Json, br#"{"status":"ready"}"#).is_ok());
        assert!(validate_file(FileKind::Json, br#"[{"t":1}]"#).is_ok());
        assert!(validate_file(FileKind::Json, b"\"text\"").is_err());
        assert!(validate_file(FileKind::Text, "[0:01] hola".as_bytes()).is_ok());
        assert!(validate_file(FileKind::Text, &[0xff, 0xfe]).is_err());
        assert!(validate_file(FileKind::Text, b"").is_err());
    }

    #[test]
    fn accepts_only_ids_it_made() {
        let id = new_id(SystemTime::UNIX_EPOCH + Duration::new(1_700_000_000, 5));
        assert_eq!(parse_recording_id(&id), Some((1_700_000_000, 5)));
        assert_eq!(parse_recording_id("rec-1-2-3"), Some((1, 2)));
        assert_eq!(parse_recording_id("rec-1-2"), None);
        assert_eq!(parse_recording_id("rec-1-2-3/.."), None);
        assert_eq!(parse_recording_id("../rec-1-2-3"), None);
        assert_eq!(parse_recording_id("rec-a-2-3"), None);
        assert_eq!(parse_recording_id("rec-1-2000000000-3"), None);
    }

    #[test]
    fn prunes_abandoned_old_and_surplus_recordings() {
        let now = SystemTime::UNIX_EPOCH + Duration::from_secs(10_000_000);
        let at = |secs_ago: u64| now - Duration::from_secs(secs_ago);
        let entry = |id: &str, secs_ago: u64, bytes: u64, ready: bool| PruneEntry {
            id: id.into(),
            started: at(secs_ago),
            bytes,
            ready,
        };
        let mut entries = vec![
            entry("recording-now", 5, 10, false),
            entry("abandoned", 2 * 60 * 60, 10, false),
            entry("old", 31 * 24 * 60 * 60, 10, true),
        ];
        for i in 0..KEEP_RECORDINGS {
            entries.push(entry(&format!("kept-{i}"), 100 + i as u64, 10, true));
        }
        let removed = prune_plan(&entries, now);
        assert!(removed.contains(&"abandoned".to_string()));
        assert!(removed.contains(&"old".to_string()));
        assert!(!removed.contains(&"recording-now".to_string()));
        // The newest 30 stay, the one in progress counted among them.
        assert!(removed.contains(&format!("kept-{}", KEEP_RECORDINGS - 1)));
        assert!(!removed.contains(&"kept-0".to_string()));

        let big = vec![
            entry("new", 10, MAX_TOTAL_BYTES - 5, true),
            entry("older", 20, 10, true),
        ];
        assert_eq!(prune_plan(&big, now), vec!["older".to_string()]);
    }

    #[test]
    fn lists_present_files_and_prunes_on_disk() {
        let root = temp_dir("list");
        let dir = root.join("rec-1-0-1");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("manifest.json"), br#"{"status":"ready","title":"Plan"}"#).unwrap();
        fs::write(dir.join("recording.gif"), b"GIF89a").unwrap();
        fs::write(dir.join("stray.bin"), b"x").unwrap();
        fs::create_dir_all(root.join("not-a-recording")).unwrap();
        let found = scan(&root);
        assert_eq!(found.len(), 1);
        let entry = entry_for("rec-1-0-1", &dir);
        assert_eq!(entry.manifest.as_ref().unwrap()["title"], "Plan");
        assert_eq!(entry.files.keys().collect::<Vec<_>>(), vec!["gif", "manifest"]);
        assert!(recording_dir_in(&root, "rec-1-0-1").is_ok());
        assert!(recording_dir_in(&root, "rec-9-0-1").is_err());
        assert!(recording_dir_in(&root, "not-a-recording").is_err());
        // Started in 1970: far past every age limit.
        prune_recordings(&root, SystemTime::now());
        assert!(!dir.exists());
        assert!(root.join("not-a-recording").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn writes_files_private_and_whole() {
        let dir = temp_dir("write");
        let target = dir.join("transcript.txt");
        write_private_atomic(&target, b"first").unwrap();
        write_private_atomic(&target, b"second").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"second");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&target).unwrap().permissions().mode() & 0o777, 0o600);
        }
        fs::remove_dir_all(&dir).unwrap();
    }
}
