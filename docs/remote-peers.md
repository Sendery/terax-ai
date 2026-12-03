# Desktop peers: a remote Terax as a space

One Terax (the **client**) pairs with another (the **host**) through the same
remote bridge the phone uses. The host then appears in the client's Spaces
menu as a space. Switching to it shows the host's tabs, panes and terminals in
the client's own interface. Each terminal is a **replica**: the client runs
its own terminal engine session, with no process behind it, fed the same
bytes the host's terminal parses, so both terminals hold the same state and
the client gets its own scrollback, selection, copy, search, links and IME
from the ordinary pane code. What the client's engine encodes for keys,
pastes, focus and the mouse goes back to the host's PTY as bytes. Opening,
splitting and closing terminals and tabs run on the host.

## Pairing

1. On the host: Settings > Remote access > **Show a pairing code**, then
   **Copy as text** (`terax://pair?v=1&a=<address>&c=<code>&n=<name>`).
2. On the client: Spaces menu > **Remote** > **Connect a remote Terax…** (or
   the **+** beside **Remote**), paste the text in the form that opens there,
   give it a name. The client creates its tailcat client key
   (`tailcat genkey --client`), runs `tailcat forward` to the pairing address
   and posts `/api/pair` with `kind: "desktop"`, exactly as the Android app
   does.
3. The host lists the client under Paired devices as a desktop. **Can type**
   decides whether the client may type and open or close terminals.

The pairing text carries the tailcat address, which embeds a pre-shared key,
so it is pasted rather than typed: there is no rendezvous server to turn it
into a short code.

## Versions

The client sends `appVersion` when it pairs and `X-Terax-Client: desktop/<version>`
with every hello; the host lists it with that version under Paired devices
(`docs/remote-access.md#versions`). The client reads the host's `version` and
`protocol` from each hello into `PeerView` (`hostVersion`, `hostProtocol`, next
to its own `protocol`), and the remote space compares them
(`src/modules/remote-peer/lib/versionNotice.ts`):

- The host is newer, same protocol: "<host> runs a newer Pi-Terax (x). Update
  this one", with **Update Pi-Terax** (Settings > About on an official build
  for a stable version, otherwise the release page of that version).
- The host is older, same protocol: "<host> runs an older Pi-Terax (x); some
  features may be missing."
- The protocols differ: the space keeps the host's terminals off screen and
  stops polling its tabs, and says which side has to update, with the same
  **Update Pi-Terax** when it is this one.

The two notices for the same protocol can be dismissed until the host reports
another version.

## Pieces

| Side | Piece | Owner files |
| --- | --- | --- |
| Host | `remote.terminal.attach`, the output log and snapshots, `/api/terminal/<session>/stream` and `/input`, registry write commands for tabs and terminals | `src-tauri/src/modules/remote/server.rs`, `src-tauri/src/modules/pty/engine/stream.rs` and `vt_snapshot.rs` (the tap), `src-tauri/src/modules/pty/peer.rs`, `src/modules/remote/lib/` |
| Both | The record format of the stream | `src-tauri/src/modules/pty/wire.rs` |
| Client | Peer store, client key, one `tailcat forward` per peer, proxy commands, replica streams and input | `src-tauri/src/modules/remote/peers.rs`, `src-tauri/src/modules/pty/replica.rs` |
| Client | Remote spaces in the Spaces menu, the connect form, the remote workspace (tab strip, pane tree, terminals) | `src/modules/remote-peer/`, `src/modules/spaces/SpaceSwitcher.tsx`, `src/modules/terminal/gl/engineSession.ts` (`openReplica`) |

