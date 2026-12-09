//! `media.inspect`: what an agent can learn about a video or audio file it
//! cannot read as text. ffprobe gives the container, streams and duration;
//! ffmpeg cuts a few evenly spaced frames and tiles them into one contact
//! sheet the MCP server can show its client inline. Both tools are optional:
//! without them the answer says how to get them instead of failing.
//!
//! Frames land in a private directory under this profile's cache root
//! (`media-frames/`, 0o700, files 0o600), pruned by age and size like visual
//! captures. Only video and audio extensions are accepted, so the command
//! cannot be turned into a general file reader.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime};

use serde::Serialize;
use serde_json::Value;

use crate::modules::capture::prune_captures;

pub const MEDIA_DIR: &str = "media-frames";
pub const DEFAULT_FRAMES: u32 = 6;
pub const MAX_FRAMES: u32 = 16;
/// The bridge gives the webview 15 seconds to answer; frame cutting stops
/// early enough to report what it has.
const BUDGET: Duration = Duration::from_secs(10);
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
/// A frame below this much remaining budget is not started.
const MIN_FRAME_TIME: Duration = Duration::from_millis(400);
const MAX_PROBE_BYTES: u64 = 1024 * 1024;
const FRAME_LONG_SIDE: u32 = 640;
const TILE_LONG_SIDE: u32 = 320;
const JPEG_MAGIC: [u8; 3] = [0xFF, 0xD8, 0xFF];
const INSTALL_HINT: &str =
    "install ffmpeg (macOS: brew install ffmpeg; Linux: the ffmpeg package; Windows: winget install ffmpeg)";

const VIDEO_EXTENSIONS: &[&str] = &[
    "mp4", "m4v", "mov", "qt", "webm", "mkv", "avi", "ogv", "mpg", "mpeg", "wmv", "flv", "3gp",
    "mts", "m2ts",
];
const AUDIO_EXTENSIONS: &[&str] = &[
    "mp3", "wav", "wave", "m4a", "aac", "flac", "ogg", "oga", "opus", "aif", "aiff", "caf", "wma",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaKind {
    Video,
    Audio,
}

pub fn media_kind(path: &Path) -> Option<MediaKind> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    if VIDEO_EXTENSIONS.contains(&ext.as_str()) {
        Some(MediaKind::Video)
    } else if AUDIO_EXTENSIONS.contains(&ext.as_str()) {
        Some(MediaKind::Audio)
    } else {
        None
    }
}

/// An absolute path to an existing video or audio file, resolved through any
/// symlink, whose real name still says video or audio.
pub fn validate_media_path(path: &str) -> Result<(PathBuf, MediaKind, u64), String> {
    let given = PathBuf::from(path);
    if !given.is_absolute() {
        return Err("the media path must be absolute".into());
    }
    let expected = || {
        format!(
            "not a video or audio file (expected one of: {}, {})",
            VIDEO_EXTENSIONS.join(", "),
            AUDIO_EXTENSIONS.join(", ")
        )
    };
    media_kind(&given).ok_or_else(expected)?;
    let real =
        fs::canonicalize(&given).map_err(|e| format!("cannot read {}: {e}", given.display()))?;
    let kind = media_kind(&real).ok_or_else(expected)?;
    let meta = fs::metadata(&real).map_err(|e| format!("cannot read {}: {e}", real.display()))?;
    if !meta.is_file() {
        return Err(format!("{} is not a file", real.display()));
    }
    Ok((real, kind, meta.len()))
}

#[derive(Debug, Default, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub container: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_seconds: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bit_rate: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video: Option<VideoStream>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audio: Option<AudioStream>,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoStream {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub codec: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fps: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub frame_count: Option<u64>,
    /// Degrees the player turns the picture (phone videos), as stored.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rotation: Option<i64>,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioStream {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub codec: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sample_rate: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channels: Option<u64>,
}

fn round3(value: f64) -> f64 {
    (value * 1000.0).round() / 1000.0
}

