//! Opening a file the user clicked with the operating system's default app.
//!
//! The webview has no `opener:allow-open-path` permission, so this is the one
//! route a terminal link takes to Finder, Preview or Archive Utility. A file
//! the system would run rather than show (an app script, an installer, an
//! executable) is refused until the user confirms it: clicking a link must
//! never execute anything on its own.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::modules::workspace::{resolve_path, WorkspaceEnv};

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SystemOpenRefusal {
    /// `confirm` (the file can run code), `invalid` or `failed`.
    pub code: &'static str,
    pub message: String,
}

impl SystemOpenRefusal {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }
}

/// Extensions whose default app runs them, installs them or follows a link
/// they hold, on any of the three platforms.
const RUNS_CODE: &[&str] = &[
    // macOS
    "app", "command", "tool", "terminal", "workflow", "action", "scpt", "scptd", "applescript",
    "pkg", "mpkg", "prefpane", "kext", "saver", "qlgenerator", "mobileconfig", "webloc",
    "inetloc", "fileloc", "afploc", "jar",
    // Scripts an interpreter may be registered for.
    "sh", "bash", "zsh", "csh", "ksh", "fish", "py", "pyw", "pl", "rb", "php", "lua",
    // Windows
    "exe", "msi", "msp", "bat", "cmd", "com", "ps1", "psm1", "vbs", "vbe", "js", "jse", "wsf",
    "wsh", "hta", "scr", "cpl", "lnk", "url", "reg", "msc", "pif", "appref-ms",
    // Linux
    "desktop", "appimage", "run", "deb", "rpm", "flatpakref",
];

fn extension_runs_code(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| RUNS_CODE.iter().any(|known| known.eq_ignore_ascii_case(ext)))
}

#[cfg(unix)]
fn executable_bit(meta: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::PermissionsExt;
    meta.permissions().mode() & 0o111 != 0
}

#[cfg(not(unix))]
fn executable_bit(_meta: &std::fs::Metadata) -> bool {
    false
}

/// True when the default app for `link` (as clicked) or `target` (what it
/// resolves to) would run it. A file marked executable counts too: macOS
/// hands an extensionless executable to Terminal, which runs it.
pub fn runs_code(link: &Path, target: &Path, meta: &std::fs::Metadata) -> bool {
    extension_runs_code(link) || extension_runs_code(target) || executable_bit(meta)
}

/// The file to hand to the system, or why not.
pub fn check(
    path: &str,
    workspace: &WorkspaceEnv,
    confirmed: bool,
) -> Result<PathBuf, SystemOpenRefusal> {
    if path.is_empty() || path.chars().any(|c| c.is_control()) {
        return Err(SystemOpenRefusal::new("invalid", "Not a file path."));
    }
    let link = resolve_path(path, workspace);
    if !link.is_absolute() {
        return Err(SystemOpenRefusal::new("invalid", "Only an absolute path can be opened."));
    }
    let target = std::fs::canonicalize(&link)
        .map_err(|e| SystemOpenRefusal::new("invalid", format!("{}: {e}", link.display())))?;
    let meta = std::fs::metadata(&target)
        .map_err(|e| SystemOpenRefusal::new("invalid", format!("{}: {e}", target.display())))?;
    if !meta.is_file() {
        return Err(SystemOpenRefusal::new("invalid", "Only a file can be opened with its default app."));
    }
    if !confirmed && runs_code(&link, &target, &meta) {
        let name = link.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        return Err(SystemOpenRefusal::new(
            "confirm",
            format!("{name} can run code when it is opened."),
        ));
    }
    Ok(target)
}

#[tauri::command]
pub async fn system_open_path(
    path: String,
    confirmed: Option<bool>,
    workspace: Option<WorkspaceEnv>,
) -> Result<(), SystemOpenRefusal> {
    let workspace = WorkspaceEnv::from_option(workspace);
    let target = check(&path, &workspace, confirmed.unwrap_or(false))?;
    tauri_plugin_opener::open_path(&target, None::<&str>)
        .map_err(|e| SystemOpenRefusal::new("failed", e.to_string()))
}

/// This machine's name, so `file://<host>/path` links (ls, eza, rg) count as
/// local files. Empty when the system does not say.
#[tauri::command]
pub fn system_hostname() -> String {
    gethostname::gethostname().to_string_lossy().trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn local() -> WorkspaceEnv {
        WorkspaceEnv::Local
    }

    #[test]
    fn opens_a_plain_document_without_asking() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("report.docx");
        std::fs::write(&file, b"x").unwrap();
        let opened = check(file.to_str().unwrap(), &local(), false).unwrap();
        assert_eq!(opened, std::fs::canonicalize(&file).unwrap());
    }

    #[test]
    fn asks_before_a_file_that_runs_code() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["build.command", "Setup.PKG", "launch.terminal", "site.webloc", "tool.exe"] {
            let file = dir.path().join(name);
            std::fs::write(&file, b"x").unwrap();
            let refused = check(file.to_str().unwrap(), &local(), false).unwrap_err();
            assert_eq!(refused.code, "confirm", "{name}");
            assert!(check(file.to_str().unwrap(), &local(), true).is_ok(), "{name}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn asks_before_an_executable_without_an_extension() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.out");
        std::fs::write(&file, b"x").unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(check(file.to_str().unwrap(), &local(), false).unwrap_err().code, "confirm");
    }

    #[cfg(unix)]
    #[test]
    fn a_harmless_name_linked_to_a_script_still_asks() {
        let dir = tempfile::tempdir().unwrap();
        let script = dir.path().join("run.command");
        std::fs::write(&script, b"x").unwrap();
        let link = dir.path().join("notes.txt");
        std::os::unix::fs::symlink(&script, &link).unwrap();
        assert_eq!(check(link.to_str().unwrap(), &local(), false).unwrap_err().code, "confirm");
    }

    #[test]
    fn refuses_folders_missing_files_relative_paths_and_control_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let bundle = dir.path().join("Thing.app");
        std::fs::create_dir(&bundle).unwrap();
        for path in [
            bundle.to_str().unwrap().to_string(),
            dir.path().join("missing.zip").to_str().unwrap().to_string(),
            "relative/file.zip".to_string(),
            String::new(),
            format!("{}\n", dir.path().display()),
        ] {
            assert_eq!(check(&path, &local(), true).unwrap_err().code, "invalid", "{path:?}");
        }
    }

    #[test]
    fn the_refusal_reaches_the_webview_as_code_and_message() {
        let json = serde_json::to_value(SystemOpenRefusal::new("confirm", "x")).unwrap();
        assert_eq!(json, serde_json::json!({ "code": "confirm", "message": "x" }));
    }
}
