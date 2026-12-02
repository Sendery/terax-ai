//! Binary files that cross the bridge: images and voice notes a phone uploads,
//! and audio the desktop renders for it. Each lives under the bridge's private
//! directory as `<32 hex>.<ext>`, is kept for a day at most, and the directory
//! is capped, so an unused feature leaves nothing behind for long.

use super::devices;
use std::{
    fs,
    io::{Read, Seek, SeekFrom, Write},
    os::unix::fs::{OpenOptionsExt, PermissionsExt},
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

pub const UPLOADS_DIR: &str = "uploads";
pub const MEDIA_DIR: &str = "media";
pub const UPLOAD_MAX_BYTES: usize = 16 * 1024 * 1024;
/// About twenty minutes of 24 kHz mono speech.
pub const MEDIA_MAX_BYTES: usize = 64 * 1024 * 1024;
pub const MAX_AGE: Duration = Duration::from_secs(24 * 60 * 60);
pub const MAX_UPLOADS: usize = 200;
pub const MAX_MEDIA: usize = 100;
const ID_HEX_CHARS: usize = 32;
const MAX_READER_PART: usize = 96;

/// What the phone may upload, by the `Content-Type` it declares.
const UPLOAD_TYPES: &[(&str, &str)] = &[
    ("image/png", "png"),
    ("image/jpeg", "jpg"),
    ("image/webp", "webp"),
    ("image/gif", "gif"),
    ("audio/wav", "wav"),
];

#[derive(Debug, PartialEq, Eq)]
pub enum UploadError {
    Empty,
    TooLarge,
    UnsupportedType,
    /// The bytes are not what the declared type says.
    Mismatch,
}

impl UploadError {
    pub fn describe(&self) -> (u16, &'static str, &'static str) {
        match self {
            Self::Empty => (400, "empty_upload", "The upload is empty"),
            Self::TooLarge => (413, "body_too_large", "Uploads are limited to 16 MiB"),
            Self::UnsupportedType => (
                415,
                "unsupported_type",
                "Upload a PNG, JPEG, WebP or GIF image, or a WAV recording",
            ),
            Self::Mismatch => (
                415,
                "type_mismatch",
                "The file does not match its declared type",
            ),
        }
    }
}

/// The extension an upload is stored under, or the reason it is refused.
pub fn validate_upload(
    content_type: Option<&str>,
    bytes: &[u8],
) -> Result<&'static str, UploadError> {
    let mime = content_type
        .and_then(|value| value.split(';').next())
        .map(|value| value.trim().to_ascii_lowercase())
        .ok_or(UploadError::UnsupportedType)?;
    let ext = UPLOAD_TYPES
        .iter()
        .find(|(kind, _)| *kind == mime)
        .map(|(_, ext)| *ext)
        .ok_or(UploadError::UnsupportedType)?;
    if bytes.is_empty() {
        return Err(UploadError::Empty);
    }
    if bytes.len() > UPLOAD_MAX_BYTES {
        return Err(UploadError::TooLarge);
    }
    if !has_magic(ext, bytes) {
        return Err(UploadError::Mismatch);
    }
    Ok(ext)
}

pub fn mime_of(ext: &str) -> &'static str {
    UPLOAD_TYPES
        .iter()
        .find(|(_, known)| *known == ext)
        .map(|(kind, _)| *kind)
        .unwrap_or("application/octet-stream")
}

fn has_magic(ext: &str, bytes: &[u8]) -> bool {
    match ext {
        "png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "jpg" => bytes.starts_with(&[0xff, 0xd8, 0xff]),
        "gif" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
        "webp" => bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP",
        "wav" => is_wav(bytes),
        _ => false,
    }
}

pub fn is_wav(bytes: &[u8]) -> bool {
    bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WAVE"
}

/// Upload and media ids: 32 lowercase hex characters.
pub fn is_file_id(id: &str) -> bool {
    id.len() == ID_HEX_CHARS && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// One component of a Reader audio path, checked before any path is built.
pub fn is_reader_part(part: &str) -> bool {
    !part.is_empty()
        && part.len() <= MAX_READER_PART
        && part
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

/// `<docId>/<voiceKey>/<segmentKey>.wav` split into its checked parts.
pub fn reader_parts(rest: &str) -> Option<(&str, &str, &str)> {
    let mut parts = rest.split('/');
    let (Some(doc), Some(voice), Some(file), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return None;
    };
    let segment = file.strip_suffix(".wav")?;
    [doc, voice, segment]
        .into_iter()
        .all(is_reader_part)
        .then_some((doc, voice, segment))
}

/// `<id>.<ext>` with a known extension, so pruning never touches anything else.
fn stored_name(name: &str) -> bool {
    name.split_once('.').is_some_and(|(id, ext)| {
        is_file_id(id) && UPLOAD_TYPES.iter().any(|(_, known)| *known == ext)
    })
}

fn create_private_dir(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())
}

/// Drops files older than `max_age`, then the oldest ones until `keep` remain.
pub fn prune(dir: &Path, max_age: Duration, keep: usize) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let now = SystemTime::now();
    let mut files: Vec<(SystemTime, PathBuf)> = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if !stored_name(name) {
            continue;
        }
        let path = entry.path();
        let modified = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .unwrap_or(SystemTime::UNIX_EPOCH);
        if now.duration_since(modified).unwrap_or_default() > max_age {
            let _ = fs::remove_file(&path);
        } else {
            files.push((modified, path));
        }
    }
    if files.len() > keep {
        files.sort_by_key(|(modified, _)| *modified);
        let excess = files.len() - keep;
        for (_, path) in files.into_iter().take(excess) {
            let _ = fs::remove_file(path);
        }
    }
}