The contract is in `src/modules/remote/lib/protocol.ts` (section "Desktop
peers").

## Commands a desktop peer may send

Everything a phone may send, plus, with **Can type**: `terminal.open`,
`terminal.split`, `terminal.close`, `tab.close`, `tab.focus`, `tab.rename`,
`tab.setColor`, from the app's command registry, and `remote.terminal.attach`.
They act only on public tabs and panes, as the phone's commands do.

Replicating a terminal needs **Can type** too, for attach and for every
stream poll: the stream is the bytes the terminal parses, history included,
and nothing can redact them the way `terminal.read` redacts text. A read-only
device keeps the redacted reads the phone uses and cannot open a replica; a
device that loses **Can type** stops receiving the stream at its next poll.

The host does not look at the device's kind: any device with **Can type**,
a phone included, may send them, so the phone can catch up later without a
protocol change. `src/modules/remote/lib/peerCommands.ts` checks them before
the registry runs them: the pane or tab must exist and belong to a public
terminal tab, `tab.close` needs an explicit `tabId`, and `terminal.open` and
`terminal.split` refuse a `command` field, so none of them runs shell input.
The client types instead.

## Attaching and the terminal routes

0. If the host pane has not started (a restored tab not opened since on the
   host), the attach is refused with "has not started yet". The client then
   sends `remote.terminal.start {leafId}` once and attaches again after 0.4,
   0.8, 1.5 and then every 2.5 s, showing "Starting the terminal on the
   remote Terax…" (or, for a read-only device whose start is refused, that
   the terminal shows once it starts there) instead of an error
   (`lib/attachPane.ts`).
1. The client sends `remote.terminal.attach {leafId}`. The host answers
   `{leafId, tabId, session, cols, rows}` for a public pane whose engine
   session has started, and Rust records a grant for that device and session
   as the answer passes.
2. The client polls `GET /api/terminal/<session>/stream?after=<offset>&wait=<ms>`
   (`wait` at most 25000). The answer is zero or more records, each a `u8`
   type, a `u32` little-endian length and that many bytes:

   | Type | Record | Payload |
   | --- | --- | --- |
   | 1 | snapshot | a JSON line `{cols, rows, offset, alt}`, `\n`, then VT bytes that rebuild the terminal in an empty one of that size |
   | 2 | output | bytes the host's terminal parsed, in order |
   | 3 | resize | JSON `{cols, rows}`: the host's grid changed here |
   | 4 | exit | JSON `{code}`: the session ended (`code` null when unknown) |
   | 5 | deflate | raw deflate of a run of the records above, only for a client that sent `enc=deflate` |

   `X-Terax-Offset` is the offset to send as the next `after`. Offsets count
   bytes of the record stream and only grow, and 0 is never handed out. A
   poll whose `after` is omitted, 0, not a record boundary, or older than the
   host's log starts with a snapshot. `204` means nothing changed within
   `wait`; `403 not_attached` means attach again; `410` means the session
   ended. Unknown record types are skipped. A client that sends `enc=deflate`
   may get an answer of 1 KiB or more as one deflate record holding the
   others, when that is smaller; offsets always count the records inside, so
   a client that does not ask never sees one.
3. Input goes to `POST /api/terminal/<session>/input` as a JSON array of
   `{kind: "bytes", data: <base64>}` (at most 256 chunks, 48 KiB decoded, the
   usual 64 KiB body cap; **Can type**). The host writes the bytes to the PTY
   as `pty_write` does for a local pane: the client's replica already encoded
   them for the program's current modes (bracketed paste, keyboard protocol,
   focus and mouse reporting), which it shares with the host's terminal.

A grant is confirmed again with the webview, through the same attach, once it
is 10 seconds old, so a pane that turns private or closes stops serving
within seconds. Grants end when the device is removed or pairs again, when
remote access is turned off, and when the session ends.

## The terminal replica

The host's local renderer path is untouched: frames, credits and the
snapshotter work as they do without a peer. The replica adds a tap
(`src-tauri/src/modules/pty/engine/stream.rs`):

- **Tap.** The engine appends to a per-session log exactly the bytes its
  terminal parses: after the erase-wrap fix (`erase_wrap.rs`), which changes
  what the terminal sees, including the prompt erase it writes before a
  reflow (`prompt_redraw.rs`), and every grid change as a resize record in
  order with the output around it. Only while a peer follows: with nobody,
  each feed costs one atomic load. The log is a ring of encoded records of
  about 2 MiB; a peer that falls out of it gets a new snapshot. It stops and
  frees itself once nobody has polled for 60 seconds.
