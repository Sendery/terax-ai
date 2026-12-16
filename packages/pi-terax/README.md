# @crynta/pi-terax

First-party Pi Agent package for controlling a running Terax window and extending the Terax source tree through a project-aware development skill.

## Install locally

From the Terax repository:

```bash
pnpm --filter @crynta/pi-terax build
pi install ./packages/pi-terax
```

Restart Pi after installation.

## Host awareness

The extension detects whether Pi runs inside a Terax terminal via the `TERAX_TERMINAL=1` / `TERM_PROGRAM=Terax` environment Terax injects. Inside Terax it registers the full tool set; in any other terminal it registers only `terax_status` (minimal footprint) and posts a one-time startup notice with enable instructions. Set `TERAX_FORCE=1` to operate against a reachable Terax from a non-Terax shell. When Pi is the model of the Terax AI chat, Terax spawns it headless with `TERAX_FORCE=1` and `TERAX_SURFACE=chat`, so the full tool set is available there too and `terax_status` reports `surface: "chat"`.

## MCP counterpart

Terax serves the same capabilities to MCP clients (Claude Code, Codex, Cursor, OpenCode) with `terax --mcp`, grouped by workflow. A test keeps both surfaces aligned: every Pi-Terax tool must be mapped to an MCP action or marked Pi-only in `src/modules/commands/lib/mcpSurface.ts`, and every registry command reachable through `terax_call` is also reachable over MCP. See `docs/pi-terax.md#mcp-server`.

## Tools

- `terax_status`: reports whether this session is inside a Terax terminal, which capabilities are available, and how to enable them when not.
- `terax_get_state`: returns a structural, redacted snapshot of tabs and sidebar state.
- `terax_call`: invokes an allowlisted Terax command with a validated payload: tabs, spaces, panels, notes, scheduled tasks, diagrams, speech, and listing or reading terminal panes that are not private.
- `terax_run`: invokes the commands that execute shell input (`terminal.send`, `terminal.open` and `terminal.split` with a command, the `watch.*` commands that start polling, and `chat.send`, which wakes the Terax AI agent and its shell). It is a separate tool so a host can withhold shell access by leaving it out.
- `terax_speak`: reads a short text aloud through Terax's local speech engine (`tts.speak`).
- `terax_wait`: waits briefly before the next state check.
- `terax_development_guide`: returns exact contribution points, invariants, tests, and verification commands for features, windows, settings, shortcuts, and commands.
- `terax_visual_qa`: captures screenshots, records short per-window videos, and compares Terax against approved project baselines.

## Development skill

The package bundles `terax-development`, `terax-visual-qa` and `terax-tts`. Pi can load them automatically or invoke them explicitly:

```text
/skill:terax-development
/skill:terax-visual-qa
```

The development skill directs Pi to inspect `AGENTS.md` and `TERAX.md`, call `terax_development_guide`, create an isolated branch and worktree, implement vertical slices through strict test-first changes, exercise the real authenticated path, and run the project quality gates. It includes a cross-layer checklist for models, UI, persistence, commands, snapshots, Rust, the Pi package, accessibility, and visual QA.

Each run uses an ignored journal copied from `skills/terax-development/templates/implementation-journal.md`. Unexpected constraints are captured there as candidates, then reproduced, deduplicated, and either promoted to the bundled `references/gotchas.md`, moved to `TERAX.md` as architecture invariants, deferred with evidence requirements, or discarded. This keeps implementation knowledge durable without turning one-off failures into folklore.

The visual skill adds a state/action/screenshot-or-video/verdict loop for future features. Pi uses its built-in read, edit, write, and bash tools to change Terax source. Terax does not load arbitrary extension code at runtime.

`terax_call` supports:

- `app.snapshot`
- `app.commands` -- authoritative catalog of every command and payload argument
- `app.buildInfo`
- `app.capture` -- native in-app PNG capture of a Terax surface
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
- `tab.setColor` -- assign or clear a tab accent color
- `tab.move`
- `tab.setPinned`
- `git.diff.open`
- `git.history.open`
- `git.compare.open`
- `git.commitFile.open`
- `search.content`
- `settings.open`
- `agent-monitor.show`, `agent-monitor.hide`, `agent-monitor.toggle` -- the agent monitor panel
- `history.show`, `history.hide`, `history.toggle` -- the session history graph
- `notes.show`, `notes.hide`, `notes.toggle` -- the notes panel
- `notes.detach`, `notes.attach` -- float the notes panel or dock it back
- `notes.add`, `notes.remove`, `notes.update`, `notes.list` -- note cards on the active tab
- `tasks.show`, `tasks.hide`, `tasks.toggle` -- the scheduled tasks panel
- `tasks.openEditor` -- open the task editor for the user to review or complete
- `tasks.list`, `tasks.add`, `tasks.update`, `tasks.remove` -- manage scheduled tasks
- `tasks.clone`, `tasks.reseed` -- duplicate a task, or give it a fresh session
- `tasks.run`, `tasks.setEnabled` -- run one now, or enable and disable it
- `tasks.pauseAll`, `tasks.resumeAll` -- the global scheduler pause
- `tasks.wake` -- re-evaluate the schedule and dispatch anything due
- `tts.status`, `tts.voices` -- speech engines, models and voice profiles
- `tts.start`, `tts.stop`, `tts.install`, `tts.download` -- manage the local speech engines
- `tts.speak`, `tts.stopSpeaking` -- read text aloud, or stop

### mermaid.open

Open Mermaid source in an editable split view:

```json
{ "command": "mermaid.open", "payload": { "source": "flowchart LR\nA-->B", "title": "Build flow" } }
```

Source is limited to 48 KiB UTF-8 and is intentionally omitted from `app.snapshot`. Live preview is available through 24 KiB; larger sources remain editable and persistent while preview pauses to keep Terax responsive. The authenticated protocol allows 384 KiB frames to accommodate worst-case JSON escaping of a valid source.

### mermaid.update

Replace the source of an existing Mermaid tab using the `tabId` returned by
`mermaid.open` or reported by `app.snapshot`:

```json
{ "command": "mermaid.update", "payload": { "tabId": 13, "source": "flowchart LR\nA-->C", "title": "Build flow v2" } }
```

The source uses the same normalization and 48 KiB limit as `mermaid.open`.
Updates are rejected for missing or non-Mermaid tabs, stale visual layout is
cleared, the source is never returned, and the tab is not focused implicitly.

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
pane width (20 to 80 percent). Agent Flow opens in a `tab` by default; pass
`window` to detach it. Scope is `active` or `all`, and omitting the IDs clears
the source filter. Replay supports `play`, `pause`, `live` and `seek`; timestamps
are Unix milliseconds. Private terminals stay outside linked tabs, Agent Flow
filtering and agent-initiated space removal.

Attachments go into the active draft for review. Chat reading uses the latest
completed assistant response when no ID is supplied. Git status supplies
`nextOffset` for more changed paths. Space creation and removal and all Git
mutations require approval under the agent's tool policy. Confirm before
sending committed changes to the upstream remote.

## Knowing and driving the whole app

