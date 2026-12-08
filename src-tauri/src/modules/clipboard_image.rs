//! Pasting an image into a terminal. A PTY only carries text, so an image on
//! the clipboard is written to a temp file and its path is pasted instead:
//! Claude Code, Codex and the other agent CLIs attach an image path typed or
//! pasted into their prompt.

use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::STANDARD, Engine as _};

const MAX_IMAGE_BYTES: usize = 25 * 1024 * 1024;
/// Agents read the file when the prompt is sent, which can be much later
/// than the paste; a day is plenty and keeps the folder from growing.
const KEEP_FOR: Duration = Duration::from_secs(24 * 60 * 60);

fn paste_dir() -> PathBuf {
    std::env::temp_dir().join("terax-paste")
}

fn prune(dir: &std::path::Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let now = SystemTime::now();
    for entry in entries.flatten() {
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| now.duration_since(t).ok())
            .is_some_and(|age| age > KEEP_FOR);
        if old {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

pub(crate) fn stage(media_type: &str, data: &str) -> Result<PathBuf, String> {
    if data.len() > MAX_IMAGE_BYTES.div_ceil(3) * 4 {
        return Err("The image is larger than 25 MB.".into());
    }
    let bytes = STANDARD.decode(data).map_err(|_| "Invalid image data.")?;
    let ext = crate::modules::agent_cli::image_extension(media_type, &bytes)
        .ok_or("Unsupported or invalid image.")?;
    let dir = paste_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    prune(&dir);
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or_default();
    let mut path = dir.join(format!("paste-{stamp}.{ext}"));
    let mut n = 1;
    while path.exists() {
        path = dir.join(format!("paste-{stamp}-{n}.{ext}"));
        n += 1;
    }
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path)
}

/// Save a clipboard image (base64) and return the path to paste.
#[tauri::command]
pub async fn terminal_stage_clipboard_image(media_type: String, data: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || stage(&media_type, &data))
        .await
        .map_err(|e| e.to_string())?
        .map(|p| p.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_a_validated_png_and_rejects_anything_else() {
        let path = stage("image/png", "iVBORw0KGgo=").expect("png");
        assert_eq!(std::fs::read(&path).unwrap(), b"\x89PNG\r\n\x1a\n");
        assert_eq!(path.extension().unwrap(), "png");
        let _ = std::fs::remove_file(path);
        assert!(stage("image/png", "aGVsbG8=").is_err());
        assert!(stage("text/plain", "aGVsbG8=").is_err());
        assert!(stage("image/png", "not base64!").is_err());
    }
}
