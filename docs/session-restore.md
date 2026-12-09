# Session save and restore

What Terax saves so that a relaunch, a crash, a forced quit or an update brings back the same spaces, tabs, panes and agent sessions, how it checks every write, and how a launch recovers when a file is missing or damaged.

## What is saved

Two documents, both kept by the Rust session vault (`src-tauri/src/modules/session_vault/`):

| Document | Holds | Written by |
| --- | --- | --- |
| `spaces` | The space list, the active space, and every space's tabs: terminal pane trees with each pane's directory, editor, Markdown, preview, Mermaid, GraphX (with panel geometry), drawing, Reader and branch review tabs, colours, custom titles, notes, linked pairs and Reader docks. | `spaces/lib/store.ts`, fed by `useSpacePersistence` and the space actions |
| `agents` | The agent sessions to resume (Claude Code, Codex, Pi): agent, directory, transcript id, space, tab and pane position, tab title and colour. | `agents/lib/restoreStore.ts`, fed by `useAgentSessionCapture` |

There is no limit on how many spaces, tabs, panes or agent sessions are saved. The old 25-session cap on the agent snapshot is gone; pacing happens at restore time instead (see below).

What is not part of these documents, and where it lives: drawings (`terax-sketches`, written by the sketch module), Reader readings (`reader/`), Terax AI chat sessions (`terax-ai-sessions.json`), scheduled tasks, settings and the Agent Flow history (`terax-agent-flow.json`, a rolling history of the last 160 runs, not something a relaunch reopens). Terminal scrollback is not persisted: an agent's context comes back by resuming its own session, not by replaying output.

## On disk

Under the app data directory (`~/Library/Application Support/app.crynta.terax/` on macOS):

```
session/
  spaces.json                 primary
  agents.json                 primary
  generations/
    spaces-<savedAt>-<seq>-<tag>.json
    agents-<savedAt>-<seq>-<tag>.json
  legacy/                     copies of the stores older builds wrote, taken when imported
terax-spaces.json             mirror for older builds (see Updates)
```

Every file is an envelope:

```json
{ "format": "terax-session", "version": 1, "kind": "spaces", "seq": 42,
  "savedAt": 1765300000000, "reason": "change", "appVersion": "0.9.0-dev.38",
  "checksum": "<sha256 of the payload with keys sorted>", "payload": { ... } }
```

`seq` grows with every write of a document, across launches. `version` is the envelope format; a file with a higher one was written by a newer Terax and is kept, never read. The spaces payload carries its own `schema` (1); the store older builds wrote is schema 0 and is converted by `fromLegacySpacesStore`.

## A write

1. The payload is serialized and wrapped in the envelope with the next `seq`.
2. It is written to `.<kind>.json.tmp-<pid>-<seq>` beside the primary and synced (`fsync`).
3. The temp file is read back and compared byte for byte, then decoded and its checksum checked. On any difference the temp file is deleted and the write fails; the primary is untouched.
4. The temp file is renamed over the primary and the directory is synced, so the rename survives a power loss.
5. The primary is read back again and compared. A mismatch here is reported as a failed write; the generations still hold the last good state.
6. A generation is kept: at most once a minute while the state changes (`recent`), and always for a save made on the way out (`quit`) or before an update (`update`). Generations are full copies, not hard links, so damage to the primary's blocks cannot reach them.
7. Generations are pruned to: the newest five of any tag, the newest of each of the last seven days, the last three `launch` snapshots, the last two `update` snapshots, and the last five files moved aside as unreadable.

The webview sends each document whenever it changes. The spaces document is saved 1.5 s after the tabs stop changing, and never more than 5 s after the first unsaved change; the agents document after 1 s, within 4 s. Before this change the spaces save waited for 3 s of quiet and restarted that wait on every tab change, so a terminal whose title kept changing (any busy agent) could hold the save back for as long as the agent ran. A burst of changes costs at most two writes: one in flight and the newest waiting behind it.

Writes go through `session_vault_write`, which only the main window may call. Nothing is written before a load has succeeded, so a launch that could not read the saved state never replaces it with an empty one.

## Every way out

| How Terax ends | What saves |
| --- | --- |
| Cmd-Q, the Dock's Quit, logout, shutdown (macOS) | AppKit asks `applicationShouldTerminate:`, which Terax answers with "later", asks the main window to save every document, waits for its answer (2.5 s at most), then lets the quit go on. |
| Closing the main window | The close handler saves and verifies (2 s at most) before the window closes. |
| An exit through Tauri (`app.exit`, the last window closing) | `RunEvent::ExitRequested` is held with `prevent_exit` while the main window saves, then the exit goes on. |
| SIGTERM, SIGINT, SIGHUP | `exit_signals` turns the signal into an `app.exit`, which takes the path above; it forces the exit after 4 s, longer than the 2.5 s save. |
| `app.quit` | The same path as Cmd-Q on macOS, the Tauri exit elsewhere. |
| An update through the updater | Saves and verifies through `session_vault_save_all` before downloading and installing; if the save cannot be verified nothing is installed. After installing it saves again before relaunching; if that fails it does not relaunch and asks the user to quit. |
| `app.quit` with `relaunch`, or any relaunch | Saves first, then restarts. A restart cannot be held, so every caller saves before it. |
| A crash, SIGKILL, a forced quit, a power loss | Nothing runs, and nothing needs to: the files already hold the last state the window sent, at most a few seconds old. A write cut short leaves only a temp file, which the next launch deletes. |

