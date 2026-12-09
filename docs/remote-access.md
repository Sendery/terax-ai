# Remote access and the companion app

Remote access lets a phone reach a running Terax: list its terminals, read one, type into it, and see which agents are working or waiting. It is off by default. While it is off nothing listens and no extra process runs.

This is a first version built to be tested end to end. What it deliberately leaves out is listed under [Limits](#limits).

## How it fits together

```
Phone                                         Desktop
+--------------------------+                  +---------------------------------+
| Terax Companion (Android)|                  | Terax                           |
|  WebView  -> 127.0.0.1:P |                  |  remote bridge (Unix socket)    |
|  tailcat forward  -------|== WireGuard ====>|  tailcat serve --allow=<phones> |
+--------------------------+   direct or via  +---------------------------------+
                               a DERP relay
```

- **The tunnel is tailcat.** [tailcat](https://github.com/tailscale/tailcat) is Tailscale's data plane without its control plane: userspace WireGuard, NAT traversal, and a relay as the fallback. It needs no account and no open port. Both ends run the stock `tailcat` binary as a child process; neither links it.
- **The desktop serves a local AF_UNIX socket** on macOS, Linux and Windows. On Windows the socket lives in a directory restricted to its owner and SYSTEM. `tailcat serve` is the intended client of that socket.
- **The phone's interface comes from the desktop.** The companion app is a thin shell: a list of paired desktops, the tunnel process, and a WebView. The page it shows is served by the desktop it is connected to, built from this repository (`remote.html`). The interface therefore always matches the desktop's version, and the same page works from any browser behind a tunnel.

## Using it

### Desktop

1. Install Pi-Terax. The desktop installers carry tailcat 0.8.0 beside the application executable, as `tailcat.exe` on Windows and `tailcat` on macOS and Linux. It matches the version pinned by the Android app. `scripts/tailcat.mjs` builds the SHA-256-pinned source with Go on macOS and Windows, with the upstream release tags plus `ts_omit_ssh`. Universal macOS bundles join both slices with `lipo`. Linux uses the SHA-256-pinned official release archives. Tauri includes the sidecar through `bundle.externalBin`. Set `TERAX_BUNDLE_TAILCAT=0` to omit it from a build. At runtime, Terax checks the absolute path in `TERAX_TAILCAT`, then the bundled executable, then `PATH` and the usual Unix package manager directories.
2. Open **Settings > Remote** and turn on **Allow remote access**. The first time, Terax asks tailcat for a key and a relay region; this needs the network.
3. Choose **Show a pairing code** and scan it from the phone.

Each paired device is listed as a phone or a desktop, with the app version it last reported, when it was paired and last seen. A device on an older version is marked **Outdated**; one on a newer version is marked **Newer than this Terax** and offers **Update Pi-Terax** (see [Versions](#versions)). **Can type** decides whether the device may type into terminals or only read them. **Remove** revokes it at once.

### Phone

Build and install the Android app from `apps/companion-android` (see its README). Open it, choose **Scan QR**, and scan the code. The desktop then appears in the list; tap it to connect.

## What a device can do

A paired device can:

- list every terminal pane that is not private, with its tab, space, directory and the agent running in it;
- read the last lines of a pane (the same redacted text `terminal.read` gives an agent);
- see the agent sessions in those panes: state, pending question, recap, running tasks and pull requests;
- open the desktop's Agent Flow (canvas, nodes, timeline and replay, source filters, layout and zoom settings, the agent inspector), the same component as the detached window, and jump from an agent to its terminal;
- see the tabs and spaces with each tab's split layout, colour and the agent in every pane;
- see drawing (Excalidraw) and diagram (GraphX, Mermaid, GraphX converted from PlantUML) tabs read-only, following them as they change on the desktop;
- read the Terax AI chat: its sessions, the newest messages, its state, the agents and the models on offer (the selected one, the models starred in the desktop picker, catalogue models included, then the built-in list);
- have a short text rendered with the desktop's voice and play it on the phone (nothing plays on the desktop); the companion app can do this, dictation and the Reader's audio on the phone instead, with models installed from its Settings ([Remote or edge speech](remote-companion-ui.md#remote-or-edge-speech));
- list the Reader library and stream a document's audio that is already rendered;
- with **Can type**: type text, press Enter, and send the keys a phone keyboard lacks (Esc, Tab, arrows, Ctrl-C and others), and start a pane that has not been started yet by focusing it on the desktop;
- with **Can type**: write to the Terax AI chat (with photos), start a new chat, change its agent or model, stop it and answer its approvals; dictate with the desktop's local dictation; open text in the Reader, render its next segments and save the reading position and bookmarks.

A paired device with **Can type** may also open, split and close terminals, open an empty drawing, focus, rename, colour and close tabs, and attach a pane to replicate its terminal; the phone's Tabs view offers New tab (terminal, drawing, Terax AI chat) through those commands and `remote.chat.new`; that is what a second Terax paired as a desktop uses (see [Desktop peers](remote-peers.md)). It cannot reach private terminals, and of the other tabs only reads drawings and diagrams; it cannot run a shell command through those commands, and cannot call any other Terax command.

## Protocol

The bridge speaks a small subset of HTTP/1.1. Requests carry a sized body or none; chunked bodies are refused. The `Host` header must be a loopback name, which is what a browser on the phone sends through the tunnel.

| Route | Auth | Purpose |
| --- | --- | --- |
| `GET /`, `GET /assets/<file>` | none | The remote page and its hashed assets. They are the app's own bundle. |
| `GET /graphx/<file>` | none | `index.html`, `frame.js` and `engine.js` of the desktop's GraphX frame, from the same bundle, for the phone to draw a GraphX tab in a frame sandboxed without same-origin. The HTML carries its own strict policy (scripts from itself, inline styles, nothing to fetch); every file has an `ETag` of the app version and its content and answers `304` to a matching `If-None-Match`, so the 2 MB engine travels once per version. |
| `POST /api/pair` | pairing code | Body `{code, name, clientKey, kind?, appVersion?}`, `kind` `"phone"` (default) or `"desktop"`, `appVersion` the pairing app's version. Answers `{deviceId, token, address, desktopName, protocol}` once. |
| `GET /api/hello` | device token | Desktop name, `version`, `protocol`, and what this device may do (`device.write`, `device.kind`). The client sends `X-Terax-Client: <kind>/<version>`; see [Versions](#versions). `401` means the device was removed. |
| `POST /api/command` | device token | Body `{command, payload}`. Answers the command registry's `{ok, value}` or `{ok, error}`. |
| `POST /api/upload` | device token, **Can type** | Raw body with `Content-Type` `image/png`, `image/jpeg`, `image/webp`, `image/gif` or `audio/wav`, at most 16 MiB. The bytes must match the type. Answers `{uploadId, mime, bytes}`. With `X-Terax-File-Name` (the file name, percent-encoded) any type is accepted and kept as `<cache>/remote/files/<id>-<name>`, the name reduced to letters, digits, `.`, `-` and `_`; the answer adds `name`. Files expire after a day, like uploads. |
| `GET /api/media/<id>` | device token | `audio/wav` the desktop rendered for this phone (`remote.voice.speak`). |
| `GET /api/reader/<docId>/<voiceKey>/<segmentKey>.wav` | device token | One rendered Reader segment, straight from the Reader store. `404` until it is rendered. |
| `GET /api/terminal/<session>/stream?after=<offset>&wait=<ms>[&enc=deflate]` | device token, attach grant | Long poll (`wait` at most 25000) for the terminal stream of a pane this device attached, which a desktop peer replicates (`docs/remote-peers.md`). `200` with `X-Terax-Offset` (the next `after`) and zero or more records, each a `u8` type, a `u32` little-endian length and its payload: `1` snapshot (JSON header line `{cols, rows, offset, alt}`, `\n`, VT bytes), `2` output, `3` resize (`{cols, rows}`), `4` exit (`{code}`), and with `enc=deflate` `5` deflate (raw deflate of the other records, for answers of 1 KiB or more). `after` absent, 0 or older than the host's log starts with a snapshot. `204` when nothing changed; `403 not_attached`; `410` when the session ended. |
| `POST /api/terminal/<session>/input` | device token, attach grant, **Can type** | JSON array of at most 256 `{kind: "bytes", data: <base64>}` chunks, at most 48 KiB decoded: bytes the peer's replica encoded, written to the PTY as typed. Answers `{ok: true}`. |

Every `/api` request body is capped at 64 KiB except `/api/upload`. Each connection is served by its own thread, so a stream long poll holds only its own connection; at most 32 polls wait at once and any further poll answers at once, which keeps connections free for every other request. The parser reads the head first and allows the larger body only when the token in that head belongs to a device with **Can type**, so an unpaired client cannot make the bridge buffer 16 MiB. Chunked bodies stay refused on every route.

Both audio routes honour a single `Range: bytes=` range (`206` with `Content-Range`, `416` past the end), which Android's media player relies on. Upload and media ids are 32 lowercase hex characters; Reader path parts must match `[A-Za-z0-9_-]{1,96}` before any path is built, and the Reader store checks them again against its own, stricter shapes.

Uploads live in `<app data>/remote/uploads/`, rendered audio in `<app data>/remote/media/`, both mode 0700 with 0600 files. Anything older than 24 hours is deleted when the bridge starts and on every new file; the directories keep at most 200 uploads and 100 clips. Only the main window can read an upload (`remote_upload_read`) or store a clip (`remote_media_put`).

The device token travels as `Authorization: Bearer <token>`. The companion app hands it to the page in the URL fragment, which is never sent to a server.

Commands a device may send:

| Command | Needs **Can type** | Handled by |
| --- | --- | --- |
| `terminal.list`, `terminal.read`, `space.list` | no | the app's command registry |
| `terminal.focus` | yes | the app's command registry |
| `terminal.open`, `terminal.split`, `terminal.close`, `tab.close`, `tab.focus`, `tab.rename`, `tab.setColor`, `sketch.open` | yes | `lib/peerCommands.ts`, then the app's command registry |
| `remote.terminal.attach` | yes (the stream is unredacted) | `lib/peerCommands.ts` |
| `remote.terminal.start` | yes (it starts a shell) | `lib/peerCommands.ts` |
| `remote.agents` | no | the remote bridge |
| `remote.flow.snapshot`, `remote.flow.trace` | no | the remote bridge |
| `remote.terminal.input`, `remote.terminal.paste` | yes | the remote bridge |
| `remote.tabs` | no | `lib/tabsCommands.ts` |
| `remote.tab.view` | no | `lib/viewCommands.ts` |
| `remote.chat.state` | no | `lib/chatCommands.ts` |
| `remote.chat.send`, `remote.chat.configure`, `remote.chat.approve`, `remote.chat.stop`, `remote.chat.new` | yes | `lib/chatCommands.ts` |
| `remote.chat.switch`, `remote.chat.rename`, `remote.chat.delete` | yes | `lib/chatCommands.ts` |
| `remote.voice.speak` | no | `lib/voiceCommands.ts` |
| `remote.voice.transcribe` | yes | `lib/voiceCommands.ts` |
| `remote.reader.list`, `remote.reader.document` | no | `lib/readerCommands.ts` |
| `remote.reader.open`, `remote.reader.prepare`, `remote.reader.progress`, `remote.reader.delete` | yes | `lib/readerCommands.ts` |

`remote.chat.state` sends each message as parts: Markdown text, collapsed reasoning, images and other files (by type and name, never their bytes), the web sources a reply cites (http and https only) and tool calls with their state and, when one failed, its error. The phone renders the Markdown with Streamdown, as the desktop does. A device that may type changes conversation with `remote.chat.switch`, so the chat it shows is the one Stop and Approve act on; a read-only device passes `sessionId` to `remote.chat.state` to read another conversation without opening it on the desktop.

`remote.voice.speak`, `remote.voice.transcribe`, `remote.reader.prepare` and `remote.tab.view` may take up to 120 seconds to answer; every other command keeps the 15 second window.

`remote.flow.snapshot` wakes an on-demand Agent Flow source in the main window (`RemoteFlowSource`), which runs only while a phone has asked in the last 20 seconds and returns the detached window's snapshot without any run of a private shell. `remote.flow.trace` reads one transcript, and only for a session that snapshot already shows. On the phone the Agent Flow module runs unchanged; a small stand-in for Tauri's internals carries its one `invoke` (`agent_flow_trace`) to `remote.flow.trace`.

The tab and terminal writes pass `lib/peerCommands.ts` before the registry: the pane or tab must exist and be a public terminal tab, `tab.close` needs an explicit `tabId` (the registry's default is the active tab), `terminal.open` and `terminal.split` refuse a `command`, so none of them runs shell input, and `sketch.open` takes a title at most (never a `source` to draw). A device types through `remote.terminal.input` or `/api/terminal/<session>/input` instead. They are open to any device with **Can type**, phone or desktop, as the phone's own commands are.

A pane of a restored tab nobody opened since has no shell yet: `remote.terminal.attach`, `remote.terminal.read`, `remote.terminal.input` and `remote.terminal.paste` refuse it with a message containing "has not started yet" (`REMOTE_NOT_STARTED_TEXT`, `isRemoteNotStarted` in `protocol.ts`). `remote.terminal.start {leafId}` starts that tab's shells where the tab sits, without switching the desktop to it, and answers `{leafId, tabId, started}` (`started` is false when it was already running). The phone's "Start it on the desktop" sends it, and a desktop peer sends it on its own when it opens such a pane.

`remote.terminal.attach {leafId}` answers `{leafId, tabId, session, cols, rows}` for a public, started pane. As that answer passes, Rust records a grant for the device and the engine `session`; the two terminal routes accept only a granted session. A grant older than 10 seconds is confirmed again with the webview (the same attach) before it is used, so a pane that turned private or closed stops serving within seconds. Grants end when the device is removed or pairs again, when remote access is turned off, and when the session ends.

`remote.terminal.input` takes `{leafId, text, submit?}` or `{leafId, key}`. Text is one line without control characters, typed as is, or several lines (`\n`, tabs allowed, at most 12000 characters) sent as one bracketed paste; several lines are refused for a program that did not turn bracketed paste on, so a shell never runs them one by one. With `submit`, Enter follows as its own key 90 ms later (`REMOTE_SUBMIT_DELAY_MS`), through the pane's encoder: Claude Code and Codex take a carriage return that arrives in the same write as the text as a pasted new line, not a submit. `key` is one of a closed set of names (`enter`, `escape`, `tab`, `shift-tab`, `up`, `ctrl-c`, and so on). The desktop sends each one through the pane's own key encoder as the physical key (`lib/remoteKeys.ts`), so it follows the terminal's modes: a program that turned on the Kitty keyboard protocol, as Claude Code does, gets Shift+Tab as `CSI 9;2u` and not the legacy `CSI Z` it would not take. Only a pane that cannot encode keys gets the fixed bytes of `REMOTE_KEYS`. It exists because the registry's `terminal.send` refuses control characters by design, and a person at a terminal needs Esc and the arrows.

`remote.terminal.paste` takes `{leafId, uploads}` (1 to 10 upload ids) and bracketed-pastes their shell-quoted paths, followed by a space, into the pane, which is what dropping files on a desktop terminal does. Agent CLIs take a pasted image path as an attached image; the terminal files live under the cache with ASCII-only names (letters, digits, `.`, `-`, `_`), so their paths need no quoting.

### Companion commands

The payloads and answers are typed in `src/modules/remote/lib/protocol.ts`. Each domain keeps its validation and projections in a pure module with its dependencies injected; `lib/companionHandlers.ts` binds them to the stores, and loads the speech, dictation and Reader code only when a phone first asks for it.

- **`remote.tabs`** lists terminal tabs with their pane layout, colour, focus, start state and agent. A private tab is left out whole, layout and directories included, and only counted in `privateTerminals`. Drawing, Mermaid and GraphX tabs are listed apart in `views` (absent from older desktops), with their kind and, for GraphX, the text they were converted from.
- **`remote.tab.view {tabId, since?, dark?}`** answers what such a tab shows now, with a `version`; given the version the phone holds it answers `unchanged` without rendering, so the phone asks every 3 seconds while it shows one. A drawing is read wherever it is (its tab, its detached window through `sketchRpc`, or its file) and rendered with the desktop's Excalidraw export: SVG up to 2 MiB, otherwise a PNG of at most 2400, 1600 or 1024 pixels a side, whichever fits 4 MiB (`reduced` when drawn smaller than the drawing); drawings of more than 20000 elements, and pictures that fit no size, are refused with a message. An empty drawing answers `image: null`. A Mermaid tab is rendered as its tab renders it (strict security level, no HTML labels). A GraphX tab answers its document as the tab validates it (at most 256 KiB), which the phone draws in the desktop's GraphX frame from `GET /graphx/`. Renders are cached per tab and version (six), and `dark` is part of the version. It may take up to 120 seconds to answer.
- **`remote.chat.*`** works on the desktop's Terax AI chat. Messages are projected to text, an image marker (never its bytes) and tool calls with their one-line summary and, while one waits, its approval id. Sending to a session other than the active one first makes it active on the desktop, and the chat window opens so the desktop shows what the phone started. Images come from `/api/upload`; their type is taken from their bytes, not from what the phone said. A model is accepted only from the list offered (models whose provider needs no key or has one), and an agent only from the configured ones. Approvals are answered only while the desktop's active session is waiting on that id.
- **`remote.voice.transcribe`** takes a WAV upload and runs it through the desktop's local dictation with its language, writing style and dictionary, starting the engine if it is installed but stopped. **`remote.voice.speak`** renders up to 4000 characters with the desktop's active voice (or `voiceId`), joins the pieces into one WAV and answers `{mediaId, durationMs}`; when rendering would outlast the answer window it stops early and adds `truncated: true`.
- **`remote.reader.*`** reads and changes the Reader library through the Reader's own player code. `document` lists the segments that have something to say, with their cache key and whether they are rendered for the document's voice; `prepare` renders up to six of them; `progress` moves the reading position to the first word of a segment and can add a bookmark there.

The allowlist is written twice, in `src-tauri/src/modules/remote/server.rs` and in `src/modules/remote/lib/protocol.ts`; `allowlistParity.test.ts` fails if they differ.

### Versions

Both ends tell each other their app version, so the side that is behind is offered an update.

- **Client to host.** The pair body carries `appVersion`, and every hello carries the header `X-Terax-Client: <kind>/<version>`: `companion-android/0.9.0-dev.33` from the Android app, `desktop/0.9.0-dev.33` from a desktop peer. The host keeps the version per device in `remote.json` (`appVersion`, absent in older stores and for older clients) and updates it when a hello reports a different one. A hello without the header, or with one that is not `<kind>/<version>`, is answered as before and leaves the stored version alone. Versions are at most 40 characters of digits, letters, `.`, `-` and `+`, starting with a digit.
- **Host to client.** The hello answers the desktop's `version` and the bridge `protocol` (1).
- **Comparison.** Versions compare as `major.minor.patch`, then a stable release after its pre-releases, which compare by their trailing number (`0.9.0-dev.33` < `0.9.0-dev.40` < `0.9.0`): `compareSemver` in `src/modules/updater/lib/releases.ts`, wrapped by `checkVersions` in `src/modules/remote/lib/versions.ts`, and `VersionCheck` in the Android app. A different `protocol` means **update required**: the side with the lower protocol must update before the two work together. A different version with the same protocol means **update available**.
- **Desktop host.** Settings > Remote access shows each device's version, **Outdated** or **Newer than this Terax**, and for a newer device **Update Pi-Terax**: an official build opens Settings > About, whose updater installs stable releases; any other build opens the release page of that version (`https://github.com/<repo>/releases/tag/v<version>`, repository from `BUILD_INFO`).
- **Android.** When a desktop answers with a newer version, the desktop's card on the connections screen shows **Update Pi-Terax Companion**, and opening the desktop shows the same offer once per version; both open `https://github.com/Sendery/terax-ai/releases/download/v<version>/Pi-Terax-Companion_<version>.apk` in the browser, which downloads it and hands it to the system installer. When the desktop is the older side, the card says **Update Pi-Terax on <desktop>**. The app reports `BuildConfig.VERSION_NAME`, which a release build sets from `-PcompanionVersion`.
- **Desktop peers.** See [Desktop peers](remote-peers.md#versions).

## Pairing

1. **Show a pairing code** starts a second, short-lived `tailcat serve` with a fresh identity and no allow list, and mints a one-time code. The QR carries that tunnel's address, the code and the desktop's name: `terax://pair?v=1&a=<address>&c=<code>&n=<name>`.
2. The phone connects to that address and posts the code together with its own tailcat client key.
3. The desktop stores the device (name, client key, and the hash of a new random token), answers with the token and its permanent address, stops the pairing tunnel, and restarts the permanent tunnel with the new client key in its allow list.

The code works once, for five minutes, and five wrong attempts cancel it. The QR is the secret during those five minutes: whoever scans it first is paired.

## Security model

- **Off by default, nothing at rest.** No socket, thread or process exists until the user turns the feature on. Turning it off stops the tunnel and closes the socket.
- **Two independent checks per device.** The tunnel admits only the tailcat client keys of paired devices (`--allow`; with no device paired it is `--allow=none`). The bridge then requires the device token on every `/api` call. Losing one of the two does not open the other.
- **Tokens are stored hashed.** The device store (`<app data>/remote/remote.json`, mode 0600) holds SHA-256 hashes; the token itself exists only on the phone.
- **The device store is written outside the bridge lock.** A change (a pairing, a revocation, Can type, a device's last seen or version) is made in memory under the lock and written afterwards, so a slow disk delays only that write, never every request. Each change carries a generation and an older snapshot never overwrites a newer one.
- **No tailcat outlives Terax.** SIGTERM, SIGINT and SIGHUP leave through the app's exit path, as Cmd-Q does, which stops every tunnel. If that path does not finish within 4 seconds, the tunnels are stopped from their pid registries (`<cache>/remote-tailcat.pids`, `<cache>/remote-peer-tailcat.pids`) and the process exits anyway. Only a crash or SIGKILL leaves them, and the next start reaps them from the same registries.
- **A closed command set.** Rust refuses any command not on the remote allowlist before it reaches the webview, and the webview's handlers check the pane again: it must exist, be public and be started. Private terminals are invisible to a device.
- **The phone's loopback port is not trusted.** Other apps on the phone can connect to the forwarded port, so the token is required there too, and it is not a cookie: a page in the phone's browser cannot ride on it.
- **Addresses are bearer secrets.** tailcat addresses embed a pre-shared key. They are never logged; diagnostics from tailcat are redacted before they are kept or shown.
- **Relays.** By default tailcat uses Tailscale's free relays for rendezvous and as a fallback path. They see encrypted traffic only, are rate limited, and Tailscale may withdraw them. A self-hosted `derper` removes that dependency.

A remote terminal is a shell on the machine. Pair only devices you control, and remove a device you no longer have.

## Limits

- **The terminal is plain text.** The phone shows the redacted tail of the buffer in a monospace font scaled to fit the screen width, refreshed about once a second. Colours, the cursor and exact cell alignment for box-drawing characters arrive when the page renders the terminal engine's frames instead.
- **Agent Flow is read-only on the phone.** Detaching, opening a Git diff and the background shell list are desktop-only; the canvas pans with one finger and zooms with its buttons (no pinch yet).
- **Chat approvals follow the desktop's active session.** A session the phone reads but that is not active on the desktop shows its waiting approvals, but they are answered after sending to it (which makes it active) or from the desktop.
- **Android only, arm64 only.** tailcat ships one Android binary. iOS needs a shell built on tailcat's Swift package.
- **Foreground only.** The tunnel lives while the companion app is on screen. There are no push notifications.
- **Windows 10 version 1803 or later** is required for AF_UNIX. Windows Job Objects stop the tailcat children when the desktop process exits.
- **tailcat has no stability promise** for its CLI or wire format. Use the same tailcat version on both ends; the Android app pins 0.8.0.
- **Arrow keys use the normal cursor encoding**, which shells and the agent CLIs accept. A program that only understands application cursor mode will not see them.

## Where the code lives

| Path | What |
| --- | --- |
| `src-tauri/src/modules/remote/` | Bridge: `http.rs` (parser), `server.rs` (socket and routes), `host.rs` (state, pairing, lifecycle), `devices.rs` (store and tokens), `sidecar.rs` (tailcat processes) |
| `src-tauri/src/modules/remote/files.rs` | Uploads and rendered media: validation, storage, pruning, ranged reads |
| `src-tauri/src/modules/remote/grants.rs` | Attach grants: which device may read and type into which engine session |
| `src-tauri/src/modules/pty/peer.rs`, `src-tauri/src/modules/pty/engine/stream.rs`, `src-tauri/src/modules/pty/engine/vt_snapshot.rs`, `src-tauri/src/modules/pty/wire.rs` | Terminal stream and remote input for desktop peers (`docs/remote-peers.md`) |
| `src/modules/remote/lib/` | Shared protocol table, the remote-only command handlers (`remoteCommands.ts` for terminals, `tabsCommands.ts`, `chatCommands.ts`, `voiceCommands.ts`, `readerCommands.ts`, wired by `companionHandlers.ts`, and `peerCommands.ts` for desktop peers), settings bindings |
| `src/modules/remote/web/`, `remote.html` | The page the phone loads |
| `src/settings/sections/RemoteSection.tsx` | Settings > Remote |
| `apps/companion-android/` | The Android shell app |
| `docs/remote-access-test-plan.md` | How this is verified |