fn write_new(dir: &Path, ext: &str, bytes: &[u8], keep: usize) -> Result<String, String> {
    create_private_dir(dir)?;
    // Room for the file about to be written.
    prune(dir, MAX_AGE, keep.saturating_sub(1));
    let id = devices::random_hex(ID_HEX_CHARS / 2)?;
    let path = dir.join(format!("{id}.{ext}"));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&path)
        .map_err(|e| e.to_string())?;
    if let Err(err) = file.write_all(bytes).and_then(|()| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&path);
        return Err(err.to_string());
    }
    Ok(id)
}

pub fn store_upload(remote_dir: &Path, ext: &str, bytes: &[u8]) -> Result<String, String> {
    write_new(&remote_dir.join(UPLOADS_DIR), ext, bytes, MAX_UPLOADS)
}

pub fn read_upload(remote_dir: &Path, id: &str) -> Result<Vec<u8>, String> {
    if !is_file_id(id) {
        return Err("Invalid upload id".to_string());
    }
    let dir = remote_dir.join(UPLOADS_DIR);
    UPLOAD_TYPES
        .iter()
        .map(|(_, ext)| dir.join(format!("{id}.{ext}")))
        .find(|path| path.is_file())
        .and_then(|path| fs::read(path).ok())
        .ok_or_else(|| "That upload does not exist or has expired".to_string())
}

pub fn store_media(remote_dir: &Path, bytes: &[u8]) -> Result<String, String> {
    if bytes.len() > MEDIA_MAX_BYTES {
        return Err("The audio is larger than 64 MiB".to_string());
    }
    if !is_wav(bytes) {
        return Err("The audio is not a RIFF/WAVE file".to_string());
    }
    write_new(&remote_dir.join(MEDIA_DIR), "wav", bytes, MAX_MEDIA)
}

pub fn media_path(remote_dir: &Path, id: &str) -> Option<PathBuf> {
    if !is_file_id(id) {
        return None;
    }
    let path = remote_dir.join(MEDIA_DIR).join(format!("{id}.wav"));
    path.is_file().then_some(path)
}

/// Clears what expired while the bridge was off.
pub fn prune_all(remote_dir: &Path) {
    prune(&remote_dir.join(UPLOADS_DIR), MAX_AGE, MAX_UPLOADS);
    prune(&remote_dir.join(MEDIA_DIR), MAX_AGE, MAX_MEDIA);
}

