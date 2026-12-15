pub mod modules;

use modules::{
    agent, agent_cli, agent_flow, agentdigest, agentsessions, capture, clipboard_image, exit_signals, fs, git, history, lsp, mcp, media, net, notify,
    oauth, pi,
    pisessions, privacy, profile,
    pty, reader, remote, scheduler, secrets, session_vault, shell, sketch_export, sketch_recording, slotmonit, system_open, tts, waker, workspace,
};
use std::sync::Mutex;
use tauri::{Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
#[cfg(target_os = "macos")]
use tauri::PhysicalPosition;
use tauri_plugin_window_state::StateFlags;

/// Drained on first read so HMR / re-mounts can't replay the launch dir.
#[derive(Default)]
struct LaunchDir(Mutex<Option<String>>);

#[tauri::command]
fn get_launch_dir(state: State<'_, LaunchDir>) -> Option<String> {
    state.0.lock().expect("LaunchDir mutex poisoned").take()
}

fn parse_launch_dir() -> Option<String> {
    for arg in std::env::args().skip(1) {
        if arg.starts_with('-') {
            continue;
        }
        let Ok(canon) = std::fs::canonicalize(&arg) else {
            continue;
        };
        if !canon.is_dir() {
            continue;
        }
        return Some(crate::modules::fs::to_canon(&canon));
    }
    None
}

#[tauri::command]
async fn open_settings_window(app: tauri::AppHandle, tab: Option<String>) -> Result<(), String> {
    let url_path = match tab.as_deref() {
        Some(t) if !t.is_empty() => format!("settings.html?tab={}", t),
        _ => "settings.html".to_string(),
    };

    if let Some(window) = app.get_webview_window("settings") {
        let _ = window.set_always_on_top(true);
        let _ = window.show();
        let _ = window.set_focus();
        if let Some(t) = tab.as_deref().filter(|s| !s.is_empty()) {
            // emit() serializes via JSON — no string-escape footgun, unlike
            // eval() with format!(). Frontend listens via Tauri event API.
            let _ = window.emit("terax:settings-tab", t);
        }
        return Ok(());
    }

    let builder = WebviewWindowBuilder::new(&app, "settings", WebviewUrl::App(url_path.into()))
        .title("Settings")
        .inner_size(900.0, 700.0)
        .min_inner_size(820.0, 620.0)
        .resizable(true)
        .visible(false)
        // Keep settings above the main app window so it doesn't get hidden
        // when the user clicks back into the editor or terminal (#33).
        .always_on_top(true);

    // Tie lifecycle to the main window so settings minimizes/closes with it.
    // macOS: skip parent() — child + always_on_top leaves the settings webview
    // behind the main window except while the parent is being dragged (#33).
    #[cfg(not(target_os = "macos"))]
    let builder = if let Some(main) = app.get_webview_window("main") {
        builder.parent(&main).map_err(|e| e.to_string())?
    } else {
        builder
    };

    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);

    // On Linux/Windows we render our own titlebar, so drop native chrome
    // and make the window transparent.
    #[cfg(any(target_os = "linux", target_os = "windows"))]
    let builder = builder.decorations(false).transparent(true);

    let window = builder.build().map_err(|e| e.to_string())?;
    let _ = &window;

    // Some Linux compositors (GNOME/Mutter with CSD-by-default) ignore the
    // builder-time decorations flag — re-assert it after realize.
    #[cfg(target_os = "linux")]
    {
        let _ = window.set_decorations(false);
    }

    #[cfg(target_os = "macos")]
    if let Some(main) = app.get_webview_window("main") {
        if let (Ok(main_pos), Ok(main_size), Ok(settings_size)) = (
            main.outer_position(),
            main.outer_size(),
            window.outer_size(),
        ) {
            let x = main_pos.x
                + ((main_size.width as i32).saturating_sub(settings_size.width as i32)) / 2;
            let y = main_pos.y
                + ((main_size.height as i32).saturating_sub(settings_size.height as i32)) / 2;
            let _ = window.set_position(PhysicalPosition::new(x, y));
        } else {
            let _ = window.center();
        }
    }

    Ok(())
}