- `app.guide` returns the manual of the whole app by topic (`overview`, `commands`, `palette`, `shortcuts`, `recipes`, `limits`), generated from the registry; read `overview` first.
- `palette.list` lists every command palette entry and keyboard shortcut action with its binding, whether it can run now, and how to reach it. `palette.run` runs one by id (`view.zoomIn`, `view.zenMode`, `tab.next`, `tab.newSketch`...). Entries that ask first or need arguments name the command to call instead.
- Drawings: `sketch.list`, `sketch.read` (Mermaid or GraphX), `sketch.open` (optionally from Mermaid or GraphX), `sketch.import`, `sketch.convert`, `sketch.detach`, `sketch.inspect` (every element, paged), `sketch.export` (the whole scene to png, svg, excalidraw, mermaid or graphx in the app cache), `sketch.exportFile` (to a workspace path; asks first), `sketch.edit` (a JSON list of operations, one undo step), `sketch.library` (the GraphX components it places), `sketch.copies` and `sketch.restore` (copies kept before off-screen edits that deleted elements), and `sketch.recordings` / `sketch.recording` (explanations the user recorded over a drawing: GIF, frames, audio, timed transcript and action log).
- GraphX edits: `graphx.patch` takes `graphId`, `documentId`, `expectedRevision` and `patch` as JSON text, for example `{"nodes":[{"id":"A","color":"#08c","lane":"sales"}]}`. Add new lanes with a `lanes` list of ids and labels in the same patch. Patching switches to JSON and clears the previous text origin.
- GraphX from text: `graphx.convert` (Mermaid or PlantUML into a new GraphX tab that keeps the text) and `graphx.applyText` (revision-checked replace). `graphx.update`, `graphx.applyText` and `graphx.read` report the stored `revision` and the visible `renderedRevision` (null without an acknowledged document frame). Read again until they match before capturing.
- Themes: `theme.list`, `theme.set`. Remote access: `remote.status`, `remote.peers`, `remote.focusPeer`.
- Media files: `tab.openFile` plays video, audio, images and PDF in a viewer tab; `media.inspect` returns a video's metadata, evenly spaced frames and a contact sheet (needs ffmpeg).
- Where views open: `tab.openFile`, `preview.open`, `mermaid.open`, `graphx.open`, `graphx.convert` and `sketch.open` take `open` (`beside`, `tab` or `ask`). Videos, audio, diagrams and drawings open beside the terminal Pi runs in by default (a user setting); the extension adds `callerPtyId` from `TERAX_PTY_ID` so Terax knows which terminal that is.
- Session: `session.status` (how tabs and agent sessions are saved and what this launch restored), `session.save` (save and verify now), `app.quit` (quit as Cmd-Q does after saving, or relaunch with `relaunch: true`; asks first).
- Terax AI chat: `chat.state`, `chat.new`, `chat.switch`, `chat.stop`, `chat.configure` through `terax_call`; `chat.send` through `terax_run`.

See `docs/pi-terax.md` and `docs/agent-capability-audit.md` for arguments and what stays out of reach.

## Git views

### git.history.open

Open the commit graph for a repository. An already open graph for the same
repository is focused instead of duplicated.

```json
{ "command": "git.history.open", "payload": { "repoRoot": "/repo", "branch": "main" } }
```

`branch` only titles the tab. The result reports `{ tabId }`.

### git.compare.open

Open the Source Control comparison for an authorized repository or worktree.
The tab shows every changed file in the range and lets the user switch from the
full diff to any commit on the head side. Each commit uses its first parent.
Uncommitted edits remain available in the Source Control sidebar for that worktree.

```json
{ "command": "git.compare.open", "payload": { "repoRoot": "/worktrees/topic", "base": "main" } }
```

`head` defaults to the selected worktree's `HEAD`. Omit `base` to use the
repository's default review branch. Branch, tag and commit names are accepted.
The default `merge-base` mode shows changes from the common ancestor.
Set `compareMode` to `direct` to compare the two endpoints exactly.

```json
{ "command": "git.compare.open", "payload": { "repoRoot": "/worktrees/topic", "base": "4d7e3d4", "head": "e0cc06d", "compareMode": "direct" } }
```

The MCP equivalent is `terax_open_view` with action `open_git_comparison` and
the same arguments as flat fields. The command uses local refs and opens the
view without running a checkout or fetch.

### git.commitFile.open

Open a file's diff as it was at one commit.