/// ffprobe writes most numbers as strings ("12.5", "48000") and some as numbers.
fn number(value: &Value) -> Option<f64> {
    match value {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
    .filter(|n: &f64| n.is_finite())
}

fn whole(value: &Value) -> Option<u64> {
    number(value).filter(|n| *n >= 0.0).map(|n| n as u64)
}

fn text(value: &Value) -> Option<String> {
    value
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// "30000/1001" is 29.97; "0/0" means unknown.
pub fn parse_rate(rate: &str) -> Option<f64> {
    let (num, den) = rate.split_once('/')?;
    let num: f64 = num.trim().parse().ok()?;
    let den: f64 = den.trim().parse().ok()?;
    if num <= 0.0 || den <= 0.0 {
        return None;
    }
    Some(round3(num / den))
}

fn rotation(stream: &Value) -> Option<i64> {
    let side = stream["side_data_list"]
        .as_array()
        .and_then(|list| list.iter().find_map(|entry| number(&entry["rotation"])));
    side.or_else(|| number(&stream["tags"]["rotate"]))
        .map(|degrees| degrees.round() as i64)
        .filter(|degrees| *degrees != 0)
}

/// The fields an agent needs from `ffprobe -print_format json -show_format
/// -show_streams`. Cover art in an audio file is a video stream ffprobe marks
/// as an attached picture; it is not video.
pub fn parse_probe(json: &str) -> Result<Probe, String> {
    let root: Value =
        serde_json::from_str(json).map_err(|_| "ffprobe sent unreadable output".to_string())?;
    let streams = root["streams"].as_array().cloned().unwrap_or_default();
    let video = streams.iter().find(|s| {
        s["codec_type"] == "video" && whole(&s["disposition"]["attached_pic"]).unwrap_or(0) == 0
    });
    let audio = streams.iter().find(|s| s["codec_type"] == "audio");
    let format = &root["format"];
    let duration = number(&format["duration"])
        .or_else(|| video.and_then(|s| number(&s["duration"])))
        .or_else(|| audio.and_then(|s| number(&s["duration"])))
        .filter(|d| *d > 0.0)
        .map(round3);
    Ok(Probe {
        container: text(&format["format_name"]),
        duration_seconds: duration,
        bit_rate: whole(&format["bit_rate"]),
        video: video.map(|s| VideoStream {
            codec: text(&s["codec_name"]),
            width: whole(&s["width"]),
            height: whole(&s["height"]),
            fps: s["avg_frame_rate"]
                .as_str()
                .and_then(parse_rate)
                .or_else(|| s["r_frame_rate"].as_str().and_then(parse_rate)),
            frame_count: whole(&s["nb_frames"]).filter(|n| *n > 0),
            rotation: rotation(s),
        }),
        audio: audio.map(|s| AudioStream {
            codec: text(&s["codec_name"]),
            sample_rate: whole(&s["sample_rate"]),
            channels: whole(&s["channels"]),
        }),
    })
}

/// Evenly spaced, each in the middle of its slice of the timeline, so the
/// first frame is not a fade from black and the last is not past the end.
/// Without a duration there is only the first frame.
pub fn frame_times(duration: Option<f64>, count: u32) -> Vec<f64> {
    let count = count.clamp(1, MAX_FRAMES);
    match duration {
        Some(d) if d.is_finite() && d > 0.0 => (0..count)
            .map(|i| round3((f64::from(i) + 0.5) * d / f64::from(count)))
            .collect(),
        _ => vec![0.0],
    }
}

/// Columns and rows of a contact sheet: as square as the frames allow, wider
/// than tall.
pub fn sheet_grid(frames: u32) -> (u32, u32) {
    let frames = frames.max(1);
    let mut columns = 1;
    while columns * columns < frames {
        columns += 1;
    }
    (columns, frames.div_ceil(columns))
}

/// Only names this module made: `media-<secs>-<nanos>-<pid>-sheet.jpg`.
pub fn is_sheet_name(name: &str) -> bool {
    let Some(stem) = name
        .strip_prefix("media-")
        .and_then(|rest| rest.strip_suffix("-sheet.jpg"))
    else {
        return false;
    };
    let parts: Vec<&str> = stem.split('-').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|p| !p.is_empty() && p.len() <= 20 && p.bytes().all(|b| b.is_ascii_digit()))
}

/// Reads a contact sheet for an inline MCP image: it must sit in `dir`
/// itself, carry a name this module makes, be a JPEG and stay under `limit`.
pub fn read_inline_sheet(dir: &Path, path: &str, limit: u64) -> Result<Vec<u8>, String> {
    let refused = || "The image is not a contact sheet Terax made".to_string();
    let dir = fs::canonicalize(dir).map_err(|_| refused())?;
    let file = fs::canonicalize(path).map_err(|_| refused())?;
    if file.parent() != Some(dir.as_path()) {
        return Err(refused());
    }
    let name = file
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(refused)?;
    if !is_sheet_name(name) {
        return Err(refused());
    }
    let meta = fs::metadata(&file).map_err(|_| refused())?;
    if meta.len() > limit {
        return Err(format!(
            "The contact sheet is larger than {} KiB; read it from its path, or ask for fewer frames",
            limit / 1024
        ));
    }
    let bytes = fs::read(&file).map_err(|_| refused())?;
    if bytes.len() < JPEG_MAGIC.len() || bytes[..JPEG_MAGIC.len()] != JPEG_MAGIC {
        return Err(refused());
    }
    Ok(bytes)
}

pub fn media_dir_in(cache_root: &Path) -> PathBuf {
    cache_root.join(MEDIA_DIR)
}

fn media_dir() -> Result<PathBuf, String> {
    let root = crate::modules::profile::cache_root()
        .ok_or_else(|| "Unable to resolve the cache directory".to_string())?;
    let dir = media_dir_in(&root);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&dir, fs::Permissions::from_mode(0o700));
    }
    Ok(dir)
}