- **Snapshot.** Taken on the engine thread between two feeds, so it and its
  offset agree (`vt_snapshot.rs`). Built with the vendored Ghostty formatter
  (VT format) in two passes, because its single pass emits the modes before
  the content and the cursor before the scrolling region and tabstops, which
  move it: colour overrides a program set (OSC 4/10/11/12, never the host's
  theme, so the replica keeps the client's) and the title; the modes that
  differ from their defaults, then every row of the active screen with its
  history, soft wraps unwrapped so the replay wraps them again, with
  autowrap, insert and origin mode held at their defaults during the replay;
  line feeds at the bottom row for the trailing blank rows the formatter
  leaves out, so history and screen split where the host's do; then cursor
  style, hyperlink, protection, Kitty keyboard flags, charsets, scrolling
  region, tabstops, modifyOtherKeys and the working directory (the formatter
  emits state only with some content, so that pass rewrites the top left
  cell in place); and last the cursor position. A snapshot is cached and
  handed out again while less than 256 KiB of output follows it.
- **Alternate screen.** The formatter serializes the active screen only. A
  snapshot taken on the alternate screen carries `alt: true`; when the host
  returns to the primary screen the log starts over, so peers get a snapshot
  of the primary screen and its history.
- **Discontinuities.** A host clear (Cmd+K), which no byte describes, also
  starts the log over.
- **Query replies.** The engine answers device queries (DA, DSR, OSC colour
  queries) through its reply sink. The host's real terminal answers them
  for the program; the replica's replies go nowhere, since the same queries
  reach it in the log.
- **End.** When the session's input finishes, the log gets an exit record
  with the child's status, then polls answer `410`.

On the client (`src-tauri/src/modules/pty/replica.rs`) a replica is an
engine session with no process in `PtyState`, under its own id like any
engine session, so the webview drives it with the ordinary `gterm_*` and
`pty_*` commands. Its engine skips the erase-wrap fix (the host applied it),
answers no queries, never writes the clipboard and has no shell token. A
stream thread per replica (`peers.rs`) applies the records in order: a
snapshot resets the terminal (RIS, colour overrides reset), sets the host's
size and feeds the VT; output feeds; resize resizes, which reflows exactly as
the host's terminal did; exit finishes the replica, which stays readable
until its pane closes it. `pty_write` on a replica queues the bytes for an
input thread that posts them to `/input` in order, one request in flight, at
most 32 KiB per request and 1 MiB waiting. `gterm_resize` on a replica only
updates its cell metrics: its grid is always the host's, so a local pane
never resizes the host or the replica, and the pane letterboxes or clips the
grid. `gterm_clear` is refused on a replica, which would otherwise fall out
of step with the host.

The host's HTTP server serves each connection on its own thread, so a long
poll blocks only its connection. At most 32 polls wait at once; past that a
poll answers immediately, which keeps connections free for commands.

## What the stream costs

- **Deflate.** The client asks with `enc=deflate`; the host deflates each
  answer of 1 KiB or more (level 1, `flate2` with its pure Rust backend,
  already in the tree through `png` and the updater) and sends it as one
  deflate record when that is smaller. Terminal output is repetitive, so it
  shrinks by 85 to 96%.
- **Coalescing.** A poll that waited for output lingers 3 ms after the first
  new byte, 3 ms more after each later one, at most 16 ms or 64 KiB, so a
  repaint goes as one answer. A poll that finds output already waiting
  answers at once, so batches grow on their own while an answer is in flight.
  A keystroke's echo is delayed by at most 3 ms.
- **Input** is not delayed: bytes go as soon as the previous request is done.

Measured on the M2 (`engine/stream_measure.rs`, a host engine, its hub and a
replica in one process, release build; the tunnel not included): before is
no deflate and no coalescing.

| Workload | Before | After |
| --- | --- | --- |
| Snapshot of a 162x38 pane with 2963 rows of coloured history | 214.1 KiB | 11.4 KiB (5.3%); taken in 4.7 ms, deflated in 0.4 ms, replayed in 2.9 ms |
| `ls -laR /usr/share \| head -n 30000` (1497 KiB) | 94 answers, 1497 KiB, 423 ms | 41 answers, 203 KiB (13.5%), 240 ms, 6.9 ms deflating |
| 60 full-screen frames, 16 ms apart (323 KiB) | 62 answers, 323 KiB | 62 answers (one per frame), 14.0 KiB (4.3%) |
| The same 60 frames unpaced | 62 answers, 323 KiB, 214 ms | 12 answers, 12.7 KiB (3.9%), 221 ms |

Through the real tunnel, with the self-peer hook on the M2 (debug build), the
unpaced repaint went from 124 answers and 338 KiB to 33 answers and 18 KiB.

Debug builds take switches for testing this end to end with nobody at the
screen, next to `TERAX_REMOTE_TEST_PAIR`: `TERAX_REMOTE_TEST_SELF_PEER=1`
pairs the app with itself and opens the peer, `TERAX_REMOTE_TEST_SELECT_DELAY=<s>`
waits before opening it (time to fill a host pane), `TERAX_REMOTE_TEST_TYPE=<text>`
types a line into the shown remote pane through its replica,
`TERAX_REMOTE_TEST_STREAM_STATS=1` logs every stream answer on both sides,
and `TERAX_REMOTE_TEST_STREAM_BASELINE=1` turns off deflate and coalescing.

Two instances on one machine can drive each other the same way. Build a
second sandbox with `TERAX_SANDBOX_NAME=peer` (identifier
`app.crynta.terax.sandbox.peer`, its own data, cache, socket, Pi bridge and
keychain items; see `scripts/sandbox.mjs`), launch the default sandbox with
`TERAX_REMOTE_TEST_PAIR=1 TERAX_REMOTE_TEST_PAIR_FILE=<path>` so it leaves its
pairing text in that file, and the named one with
`TERAX_REMOTE_TEST_PEER_FILE=<path>`: it waits up to 10 minutes for the file,
removes it, pairs with the host as a desktop peer and opens it. The select
delay and the typed line above apply to it as well. The host needs remote
access turned on (`remote/remote.json` in its local data dir with
`"enabled": true`).

## Limits of the first version

- The client shows the host's grid at the host's size; it never resizes the
  host's panes. A larger client pane leaves room around the grid; a smaller
  one clips it at the pane's edge.
- Splits are drawn at equal sizes: `remote.tabs` does not carry the host's
  split ratios.
- What the formatter cannot serialize is missing from a snapshot until the
  program sets it again: the cursor saved with DECSC, a pending wrap at the
  last column, the cursor shape (DECSCUSR), Kitty images (images sent after
  the snapshot do arrive), rows whose only content is a background colour,
  the Kitty keyboard flags of the screen that is not active, and the cursor
  position while origin mode is on (the snapshot sets origin mode last,
  which homes the cursor; programs in origin mode position before they
  print).
- A snapshot taken on the alternate screen carries no primary screen; the
  client gets one when the host returns to it.
- OSC 52 clipboard writes of the host's program reach the host's clipboard,
  not the client's.
- File links resolve against the client, which does not know the host's
  working directory.
- Terax AI chat, Agent Flow, files, git and the Reader of a remote space stay
  on the host; the phone views of those are the reference for a later step.

## The client as built

Files: `src-tauri/src/modules/remote/peers.rs` (store, forwards, commands,
replica streams and input), `peer_http.rs` (the HTTP client), the forward
spawner and client key in `sidecar.rs`, `src-tauri/src/modules/pty/replica.rs`
(the replica engine session), and `src/modules/remote-peer/` (store, Spaces
menu group, connect dialog, tab strip, remote workspace, remote terminal
pane).

### Storage and tunnel

- `<app data>/remote/peers.json`, mode 0600 in a 0700 directory: per peer a
  local id, its name in the menu, the host's desktop name and device id, the
  permanent address, the bearer token, an optional `#rrggbb` colour, created
  and last seen times, and `revoked`. The webview only ever sees `PeerView`,
  never the address or the token, and neither is logged.
- `<app data>/remote/client.key`, created with `tailcat genkey --client`; its
  public half (`nodekey:…`) is kept in `peers.json` as `clientKey` and sent as
  `clientKey` in the pair body, with `kind: "desktop"` and this machine's host
  name as `name`.
- A peer connects when it is selected (or from its context menu), not at
  start-up: an unused peer costs no process. A connected peer runs one
  `tailcat forward --key=client.key <address> <port>:80` on a free loopback
  port, recorded in `<cache>/remote-peer-tailcat.pids` so a crashed run's
  forwards are reaped on the next connect (a quit or a SIGTERM stops them on
  the way out; see "No tailcat outlives Terax" in `remote-access.md`). A supervisor thread restarts a
  forward that died (2 s, 4 s … 60 s backoff), says hello (`GET /api/hello`)
  whenever the peer has been silent for 15 s, and restarts a forward after
  three silent requests once its 20 s grace has passed, as `ForwardPool.kt`
  does. The hello's `device.write` becomes the peer's `write`.
- `401` on any route marks the peer **revoked** (kept in the store, shown red,
  its forward stopped) until it is removed or paired again. Pairing the same
  host again (same `deviceId`) replaces the old entry.

### Tauri commands (main window only)

| Command | Purpose |
| --- | --- |
| `remote_peer_pair(text, name)` | Parse `terax://pair?…`, forward to the pairing address, `POST /api/pair`, store, connect |
| `remote_peer_list` / `remote_peer_update(id, name?, color?)` / `remote_peer_remove(id)` | The store; `color: ""` clears it |
| `remote_peer_connect(id)` / `remote_peer_disconnect(id)` | Start or stop the forward and every replica stream of the peer |
| `remote_peer_command(id, command, payload)` | `POST /api/command`; answers the host's `{ok, value}` / `{ok, error}` as is |
| `remote_peer_replica_open(id, session, cols, rows, colors, cursorBlink, scrollbackRows, onFrame, onExit, onFailure, onState, onStatus)` | Opens a replica of an attached session (the channels `gterm_open` takes) and answers its engine session id. A thread long-polls `/stream` (`wait=25000`) into it; `pty_write` on that id posts to `/input`; `pty_close` stops both. `onStatus` gets `{kind, code, message}`: `live`, `retrying`, `ended` (exit record or 410), `denied` (400/403/404), `revoked`, `offline`, and `input` for input the host refused |

Rejections are `{code, message}`; `read_only` is the host's 403 for a device
without **Can type**.

### The remote workspace

- The remote peers are listed under a **Remote** group of the Spaces menu,
  shaped like the local spaces: each folds open on the host's tabs (grouped
  under the host's space names when it has several; clicking a tab or a space
  name shows the peer on it, the cross closes the tab on the host), with the
  tab count, a status dot on its icon (connected, connecting, offline,
  revoked) and its colour. Hovering a row shows Rename, New tab, More (Color,
  Connect or Disconnect) and Remove, which asks for a second click; the context
  menu holds the same actions. The tabs of an unfolded peer are listed with
  `remote.tabs` every 3 s while the menu is open (`lib/peerTabs.ts`); the
  shown peer's come from its live view. The group is always there, ending in
  **Connect a remote Terax…**, which opens the pairing form in place.
