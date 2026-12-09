//! Files an agent exports from a drawing (`sketch.export`, `sketch.exportFile`).
//!
//! The webview renders the drawing (SVG, PNG, `.excalidraw`, Mermaid or GraphX
//! text) and hands the bytes here, because bridge frames are too small to
//! carry them. They land in a private directory under this profile's cache
//! root (`sketch-exports/`, 0o700, files 0o600, pruned by age and size like
//! visual captures), where the MCP server can find a small PNG to show its
//! client inline. Writing to a path the user chose is a separate command: it
//! copies one of those files, only into an authorized workspace, with the
//! extension its format calls for.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde::Serialize;

use crate::modules::capture::prune_captures;
use crate::modules::workspace::WorkspaceRegistry;

pub const EXPORT_DIR: &str = "sketch-exports";
pub const MAX_EXPORT_BYTES: usize = 64 * 1024 * 1024;
const PNG_MAGIC: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExportFormat {
    Png,
    Svg,
    Excalidraw,
    Mermaid,
    Graphx,
}

impl ExportFormat {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "png" => Some(Self::Png),
            "svg" => Some(Self::Svg),
            "excalidraw" => Some(Self::Excalidraw),
            "mermaid" => Some(Self::Mermaid),
            "graphx" => Some(Self::Graphx),
            _ => None,
        }
    }

    pub fn extension(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Svg => "svg",
            Self::Excalidraw => "excalidraw",
            Self::Mermaid => "mmd",
            Self::Graphx => "graphx",
        }
    }

    fn from_extension(ext: &str) -> Option<Self> {
        match ext {
            "png" => Some(Self::Png),
            "svg" => Some(Self::Svg),
            "excalidraw" => Some(Self::Excalidraw),
            "mmd" => Some(Self::Mermaid),
            "graphx" => Some(Self::Graphx),
            _ => None,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct ExportFile {
    pub path: String,
    pub name: String,
    pub bytes: usize,
}

/// Checks that the bytes are what the format says, before they touch disk.
pub fn validate_export(format: ExportFormat, bytes: &[u8]) -> Result<(), String> {
    if bytes.is_empty() {
        return Err("The export is empty".into());
    }
    if bytes.len() > MAX_EXPORT_BYTES {
        return Err("The export exceeds the 64 MiB limit".into());
    }
    if format == ExportFormat::Png {
        if bytes.len() < PNG_MAGIC.len() || bytes[..PNG_MAGIC.len()] != PNG_MAGIC {
            return Err("The export is not a PNG".into());
        }
        return Ok(());
    }
    let text = std::str::from_utf8(bytes).map_err(|_| "The export is not UTF-8 text".to_string())?;
    let head: String = text.trim_start().chars().take(1024).collect();
    match format {
        ExportFormat::Svg if !head.contains("<svg") => Err("The export is not an SVG".into()),
        ExportFormat::Excalidraw | ExportFormat::Graphx => {
            let value: serde_json::Value =
                serde_json::from_str(text).map_err(|_| "The export is not JSON".to_string())?;
            if !value.is_object() {
                return Err("The export is not a JSON object".into());
            }
            if format == ExportFormat::Excalidraw && value["type"] != "excalidraw" {
                return Err("The export is not an Excalidraw scene".into());
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

/// Only names this module made: `sketch-<secs>-<nanos>-<pid>.<ext>`.
pub fn parse_export_name(name: &str) -> Option<ExportFormat> {
    let rest = name.strip_prefix("sketch-")?;
    let (stem, ext) = rest.rsplit_once('.')?;
    let parts: Vec<&str> = stem.split('-').collect();
    let numeric = parts.len() == 3
        && parts
            .iter()
            .all(|p| !p.is_empty() && p.len() <= 20 && p.bytes().all(|b| b.is_ascii_digit()));
    if !numeric {
        return None;
    }
    ExportFormat::from_extension(ext)
}

fn unique_name(format: ExportFormat) -> String {
    let now = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default();
    format!(
        "sketch-{}-{:09}-{}.{}",
        now.as_secs(),
        now.subsec_nanos(),
        std::process::id(),
        format.extension()
    )
}

pub fn export_dir_in(cache_root: &Path) -> PathBuf {
    cache_root.join(EXPORT_DIR)
}

fn export_dir() -> Result<PathBuf, String> {
    let root = crate::modules::profile::cache_root()
        .ok_or_else(|| "Unable to resolve the cache directory".to_string())?;
    let dir = export_dir_in(&root);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&dir, fs::Permissions::from_mode(0o700));
    }
    Ok(dir)
}

fn write_private(path: &Path, bytes: &[u8]) -> Result<(), String> {
    fs::write(path, bytes).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

fn header<'a>(request: &'a tauri::ipc::Request<'_>, name: &str) -> Result<&'a str, String> {
    request
        .headers()
        .get(name)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| format!("Missing {name} header"))
}

/// `invoke("sketch_export_persist", bytes, { headers: { "x-sketch-export": "png" } })`.
#[tauri::command]
pub fn sketch_export_persist(request: tauri::ipc::Request<'_>) -> Result<ExportFile, String> {
    let format = ExportFormat::parse(header(&request, "x-sketch-export")?)
        .ok_or_else(|| "Unknown export format".to_string())?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("The export must be raw bytes".into());
    };
    validate_export(format, bytes)?;
    let dir = export_dir()?;
    let _ = prune_captures(&dir, SystemTime::now());
    let name = unique_name(format);
    let path = dir.join(&name);
    write_private(&path, bytes)?;
    Ok(ExportFile {
        path: path.to_string_lossy().into_owned(),
        name,
        bytes: bytes.len(),
    })
}

/// Where an export may be written: an absolute path whose extension matches
/// the format, in an existing directory inside an authorized workspace, and
/// not over a directory or a symlink.
pub fn resolve_target(
    target: &str,
    format: ExportFormat,
    authorized: &dyn Fn(&Path) -> bool,
) -> Result<PathBuf, String> {
    if target.chars().any(char::is_control) {
        return Err("The path contains control characters".into());
    }
    let path = Path::new(target);
    if !path.is_absolute() {
        return Err("The path must be absolute".into());
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    if ext != format.extension() {
        return Err(format!("A {} export is written to a .{} file", format.extension(), format.extension()));
    }
    let file_name = path.file_name().ok_or_else(|| "The path has no file name".to_string())?;
    let parent = path.parent().ok_or_else(|| "The path has no folder".to_string())?;
    let parent = fs::canonicalize(parent).map_err(|_| "The folder does not exist".to_string())?;
    if !parent.is_dir() {
        return Err("The folder does not exist".into());
    }
    if !authorized(&parent) {
        return Err("The folder is outside the authorized workspace".into());
    }
    let resolved = parent.join(file_name);
    if let Ok(meta) = fs::symlink_metadata(&resolved) {
        if meta.is_dir() || meta.file_type().is_symlink() {
            return Err("The path is a folder or a link; choose a file".into());
        }
    }
    Ok(resolved)
}

fn write_atomic(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target.parent().ok_or_else(|| "The path has no folder".to_string())?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    tmp.as_file_mut().write_all(bytes).map_err(|e| e.to_string())?;
    tmp.as_file_mut().sync_all().map_err(|e| e.to_string())?;
    tmp.persist(target).map_err(|e| e.error.to_string())?;
    Ok(())
}

/// Copies an export made by `sketch_export_persist` to a path the user chose.
#[tauri::command]
pub async fn sketch_export_copy(
    name: String,
    path: String,
    registry: tauri::State<'_, WorkspaceRegistry>,
) -> Result<ExportFile, String> {
    let format = parse_export_name(&name).ok_or_else(|| "Unknown export".to_string())?;
    let source = export_dir()?.join(&name);
    let target = resolve_target(&path, format, &|dir| registry.is_authorized(dir))?;
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = fs::read(&source).map_err(|_| "The export is no longer there; export again".to_string())?;
        validate_export(format, &bytes)?;
        write_atomic(&target, &bytes)?;
        Ok(ExportFile {
            path: target.to_string_lossy().into_owned(),
            name: target
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default(),
            bytes: bytes.len(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "terax-sketch-export-{tag}-{}-{}",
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
    fn validates_each_format_by_content() {
        let mut png = PNG_MAGIC.to_vec();
        png.extend_from_slice(&[0; 8]);
        assert!(validate_export(ExportFormat::Png, &png).is_ok());
        assert!(validate_export(ExportFormat::Png, b"<svg/>").is_err());
        assert!(validate_export(ExportFormat::Svg, b"<?xml?><svg xmlns='x'/>").is_ok());
        assert!(validate_export(ExportFormat::Svg, b"hello").is_err());
        assert!(validate_export(ExportFormat::Excalidraw, br#"{"type":"excalidraw","elements":[]}"#).is_ok());
        assert!(validate_export(ExportFormat::Excalidraw, br#"{"type":"other"}"#).is_err());
        assert!(validate_export(ExportFormat::Graphx, br#"{"nodes":[]}"#).is_ok());
        assert!(validate_export(ExportFormat::Graphx, b"[1]").is_err());
        assert!(validate_export(ExportFormat::Mermaid, b"flowchart LR").is_ok());
        assert!(validate_export(ExportFormat::Mermaid, &[0xff, 0xfe]).is_err());
        assert!(validate_export(ExportFormat::Mermaid, b"").is_err());
    }

    #[test]
    fn accepts_only_names_it_made() {
        assert_eq!(parse_export_name("sketch-1-2-3.png"), Some(ExportFormat::Png));
        assert_eq!(parse_export_name(&unique_name(ExportFormat::Graphx)), Some(ExportFormat::Graphx));
        assert_eq!(parse_export_name("sketch-1-2.png"), None);
        assert_eq!(parse_export_name("../sketch-1-2-3.png"), None);
        assert_eq!(parse_export_name("sketch-1-2-3.exe"), None);
        assert_eq!(parse_export_name("sketch-a-2-3.png"), None);
    }

    #[test]
    fn resolves_targets_only_inside_authorized_folders() {
        let dir = temp_dir("target");
        let canon = fs::canonicalize(&dir).unwrap();
        let allow = |p: &Path| p.starts_with(&canon);
        let deny = |_: &Path| false;
        let good = dir.join("out.png");
        let resolved = resolve_target(good.to_str().unwrap(), ExportFormat::Png, &allow).unwrap();
        assert_eq!(resolved, canon.join("out.png"));
        assert!(resolve_target(good.to_str().unwrap(), ExportFormat::Png, &deny).is_err());
        assert!(resolve_target(good.to_str().unwrap(), ExportFormat::Svg, &allow).is_err());
        assert!(resolve_target("relative/out.png", ExportFormat::Png, &allow).is_err());
        let missing = dir.join("nope").join("out.png");
        assert!(resolve_target(missing.to_str().unwrap(), ExportFormat::Png, &allow).is_err());
        let folder = dir.join("folder.png");
        fs::create_dir_all(&folder).unwrap();
        assert!(resolve_target(folder.to_str().unwrap(), ExportFormat::Png, &allow).is_err());
        assert!(resolve_target(&format!("{}\n", good.display()), ExportFormat::Png, &allow).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn atomic_write_replaces_the_file() {
        let dir = temp_dir("write");
        let target = dir.join("a.svg");
        fs::write(&target, b"old").unwrap();
        write_atomic(&target, b"<svg/>").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"<svg/>");
        fs::remove_dir_all(&dir).unwrap();
    }
}
