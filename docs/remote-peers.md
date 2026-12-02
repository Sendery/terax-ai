# Desktop peers: a remote Terax as a space

One Terax (the **client**) pairs with another (the **host**) through the same
remote bridge the phone uses. The host then appears in the client's Spaces
menu as a space. Switching to it shows the host's tabs, panes and terminals in
the client's own interface: the terminals are drawn from the host's engine
frames, and typing, pasting and scrolling are sent to the host as the same
input events a local pane sends to its engine. Opening, splitting and closing
terminals and tabs run on the host.

## Pairing

1. On the host: Settings > Remote access > **Show a pairing code**, then
   **Copy as text** (`terax://pair?v=1&a=<address>&c=<code>&n=<name>`).
2. On the client: Spaces menu > **Connect a remote Terax…**, paste the text,
   give it a name. The client creates its tailcat client key
   (`tailcat genkey --client`), runs `tailcat forward` to the pairing address
   and posts `/api/pair` with `kind: "desktop"`, exactly as the Android app
   does.
3. The host lists the client under Paired devices as a desktop. **Can type**
   decides whether the client may type and open or close terminals.

The pairing text carries the tailcat address, which embeds a pre-shared key,
so it is pasted rather than typed: there is no rendezvous server to turn it
into a short code.

## Pieces

| Side | Piece | Owner files |
| --- | --- | --- |
| Host | `remote.terminal.attach`, frame mirror, `/api/terminal/<session>/frames` and `/input`, registry write commands for tabs and terminals | `src-tauri/src/modules/remote/server.rs`, `src-tauri/src/modules/pty/` (mirror tap), `src/modules/remote/lib/` |
| Client | Peer store, client key, one `tailcat forward` per peer, proxy commands, frame subscription | `src-tauri/src/modules/remote/peers.rs` (new) |
| Client | Remote spaces in the Spaces menu, the connect dialog, the mirrored workspace (tab strip, pane tree, terminals) | `src/modules/remote-peer/` (new), `src/modules/spaces/SpaceSwitcher.tsx` |