#[tauri::command]
async fn open_agent_flow_window(app: tauri::AppHandle, window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Agent Flow can only be detached from the main window".into());
    }
    if let Some(existing) = app.get_webview_window("agent-flow") {
        existing.show().map_err(|e| e.to_string())?;
        return existing.set_focus().map_err(|e| e.to_string());
    }
    let detached = WebviewWindowBuilder::new(&app, "agent-flow", WebviewUrl::App("agent-flow.html".into()))
        .title("Agent Flow")
        .inner_size(1220.0, 820.0)
        .min_inner_size(620.0, 420.0)
        .build()
        .map_err(|e| e.to_string())?;
    detached.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.emit("agent-flow:closed", ());
            }
        }
    });
    Ok(())
}

#[tauri::command]
async fn close_agent_flow_window(app: tauri::AppHandle, window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Agent Flow can only be docked from the main window".into());
    }
    if let Some(detached) = app.get_webview_window("agent-flow") {
        detached.close().map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// The window label of a detached drawing; the id is the drawing's UUID.
fn sketch_window_label(sketch_id: &str) -> Result<String, String> {
    let valid = sketch_id.len() == 36
        && sketch_id
            .chars()
            .all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c) || c == '-');
    if !valid {
        return Err("Invalid drawing id".into());
    }
    Ok(format!("sketch-{sketch_id}"))
}

/// Opens a drawing in a window of its own, which can move to another screen.
/// The main window gets `sketch:closed` with the id once it is gone, and then
/// shows the drawing in its tab again.
#[tauri::command]
async fn open_sketch_window(
    app: tauri::AppHandle,
    window: WebviewWindow,
    sketch_id: String,
    title: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("A drawing can only be detached from the main window".into());
    }
    let label = sketch_window_label(&sketch_id)?;
    if let Some(existing) = app.get_webview_window(&label) {
        existing.show().map_err(|e| e.to_string())?;
        return existing.set_focus().map_err(|e| e.to_string());
    }
    let mut title: String = title.chars().filter(|c| !c.is_control()).take(80).collect();
    if title.trim().is_empty() {
        title = "Drawing".into();
    }
    let url = format!("sketch.html?id={sketch_id}");
    let detached = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App(url.into()))
        .title(title)
        .inner_size(1200.0, 820.0)
        .min_inner_size(520.0, 380.0)
        .build()
        .map_err(|e| e.to_string())?;
    detached.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.emit("sketch:closed", sketch_id.clone());
            }
        }
    });
    Ok(())
}

/// Closes a drawing's window. The window saves before it goes.
#[tauri::command]
async fn close_sketch_window(
    app: tauri::AppHandle,
    window: WebviewWindow,
    sketch_id: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("A drawing can only be docked from the main window".into());
    }
    let label = sketch_window_label(&sketch_id)?;
    match app.get_webview_window(&label) {
        Some(detached) => detached.close().map_err(|error| error.to_string()),
        None => Err("The drawing window is not open".into()),
    }
}

const SPEECH_BUBBLE_LABEL: &str = "speech-bubble";

fn speech_bubble_only() -> bool {
    cfg!(debug_assertions)
        && profile::is_sandbox()
        && matches!(
            std::env::var("VITE_TERAX_SPEECH_BUBBLE_ONLY").as_deref(),
            Ok("1")
        )
}

#[tauri::command]
async fn open_speech_bubble(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(SPEECH_BUBBLE_LABEL) {
        window.show().map_err(|error| error.to_string())?;
        return window.set_focus().map_err(|error| error.to_string());
    }

    let window = WebviewWindowBuilder::new(
        &app,
        SPEECH_BUBBLE_LABEL,
        WebviewUrl::App("speech-bubble.html".into()),
    )
    .title("Speech Bubble")
    .inner_size(392.0, 236.0)
    .min_inner_size(340.0, 218.0)
    .center()
    .decorations(false)
    .visible(false)
    .always_on_top(true)
    .visible_on_all_workspaces(true)
    .build()
    .map_err(|error| error.to_string())?;
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            if speech_bubble_only() {
                app.exit(0);
            } else {
                let _ = app.emit_to("main", "terax:bubble-closed", ());
            }
        }
    });
    Ok(())
}