A save on the way out is `flushAll` in the webview: each persistence hook registers a flusher that serializes what is on screen now, writes it and waits for the verified result. A save for a quit, an update or a window close always writes, even when nothing changed since the last save, so the `quit` or `update` generation it leaves is exactly the final state; a damaged primary then falls back to it rather than to an older generation. Rust records the outcome (`session.status` shows it as `lastFlush`). The webview going unresponsive only costs the wait: the exit goes on with what was last written. When the exit completes, Rust also brings the older builds' mirror up to date.

## A launch

For each document the vault reads, in order: the primary, then the generations from the newest `seq` down, then the store an older build wrote. It returns the newest valid one, and the webview checks that it can use it (a document with a newer schema, or a spaces list that is not a list, is refused); a refused document makes the webview ask for the next older one.

- A primary that is missing falls back to the newest generation.
- A primary that is empty, truncated, not JSON, from a newer Terax, or whose checksum does not match is moved to `generations/<kind>-<now>-0-unreadable.json` and the newest valid generation is used. It is moved, not deleted, so it is never overwritten.
- The primary that was found valid is copied as a `launch` generation before anything this launch writes replaces it, so the state as it was on disk survives even if every tab of it failed to come back.
- Temp files left by an interrupted write are deleted.

Anything that came back from somewhere other than the newest primary, or did not come back at all, is shown in a notice: where the state was restored from and when it was saved, each rejected file and why, each tab that could not be reopened (its space, position, kind and reason), saved tab lists whose space is gone, and agent sessions that failed or were moved. Warnings stay until dismissed; the full list is in `session.status`. Nothing listed is lost: it remains in the generations.

### Reconciling tabs and agent sessions

The agent snapshot records each session's space, tab position and pane position, counted the way the space serializer counts tabs. On restore:

1. A session whose space is not among the restored spaces (the spaces came back from an older backup, or the space was removed by another build) is reopened in the current space, in a new tab, and listed as moved.
2. A session is resumed in the pane at its saved position when that pane is a free terminal in the same directory.
3. Otherwise, in a free pane of the same tab in that directory, then of any tab of the space in that directory: positions shift when tabs are opened or closed after the snapshot.
4. Otherwise, in a new tab, listed as moved.

A pane is claimed by one session at most, so two sessions never resume into one shell.

### Pacing

Every tab is restored at once, cold: a terminal tab's shell starts when it is first shown. Agent sessions are reopened at most four at a time (`RESTORE_CONCURRENCY`); each opens its tab's shell, waits for a prompt (15 s at most), types the resume command, and frees its place for the next one. With more than four sessions a progress notice counts them; `session.status` shows how many are queued, in flight, reopened and failed. Sixty sessions therefore never spawn sixty shells and agents in the same instant, and none is dropped. A session that fails is offered again in the restore dialog.

While a restore runs, the agents document on disk still holds the snapshot being restored, so a quit or crash in the middle offers it again next time. When it ends, capture replaces that snapshot with what is live, resumed sessions included; nothing empty is written in between (an empty snapshot kept as the newest generation is what a damaged primary would fall back to). Only the `never` policy clears it. A resumed session is carried in the saved snapshot (by its pane) until its agent reports itself live, for up to two minutes, so a crash right after a resume does not lose it.

## Updates

Both the Tauri updater and a DMG installed over the old app keep the bundle identifier, so the data directory is the same. The new version reads the vault, and it reads the stores older builds wrote:

- `terax-spaces.json` (the store plugin's `spaces`, `activeId` and `state:<id>` keys) is imported when the vault has no valid spaces document, and a copy is kept in `session/legacy/`.
- `terax-agent-restore.json` (`{ "snapshot": ... }`) is imported the same way and moved into `session/legacy/` after the first vault write, so a later downgrade is not offered sessions that ended long ago.

Going back to an older build keeps working: the vault writes `terax-spaces.json` in the old shape whenever it keeps a generation and on exit, marked with the vault `seq` and a checksum. If an older build then changes that file, the next launch of this build sees the mark no longer matches and the file is newer than the vault, and reads it instead.

A sandbox (`docs/macos-permissions.md`, `scripts/sandbox.mjs`) is seeded from that mirror. Resetting a sandbox moves its own `session/` aside as `session-before-reset/` so the fresh copy is read.

## For agents and support

- `session.status` (read): each document's path and size, last verified write (`seq`, time, reason, bytes, generation kept) and any write error, its generations, where the last launch read it from and which files it rejected, the last save before a quit or an update, and what this launch restored (tabs and spaces, skipped tabs, agent sessions offered, reopened, queued, failed, moved, dismissed).
- `session.save` (act): saves every document now and returns each verified result.
- `app.quit` (approve): quits the way Cmd-Q does after saving, or relaunches the way an update does with `relaunch: true`. It stops every agent and terminal in Terax, so it asks first.

## Tests

- Rust (`session_vault/core.rs`, `disk.rs`): envelope round trip, checksum independent of key order, every kind of damaged file, generation naming and pruning, the legacy mirror mark; on disk: truncated and missing primaries, a corrupt generation, a newer-format file, a write interrupted between the temp file and the rename, a read-back mismatch before and after the rename, rotation, import of both legacy stores, a downgrade-and-back, a write before any load, a 400-tab document.
- TypeScript: the coalescing writer and its retry, the debounce ceiling, flush timeouts, the fallback loop, the restore notices, the qa-format fixtures in `src/modules/session/__fixtures__/` migrated, hydrated and saved back unchanged, an 80-tab, 200-pane document round trip, 120 agent sessions matched across 60 tabs, reconciliation of sessions whose space is gone, and the bounded pool.