The contract is in `src/modules/remote/lib/protocol.ts` (section "Desktop
peers").

## Commands a desktop peer may send

Everything a phone may send, plus, with **Can type**: `terminal.open`,
`terminal.split`, `terminal.close`, `tab.close`, `tab.focus`, `tab.rename`,
`tab.setColor`, from the app's command registry, and `remote.terminal.attach`
(which needs no **Can type**: it only lets the device read frames).
They act only on public tabs and panes, as the phone's commands do.

The host does not look at the device's kind: any device with **Can type**,
a phone included, may send them, so the phone can catch up later without a
protocol change. `src/modules/remote/lib/peerCommands.ts` checks them before
the registry runs them: the pane or tab must exist and belong to a public
terminal tab, `tab.close` needs an explicit `tabId`, and `terminal.open` and
`terminal.split` refuse a `command` field, so none of them runs shell input.
The client types instead.

## Attaching and the frame routes

1. The client sends `remote.terminal.attach {leafId}`. The host answers
   `{leafId, tabId, session, cols, rows}` for a public pane whose engine
   session has started, and Rust records a grant for that device and session
   as the answer passes.
2. The client polls `GET /api/terminal/<session>/frames?after=<seq>&wait=<ms>`.
   The first poll omits `after` (or sends 0) and receives a full frame. Each
   answer carries `X-Terax-Seq`, the seq of its last frame; the next poll
   sends it as `after`. A poll whose `after` is not what the host last handed
   this device (a lost answer) starts again from a full frame. `204` means
   nothing changed within `wait`; `403 not_attached` means attach again;
   `410` means the session ended.
3. Input goes to `POST /api/terminal/<session>/input` as a JSON array of
   `RemoteTerminalInput`. Keys, pastes (bracketed when the program asked for
   it) and focus go through the engine's own encoder for the pane's current
   modes and are written to the PTY, as `gterm_encode_input` and `pty_write`
   do for a local pane; `scroll` moves the engine viewport like `gterm_scroll`.
   Mouse events are refused.

A grant is confirmed again with the webview, through the same attach, once it
is 10 seconds old, so a pane that turns private or closes stops serving
within seconds. Grants end when the device is removed or pairs again, when
remote access is turned off, and when the session ends.

There is one frame subscriber per device and session: two client panes
showing the same host pane should share one poll.

## The frame mirror

The local renderer receives frames through a credit channel: one frame in
flight, and the engine encodes the rows that changed since the last frame it
sent. The mirror (`src-tauri/src/modules/pty/engine/mirror.rs`) never touches
that channel:

- **Tap.** After a frame has been handed to the local channel, the engine
  copies it to the mirror, only while some device is subscribed. Each
  subscriber has a baseline: the engine seq of the newest frame it holds. A
  delta is queued for a subscriber only if its baseline is the frame before;
  a full frame replaces the queue. So a subscriber that keeps up receives
  exactly the bytes the local pane drew, in order.
- **Full frames for the mirror alone.** A subscriber without a baseline
  (new, after a lost answer, or one whose queue passed 64 frames or 512 KiB)
  asks the engine for a full frame. The engine builds it from the same render
  state without clearing row or frame dirtiness, the last header, link
  records or the images it has sent (`Snapshotter::build_mirror`), so the
  local pane's next delta is byte-identical to the one it would have had. It
  carries the engine seq of the last local frame, and the next local delta
  applies on top.
- **A held credit.** While the local pane holds its credit (its window
  hidden, say) and a subscriber waits, the engine builds a mirror full frame
  after 50 ms of unsent changes, at most one every 33 ms. Nothing else is
  ever built for the mirror.
- **Seq.** Frames reach the client with the mirror's own seq written into
  the header: strictly increasing per session, so a mirror full frame never
  repeats the seq of the frame before it. The bytes are otherwise the
  engine's own format, which `src/modules/terminal/gl/frameCodec.ts` decodes.
- **Bounds.** At most 8 subscribers per session (the oldest is dropped), a
  queue of 64 frames or 512 KiB each, and a subscriber that has not polled
  for 60 seconds is dropped. With no subscriber the engine copies nothing.

The host's HTTP server serves each connection on its own thread, so a long
poll blocks only its connection. At most 32 polls wait at once; past that a
poll answers immediately, which keeps connections free for commands.

## Limits of the first version

- The client draws the host's grid at the host's size; it never resizes the
  host's panes. A smaller client pane scrolls or scales the grid.
- Mouse reporting, selection on the host and links are not forwarded yet;
  selection and copy work locally on the mirrored frame.
- Mirror full frames show the host's selection but not its search
  highlights; the host's own frames, which carry them, are full frames
  anyway while a search is open.
- Terax AI chat, Agent Flow, files, git and the Reader of a remote space stay
  on the host; the phone views of those are the reference for a later step.

## The client as built

Files: `src-tauri/src/modules/remote/peers.rs` (store, forwards, commands,
frame streams), `peer_http.rs` (the HTTP client), the forward spawner and
client key in `sidecar.rs`, and `src/modules/remote-peer/` (store, Spaces menu
group, connect dialog, tab strip, mirrored workspace, remote terminal pane).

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
  forwards are reaped on the next connect. A supervisor thread restarts a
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
| `remote_peer_connect(id)` / `remote_peer_disconnect(id)` | Start or stop the forward and every frame stream of the peer |
| `remote_peer_command(id, command, payload)` | `POST /api/command`; answers the host's `{ok, value}` / `{ok, error}` as is |
| `remote_peer_input(id, session, events)` | `POST /api/terminal/<session>/input`, at most 256 events and 64 KiB |
| `remote_peer_frames(id, session, after, frames, status)` | Long-polls `/frames` (`wait=25000`) in a thread, passing as `after` the seq in the header (bytes 4..8) of the last frame it got; each frame goes into `frames` as raw bytes; `status` gets `{kind, message}`: `live`, `retrying`, `ended` (410), `denied` (400/403/404), `revoked`, `offline` |
| `remote_peer_frames_stop(subscription)` / `remote_peer_frames_reset(subscription)` | Stop a stream; start the next poll over from `after=0` |

Rejections are `{code, message}`; `read_only` is the host's 403 for a device
without **Can type**.

### The mirrored workspace

- The remote peers are listed under a **Remote** group of the Spaces menu, with
  a status dot (connected, connecting, offline, revoked), their colour, and a
  context menu: Rename, Color, Connect or Disconnect, Remove. **Connect a remote
  Terax…** sits under **New space**.
- Selecting one sets `activePeerId` in `useRemotePeers`, which is never
  persisted: the local spaces, their tabs and their stored state are untouched
  and stay mounted (hidden) underneath, and a restart opens the local spaces.
  Choosing a local space, or jumping to a local tab, leaves the remote view.
- The header shows the host's tabs in place of the local tab bar
  (`Header`'s `tabStrip`), with a picker of the host's spaces when it has more
  than one. `remote.tabs` is polled every 1.5 s while the peer is connected and
  the window visible, and at once after an action.
- Only the shown tab streams frames. Its panes are attached
  (`remote.terminal.attach`) and drawn by a `NativeTerminalSurface` of their
  own at the host's grid size. Splits are drawn at equal sizes: `remote.tabs`
  does not carry the host's split ratios.
- Keys go through `nativeKeyEvent`, so the host receives the same
  `NativeKeyEvent` a local pane would send its engine; key releases, IME
  commits, paste (Cmd+V / Ctrl+Shift+V), wheel and Shift+PageUp/PageDown
  scrolling and focus changes are batched per session, one request in flight.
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

- A poll with `after=0` starts with a full frame; the client uses it to
  recover a lost baseline (`remote_peer_frames_reset`) instead of
  re-attaching.
- One frame subscriber per device and session: the mirrored view shows one
  tab at a time and each host pane once, so every session has one poll.
- `terminal.open` answers `{tabId, leafId}` as the local registry does; the
  client selects the new tab once the next poll lists it.
- `403 not_attached` (or `404`) attaches again and resubscribes, up to three
  times in a row before the pane says it is unavailable; `410` ends the pane.
- Input batches stay under 256 events (128 per request) and 64 KiB; mouse
  events are never sent.

### Not done yet

- Selection and copy on the mirrored frame, mouse reporting, links.
- The macOS readline mappings a local pane writes as raw bytes (Option+Arrow
  word moves without a kitty or modifyOtherKeys program): the input contract
  has no raw-bytes event, so those keys go as plain key events.
- Scaling a grid larger than the pane: it is clipped at the pane's edge.
- Windows: the commands answer `unsupported`, like the bridge itself.
