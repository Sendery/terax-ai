# Agent capability audit

Which user-facing capabilities an agent reaches, and how. "Agent surfaces" are the command registry (`src/modules/commands/lib/`), the MCP server (`terax --mcp`, tools named below), the Pi-Terax extension (`terax_call`, or `terax_run` for shell-capable commands) and the built-in Terax AI agent (`terax_app_command`). Every registry command reaches all four; the parity tests keep it that way (`TERAX.md`, "Capability parity").

Audited on 2026-12-05 against `feat/mcp-full-control`. Status: **covered** (reachable before this change), **added** (reachable since this change), **excluded** (kept out on purpose, reason in the last section).

An agent can read the same information live: `app.guide` (MCP `terax_inspect guide`) returns the manual by topic, and `palette.list` (MCP `terax_inspect list_palette`) lists every palette entry and shortcut with whether it can run now.

## Features

| Capability | UI entry point | Command ids | MCP tool.action | Extension | Status |
| --- | --- | --- | --- | --- | --- |
| Manual of the whole app | none (agent only) | `app.guide` | `terax_inspect.guide` | `terax_call` | added |
| Command palette entries and shortcuts | Cmd/Ctrl+P, key bindings | `palette.list`, `palette.run` | `terax_inspect.list_palette`, `terax_manage_panels.run_palette_command` | `terax_call` | added |
| Window snapshot, catalog, build info, PNG capture | none | `app.snapshot`, `app.commands`, `app.buildInfo`, `app.capture` | `terax_inspect.*` | `terax_get_state`, `terax_call` | covered |
| Sidebar (explorer, source control) | activity bar, Cmd/Ctrl+B | `sidebar.show`, `sidebar.hide`, `palette.run sidebar.toggle` | `terax_manage_panels` | `terax_call` | covered |
| Text size, zen mode, tab and space cycling, pane focus | key bindings | `palette.run view.zoomIn/zoomOut/zoomReset/zenMode`, `tab.next`, `space.next`, `pane.focusNext`... | `terax_manage_panels.run_palette_command` | `terax_call` | added |
| Tabs: focus, close, rename, colour, move, pin | tab bar | `tab.*` | `terax_manage_tabs` | `terax_call` | covered |
| Linked tabs | tab bar context menu | `tab.link`, `tab.unlink`, `tab.resizeLinked` | `terax_manage_tabs` | `terax_call` | covered |
| Spaces | Spaces menu, Cmd/Ctrl+Shift+S | `space.*`, `tab.moveToSpace` | `terax_manage_tabs`, `terax_inspect.list_spaces` | `terax_call` | covered |
| Terminals | tab bar, panes | `terminal.*` | `terax_terminals`, `terax_inspect` | `terax_call`, `terax_run` | covered |
| Editor, Markdown, file open | explorer, Cmd/Ctrl+E | `tab.openFile`, `tab.setPinned`, `palette.run editor.undo/redo` | `terax_open_view.open_file` | `terax_call` | covered |
| Media files: play video, audio, images and PDF in a viewer tab; an agent sees a video's metadata, frames and contact sheet | explorer, terminal file links | `tab.openFile`, `media.inspect` | `terax_open_view.open_file`, `terax_inspect.inspect_media` | `terax_call` | added (`media.inspect`) |
| Web preview | Cmd/Ctrl+Shift+O | `preview.open` | `terax_open_view.open_preview` | `terax_call` | covered |
| Where an opened view goes: beside the agent's own terminal (or the tab on screen), in a tab, or in a tab with a one-click offer to move it beside; default for media and diagrams in Settings > General > Agents | Settings > General > Agents "Media and diagrams from agents"; tab bar "Split view with" for the result | `open` and `callerPtyId` on `tab.openFile`, `preview.open`, `mermaid.open`, `graphx.open`, `graphx.convert`, `sketch.open` | `terax_open_view` (the MCP server fills `callerPtyId` from `TERAX_PTY_ID`) | `terax_call` (the extension fills `callerPtyId`) | added |
| Mermaid tabs | selection menu, palette | `mermaid.open`, `mermaid.update` | `terax_open_view` | `terax_call` | covered |
| GraphX documents (JSON) | palette New GraphX diagram | `graphx.open/read/update/place` | `terax_open_view`, `terax_inspect.read_graphx` | `terax_call` | covered |
| GraphX from Mermaid or PlantUML, Apply as GraphX, tab `origin` | GraphX editor format bar | `graphx.convert`, `graphx.applyText`; `graphx.read` returns `origin` | `terax_open_view.convert_to_graphx`, `apply_text_to_graphx` | `terax_call` | added |
| Excalidraw drawings | palette New drawing, tab bar | `sketch.list`, `sketch.read`, `sketch.open` | `terax_inspect.list_sketches/read_sketch`, `terax_open_view.open_sketch` | `terax_call` | added |
| Drawing: import Mermaid or GraphX, open as Mermaid or GraphX tab | drawing menu | `sketch.import`, `sketch.convert` | `terax_open_view.import_into_sketch/convert_sketch` | `terax_call` | added |
| Drawing: detach to its own window, dock back | drawing Detach button (`open_sketch_window`) | `sketch.detach` | `terax_open_view.detach_sketch` | `terax_call` | added |
| Drawing: see it (export PNG, SVG, .excalidraw, Mermaid, GraphX of the whole scene), inspect every element | menu Export image, Save to | `sketch.export`, `sketch.inspect` | `terax_inspect.export_sketch`, `inspect_sketch` | `terax_call` | added |
| Drawing: draw, restyle, move, connect, delete, group, frame, reorder, canvas colour and grid | Excalidraw canvas and toolbar | `sketch.edit` | `terax_open_view.edit_sketch` | `terax_call` | added |
| Drawing: restore the copy kept before an agent edit off screen | notification Restore, drawing menu | `sketch.copies`, `sketch.restore` | `terax_inspect.list_sketch_copies`, `terax_draw.restore_sketch` | `terax_call` | added |
| Drawing: GraphX library (kinds, shapes, edge styles) | library panel | `sketch.library`, `sketch.edit` op component | `terax_inspect.sketch_library` | `terax_call` | added |
| Drawing: write an export to a file | menu Export image, Save to | `sketch.exportFile` (asks first) | `terax_draw.export_sketch_file` | `terax_call` | added |
| Drawing: recordings the user made with Record (GIF, frames, audio, timed transcript, action log) | drawing Record button | `sketch.recordings`, `sketch.recording` | `terax_inspect.list_sketch_recordings`, `read_sketch_recording` | `terax_call` | added (starting and stopping a recording excluded) |
| Git diff, history, commit file, branch review | source control, git graph | `git.diff.open`, `git.history.open`, `git.commitFile.open`, `git.compare.open` | `terax_open_view` | `terax_call` | covered |
| Source control status, stage, unstage, commit, push | source control panel | `git.status/stage/unstage/commit/push` | `terax_inspect.git_status`, `terax_source_control` | `terax_call` | covered |
| Content search | palette `#` mode | `search.content` | `terax_inspect.search_content` | `terax_call` | covered |
| Notes | notes panel, Cmd/Ctrl+L | `notes.*` | `terax_manage_notes`, `terax_manage_panels` | `terax_call` | covered |
| Scheduled tasks | tasks panel | `tasks.*` | `terax_schedule_tasks`, `terax_manage_panels` | `terax_call` | covered |
| Watches | status bar radar | `watch.*` | `terax_watch`, `terax_inspect` | `terax_run`, `terax_call` | covered |
| Session history graph, agent monitor | panels | `history.*`, `agent-monitor.*` | `terax_manage_panels` | `terax_call` | covered |
| Agent Flow (tab or window) | header, palette | `agent-flow.show/filter/replay` | `terax_manage_panels` | `terax_call` | covered |
| Terax AI chat layout, attachments, responses | chat panel | `chat.layout`, `chat.attachFile`, `chat.responses`, `chat.readResponse` | `terax_manage_panels`, `terax_inspect`, `terax_speak` | `terax_call` | covered |
| Terax AI chat: send, sessions, stop, agent and model | chat input bar, agent and model pickers | `chat.state`, `chat.send`, `chat.new`, `chat.switch`, `chat.stop`, `chat.configure` | `terax_inspect.chat_state`, `terax_chat` (new tool) | `terax_call`, `terax_run` (`chat.send`) | added |
| Speech (TTS), voices, engines | status bar, Cmd/Ctrl+Shift+R | `tts.*` | `terax_speak`, `terax_inspect` | `terax_speak`, `terax_call` | covered |
| Reader (panel and tab) | palette Read here, shortcuts | `reader.*`, `palette.run reader.*` | `terax_speak`, `terax_inspect` | `terax_speak`, `terax_call` | covered |
| Dictation (local speech to text) | input bar microphone, Settings > Dictation model cards | `dictation.*` (`dictationModel` picks Rumble-2-Flash or a Cohere Transcribe 2 size per call) | `terax_speak`, `terax_inspect` | `terax_speak`, `terax_call` | covered (microphone capture itself stays with the user; the Settings model choice is a preference) |
| Themes and appearance | palette Change theme, Settings > Themes | `theme.list`, `theme.set` | `terax_inspect.list_themes`, `terax_manage_panels.set_theme` | `terax_call` | added |
| Settings window | Cmd/Ctrl+, | `settings.open` | `terax_manage_panels.open_settings` | `terax_call` | covered (values excluded) |
| Remote access status and paired devices | Settings > Remote | `remote.status` | `terax_inspect.remote_status` | `terax_call` | added (changes excluded) |
| Remote Terax peers (desktop as a space) | Spaces menu > Remote | `remote.peers`, `remote.focusPeer` | `terax_inspect.list_remote_peers`, `terax_manage_tabs.focus_remote_peer` | `terax_call` | added (pairing excluded) |
| Session save and restore (what a relaunch reopens, how it is stored) | automatic; restore dialog and notices | `session.status`, `session.save`, `app.quit` | `terax_inspect.session_status`, `terax_manage_tabs.save_session`, `quit_app` | `terax_call` | added |
| Companion phone | Android app | the phone's own bridge routes (`docs/remote-access.md`) | none | none | excluded (not an agent surface) |
| Private terminals | Cmd/Ctrl+R | none | none | none | excluded |
| AI diff approve or reject | AI diff tab | none | none | none | excluded |
| File explorer create, rename, delete | explorer context menu | none | none | none | excluded |
| Source control discard, hidden files | source control rows | none | none | none | excluded |
| Updater, Full Disk Access, language servers | About, Settings > General, status bar | none | none | none | excluded |
| Terminal Lab | palette (engine builds) | `palette.run terminalLab.open` | `terax_manage_panels.run_palette_command` | `terax_call` | added |
| Slot monitor | status bar bulb | none | none | none | excluded (a hover view of the user's `slot-monit`; agents run it in a terminal) |

## Command palette entries

Every entry of `src/modules/command-palette/commands.ts`. `palette.run` runs the entries marked so; "via" names the registry command to call instead. The table lives in `src/modules/commands/lib/paletteAccess.ts`, and `paletteAccess.test.ts` fails when an entry is missing from it.

| Entry | Id | Agent access |
| --- | --- | --- |
| Open settings | `settings.open` | palette.run |
| Change theme... | `theme.pick` | via `theme.set` (the palette opens a picker) |
| Keyboard shortcuts | `shortcuts.open` | palette.run |
| Spaces: Overview | `spaces.overview` | palette.run |
| New Space | `spaces.new` | via `space.create` (asks first) |
| Switch to <space> | `spaces.switch.<id>` | palette.run |
| New terminal, block terminal, private terminal | `tab.new`, `tab.newBlock`, `tab.newPrivate` | palette.run |
| New editor tab, web preview | `tab.newEditor`, `tab.newPreview` | palette.run |
| New GraphX diagram, New drawing (Excalidraw) | `tab.newGraph`, `tab.newSketch` | palette.run |
| Close tab or pane | `tab.close` | via `tab.close` (asks first) |
| Split pane right, down | `pane.splitRight`, `pane.splitDown` | palette.run (terminal in front) |
| Redraw terminals | `pane.redraw` | palette.run |
| Open git graph, Toggle source control | `git.graph`, `git.source` | palette.run |
| Find content in files | `search.content` | via `search.content` (needs a query) |
| Search command history | `history.open` | excluded |
| Find in current tab, Search files by name | `search.focus`, `explorer.search` | palette.run |
| Toggle file explorer, notes, scheduled tasks | `sidebar.toggle`, `notes.toggle`, `tasks.toggle` | palette.run |
| New scheduled task | `tasks.new` | palette.run |
| Toggle AI agent | `ai.toggle` | palette.run |
| Ask AI about selection | `ai.askSelection` | palette.run (selection; refused on a private terminal) |
| Speak selection (default, Spanish, English) | `tts.readSelection`, `.es`, `.en` | palette.run (selection) |
| Read here, Read in new tab, Reader panel | `reader.readHere`, `reader.readInNewTab`, `reader.togglePanel` | palette.run (tab in front) |
| Play or pause the Reader, Resume, Stop | `reader.togglePlayback`, `reader.resume`, `speech.stop` | palette.run |
| Open Terminal Lab, Open voice settings | `terminalLab.open`, `tts.settings` | palette.run |

## Keyboard shortcuts

Every shortcut of `src/modules/shortcuts/shortcuts.ts` (default bindings, Cmd on macOS, Ctrl elsewhere). `palette.run` takes the shortcut id. `SHORTCUT_ACCESS` is a `Record<ShortcutId, ...>`, so a new shortcut does not compile until it is classified.

| Shortcut | Id | Default | Agent access |
| --- | --- | --- | --- |
| Open command palette, Find in files | `commandPalette.open`, `commandPalette.content` | Mod+P, Mod+Shift+P | palette.run |
| Open settings | `settings.open` | Mod+, | palette.run |
| Clear active terminal | `terminal.clearActive` | Mod+; | excluded |
| Clear terminal | `terminal.clear` | Mod+K (macOS) | excluded |
| New tab, Blocks terminal, private terminal, web preview, editor | `tab.new`, `tab.newBlock`, `tab.newPrivate`, `tab.newPreview`, `tab.newEditor` | Mod+T, Mod+Shift+T, Mod+R, Mod+Shift+O, Mod+E | palette.run |
| Close tab or pane | `tab.close` | Mod+W | via `tab.close` |
| Next, previous tab | `tab.next`, `tab.prev` | Ctrl+Tab, Ctrl+Shift+Tab | palette.run |
| Jump to tab 1-9 | `tab.selectByIndex` | Mod+1..9 | via `tab.focus` |
| Next, previous space, Open spaces | `space.next`, `space.prev`, `space.overview` | Mod+Shift+], [, S | palette.run |
| Split right, down; focus next, previous pane | `pane.splitRight`, `pane.splitDown`, `pane.focusNext`, `pane.focusPrev` | Mod+D, Mod+Shift+D, Mod+], Mod+[ | palette.run (terminal in front) |
| Toggle source panel | `pane.source` | Mod+G | palette.run |
| Toggle Shell / AI input, previous and next block | `terminal.toggleInput`, `blocks.prev`, `blocks.next` | Mod+U, Mod+Up, Mod+Down | palette.run (terminal in front) |
| Search files, Find in terminal, explorer focus | `explorer.search`, `search.focus`, `explorer.focus` | Mod+Shift+F, Mod+F, Mod+Shift+E | palette.run |
| Toggle AI agent, AI chat window | `ai.toggle`, `ai.toggleMini` | Mod+I, Mod+Shift+I | palette.run |
| Ask AI about selection, Add selection to notes, Speak selection | `ai.askSelection`, `notes.addSelection`, `tts.readSelection` | Mod+J, Mod+L, Mod+Shift+R | palette.run (selection) |
| Stop speech or the Reader | `speech.stop` | Mod+Shift+. | palette.run |
| Reader play or pause, previous, next, faster, slower | `reader.togglePlayback`, `reader.previous`, `reader.next`, `reader.faster`, `reader.slower` | Mod+Option+P, arrows, =, - | palette.run (a reading loaded) |
| Read here, Reader panel | `reader.readHere`, `reader.togglePanel` | Mod+Option+R, Mod+Option+B | palette.run |
| Toggle file explorer | `sidebar.toggle` | Mod+B | palette.run |
| Bigger, smaller, reset text size | `view.zoomIn`, `view.zoomOut`, `view.zoomReset` | Mod++, Mod+-, Mod+0 | palette.run |
| Toggle zen mode | `view.zenMode` | Mod+Shift+' | palette.run |
| Undo, Redo (editor) | `editor.undo`, `editor.redo` | Mod+Z, Mod+Y | palette.run (editor in front) |

## Commands added in this change

| Command | Policy | MCP tool.action |
| --- | --- | --- |
| `app.guide` | read | `terax_inspect.guide` |
| `palette.list` | read | `terax_inspect.list_palette` |
| `palette.run` | act | `terax_manage_panels.run_palette_command` |
| `sketch.list`, `sketch.read` | read | `terax_inspect.list_sketches`, `read_sketch` |
| `sketch.open`, `sketch.import`, `sketch.convert`, `sketch.detach` | act | `terax_open_view.open_sketch`, `import_into_sketch`, `convert_sketch`, `detach_sketch` |
| `sketch.inspect`, `sketch.export`, `sketch.library` | read (export writes only to the private app cache, like `app.capture`) | `terax_inspect.inspect_sketch`, `export_sketch`, `sketch_library` |
| `sketch.edit` | act (one undo step on screen; a kept copy off screen) | `terax_open_view.edit_sketch` |
| `sketch.copies` / `sketch.restore` | read / act | `terax_inspect.list_sketch_copies`, `terax_draw.restore_sketch` |
| `sketch.recordings`, `sketch.recording` | read (files the user recorded, in the private app cache) | `terax_inspect.list_sketch_recordings`, `read_sketch_recording` |
| `sketch.exportFile` | approve (writes, and may replace, a user's file) | `terax_draw.export_sketch_file` |
| `graphx.convert`, `graphx.applyText` | act | `terax_open_view.convert_to_graphx`, `apply_text_to_graphx` |
| `theme.list` / `theme.set` | read / act | `terax_inspect.list_themes`, `terax_manage_panels.set_theme` |
| `remote.status`, `remote.peers` | read | `terax_inspect.remote_status`, `list_remote_peers` |
| `remote.focusPeer` | act | `terax_manage_tabs.focus_remote_peer` |
| `chat.state` | read | `terax_inspect.chat_state` |
| `session.status` / `session.save` | read / act | `terax_inspect.session_status`, `terax_manage_tabs.save_session` |
| `app.quit` | approve (stops every agent and terminal in Terax) | `terax_manage_tabs.quit_app` |
| `chat.send` | approve, shell-capable (`terax_run` in Pi) | `terax_chat.send_chat_message` |
| `chat.new`, `chat.switch`, `chat.stop`, `chat.configure` | act | `terax_chat.new_chat`, `switch_chat`, `stop_chat`, `configure_chat` |
| `media.inspect` | read (video and audio extensions only, secret paths refused; frames written only to the private app cache) | `terax_inspect.inspect_media` |

`palette.run` is `act`, so it never runs an entry that does what an approval-gated command does: such entries name that command (`tab.close`, `space.create`) and the call is refused with the pointer. `paletteAccess.test.ts` checks that no runnable entry shares an id with an `approve` command. `chat.send` is listed with the shell-capable commands because the Terax AI agent it wakes has a shell of its own: a Pi posture without a shell cannot reach it.

## Deliberately excluded

| Capability | Why |
| --- | --- |
| Private terminals | Never listed, read, typed into, moved or captured; the user opened them to keep them from agents. Palette entries acting on a selection are refused while one is in front. |
| Answering the Terax AI agent's approvals, AI diff approve or reject | An agent approving tool calls or proposed edits would remove the user's own approval. The companion phone can answer approvals because a person holds it. |
| Remote access settings and pairing | Turning remote access on, showing the pairing code, granting Can type, revoking devices, pairing, renaming or removing remote desktops open the machine to other devices. `remote.status` reports a pairing as showing, never the code. |
| API keys, providers, custom endpoints and other settings values | They hold secrets or change what agents may do. `settings.open` opens the window for the user. |
| Shell history search (`history.open`) | Shell history is private and the pick is typed at a prompt; `terminal.send` asks first. |
| `terminal.clear`, `terminal.clearActive` | Need keyboard focus in the terminal; clearing scrollback cannot be undone and Ctrl+L is typing. |
| Clicking a link or path in a terminal, its right-click Open beside, Open in new tab, Open with system default, Reveal in Finder and Copy path | The user's gesture on text a program printed. Agents open the same files and pages with `tab.openFile` and `preview.open` (`open: beside` or `tab`); the system default app is never an agent action, and the Rust `system_open_path` that serves it is not on the bridge. |
| File explorer create, rename, delete; Source Control discard and hidden files | Agents edit files with their host's tools under the workspace authorization; discard cannot be undone; hiding rows is a personal view filter. |
| Updater, Full Disk Access, language server install | Install software or change OS grants; the user starts them. |
| Clearing a drawing's canvas, Excalidraw's file dialogs, its user library panel | Clearing destroys the drawing; file dialogs need the user; the library panel's own items are the user's collection. `tab.close` (asks first) removes a drawing; `sketch.edit` deletes chosen elements; `sketch.export` and `sketch.exportFile` replace the dialogs. |
| Drawings over the remote bridge | Phones and remote desktops list only terminal tabs; `classify_command` has no drawing route, so none was added. |
| Rebinding shortcuts, editing theme files | Personal preferences in Settings; `theme.set` switches themes. |
| Microphone capture for dictation | Recording the user's voice stays a user action; `dictation.transcribe` works on audio files. |
| Starting, pausing or stopping a drawing recording, and its Stop dialog | Recording turns on the user's microphone and captures what they say and draw; only the user starts it, from the drawing's Record button. The dialog's choices (send to the chat or the clipboard, keep or undo the changes, discard) are the user's too: an agent could otherwise put the drawing back or delete what was recorded. Agents read finished recordings with `sketch.recordings` and `sketch.recording`. There is no palette entry: the recorder lives in the drawing's own canvas, which may be out in its own window. |
| Companion phone routes | They serve a paired phone over the remote bridge, not an agent; the same capabilities exist above as registry commands. |