- Selecting one sets `activePeerId` in `useRemotePeers`, which is never
  persisted: the local spaces, their tabs and their stored state are untouched
  and stay mounted (hidden) underneath, and a restart opens the local spaces.
  Choosing a local space, or jumping to a local tab, leaves the remote view.
- The header shows the host's tabs in place of the local tab bar
  (`Header`'s `tabStrip`), with a picker of the host's spaces when it has more
  than one. `remote.tabs` is polled every 1.5 s while the peer is connected and
  the window visible, and at once after an action.
- Only the shown tab follows its terminals. Each pane is an ordinary
  `NativeTerminalPane` in a `NativeTerminalSurface` of the remote workspace,
  whose leaf opens a replica (`openSession`: attach, then
  `EngineSession.openReplica`) instead of a shell. Remote panes take negative
  local leaf ids, stable per peer and host pane, since host leaf ids can
  equal local ones, and close their replica when they unmount.
- Keys, IME, paste, mouse, selection, copy, search, links and scrolling are
  the local pane's own: the replica encodes input for the modes it shares
  with the host's terminal, and scrolling, selection and search act on its
  own history.
- New tab, Close tab, Close pane, Split right/down, Rename and Color run
  `terminal.open`, `tab.close`, `terminal.close`, `terminal.split`,
  `tab.rename` and `tab.setColor` on the host. The app's tab and pane
  shortcuts (new tab, close, next/previous tab, tab by number, split, focus
  next/previous pane) act on the host while it is shown; other shortcuts that
  act on a local tab are inert there.
- Banners: connecting (with the last tunnel error), offline (Connect),
  revoked (Remove), read only (the hello said no **Can type**), and a refused
  write (dismissable).

### How the client follows the host's rules

- The first poll sends `after=0` and gets a snapshot; an unreadable answer
  sends the stream back to `after=0`.
- `terminal.open` answers `{tabId, leafId}` as the local registry does; the
  client selects the new tab once the next poll lists it.
- `403 not_attached` (or `404`) attaches again and opens a new replica, up to
  three times in a row (1, 2, 3 s apart) before the pane says it is
  unavailable; `410` or an exit record ends the pane.
- Input requests stay under 32 KiB of bytes each, in order, one in flight.

### Not done yet

- Windows: the commands answer `unsupported`, like the bridge itself.