fn make_private(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    #[cfg(not(unix))]
    let _ = path;
}

fn unique_stem() -> String {
    let now = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default();
    format!(
        "media-{}-{:09}-{}",
        now.as_secs(),
        now.subsec_nanos(),
        std::process::id()
    )
}

/// A GUI launch on macOS gets a bare PATH, so Homebrew's directories are
/// tried before the slower login-shell lookup.
fn find_tool(name: &str) -> Option<PathBuf> {
    if let Ok(found) = which::which(name) {
        return Some(found);
    }
    #[cfg(unix)]
    for dir in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
        let candidate = Path::new(dir).join(name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    crate::modules::lsp::env::resolve_binary(name)
}

struct Ran {
    success: bool,
    stdout: Vec<u8>,
    stderr: String,
}

fn run(mut cmd: Command, timeout: Duration) -> Result<Ran, String> {
    crate::modules::proc::hide_console(&mut cmd);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let out = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(pipe) = stdout {
            let _ = pipe.take(MAX_PROBE_BYTES).read_to_end(&mut bytes);
        }
        bytes
    });
    let err = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(pipe) = stderr {
            let _ = pipe.take(16 * 1024).read_to_end(&mut bytes);
        }
        String::from_utf8_lossy(&bytes).trim().to_string()
    });
    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(15)),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("timed out after {} ms", timeout.as_millis()));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(e.to_string());
            }
        }
    };
    Ok(Ran {
        success: status.success(),
        stdout: out.join().unwrap_or_default(),
        stderr: err.join().unwrap_or_default(),
    })
}

/// ffmpeg reads `file:` as a plain path, never as another protocol.
fn input_arg(path: &Path) -> String {
    format!("file:{}", path.to_string_lossy())
}

/// Fit within a square of `side`, never upscaling, with even sides.
fn fit_filter(side: u32) -> String {
    format!(
        "scale=w='min({side},iw)':h='min({side},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"
    )
}

fn probe(ffprobe: &Path, path: &Path) -> Result<Probe, String> {
    let mut cmd = Command::new(ffprobe);
    cmd.args([
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
    ])
    .arg(input_arg(path));
    let ran = run(cmd, PROBE_TIMEOUT)?;
    if !ran.success {
        return Err(if ran.stderr.is_empty() {
            "ffprobe could not read the file".into()
        } else {
            ran.stderr
        });
    }
    parse_probe(&String::from_utf8_lossy(&ran.stdout))
}

