# Pi Terax MVP

Pi Terax lets a Pi coding-agent package control a running Terax window through a first-party command registry and extend the Terax source tree through a bundled development skill. It is not MCP and does not expose an MCP server.

## Development domains

Pick the right domain before acting. The orientation is discoverable at runtime (call `terax_status` and `terax_development_guide` with `orientation`), so it does not depend on the Pi session starting inside the Terax checkout.

| Goal | Skill | Extension / tools | Technology | Where the code lives |
|---|---|---|---|---|
| a) Control a running Terax | (none) | `terax_get_state`, `terax_call`, `terax_wait`, `app.commands` | tools only, no build | does not touch code |
| b) Develop a Terax feature | `terax-development` | `terax_development_guide`, `terax_visual_qa` | React 19 + TypeScript, Rust/Tauri | `src/`, `src-tauri/` |
| c) Extend the Pi bridge (new command/tool) | `terax-development` | same, plus editing the package | TypeScript + typebox + Node TCP, and the Terax registry + Rust allowlist | `packages/pi-terax/`, `src/modules/commands`, `src-tauri/src/modules/pi.rs` |

### Host awareness

Terax injects `TERAX_TERMINAL=1` and `TERM_PROGRAM=Terax` into every terminal it spawns. The extension detects this at activation:

- Inside a Terax terminal: the full tool set is registered.
- In the Terax AI chat panel (Pi selected as the chat model): Terax spawns Pi headless with `TERAX_FORCE=1`, `TERAX_SURFACE=chat` and `TERAX_PI_DISCOVERY` pointing at its own bridge, so the full tool set is registered and `terax_status` reports `surface: "chat"`. See [Pi in the chat panel](#pi-in-the-chat-panel).
- In any other terminal: only `terax_status` is registered (minimal footprint, no context loaded), and a one-time startup notice explains that Pi-Terax is unavailable and how to enable it (open Terax, run Pi from a Terax terminal). Set `TERAX_FORCE=1` to opt in against a reachable Terax from another shell.

### Bootstrap for development

The develop and extend-Pi domains work from any cwd. `app.buildInfo` reports the running binary's `repository`, `branch`, `commit`, and `channel`, so when no local checkout is present Pi can clone that exact source and create an isolated worktree, only when the task requires source changes. The bridge itself never clones; Pi performs it with its own bash under workspace authorization.

## Command Registry

The frontend registry lives in `src/modules/commands`. It is separate from the command palette UI and accepts typed command requests:

- `app.snapshot`
- `app.commands`
- `app.buildInfo`
- `app.capture`
- `sidebar.show`
- `sidebar.hide`
- `tab.openFile`
- `preview.open`
- `mermaid.open`
- `mermaid.update`
- `tab.focus`
- `tab.close`
- `tab.rename`
- `tab.resetTitle`
- `tab.setColor`
- `tab.move`
- `tab.setPinned`
- `git.diff.open`
- `git.history.open`
- `git.compare.open`
- `git.commitFile.open`
- `search.content`
- `settings.open`
- `agent-monitor.show`
- `agent-monitor.hide`
- `agent-monitor.toggle`
- `notes.show`
- `notes.hide`
- `notes.toggle`
- `notes.detach`
- `notes.attach`
- `notes.add`
- `notes.remove`
- `notes.update`
- `notes.list`
- `tasks.show`
- `tasks.hide`
- `tasks.toggle`
- `history.show`
- `history.hide`
- `history.toggle`
- `tasks.openEditor`
- `tasks.list`
- `tasks.add`
- `tasks.update`
- `tasks.clone`
- `tasks.reseed`
- `tasks.remove`
- `tasks.run`
- `tasks.setEnabled`
- `tasks.pauseAll`
- `tasks.resumeAll`
- `tasks.wake`
- `tts.status`
- `tts.start`
- `tts.stop`
- `tts.install`
- `tts.download`
- `tts.voices`
- `tts.speak`
- `tts.stopSpeaking`
- `terminal.list`, `terminal.read`, `terminal.open`, `terminal.split`, `terminal.focus`, `terminal.close`, `terminal.send`
- `space.list`, `space.focus`, `tab.moveToSpace`
- `watch.list`, `watch.read`, `watch.add`, `watch.update`, `watch.remove`, `watch.setEnabled`, `watch.run`

Call `app.commands` for the authoritative catalog with every payload argument,
its type, and the closed value set of each enum. That catalog is generated from
the same schema table the registry validates against, so it cannot drift from
what is enforced; this list is a convenience and `app.commands` wins.

The registry validates command IDs and payloads before dispatch, normalizes failures into `{ ok: false, error }`, and delegates behavior to existing App, tabs, sidebar, git diff, settings, notes, scheduled-task, speech, capture, agent-monitor and session-history APIs. It does not expose AI diff approval internals.

`app.snapshot` is intentionally redacted. It omits terminal text entirely (terminal output is an explicit request through `terminal.read`, never part of a snapshot), hides private terminal cwd and title details, excludes AI diff approval IDs and proposed or original content, and reports scheduled tasks without their prompts. Mermaid tabs report only title and source character count, never diagram source. The `tts` section reports which speech engines are installed and running, which models are downloaded, and whether the window is speaking, never the text being read, a sidecar token, or a voice sample path. `tasks.list` returns a prompt only because asking for it is an explicit request.

### Terminal, space and watch commands

These let an agent operate the workspace, not only arrange it. See `docs/agent-control.md` for the workflow, the approval policy and examples.

- `terminal.list` returns every pane that is not private (`leafId`, tab, space, title, directory, focus, running coding agent) and a count of private terminals. `terminal.read` returns the tail of a pane's scrollback, redacted.
- `terminal.open`, `terminal.split`, `terminal.focus` and `terminal.close` arrange panes. `terminal.send` types one line into a pane and presses Enter unless `submit` is false.
- `space.list`, `space.focus` and `tab.moveToSpace` cover spaces.
- `watch.*` manage watches: a shell command polled on an interval that reports only when its output changes.

Every one of them refuses a private terminal. The commands that execute shell input (`terminal.send`, `terminal.open` and `terminal.split` when they carry a `command`, `watch.add`, `watch.update`, `watch.setEnabled`, `watch.run`) are offered to Pi through `terax_run`, not `terax_call`, so a chat posture without a shell withholds them by leaving that tool out.

### mermaid.open

Open Mermaid source in Terax's split editor and live diagram preview. Markdown fences are removed automatically. Source is limited to 48 KiB UTF-8; the authenticated bridge accepts frames up to 384 KiB so JSON escaping cannot make an otherwise valid maximum-size source exceed the transport cap.

```json
{ "id": "mermaid.open", "payload": { "source": "flowchart LR\nA-->B", "title": "Build flow" } }
```

Sources up to 24 KiB use CodeMirror with a debounced live preview. Larger valid sources remain editable and persist normally through a lightweight text editor, but live preview pauses to keep the UI responsive. The preview uses Mermaid strict security, locks flowchart configuration against source directives, disables HTML flowchart labels, discards stale async results, and displays SVG as an inert image rather than injecting it as HTML. `title` is optional and limited to 80 characters.

### mermaid.update

Replace the source of a Mermaid tab previously opened by Pi or identified through
the redacted snapshot. The command updates only a tab whose kind is `mermaid`,
clears stale private visual-layout metadata, and never returns the source.

```json
{ "id": "mermaid.update", "payload": { "tabId": 13, "source": "flowchart LR\nA-->C", "title": "Build flow v2" } }
```

`source` follows the same fence normalization and 48 KiB UTF-8 limit as
`mermaid.open`. `title` is optional; omitting it preserves the current title. The
command does not focus the tab automatically; call `tab.focus` when the updated
diagram should become active. Visual undo/redo is transient UI state and is not
persisted, returned through Pi, or included in snapshots.

### tts.speak

Read text aloud through the local speech engine. Nothing leaves the machine: a
private Python sidecar synthesizes the audio and the webview plays it.

```json
{ "id": "tts.speak", "payload": { "text": "The build passed.", "language": "es-ES" } }
```

`text` is capped at 8192 characters after trimming and split into
sentence-sized chunks. `voiceId` (from `tts.voices`) pins one profile and wins
over `language`; `language` (`es-ES` or `en-US`) picks that language's default
profile; omitting both uses the preferred language. A request that resolves to
no profile fails with `command_failed` before any audio starts.

The reply is `{ voiceId, chunks, truncated, started: true }` and arrives as soon
as the queue is running, not when the audio ends: starting an engine and loading
a model take longer than the bridge's 15 second UI window. Poll `tts.status` and
read `speech` (`{ speaking, voiceId, progress, error }`) to follow or diagnose
playback, and call `tts.stopSpeaking` to silence it.

`tts.status` reports the runtime, every engine (installed, running, device,
size), every model (downloaded, size), background jobs and disk usage, with the
per-launch sidecar token removed. `tts.install` and `tts.download` return a
`jobId` whose progress appears in `tts.status.jobs`; both download hundreds of
megabytes, so they belong behind an explicit user decision. `tts.start` returns
`{ starting: true }` for the same timeout reason, and `tts.stop` shuts a sidecar
down and frees its memory.

Private terminal text is never offered for speech, and the snapshot's `tts`
section carries engine and model state only. Full user guide:
[`docs/tts.md`](tts.md).

## Workspace controls

These commands are available through Pi's `terax_call`. MCP clients use the
corresponding action with flat arguments.

| Registry command | MCP tool | Action | Arguments |
| --- | --- | --- | --- |
| `tab.link` | `terax_manage_tabs` | `link_tabs` | `tabId`, `partnerTabId` |
| `tab.unlink` | `terax_manage_tabs` | `unlink_tabs` | `tabId` |
| `tab.resizeLinked` | `terax_manage_tabs` | `resize_linked_tabs` | `tabId`, `percent` |
| `agent-flow.show` | `terax_manage_panels` | `show_agent_flow` | optional `placement` |
| `agent-flow.filter` | `terax_manage_panels` | `filter_agent_flow` | `scope`, optional `tabId` and `leafId` |
| `agent-flow.replay` | `terax_manage_panels` | `replay_agent_flow` | `op`, `at` for seek |
| `chat.attachFile` | `terax_manage_panels` | `attach_chat_file` | `path` |
| `chat.responses` | `terax_inspect` | `list_chat_responses` | none |
| `chat.readResponse` | `terax_speak` | `read_chat_response` | optional `messageId` and `voiceId` |
| `space.create` | `terax_manage_tabs` | `create_space` | `name`, optional `root` |
| `space.rename` | `terax_manage_tabs` | `rename_space` | `spaceId`, `name` |
| `space.remove` | `terax_manage_tabs` | `remove_space` | `spaceId` |
| `git.status` | `terax_inspect` | `git_status` | `repoRoot`, optional `offset` |
| `git.stage` | `terax_source_control` | `stage_git_file` | `repoRoot`, relative `path` |
| `git.unstage` | `terax_source_control` | `unstage_git_file` | `repoRoot`, relative `path` |
| `git.commit` | `terax_source_control` | `commit_git_changes` | `repoRoot`, `message` |
| `git.push` | `terax_source_control` | `push_git_commits` | `repoRoot` |

`app.snapshot` reports linked tab pairs with left and right IDs and the left
pane width (20 to 80 percent). `tab.openFile`, `preview.open`, `mermaid.open`,
`graphx.open`, `graphx.convert` and `sketch.open` take `open` (`beside`, `tab`
or `ask`) and `callerPtyId`. Without `open`, videos, audio, diagrams and
drawings follow the user's setting (beside by default) and anything else opens
a tab. `beside` links the view to the tab of the terminal the call comes from,
else the tab on screen, taking the place of a side view it already has but
never of a terminal; GraphX docks beside the terminal instead. The extension
and the MCP server fill `callerPtyId` from `TERAX_PTY_ID`, so a view Pi opens
goes beside Pi's own tab. The result's `display` says where the view went and,
in `note`, why it could not go beside. Agent Flow opens in a `tab` by default; pass
`window` to detach it. Scope is `active` or `all`, and omitting the IDs clears
the source filter. Replay supports `play`, `pause`, `live` and `seek`; timestamps
are Unix milliseconds. Private terminals stay outside linked tabs, Agent Flow
filtering and agent-initiated space removal.

Attachments go into the active draft for review. Chat reading uses the latest
completed assistant response when no ID is supplied. Git status supplies
`nextOffset` for more changed paths. Space creation and removal and all Git
mutations require approval under the agent's tool policy. Confirm before
sending committed changes to the upstream remote.

## Knowing the whole app

`app.guide` (MCP `terax_inspect guide`) returns a manual by topic, generated from the registry, the MCP grouping, the palette access table and the shortcut registry, so it never names a command that is gone: `overview` (features, every tab kind, areas), `commands` (every command by MCP tool with its policy and arguments), `palette`, `shortcuts`, `recipes` (common tasks step by step) and `limits` (policy, privacy and what stays out of agent reach). Each topic is bounded to 24 KiB (`guide.test.ts`). The curated parts name commands by typed id, and the tab kind table is keyed by the `Tab` union, so a new tab kind does not compile until it is described.

## Command palette and shortcuts

`palette.list` lists every command palette entry and every keyboard shortcut action no entry covers, live: id, title, group, key binding (the user's own binding first), whether it can run now and why not, what it acts on, and how an agent reaches it. `palette.run` runs one by id, the palette's own action when the entry is in the palette, the shortcut's handler otherwise: text size (`view.zoomIn`, `view.zoomOut`, `view.zoomReset`), `view.zenMode`, `tab.next`, `space.next`, `tab.newSketch`, `spaces.switch.<id>` and the rest.

`palette.run` is an `act` command, so it is not a way around approval. `src/modules/commands/lib/paletteAccess.ts` classifies each entry: `run`, a pointer to the registry command to call instead (`tab.close` and `spaces.new` ask first; `search.content` and `theme.pick` need arguments), or excluded with the reason (`history.open`, `terminal.clear`, `terminal.clearActive`). Entries acting on a selection are refused while a private terminal is in front, and tab and pane actions while a remote Terax is on screen. `paletteAccess.test.ts` fails when a palette entry is in no table; the shortcut table is a `Record<ShortcutId, ...>`, so a new shortcut does not compile until it is classified.

## Drawings, GraphX conversion, themes, remote access and the chat

| Registry command | MCP tool | Action | Arguments |
| --- | --- | --- | --- |
| `sketch.list` | `terax_inspect` | `list_sketches` | none |
| `sketch.read` | `terax_inspect` | `read_sketch` | `sketchId`, optional `format` (`mermaid`, `graphx`) |
| `sketch.open` | `terax_open_view` | `open_sketch` | optional `title`, optional `source` (Mermaid or GraphX) |
| `sketch.import` | `terax_open_view` | `import_into_sketch` | `sketchId`, `source` |
| `sketch.convert` | `terax_open_view` | `convert_sketch` | `sketchId`, `to` (`mermaid`, `graphx`) |
| `sketch.detach` | `terax_open_view` | `detach_sketch` | `sketchId`, optional `dock` |
| `sketch.inspect` | `terax_inspect` | `inspect_sketch` | `sketchId`, optional `offset`, `limit` (1 to 500), `elementIds`, `skipParts` |
| `sketch.export` | `terax_inspect` | `export_sketch` | `sketchId`, `fileType` (`png`, `svg`, `excalidraw`, `mermaid`, `graphx`), optional `scale`, `maxSize`, `background`, `dark`, `padding`, `elementIds`, `frameId`, `inline` |
| `sketch.exportFile` | `terax_draw` | `export_sketch_file` | as `sketch.export` without `inline`, plus `path` |
| `sketch.edit` | `terax_open_view` | `edit_sketch` | `sketchId`, `ops` (JSON list of operations) |
| `sketch.copies` | `terax_inspect` | `list_sketch_copies` | `sketchId` |
| `sketch.restore` | `terax_draw` | `restore_sketch` | `sketchId`, optional `copyId` (newest by default) |
| `sketch.library` | `terax_inspect` | `sketch_library` | optional `category` (`kind`, `shape`, `edge`) |
| `sketch.recordings` | `terax_inspect` | `list_sketch_recordings` | optional `limit` (1 to 100) |
| `sketch.recording` | `terax_inspect` | `read_sketch_recording` | `recordingId` |
| `graphx.convert` | `terax_open_view` | `convert_to_graphx` | `format` (`mermaid`, `plantuml`), `text`, optional `title`, `graphId` |
| `graphx.patch` | `terax_open_view` | `patch_graphx` | `graphId`, `documentId`, `expectedRevision`, `patch` (JSON text) |
| `graphx.applyText` | `terax_open_view` | `apply_text_to_graphx` | `graphId`, `documentId`, `expectedRevision`, `format`, `text` |
| `theme.list` | `terax_inspect` | `list_themes` | none |
| `theme.set` | `terax_manage_panels` | `set_theme` | `themeId` and/or `appearance` (`system`, `light`, `dark`) |
| `remote.status` | `terax_inspect` | `remote_status` | none |
| `remote.peers` | `terax_inspect` | `list_remote_peers` | none |
| `remote.focusPeer` | `terax_manage_tabs` | `focus_remote_peer` | optional `peerId` (omit to return) |
| `chat.state` | `terax_inspect` | `chat_state` | none |
| `chat.send` | `terax_chat` | `send_chat_message` | `text`, optional `sessionId` |
| `chat.new`, `chat.stop` | `terax_chat` | `new_chat`, `stop_chat` | none |
| `chat.switch` | `terax_chat` | `switch_chat` | `sessionId` |
| `chat.configure` | `terax_chat` | `configure_chat` | `agentId` and/or `modelId` |
| `media.inspect` | `terax_inspect` | `inspect_media` | `path` (absolute video or audio file), optional `frames` (1 to 16, default 6), `inline` |
| `session.status` | `terax_inspect` | `session_status` | none |
| `session.save` | `terax_manage_tabs` | `save_session` | none |
| `app.quit` | `terax_manage_tabs` | `quit_app` | optional `relaunch` |

Use `graphx.patch` to change just a few nodes. For example, send `{"nodes":[{"id":"USER","lane":"buyers","color":"#08c"}],"lanes":[{"id":"buyers","label":"Buyers"}]}` as the patch string. Include only new lanes. Set a color or lane to null to clear it. A patch stores JSON and clears the previous source text.

GraphX replies to `graphx.patch`, `graphx.update`, `graphx.applyText` and `graphx.read` include `renderedRevision`. It identifies the saved revision acknowledged by the mounted desktop frame. It can lag the stored `revision` or be null while loading, hidden, Raw or previewing a draft. Read again before capturing a specific revision.

A drawing on screen is edited live through its canvas, as one undo step; one that is not is read and written through its store file; one out in its own window is asked there, through an event the window answers, so it is never saved over. `sketch.read` returns boxes, free text, frames and the arrows bound to them, with the kinds, shapes and data of GraphX components; freehand strokes and images are only counted. `sketch.export` renders the whole scene from its data (scroll, zoom and mounting do not matter) into a private cache folder and returns the path, bytes and pixels; `inline` adds the PNG as an MCP image when it is 1 MiB or less. `sketch.exportFile` asks first, refuses protected paths and writes only into an authorized workspace with the extension of its type. `sketch.edit` applies its operations together or not at all (see `docs/drawings.md#agents`); `sketch.library` lists the GraphX components it places. `sketch.recordings` and `sketch.recording` read what the user recorded with a drawing's Record button (paths of the GIF, frames and audio, the timed transcript and action log); both are `read`, and nothing starts a recording, because it turns on the microphone. Policy: inspect, export and library are `read` (export writes only to Terax's private cache, as `app.capture` does), edit is `act` like the other document updates, exportFile is `approve` because it writes, and may replace, a user's file. Off screen, an edit that deletes elements or rewrites most of a drawing first keeps a copy and notifies the user with Restore (`docs/drawings.md#kept-copies`); `sketch.copies` (read) lists the copies and `sketch.restore` (act) puts one back. `edit_sketch` sits in `terax_open_view`, a tool with no approval-gated action, so clients that allow only such tools (Antigravity in accept-edits) can still edit drawings; `restore_sketch` sits with `export_sketch_file` in `terax_draw`. GraphX conversion runs the engine's own converter in a hidden sandboxed frame, cleans and bounds the result like the editor does, and stores the Mermaid or PlantUML text as the tab's `origin`, which `graphx.read` now returns. `remote.status` says whether a pairing code is showing, never the code; changing remote access, pairing and permissions stays in Settings > Remote. `chat.state` carries no message contents (as `chat.responses`); `chat.send` asks first and is shell-capable in Pi (`terax_run`) because the Terax AI agent has a shell of its own. Answering the chat's approvals is not offered. The full audit is `docs/agent-capability-audit.md`.

## Git views

### git.history.open

Open the commit graph for a repository. An already open graph for the same
repository is focused instead of duplicated.

```json
{ "id": "git.history.open", "payload": { "repoRoot": "/repo", "branch": "main" } }
```

`branch` only titles the tab. The result reports `{ tabId }`.

### git.compare.open

Open the Source Control comparison for an authorized repository or worktree.
The tab shows every changed file in the range and lets the user switch from the
full diff to any commit on the head side. Each commit uses its first parent.
Uncommitted edits remain available in the Source Control sidebar for that worktree.

```json
{ "id": "git.compare.open", "payload": { "repoRoot": "/worktrees/topic", "base": "main" } }
```

`head` defaults to the selected worktree's `HEAD`. Omit `base` to use the
repository's default review branch. Branch, tag and commit names are accepted.
The default `merge-base` mode shows changes from the common ancestor.
Set `compareMode` to `direct` to compare the two endpoints exactly.

```json
{ "id": "git.compare.open", "payload": { "repoRoot": "/worktrees/topic", "base": "4d7e3d4", "head": "e0cc06d", "compareMode": "direct" } }
```

The MCP equivalent is `terax_open_view` with action `open_git_comparison` and
the same arguments as flat fields. The command uses local refs and opens the
view without running a checkout or fetch.

### git.commitFile.open

Open a file's diff as it was at one commit.

```json
{ "id": "git.commitFile.open", "payload": { "repoRoot": "/repo", "sha": "0a1b2c3", "path": "src/main.ts" } }
```

`sha` must be 7 to 40 hexadecimal characters: it reaches git as an argument, so
revision expressions such as `HEAD~1` are rejected rather than resolved. Pass
`originalPath` when the commit renamed the file and `subject` to show the commit
message in the tab. A tab already open for the same repository, commit and path
is focused instead of duplicated.

### search.content

Search file contents under a root with a regular expression, honoring
`.gitignore`.

```json
{ "id": "search.content", "payload": { "query": "TODO\\(", "root": "/repo", "maxResults": 20 } }
```

Returns `{ hits, truncated, filesScanned }` where each hit is
`{ path, rel, line, text }`. This command reads; it opens no tab. Follow it with
`tab.openFile` to open a hit. The root and every hit pass the same read
deny-list the in-app AI tools use, so a match can never reveal a path the agent
is not allowed to read. `maxResults` is 1 to 500 and defaults to 50.

### tab.move and tab.setPinned

```json
{ "id": "tab.move", "payload": { "tabId": 4, "index": 0 } }
{ "id": "tab.setPinned", "payload": { "tabId": 4, "pinned": true } }
```

`index` is counted inside the tab's own space and is clamped to that strip.
`tab.setPinned` applies to editor tabs: a space has exactly one preview slot,
the tab the next opened file replaces, so unpinning a tab pins whichever tab
held the slot.

### app.capture

Rasterize a Terax surface inside the webview and persist it as a PNG in a private app-cache directory. No OS screen-capture API or permission is involved, and the capture cannot include content outside the Terax window. Targets are a closed set: `window`, `header`, `sidebar`, `tabstrip`, `statusbar`, `active-pane`, `pane` (requires `tabId`, works for hidden but mounted tabs), `overlay`, and `agent-monitor` (only when its panel is visible). `window`, `tabstrip`, and `agent-monitor` are refused if any private terminal is open; other targets are refused when a private terminal is in their scope.

```json
{ "id": "app.capture", "payload": { "target": "pane", "tabId": 3 } }
```

Returns `{ target, path, width, height, bytes, format: "png" }`.

### app.buildInfo

Read the running app's source provenance so a client can develop against the exact source:

```json
{ "id": "app.buildInfo" }
```

Returns `{ repository, branch, commit, channel }`. It exposes only public About-page provenance, no secrets.

### app.commands

Read the supported arguments for every command. This is the discovery action: call it before `terax_call` to learn each command's payload shape without guessing.

```json
{ "id": "app.commands" }
```

Returns `{ version: 1, commands: [{ id, description, params }] }`. Each `param` reports `name`, `type` (`string` | `integer` | `boolean` | `enum`), `required`, `description`, and, for enums, the closed `values` set (for example the `tab.setColor` color palette) plus `nullable` when `null` is also accepted. The catalog is derived from the same schema table the registry validates against, so documented arguments never drift from enforced ones.

### tab.setColor

Assign or clear a palette color accent on any tab.

```json
{ "id": "tab.setColor", "payload": { "tabId": 1, "color": "teal" } }
```

- `tabId` (number, required): the ID of the tab to update, as reported by `app.snapshot`.
- `color` (string | null, required): one of the nine palette names, or `null` to clear the color.

Palette: `red`, `orange`, `amber`, `green`, `teal`, `blue`, `indigo`, `purple`, `pink`.

Any value outside this exact set -- including unknown color names, arbitrary hex strings, or non-string types -- is rejected with `invalid_payload`. Pass `null` to remove an assigned color. The color is reflected immediately in `app.snapshot` for every non-private tab kind; private terminals appear as `kind: "private-terminal"` in the snapshot and never expose a color field.

## External Bridge

Rust owns the external listener in `src-tauri/src/modules/pi.rs`.

- Bind address: `127.0.0.1` only
- Transport: raw TCP with newline-delimited JSON
- Protocol version: `1`
- Port: ephemeral per app launch
- Auth: per-launch random token
- Discovery file: user cache directory, `terax-ai/pi-bridge.json`
- Frame cap: 384 KiB
- Request timeout: 5 seconds for frame IO, 15 seconds for UI response

Rust validates protocol version, token, frame size, and command allowlist, then emits a Tauri event to the React bridge. React executes the frontend registry command and replies through the `external_command_respond` Tauri command.

The discovery file is written atomically. Terax removes stale discovery data on startup when practical and removes its own file on normal state drop.

## Pi Package

The package is in `packages/pi-terax` and is named `@crynta/pi-terax`. It declares the Pi host packages as peer dependencies and bundles one extension entry plus the development, visual-QA and local-speech skills. Inside Terax the extension registers seven tools:

- `terax_status`: reports whether Pi-Terax is available, on which surface (`terminal`, `chat` or `external`), and how to enable it when not. It is the only tool registered outside Terax.
- `terax_get_state`: returns the redacted Terax snapshot.
- `terax_call`: calls only allowlisted Terax registry commands.
- `terax_speak`: reads a short text aloud through `tts.speak`.
- `terax_wait`: waits for a short interval before the next state check.
- `terax_development_guide`: returns project contribution points for a feature, native window, setting, shortcut, or app command.
- `terax_visual_qa`: returns screenshot evidence, records short MP4s, or compares the UI against a project baseline.

The client uses Node built-ins only for its TCP transport and adds no direct HTTP or MCP transport dependency.

Install after publishing or from a local checkout:

```bash
pi install npm:@crynta/pi-terax
```

For local development, build the package first:

```bash
pnpm --filter @crynta/pi-terax build
```

Then point Pi at the package using Pi's local package workflow or by copying the built package into a Pi package source.

## Pi in the chat panel

Pi is also a model in the Terax AI chat (`cli-pi` provider, model `cli-pi-agent`), next to the other local CLI agents. Picking the Pi provider in the model menu lists the models Pi has credentials for (`pi --list-models`) plus "Pi default", which reads `defaultProvider`/`defaultModel` from Pi's own `settings.json` (Rust `agent_cli_pi_defaults` returns only those three fields). The choice is stored as the `piModel` preference and passed as `--model`.

Each turn runs `pi --mode json --print --session-id <id>` through `agent_cli_spawn` with `bridge: true`, which adds `TERAX_FORCE=1`, `TERAX_SURFACE=chat` and this instance's `TERAX_PI_DISCOVERY` to the child environment, so Pi loads its installed extensions and Pi-Terax controls the window that spawned it. The frontend owns the protocol (`src/modules/ai/cli/pi.ts`, `parsers/pi.ts`):

- The prompt goes over **stdin**, never argv: as an argument, a message starting with `@` is read by Pi as a file to include, and argv is visible to other processes.
- **Sessions persist.** Each assistant message Pi served carries `metadata.pi = { sessionId, cwd, userTurns }`, attached when Pi's session header arrives. The next turn resumes that session and sends only the new message when the previous message is Pi's answer to exactly the previous user turn from the same cwd (Pi groups sessions by project). An edited, regenerated or model-switched history, or a cwd change, starts a new session (`terax-<chat session>-<nonce>`) seeded with the readable transcript instead.
- **Permissions are tool lists.** Pi has no headless approval, so the CLI permission preference maps to `--tools read,grep,find,ls,terax_status,terax_get_state,terax_wait,terax_development_guide` (Plan only: an allowlist, because other extensions such as MCP adapters can write), `--exclude-tools bash,powershell` (Auto-edit) or nothing (Full access). Plan mode forces the read-only list. In Auto-edit Pi can still reach `terax_call`, which includes `tasks.*`; scheduled tasks run agents with their own permissions.
- `--append-system-prompt` tells Pi it runs in the chat panel, how to use the Terax tools, and carries the active agent persona, custom instructions and plan mode.
- The parser streams `text_delta`/`thinking_delta`, renders `tool_execution_*` as provider-executed tool cards (text output capped at 32 KiB), holds a failed provider turn until Pi stops retrying, and reports startup failures (unknown model, missing credentials) from stderr when Pi exits non-zero.

The built-in Terax agent gets the same registry without Pi: `terax_app_state` and `terax_app_command` (`src/modules/ai/tools/app.ts`) call the window's live registry in process (`callAppCommand`, published by `useExternalCommandBridge`). Navigation and reads run directly; `tasks.*` mutations, `tts.install`/`tts.download`, `notes.remove`, `tab.close`, `space.create`, `space.remove` and Source Control mutations go through the approval card.

## MCP server

The same capabilities reach every MCP-speaking agent (Claude Code, Codex, Cursor, OpenCode, Antigravity) through `terax --mcp`: the Terax binary itself, branching before any Tauri state exists, speaks MCP over stdio (protocol 2025-11-25 back to 2024-11-05, newline-delimited JSON-RPC, tools only) and relays each call over the authenticated Pi bridge to the running instance. It honours `TERAX_PI_DISCOVERY` like the extension, starts in tens of milliseconds and holds no state between calls.

**Tools are grouped, not one per command.** Following the FastMCP guidance (outcomes over operations, flat arguments with closed enums, every description written as agent context, a curated handful of tools, honest annotations, errors returned as results that say how to recover), the registry commands become twelve tools that take an `action` plus flat arguments:

| Tool | Actions | Annotations |
|---|---|---|
| `terax_inspect` | guide, list_palette, status, snapshot, list_commands, build_info, list_terminals, read_terminal, list_spaces, list_watches, read_watch, list_notes, list_tasks, speech_status, list_voices, dictation_status, list_reader_documents, reader_state, search_content, git_status, list_chat_responses, chat_state, read_graphx, list_sketches, read_sketch, inspect_sketch, export_sketch, sketch_library, list_sketch_copies, list_themes, remote_status, list_remote_peers, capture, wait | read-only |
| `terax_open_view` | open_file, open_preview, open_graphx, update_graphx, place_graphx, convert_to_graphx, apply_text_to_graphx, open_sketch, import_into_sketch, convert_sketch, detach_sketch, edit_sketch, open_mermaid, update_mermaid, open_git_diff, open_git_history, open_git_comparison, open_commit_file | |
| `terax_draw` | restore_sketch, export_sketch_file | destructive |
| `terax_manage_tabs` | focus_tab, close_tab, rename_tab, reset_tab_title, set_tab_color, move_tab, pin_tab, move_tab_to_space, focus_space, focus_remote_peer, link_tabs, unlink_tabs, resize_linked_tabs, create_space, rename_space, remove_space | destructive |
| `terax_source_control` | stage_git_file, unstage_git_file, commit_git_changes, push_git_commits | destructive, open world |
| `terax_terminals` | open_terminal, split_terminal, focus_terminal, close_terminal, send_to_terminal | destructive, open world |
| `terax_watch` | add_watch, update_watch, remove_watch, set_watch_enabled, run_watch | destructive, open world |
| `terax_manage_panels` | show/hide/toggle of sidebar, notes, tasks, history and agent monitor, detach/attach notes, open_settings, open_task_editor, show_agent_flow, filter_agent_flow, replay_agent_flow, attach_chat_file, set_chat_layout, run_palette_command, set_theme | |
| `terax_chat` | send_chat_message, new_chat, switch_chat, stop_chat, configure_chat | destructive, open world |
| `terax_manage_notes` | add_note, update_note, remove_note | destructive |
| `terax_schedule_tasks` | add_task, update_task, clone_task, reseed_task, remove_task, run_task, set_task_enabled, pause_all, resume_all, wake | destructive, open world |
| `terax_speak` | speak, stop_speaking, start_engine, stop_engine, install_engine, download_model, dictation and Reader actions, read_chat_response | open world |

The server instructions tell a client to read `terax_inspect guide` first: the manual of the whole app (see [Knowing the whole app](#knowing-the-whole-app)). The listing costs about 6k tokens. An argument an action does not take, an unknown action or a closed Terax comes back as a tool error naming the fix; bridge validation errors point at `list_commands`.

**One source of truth, kept aligned with Pi-Terax.** `src/modules/commands/lib/mcpSurface.ts` places each registry command in a group and generates `src-tauri/src/modules/mcp/surface.json` (`pnpm gen:mcp-surface`), which the Rust server embeds and dispatches from without knowing any command by name. Tests fail when:

- a registry command is not served by exactly one MCP action (so a command added for Pi reaches MCP clients too);
- the checked-in manifest differs from the generated one;
- a Pi-Terax tool has no `EXTENSION_TOOL_ALIGNMENT` entry naming the MCP action that covers it, or the reason it stays Pi-only (`terax_development_guide`, `terax_visual_qa`);
- an MCP-only local action (`status`, `wait`) lacks a Pi tool;
- a surface command is rejected by the Rust bridge allowlist;
- a command has no policy (`read`, `act`, `approve`), a `read` command sits outside the read-only tool or anything else sits inside it, or a shell-capable command is not mirrored in the extension's `terax_run` list (`parityRule.test.ts`);
- the Pi-Terax Agente's instructions do not name a command area.

This is the capability parity rule stated in `TERAX.md`: registry, MCP, extension and agent change together.

**Registration.** The Pi-Terax button next to the chat's agent picker shows whether `terax --mcp` is registered with each installed CLI: green when every one points at this binary, amber when some do, red when none do, grey when no supported CLI is installed (hover lists each CLI). Clicking registers it where it is missing or points at another binary: Claude Code with `claude mcp add-json terax … -s user`, Codex with `codex mcp add terax -- <exe> --mcp`, Antigravity with `agy mcp add terax -- <exe> --mcp` (status read from `~/.gemini/config/mcp_config.json`; a disabled entry is re-enabled), Cursor in `~/.cursor/mcp.json` and OpenCode in `~/.config/opencode/opencode.json(c)`. The JSON files are rewritten atomically and never when they do not parse, so a JSONC file with comments is reported instead of reshaped (and its keys come back sorted when it is rewritten). The command registered is the running binary, so a sandbox build registers itself and talks to its own instance.

## Companion extension channel

The extension is **not** published to the public npm or Pi registries. It ships as a private channel **inside the Terax release stream**: every published `Sendery/terax-ai` release (stable via `release:publish`, and development pre-releases via `release:dev` plus `scripts/publish-extension.mjs`) also carries the extension as a platform-independent GitHub release asset named `pi-terax-extension_<version>.tgz`. Its `<version>` is the single release version (see `docs/local-releases.md` → Versioning), tracked in lockstep with the app by `scripts/set-version.mjs`.

Generation is handled by `scripts/publish-extension.mjs`, which builds `packages/pi-terax`, hardens the manifest for Pi's standalone install path, `npm pack`s it, and uploads it with `--clobber`. Because Pi installs git/tarball extensions with `npm install --omit=dev`, the hardened manifest renames the package to `pi-terax-extension`, promotes every runtime dependency (for example `typebox`) from a peer to a real `dependency`, keeps only the Pi host package (`@earendil-works/pi-coding-agent`) as a peer, and drops dev-only scripts and dependencies.

Pi has no source type for GitHub release assets, so the extension is **Terax-driven**: the in-app updater surfaces the companion extension aligned with the selected channel (stable or dev). The update dialog shows, independently of the Terax installer:

- a **Download extension** button that saves `pi-terax-extension_<version>.tgz` and reveals it in the file manager; and
- a copy-pasteable install block that varies by OS.

Install commands, macOS and Linux:

```bash
dest="$HOME/.pi/extensions/pi-terax-extension"
curl -fsSL "<asset-url>" -o /tmp/pi-terax-extension.tgz
rm -rf "$dest" && mkdir -p "$dest"
tar -xzf /tmp/pi-terax-extension.tgz -C "$dest" --strip-components=1
(cd "$dest" && npm install --omit=dev)
pi install "$dest"
```

Install commands, Windows (PowerShell):

```powershell
$dest = "$HOME\.pi\extensions\pi-terax-extension"
$tgz = "$env:TEMP\pi-terax-extension.tgz"
Invoke-WebRequest -Uri "<asset-url>" -OutFile $tgz
Remove-Item -Recurse -Force $dest -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $dest | Out-Null
tar -xzf $tgz -C $dest --strip-components=1
Push-Location $dest; npm install --omit=dev; Pop-Location
pi install $dest
```

The updater helpers (`selectExtensionAsset`, `extensionInstallSnippet`) are pure and tested in `src/modules/updater/lib/releases.test.ts`.

## Extending Terax with Pi

The bundled `terax-development` skill is the supported source-extension workflow. When Pi is asked to add a feature, window, setting, shortcut, or command, it:

1. Reads `AGENTS.md` and `TERAX.md`.
2. Calls `terax_development_guide` for current contribution points.
3. Verifies the prerequisite base commit and creates an isolated branch and worktree.
4. Starts an ignored implementation journal from the bundled template.
5. Inspects the existing implementation and completes the cross-layer change matrix.
6. Adds failing tests before production code and builds one vertical slice at a time.
7. Exercises the real authenticated path and native visual behavior when applicable.
8. Runs the frontend, Pi package, Rust, diff, and changed-file quality gates.
9. Triages each gotcha candidate into the durable catalog, `TERAX.md`, a justified deferral, or discard.

This deliberately extends Terax at source level. The app does not dynamically load arbitrary JavaScript or Rust plugins from Pi. New functionality is reviewed, tested, and compiled with Terax before it ships.

The bundled `terax-visual-qa` skill defines how Pi validates those changes with semantic state plus native visual evidence. See `pi-visual-qa.md` for the tool contract, Windows/WSL backend, privacy rules, and baseline policy.

## Security

The bridge is local only. It requires both the ephemeral port and the per-launch token from the discovery file. Any client without the token receives an authorization failure. The Pi extension also enforces the same command allowlist before sending a request.

Snapshots are a privacy boundary. They are for UI coordination, not content extraction. Terminal buffers, terminal text, private terminal metadata, and AI diff approval internals are not included.

Terminal output is available only through `terminal.read`, on purpose and per pane: it is redacted with the same patterns as the built-in agent's terminal context, bounded, and re-checked for privacy after the buffer is read. Private terminals are outside every command: `terminal.list` counts them without ids, titles or directories, and reading, typing into, focusing, splitting, closing or moving one is refused. Shell input sent through the registry is one line and passes the same deny-list as the built-in shell tools.

## Non-goal

MCP is explicitly out of scope for this MVP. Do not add direct MCP dependencies, MCP server code, or MCP protocol paths to this integration. Transitive packages supplied by the Pi host or existing workspace tooling are not part of the Terax bridge.