/// Bytes `start..=end` of a file, read without loading the rest.
pub fn read_slice(path: &Path, start: u64, end: u64) -> std::io::Result<Vec<u8>> {
    let mut file = fs::File::open(path)?;
    file.seek(SeekFrom::Start(start))?;
    let len = end.saturating_sub(start) + 1;
    let mut out = Vec::with_capacity(usize::try_from(len).unwrap_or(0));
    file.take(len).read_to_end(&mut out)?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png() -> Vec<u8> {
        let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec();
        bytes.extend_from_slice(&[0; 16]);
        bytes
    }

    fn wav() -> Vec<u8> {
        let mut bytes = b"RIFF\x24\0\0\0WAVEfmt ".to_vec();
        bytes.extend_from_slice(&[0; 24]);
        bytes
    }

    #[test]
    fn accepts_the_declared_types_when_the_bytes_agree() {
        assert_eq!(validate_upload(Some("image/png"), &png()), Ok("png"));
        assert_eq!(
            validate_upload(Some("Image/PNG; charset=binary"), &png()),
            Ok("png")
        );
        assert_eq!(validate_upload(Some("audio/wav"), &wav()), Ok("wav"));
        assert_eq!(
            validate_upload(Some("image/jpeg"), &[0xff, 0xd8, 0xff, 0xe0]),
            Ok("jpg")
        );
        assert_eq!(
            validate_upload(Some("image/gif"), b"GIF89a....."),
            Ok("gif")
        );
        assert_eq!(
            validate_upload(Some("image/webp"), b"RIFF\0\0\0\0WEBPVP8 "),
            Ok("webp")
        );
    }

    #[test]
    fn refuses_other_types_and_mismatched_bytes() {
        for kind in [
            None,
            Some("text/html"),
            Some("image/svg+xml"),
            Some("application/octet-stream"),
            Some(""),
        ] {
            assert_eq!(
                validate_upload(kind, &png()),
                Err(UploadError::UnsupportedType),
                "{kind:?}"
            );
        }
        assert_eq!(
            validate_upload(Some("image/jpeg"), &png()),
            Err(UploadError::Mismatch)
        );
        assert_eq!(
            validate_upload(Some("audio/wav"), b"RIFF\0\0\0\0WEBP"),
            Err(UploadError::Mismatch)
        );
        assert_eq!(
            validate_upload(Some("image/png"), b""),
            Err(UploadError::Empty)
        );
    }

    #[test]
    fn refuses_uploads_over_the_cap() {
        let mut big = png();
        big.resize(UPLOAD_MAX_BYTES + 1, 0);
        assert_eq!(
            validate_upload(Some("image/png"), &big),
            Err(UploadError::TooLarge)
        );
        big.truncate(UPLOAD_MAX_BYTES);
        assert_eq!(validate_upload(Some("image/png"), &big), Ok("png"));
    }

    #[test]
    fn every_upload_error_names_a_client_status() {
        for err in [
            UploadError::Empty,
            UploadError::TooLarge,
            UploadError::UnsupportedType,
            UploadError::Mismatch,
        ] {
            assert!((400..500).contains(&err.describe().0));
        }
    }

    #[test]
    fn ids_are_32_lowercase_hex() {
        assert!(is_file_id("0123456789abcdef0123456789abcdef"));
        for id in [
            "",
            "0123456789abcdef0123456789abcde",
            "0123456789abcdef0123456789abcdef0",
            "0123456789ABCDEF0123456789abcdef",
            "../3456789abcdef0123456789abcdef",
            "0123456789abcdef0123456789abcdeg",
        ] {
            assert!(!is_file_id(id), "{id}");
        }
    }

    #[test]
    fn reader_paths_are_three_checked_parts() {
        assert_eq!(
            reader_parts("0123456789ab/voice_1/seg-2.wav"),
            Some(("0123456789ab", "voice_1", "seg-2"))
        );
        for rest in [
            "a/b/c",
            "a/b/.wav",
            "a/b/c/d.wav",
            "a/b",
            "../b/c.wav",
            "a/../c.wav",
            "a/b%2f/c.wav",
            "a/b c/d.wav",
            "a//c.wav",
            "a/b/c.wav.wav",
        ] {
            assert_eq!(reader_parts(rest), None, "{rest}");
        }
        assert!(is_reader_part(&"a".repeat(MAX_READER_PART)));
        assert!(!is_reader_part(&"a".repeat(MAX_READER_PART + 1)));
    }

    #[test]
    fn uploads_round_trip_with_private_permissions() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let id = store_upload(tmp.path(), "png", &png()).expect("stored");
        assert!(is_file_id(&id));
        assert_eq!(read_upload(tmp.path(), &id).expect("read"), png());
        let path = tmp.path().join(UPLOADS_DIR).join(format!("{id}.png"));
        let mode = fs::metadata(&path).expect("meta").permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
        let dir_mode = fs::metadata(tmp.path().join(UPLOADS_DIR))
            .expect("meta")
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(dir_mode, 0o700);
        assert!(read_upload(tmp.path(), "../../etc/passwd").is_err());
        assert!(read_upload(tmp.path(), &"0".repeat(32)).is_err());
    }

    #[test]
    fn media_must_be_wav_and_is_served_by_id() {
        let tmp = tempfile::tempdir().expect("tempdir");
        assert!(store_media(tmp.path(), &png()).is_err());
        let id = store_media(tmp.path(), &wav()).expect("stored");
        let path = media_path(tmp.path(), &id).expect("path");
        assert_eq!(read_slice(&path, 0, 3).expect("slice"), b"RIFF");
        assert_eq!(read_slice(&path, 8, 11).expect("slice"), b"WAVE");
        assert!(media_path(tmp.path(), &"f".repeat(32)).is_none());
    }

    #[test]
    fn pruning_caps_the_directory_and_ignores_foreign_files() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let dir = tmp.path().join(UPLOADS_DIR);
        create_private_dir(&dir).expect("dir");
        fs::write(dir.join("notes.txt"), b"keep").expect("write");
        for _ in 0..5 {
            write_new(&dir, "png", &png(), 3).expect("write");
        }
        let stored = fs::read_dir(&dir)
            .expect("list")
            .flatten()
            .filter(|e| stored_name(e.file_name().to_str().unwrap_or("")))
            .count();
        assert_eq!(stored, 3);
        assert!(dir.join("notes.txt").is_file());
        prune(&dir, Duration::ZERO, 100);
        assert!(dir.join("notes.txt").is_file());
    }
}