fn cut_frame(
    ffmpeg: &Path,
    path: &Path,
    at: f64,
    out: &Path,
    timeout: Duration,
) -> Result<(), String> {
    let mut cmd = Command::new(ffmpeg);
    cmd.args(["-hide_banner", "-nostdin", "-loglevel", "error", "-ss"])
        .arg(format!("{at:.3}"))
        .arg("-i")
        .arg(input_arg(path))
        .args([
            "-map",
            "0:v:0",
            "-frames:v",
            "1",
            "-an",
            "-sn",
            "-dn",
            "-vf",
        ])
        .arg(fit_filter(FRAME_LONG_SIDE))
        .args(["-q:v", "4", "-f", "image2", "-y"])
        .arg(out);
    let ran = run(cmd, timeout)?;
    let written = fs::metadata(out).map(|m| m.len() > 0).unwrap_or(false);
    if ran.success && written {
        make_private(out);
        Ok(())
    } else {
        let _ = fs::remove_file(out);
        Err(if ran.stderr.is_empty() {
            "no frame at that time".into()
        } else {
            ran.stderr
        })
    }
}

fn tile(
    ffmpeg: &Path,
    pattern: &Path,
    frames: u32,
    out: &Path,
    timeout: Duration,
) -> Result<(u32, u32), String> {
    let (columns, rows) = sheet_grid(frames);
    let mut cmd = Command::new(ffmpeg);
    cmd.args([
        "-hide_banner",
        "-nostdin",
        "-loglevel",
        "error",
        "-f",
        "image2",
        "-start_number",
        "1",
        "-i",
    ])
    .arg(pattern)
    .arg("-vf")
    .arg(format!(
        "{},tile={columns}x{rows}:padding=4:margin=4",
        fit_filter(TILE_LONG_SIDE)
    ))
    .args(["-frames:v", "1", "-q:v", "4", "-y"])
    .arg(out);
    let ran = run(cmd, timeout)?;
    if ran.success && fs::metadata(out).map(|m| m.len() > 0).unwrap_or(false) {
        make_private(out);
        Ok((columns, rows))
    } else {
        let _ = fs::remove_file(out);
        Err(if ran.stderr.is_empty() {
            "ffmpeg could not tile the frames".into()
        } else {
            ran.stderr
        })
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Frame {
    pub time_seconds: f64,
    pub path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sheet {
    pub path: String,
    pub columns: u32,
    pub rows: u32,
    pub bytes: u64,
}

#[derive(Debug, Serialize)]
pub struct Tools {
    pub ffprobe: bool,
    pub ffmpeg: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaReport {
    pub path: String,
    pub kind: MediaKind,
    pub bytes: u64,
    #[serde(flatten)]
    pub probe: Probe,
    pub frames: Vec<Frame>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sheet: Option<Sheet>,
    pub tools: Tools,
    pub notes: Vec<String>,
}

fn frames_for(
    ffmpeg: &Path,
    path: &Path,
    duration: Option<f64>,
    count: u32,
    deadline: Instant,
    dir: &Path,
    notes: &mut Vec<String>,
) -> Result<(Vec<Frame>, Option<Sheet>), String> {
    let _ = prune_captures(dir, SystemTime::now());
    let stem = unique_stem();
    let mut frames = Vec::new();
    let mut failed = 0;
    let times = frame_times(duration, count);
    for at in &times {
        let left = deadline.saturating_duration_since(Instant::now());
        if left < MIN_FRAME_TIME {
            notes.push(format!(
                "Stopped after {} of {} frames to answer in time; ask for fewer frames.",
                frames.len(),
                times.len()
            ));
            break;
        }
        let out = dir.join(format!("{stem}-f{:02}.jpg", frames.len() + 1));
        match cut_frame(ffmpeg, path, *at, &out, left) {
            Ok(()) => frames.push(Frame {
                time_seconds: *at,
                path: out.to_string_lossy().into_owned(),
            }),
            Err(_) => failed += 1,
        }
    }
    if failed > 0 {
        notes.push(format!(
            "ffmpeg found no frame at {failed} of the requested times."
        ));
    }
    if frames.is_empty() {
        return Ok((frames, None));
    }
    let sheet_path = dir.join(format!("{stem}-sheet.jpg"));
    let left = deadline
        .saturating_duration_since(Instant::now())
        .max(Duration::from_secs(2));
    let pattern = dir.join(format!("{stem}-f%02d.jpg"));
    let sheet = match tile(ffmpeg, &pattern, frames.len() as u32, &sheet_path, left) {
        Ok((columns, rows)) => Some(Sheet {
            bytes: fs::metadata(&sheet_path).map(|m| m.len()).unwrap_or(0),
            path: sheet_path.to_string_lossy().into_owned(),
            columns,
            rows,
        }),
        Err(reason) => {
            notes.push(format!("No contact sheet: {reason}"));
            None
        }
    };
    Ok((frames, sheet))
}

pub fn inspect(path: &str, frames: Option<u32>) -> Result<MediaReport, String> {
    inspect_with(path, frames, media_dir)
}

/// `dir` makes the frames directory, only when there are frames to cut.
fn inspect_with(
    path: &str,
    frames: Option<u32>,
    dir: impl FnOnce() -> Result<PathBuf, String>,
) -> Result<MediaReport, String> {
    let deadline = Instant::now() + BUDGET;
    let (path, kind, bytes) = validate_media_path(path)?;
    let ffprobe = find_tool("ffprobe");
    let ffmpeg = find_tool("ffmpeg");
    let mut notes = Vec::new();
    let probed = match &ffprobe {
        Some(tool) => match probe(tool, &path) {
            Ok(probe) => Some(probe),
            Err(reason) => {
                notes.push(format!("ffprobe could not read the file: {reason}"));
                None
            }
        },
        None => {
            notes.push(format!(
                "ffprobe was not found; {INSTALL_HINT} for duration, codecs and size."
            ));
            None
        }
    };
    let has_video = match &probed {
        Some(probe) => probe.video.is_some(),
        None => kind == MediaKind::Video,
    };
    let (frames, sheet) = match (&ffmpeg, has_video) {
        (Some(tool), true) => {
            let duration = probed.as_ref().and_then(|p| p.duration_seconds);
            let count = frames.unwrap_or(DEFAULT_FRAMES);
            frames_for(tool, &path, duration, count, deadline, &dir()?, &mut notes)?
        }
        (None, true) => {
            notes.push(format!(
                "ffmpeg was not found; {INSTALL_HINT} to see frames."
            ));
            (Vec::new(), None)
        }
        (_, false) => {
            notes.push(
                "The file has no video stream; dictation.transcribe turns speech in it into text."
                    .into(),
            );
            (Vec::new(), None)
        }
    };
    Ok(MediaReport {
        path: path.to_string_lossy().into_owned(),
        kind,
        bytes,
        probe: probed.unwrap_or_default(),
        frames,
        sheet,
        tools: Tools {
            ffprobe: ffprobe.is_some(),
            ffmpeg: ffmpeg.is_some(),
        },
        notes,
    })
}

#[tauri::command]
pub async fn media_inspect(path: String, frames: Option<u32>) -> Result<MediaReport, String> {
    tauri::async_runtime::spawn_blocking(move || inspect(&path, frames))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("terax-media-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn only_absolute_existing_video_or_audio_files_are_accepted() {
        let dir = scratch("validate");
        let clip = dir.join("clip.MP4");
        fs::write(&clip, b"\0\0\0\x20ftypisom").unwrap();
        let song = dir.join("song.flac");
        fs::write(&song, b"fLaC").unwrap();
        let notes = dir.join("notes.txt");
        fs::write(&notes, b"hello").unwrap();

        let (real, kind, bytes) = validate_media_path(clip.to_str().unwrap()).unwrap();
        assert_eq!(real, fs::canonicalize(&clip).unwrap());
        assert_eq!((kind, bytes), (MediaKind::Video, 12));
        assert_eq!(
            validate_media_path(song.to_str().unwrap()).unwrap().1,
            MediaKind::Audio
        );
        assert!(validate_media_path("clip.mp4").is_err());
        assert!(validate_media_path(notes.to_str().unwrap()).is_err());
        assert!(validate_media_path(dir.join("missing.mov").to_str().unwrap()).is_err());
        let folder = dir.join("folder.mp4");
        fs::create_dir_all(&folder).unwrap();
        assert!(validate_media_path(folder.to_str().unwrap()).is_err());
        #[cfg(unix)]
        {
            let disguised = dir.join("secret.mp4");
            std::os::unix::fs::symlink(&notes, &disguised).unwrap();
            assert!(validate_media_path(disguised.to_str().unwrap()).is_err());
        }
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn typescript_sources_are_not_mistaken_for_transport_streams() {
        assert_eq!(media_kind(Path::new("/a/app.ts")), None);
        assert_eq!(
            media_kind(Path::new("/a/clip.m2ts")),
            Some(MediaKind::Video)
        );
        assert_eq!(media_kind(Path::new("/a/noext")), None);
    }

    #[test]
    fn probe_output_becomes_the_fields_an_agent_reads() {
        let json = r#"{
          "streams": [
            {"codec_type": "video", "codec_name": "mjpeg", "width": 600, "height": 600,
             "avg_frame_rate": "0/0", "disposition": {"attached_pic": 1}},
            {"codec_type": "video", "codec_name": "h264", "width": 1920, "height": 1080,
             "avg_frame_rate": "30000/1001", "nb_frames": "360",
             "side_data_list": [{"rotation": -90}], "disposition": {"attached_pic": 0}},
            {"codec_type": "audio", "codec_name": "aac", "sample_rate": "48000", "channels": 2}
          ],
          "format": {"format_name": "mov,mp4,m4a,3gp,3g2,mj2", "duration": "12.0120", "bit_rate": "2500000"}
        }"#;
        let probe = parse_probe(json).unwrap();
        assert_eq!(probe.container.as_deref(), Some("mov,mp4,m4a,3gp,3g2,mj2"));
        assert_eq!(probe.duration_seconds, Some(12.012));
        assert_eq!(probe.bit_rate, Some(2_500_000));
        let video = probe.video.unwrap();
        assert_eq!(video.codec.as_deref(), Some("h264"));
        assert_eq!((video.width, video.height), (Some(1920), Some(1080)));
        assert_eq!(video.fps, Some(29.97));
        assert_eq!(video.frame_count, Some(360));
        assert_eq!(video.rotation, Some(-90));
        let audio = probe.audio.unwrap();
        assert_eq!((audio.sample_rate, audio.channels), (Some(48_000), Some(2)));
    }

    #[test]
    fn cover_art_alone_is_not_video_and_bad_output_is_an_error() {
        let json = r#"{"streams": [
            {"codec_type": "audio", "codec_name": "mp3", "duration": "3.5"},
            {"codec_type": "video", "codec_name": "png", "disposition": {"attached_pic": 1}}
        ], "format": {}}"#;
        let probe = parse_probe(json).unwrap();
        assert!(probe.video.is_none());
        assert_eq!(probe.duration_seconds, Some(3.5));
        assert!(parse_probe("not json").is_err());
        assert_eq!(parse_probe("{}").unwrap(), Probe::default());
    }

    #[test]
    fn rates_are_rounded_and_unknown_rates_are_none() {
        assert_eq!(parse_rate("25/1"), Some(25.0));
        assert_eq!(parse_rate("0/0"), None);
        assert_eq!(parse_rate("24"), None);
        assert_eq!(parse_rate("x/1"), None);
    }

    #[test]
    fn frames_are_spread_through_the_middle_of_the_timeline() {
        assert_eq!(frame_times(Some(12.0), 4), vec![1.5, 4.5, 7.5, 10.5]);
        assert_eq!(frame_times(Some(10.0), 1), vec![5.0]);
        assert_eq!(frame_times(None, 6), vec![0.0]);
        assert_eq!(frame_times(Some(0.0), 6), vec![0.0]);
        assert_eq!(frame_times(Some(f64::NAN), 6), vec![0.0]);
        assert_eq!(frame_times(Some(100.0), 99).len(), MAX_FRAMES as usize);
        assert_eq!(frame_times(Some(100.0), 0).len(), 1);
    }

    #[test]
    fn contact_sheets_are_as_square_as_the_frames_allow() {
        assert_eq!(sheet_grid(1), (1, 1));
        assert_eq!(sheet_grid(2), (2, 1));
        assert_eq!(sheet_grid(4), (2, 2));
        assert_eq!(sheet_grid(6), (3, 2));
        assert_eq!(sheet_grid(9), (3, 3));
        assert_eq!(sheet_grid(12), (4, 3));
        assert_eq!(sheet_grid(16), (4, 4));
        assert_eq!(sheet_grid(0), (1, 1));
    }

    #[test]
    fn only_contact_sheets_this_module_names_are_inlined() {
        assert!(is_sheet_name("media-1765280000-123456789-4242-sheet.jpg"));
        assert!(!is_sheet_name("media-1765280000-123456789-4242-f01.jpg"));
        assert!(!is_sheet_name("media-1-2-sheet.jpg"));
        assert!(!is_sheet_name("media-a-2-3-sheet.jpg"));
        assert!(!is_sheet_name("sketch-1-2-3.png"));

        let base = scratch("inline");
        let dir = base.join(MEDIA_DIR);
        fs::create_dir_all(&dir).unwrap();
        let mut jpeg = JPEG_MAGIC.to_vec();
        jpeg.extend_from_slice(&[0; 32]);
        let good = dir.join("media-1-2-3-sheet.jpg");
        fs::write(&good, &jpeg).unwrap();
        assert_eq!(
            read_inline_sheet(&dir, good.to_str().unwrap(), 1024).unwrap(),
            jpeg
        );
        let outside = base.join("media-1-2-4-sheet.jpg");
        fs::write(&outside, &jpeg).unwrap();
        assert!(read_inline_sheet(&dir, outside.to_str().unwrap(), 1024).is_err());
        let fake = dir.join("media-1-2-5-sheet.jpg");
        fs::write(&fake, b"GIF89a").unwrap();
        assert!(read_inline_sheet(&dir, fake.to_str().unwrap(), 1024).is_err());
        assert!(read_inline_sheet(&dir, good.to_str().unwrap(), 8)
            .unwrap_err()
            .contains("KiB"));
        fs::remove_dir_all(&base).unwrap();
    }

    /// Runs the real tools where they are installed (the build host has them);
    /// elsewhere it checks that their absence is reported, not raised.
    #[test]
    fn a_real_video_yields_metadata_frames_and_a_sheet() {
        let dir = scratch("real");
        let clip = dir.join("clip.mp4");
        let Some(ffmpeg) = find_tool("ffmpeg") else {
            fs::write(&clip, b"\0\0\0\x20ftypisom").unwrap();
            let report = inspect_with(clip.to_str().unwrap(), Some(2), || Ok(dir.clone())).unwrap();
            assert!(!report.tools.ffmpeg);
            assert!(report.frames.is_empty());
            assert!(report
                .notes
                .iter()
                .any(|n| n.contains("brew install ffmpeg")));
            fs::remove_dir_all(&dir).unwrap();
            return;
        };
        let mut cmd = Command::new(ffmpeg);
        cmd.args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc=duration=4:size=320x240:rate=10",
            "-pix_fmt",
            "yuv420p",
            "-y",
        ])
        .arg(&clip);
        let made = run(cmd, Duration::from_secs(20)).unwrap();
        assert!(made.success, "{}", made.stderr);

        let frames_dir = dir.join(MEDIA_DIR);
        fs::create_dir_all(&frames_dir).unwrap();
        let report =
            inspect_with(clip.to_str().unwrap(), Some(4), || Ok(frames_dir.clone())).unwrap();
        assert_eq!(report.kind, MediaKind::Video);
        assert!(report.tools.ffmpeg);
        if report.tools.ffprobe {
            assert_eq!(report.probe.duration_seconds, Some(4.0));
            let video = report.probe.video.as_ref().unwrap();
            assert_eq!(
                (video.width, video.height, video.fps),
                (Some(320), Some(240), Some(10.0))
            );
            assert_eq!(
                report
                    .frames
                    .iter()
                    .map(|f| f.time_seconds)
                    .collect::<Vec<_>>(),
                vec![0.5, 1.5, 2.5, 3.5]
            );
        }
        for frame in &report.frames {
            let bytes = fs::read(&frame.path).unwrap();
            assert_eq!(bytes[..3], JPEG_MAGIC);
        }
        let sheet = report.sheet.as_ref().expect("contact sheet");
        assert_eq!((sheet.columns, sheet.rows), (2, 2));
        let name = Path::new(&sheet.path)
            .file_name()
            .unwrap()
            .to_str()
            .unwrap();
        assert!(is_sheet_name(name));
        assert!(read_inline_sheet(&frames_dir, &sheet.path, 1024 * 1024).is_ok());
        fs::remove_dir_all(&dir).unwrap();
    }
}