/// Detachable floating notes window. Always-on-top but deliberately NOT focused
/// on open/reuse, so the user keeps interacting with the terminal in the main
/// window. Singleton by the stable "notes" label.
#[tauri::command]
async fn open_notes_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("notes") {
        let _ = window.set_always_on_top(true);
        let _ = window.show();
        // No set_focus(): the main window keeps keyboard focus.
        return Ok(());
    }

    let builder = WebviewWindowBuilder::new(&app, "notes", WebviewUrl::App("notes.html".into()))
        .title("Notes")
        .inner_size(340.0, 620.0)
        .min_inner_size(300.0, 360.0)
        .resizable(true)
        .visible(false)
        .focused(false)
        .always_on_top(true);

    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);

    #[cfg(any(target_os = "linux", target_os = "windows"))]
    let builder = builder.decorations(false).transparent(true);

    let window = builder.build().map_err(|e| e.to_string())?;

    #[cfg(target_os = "linux")]
    {
        let _ = window.set_decorations(false);
    }

    // Guarantee an on-screen geometry regardless of any earlier saved state.
    let _ = window.set_size(tauri::LogicalSize::new(360.0, 640.0));
    let _ = window.center();
    let _ = &window;

    Ok(())
}

/// Developer window for the terminal engine (`docs/architecture/terminal-engine.md`).
/// Singleton by its label; a second open just brings it forward.
fn show_terminal_lab_window(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("terminal-lab") {
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(
        app,
        "terminal-lab",
        WebviewUrl::App("terminal-lab.html".into()),
    )
    .title("Terminal Lab")
    .inner_size(1500.0, 950.0)
    .min_inner_size(640.0, 400.0)
    .resizable(true)
    .build()
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn open_terminal_lab_window(app: tauri::AppHandle) -> Result<(), String> {
    show_terminal_lab_window(&app)
}

/// Close the floating notes window if it exists (used when docking back from the
/// main window). No-op when the window is already closed.
#[tauri::command]
async fn close_notes_window(app: tauri::AppHandle) -> Result<(), String> {
    // destroy() force-closes without the close-requested round-trip; the window's
    // own JS onCloseRequested handler otherwise swallows a Rust-initiated close().
    if let Some(window) = app.get_webview_window("notes") {
        let _ = window.destroy();
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // The profile scopes cache paths and OS unit names, so it is fixed from the
    // identifier compiled into this binary before anything, the wake path
    // included, resolves one.
    let context = tauri::generate_context!();
    profile::init(&context.config().identifier);

    // `terax --mcp` is an MCP server on stdio for agent CLIs: it relays to the
    // running instance over the Pi bridge and never builds an app of its own.
    if mcp::is_mcp_invocation() {
        std::process::exit(mcp::run_stdio());
    }

    // `terax --read [FILE]` opens a file or piped text in the running
    // instance's Reader and exits, like `--mcp`.
    if reader::cli::is_read_invocation() {
        std::process::exit(reader::cli::run());
    }

    // A waker invocation is meant to be almost free. Ask a live instance to
    // handle it, or read the exported deadline, and exit before building an app
    // when there is nothing to do. This is the only single-instance guard: normal
    // launches keep their existing behaviour.
    let wake_mode = waker::is_wake_invocation();
    if wake_mode && !waker::should_boot_for_wake() {
        return;
    }

    let cli_dir = parse_launch_dir();
    workspace::init_launch_cwd(cli_dir.as_deref());

    let builder = tauri::Builder::default();
    #[cfg(target_os = "linux")]
    let builder = builder.plugin(tauri_plugin_clipboard_manager::init());
    builder
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Skip restoring VISIBLE — frontend calls window.show() after first
        // paint so the user never sees a transparent window-shadow flash on
        // Windows/Linux.
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::all() & !StateFlags::VISIBLE)
                // The floating notes window manages its own geometry; don't let
                // the state plugin restore a stale/off-screen size or position.
                .with_denylist(&["notes", SPEECH_BUBBLE_LABEL])
                .build(),
        )
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(tauri_plugin_log::log::LevelFilter::Info)
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .manage(session_vault::SessionVaultState::default())
        .manage(pi::PiBridgeState::default())
        .manage(remote::RemoteState::default())
        .manage(remote::PeerState::default())
        .setup(move |_app| {
            // Before any store is read: stores load lazily from the webview, and
            // the webview has not started yet.
            profile::seed_on_launch(_app.handle());
            if speech_bubble_only() {
                return Ok(());
            }
            if let Some(main) = _app.get_webview_window("main") {
                let handle = _app.handle().clone();
                main.on_window_event(move |event| {
                    if matches!(event, WindowEvent::Destroyed) {
                        if let Some(bubble) = handle.get_webview_window(SPEECH_BUBBLE_LABEL) {
                            let _ = bubble.close();
                        }
                        if let Some(flow) = handle.get_webview_window("agent-flow") {
                            let _ = flow.close();
                        }
                        for (label, sketch) in handle.webview_windows() {
                            if label.starts_with("sketch-") {
                                let _ = sketch.close();
                            }
                        }
                    }
                });
            }
            // macOS skips parent() for the settings window, so tie its lifecycle
            // to the main window here instead. Other platforms keep parent().
            #[cfg(target_os = "macos")]
            if let Some(main) = _app.get_webview_window("main") {
                let handle = _app.handle().clone();
                main.on_window_event(move |event| {
                    if matches!(
                        event,
                        WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed
                    ) {
                        if let Some(settings) = handle.get_webview_window("settings") {
                            let _ = settings.close();
                        }
                        if let Some(notes) = handle.get_webview_window("notes") {
                            let _ = notes.close();
                        }
                    }
                });
            }
            if let Err(err) = pi::start_bridge(_app.handle().clone()) {
                log::warn!("pi bridge failed to start: {err}");
            }
            remote::autostart(_app.handle());
            exit_signals::install(_app.handle().clone());
            session_vault::install(_app.handle());
            if pty::gterm::lab_autorun_requested() {
                if let Err(err) = show_terminal_lab_window(_app.handle()) {
                    log::warn!("terminal lab autorun could not open its window: {err}");
                }
            }
            // Launched by the OS waker rather than by the user, so come up out of
            // the way. The app stays resident and the internal clock takes over.
            if wake_mode {
                if let Some(main) = _app.get_webview_window("main") {
                    let _ = main.minimize();
                }
            }
            Ok(())
        })
        .manage(pty::PtyState::default())
        .manage(shell::ShellState::default())
        .manage(secrets::SecretsState::default())
        .manage(fs::watch::FsWatchState::default())
        .manage(agent_cli::AgentCliState::default())
        .manage(history::HistoryState::default())
        .manage(lsp::LspState::default())
        .manage(scheduler::SchedulerState::default())
        .manage(fs::grep::ContentSearchState::default())
        .manage(tts::TtsState::default())
        .manage({
            let registry = workspace::WorkspaceRegistry::default();
            workspace::bootstrap_registry(&registry);
            if let Some(ref launch_dir) = cli_dir {
                let _ = registry.authorize(launch_dir);
            }
            registry
        })
        .manage(LaunchDir(Mutex::new(cli_dir)))
        .invoke_handler(tauri::generate_handler![
            session_vault::session_vault_load,
            session_vault::session_vault_write,
            session_vault::session_vault_status,
            session_vault::session_vault_flush_ack,
            session_vault::session_vault_save_all,
            session_vault::session_vault_quit,
            capture::capture_persist,
            sketch_export::sketch_export_persist,
            media::media_inspect,
            sketch_export::sketch_export_copy,
            sketch_recording::sketch_recording_begin,
            sketch_recording::sketch_recording_write,
            sketch_recording::sketch_recording_read,
            sketch_recording::sketch_recording_discard,
            sketch_recording::sketch_recording_list,
            sketch_recording::sketch_recording_get,
            pty::pty_open,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_close,
            pty::pty_close_all,
            pty::pty_has_foreground_process,
            pty::pty_has_foreground_job,
            pty::pty_shell_name,
            pty::gterm::gterm_available,
            pty::gterm::gterm_open,
            pty::gterm::gterm_read_text,
            pty::gterm::gterm_take_clipboard_write,
            pty::gterm::gterm_search,
            pty::gterm::gterm_link_context,
            pty::gterm::gterm_blocks,
            pty::gterm::gterm_read_block,
            pty::gterm::gterm_block_action,
            pty::gterm::gterm_credit,
            pty::gterm::gterm_lab_credits,
            pty::gterm::gterm_scroll,
            pty::gterm::gterm_request_full,
            pty::gterm::gterm_set_colors,
            pty::gterm::gterm_set_cursor_blink,
            pty::gterm::gterm_set_scrollback_rows,
            pty::gterm::gterm_clear,
            pty::gterm::gterm_resize,
            pty::gterm::gterm_encode_input,
            pty::gterm::gterm_selection,
            pty::gterm::gterm_state,
            pty::gterm::gterm_bench_open,
            pty::gterm::gterm_bench_stats,
            pty::gterm::gterm_lab_autorun,
            pty::gterm::gterm_lab_report,
            pty::gterm::gterm_lab_config,
            pty::gterm::gterm_lab_status,
            pty::gterm::gterm_lab_capture,
            pty::gterm::gterm_lab_fixture,
            fs::tree::list_subdirs,
            fs::tree::fs_read_dir,
            fs::file::fs_read_file,
            fs::file::fs_read_chat_attachment,
            fs::file::fs_write_file,
            fs::file::fs_stat,
            fs::file::fs_canonicalize,
            fs::mutate::fs_create_file,
            fs::mutate::fs_create_dir,
            fs::mutate::fs_rename,
            fs::mutate::fs_delete,
            fs::mutate::fs_copy,
            fs::watch::fs_watch_add,
            fs::watch::fs_watch_remove,
            lsp::lsp_detect,
            lsp::lsp_host_pid,
            lsp::lsp_resolve_root,
            lsp::lsp_spawn,
            lsp::lsp_send,
            lsp::lsp_kill,
            fs::search::fs_search,
            fs::search::fs_list_files,
            fs::grep::fs_grep,
            fs::grep::fs_grep_interactive,
            fs::grep::fs_glob,
            git::commands::git_resolve_repo,
            git::commands::git_panel_snapshot,
            git::commands::git_status,
            git::commands::git_diff,
            git::commands::git_diff_content,
            git::commands::git_stage,
            git::commands::git_unstage,
            git::commands::git_discard,
            git::commands::git_commit,
            git::commands::git_fetch,
            git::commands::git_pull_ff_only,
            git::commands::git_push,
            git::commands::git_log,
            git::commands::git_show_commit,
            git::commands::git_commit_files,
            git::commands::git_commit_file_diff,
            git::commands::git_branches,
            git::commands::git_range_summary,
            git::commands::git_range_log,
            git::commands::git_range_file_diff,
            git::commands::git_remote_url,
            shell::shell_run_command,
            shell::shell_session_open,
            shell::shell_session_run,
            shell::shell_session_close,
            shell::shell_bg_spawn,
            shell::shell_bg_logs,
            shell::shell_bg_kill,
            shell::shell_bg_list,
            scheduler::scheduler_arm,
            waker::waker_status,
            waker::waker_install,
            waker::waker_uninstall,
            waker::waker_write_state,
            pisessions::pi_session_offset,
            pisessions::pi_session_usage,
            pisessions::pi_sessions_list,
            agentdigest::agent_session_digest,
            agent_flow::agent_flow_history,
            agent_flow::agent_flow_trace,
            notify::agent_notify,
            profile::app_profile,
            profile::sandbox_reset_from_installed,
            privacy::privacy_full_disk_access,
            privacy::privacy_open_full_disk_access,
            agentsessions::agent_session_read,
            agentsessions::agent_sessions_list,
            agentsessions::agent_session_branch,
            slotmonit::slot_monit_query,
            system_open::system_open_path,
            system_open::system_hostname,
            workspace::wsl_list_distros,
            workspace::wsl_default_distro,
            workspace::wsl_home,
            workspace::workspace_authorize,
            workspace::workspace_current_dir,
            get_launch_dir,
            open_settings_window,
            open_agent_flow_window,
            close_agent_flow_window,
            open_sketch_window,
            close_sketch_window,
            open_notes_window,
            close_notes_window,
            open_speech_bubble,
            open_terminal_lab_window,
            pi::external_command_respond,
            remote::remote_status,
            remote::remote_set_enabled,
            remote::remote_pair_start,
            remote::remote_pair_cancel,
            remote::remote_device_revoke,
            remote::remote_device_set_write,
            remote::remote_upload_read,
            remote::remote_upload_path,
            remote::remote_media_put,
            remote::remote_peer_pair,
            remote::remote_peer_list,
            remote::remote_peer_update,
            remote::remote_peer_remove,
            remote::remote_peer_connect,
            remote::remote_peer_disconnect,
            remote::remote_peer_command,
            remote::remote_peer_replica_open,
            agent::agent_enable_claude_hooks,
            agent::agent_claude_hooks_status,
            agent_cli::agent_cli_which,
            clipboard_image::terminal_stage_clipboard_image,
            agent_cli::agent_cli_spawn,
            agent_cli::agent_cli_kill,
            agent_cli::agent_cli_pi_defaults,
            agent_cli::agent_cli_agy_permissions,
            agent_cli::agent_cli_fingerprint,
            mcp::config::mcp_server_command,
            mcp::config::mcp_status,
            mcp::config::mcp_configure,
            secrets::secrets_get,
            secrets::secrets_set,
            secrets::secrets_delete,
            secrets::secrets_get_all,
            oauth::oauth_begin,
            oauth::oauth_complete,
            oauth::oauth_cancel,
            oauth::oauth_status,
            oauth::oauth_logout,
            oauth::oauth_access_token,
            net::lm_ping,
            net::ai_http_request,
            net::ai_http_stream,
            net::download_release_asset,
            history::history_suggest,
            history::history_commands,
            history::history_record,
            history::history_list,
            tts::commands::tts_layout,
            tts::commands::tts_status,
            tts::commands::tts_install_runtime,
            tts::commands::tts_install_engine,
            tts::commands::tts_remove_engine,
            tts::commands::tts_download_model,
            tts::commands::tts_remove_model,
            tts::commands::tts_job_logs,
            tts::commands::tts_job_cancel,
            tts::commands::tts_start,
            tts::commands::tts_stop,
            tts::commands::tts_stop_all,
            tts::commands::tts_models_list,
            tts::commands::tts_models_purge,
            tts::commands::tts_purge_all,
            tts::commands::tts_reveal_dir,
            tts::commands::tts_sample_import,
            tts::commands::stt_read_audio_file,
            tts::commands::tts_sample_remove,
            reader::reader_open,
            reader::reader_load,
            reader::reader_save_manifest,
            reader::reader_list,
            reader::reader_delete,
            reader::reader_chunks_present,
            reader::reader_chunk_get,
            reader::reader_chunk_put,
            reader::reader_export,
            reader::reader_export_parts,
        ])
        .build(context)
        .expect("error while building tauri application")
        .run(|app, event| {
            // First, so a quit can be held for the last session save before
            // anything below starts tearing the app down.
            session_vault::on_run_event(app, &event);
            // A TTS sidecar is a Python process holding a loaded model; unlike a
            // PTY it has no window event of its own, so it is killed from the
            // app's own exit path as well as from `Drop for TtsState`.
            if matches!(
                event,
                tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
            ) {
                if let Some(state) = app.try_state::<tts::TtsState>() {
                    state.kill_all();
                }
                // tailcat children hold a tunnel open; none may outlive the app.
                remote::shutdown(app);
            }
            // LSP servers exit on stdin EOF, but destructors are not guaranteed
            // on process exit; kill explicitly.
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<lsp::LspState>() {
                    state.kill_all();
                }
            }
        });
}