```json
{ "command": "git.commitFile.open", "payload": { "repoRoot": "/repo", "sha": "0a1b2c3", "path": "src/main.ts" } }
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
{ "command": "search.content", "payload": { "query": "TODO\\(", "root": "/repo", "maxResults": 20 } }
```

Returns `{ hits, truncated, filesScanned }` where each hit is
`{ path, rel, line, text }`. This command reads; it opens no tab. Follow it with
`tab.openFile` to open a hit. The root and every hit pass the same read
deny-list the in-app AI tools use, so a match can never reveal a path the agent
is not allowed to read. `maxResults` is 1 to 500 and defaults to 50.

### tab.move and tab.setPinned

```json
{ "command": "tab.move", "payload": { "tabId": 4, "index": 0 } }
{ "command": "tab.setPinned", "payload": { "tabId": 4, "pinned": true } }
```

`index` is counted inside the tab's own space and is clamped to that strip.
`tab.setPinned` applies to editor tabs: a space has exactly one preview slot,
the tab the next opened file replaces, so unpinning a tab pins whichever tab
held the slot.

### app.capture

Capture any Terax surface natively: the webview rasterizes the requested surface to a PNG persisted in a private app-cache directory. No OS screen-capture API or permission is involved on any platform, and content outside the Terax window cannot appear in the image.

```json
{ "command": "app.capture", "payload": { "target": "pane", "tabId": 3 } }
```

Targets (closed set): `window`, `header`, `sidebar`, `tabstrip`, `statusbar`, `active-pane`, `pane` (requires `tabId`), `overlay` (topmost open menu, dialog, or popover), `agent-monitor` (the visible monitor panel only). Returns `{ target, path, width, height, bytes, format: "png" }`.

Rules and limits:

- Private terminals block capture with scope-correct errors: any private tab blocks `window`, `tabstrip`, and `agent-monitor`; the targeted private tab blocks `pane`; and an active private tab blocks the remaining targets. Rejected captures never mutate state.
- Hidden mounted DOM panes (editor, markdown, diff) capture fully. A hidden idle terminal has released its renderer slot and captures chrome only; call `tab.focus` first, capture, then focus back.
- Password inputs are masked. Arbitrary selectors are rejected.
- Prefer `terax_visual_qa` with `target`/`tabId` for QA evidence: it adds trusted-project gating, guard monitoring, and evidence management on top of this command.

### tab.setColor

Assign a palette color to a tab or clear an existing one:

```json
{ "command": "tab.setColor", "payload": { "tabId": 1, "color": "teal" } }
```

Palette (exact names): `red`, `orange`, `amber`, `green`, `teal`, `blue`, `indigo`, `purple`, `pink`.

Pass `null` for `color` to remove the accent. Any value outside the palette -- unknown names, hex strings, numbers -- is rejected with `invalid_payload`. The assigned color appears in `app.snapshot` for every non-private tab kind; private terminals are reported as `kind: "private-terminal"` and never expose a color.

## Security

The extension discovers Terax through a user-cache file created at app startup, including a Windows `LOCALAPPDATA` fallback when Pi runs in WSL. The bridge binds only to `127.0.0.1`, uses a per-launch random token, validates protocol version and command IDs, and caps request frames. Private terminal details and terminal text are excluded from snapshots. Visual QA is restricted to trusted projects, binds every frame to the authenticated PID and exact Terax window identity, and refuses or aborts capture if a private terminal appears. Main-surface evidence is produced by in-app rasterization (`app.capture`), which is OS-agnostic, needs no OS permissions, and structurally cannot include non-Terax content; the settings window uses the system backend. Capture limits are 7,680 x 4,320, 16,777,216 pixels, 30 seconds, 30 FPS, 900 frames, and 512 MiB of temporary frames.

This package does not implement an MCP server, client, transport, or protocol path. Any MCP SDK present transitively through the Pi host or existing workspace tooling is not used by this extension.

See `../../docs/pi-terax.md` for protocol details and `../../docs/pi-visual-qa.md` for the evaluation workflow.
