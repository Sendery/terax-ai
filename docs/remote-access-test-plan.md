# Remote access: test plan

This plan covers the remote bridge in Terax, the page a phone loads, and the Android companion app. See [remote-access.md](remote-access.md) for what the feature is.

## Where things stand

The first version was written and reviewed statically. Before any of the phases below run, this is what is and is not known:

| Area | Checked | Not yet run |
| --- | --- | --- |
| TypeScript | `pnpm check-types`, lint on the new files, the new unit tests (`src/modules/remote/**`) and the Pi allowlist parity test | the full `pnpm test` suite, `pnpm build` |
| Rust | read-through and an independent static review | **never compiled**: clippy, the unit tests, a build |
| Android | read-through | **never compiled**: Gradle build, the unit test, a device |
| tailcat | CLI flags and outputs read from its source at v0.8.0 | every runtime behaviour: the Android binary inside an app sandbox, NAT traversal, restart with the same address |

Treat the first compile of the Rust module and of the Android app as part of the test work, not as a formality.

## Prerequisites

Build machine (native builds must not run from a terminal inside the Terax instance under test):

- the usual Terax toolchain (`pnpm`, Rust, the terminal engine prebuilt route);
- tailcat 0.8.0 beside the executable or on `PATH`. Windows and macOS builds use Go to build the sidecar;
- JDK 17, the Android SDK (platform 35, build-tools 35, platform-tools) with `ANDROID_HOME` set;
- an arm64 Android phone with USB debugging, or an arm64 emulator image.

All desktop runs use the **sandbox build** (`pnpm build:sandbox`) with its own data directory and socket. The socket is `<cache>/terax-ai-sandbox/remote.sock` on Unix or `<cache>/terax-ai-sandbox/remote/bridge.sock` on Windows.

## Phase 1: automated checks

```bash
pnpm lint && pnpm check-types && pnpm test

cd src-tauri
node ../scripts/with-zig.mjs -- cargo clippy --all-targets --locked -- -D warnings
node ../scripts/with-zig.mjs -- cargo nextest run --locked remote
node ../scripts/with-zig.mjs -- cargo nextest run --locked

cd ../apps/companion-android
./scripts/fetch-tailcat.sh && ./gradlew testDebugUnitTest assembleDebug
```

Unit tests that already exist and what each one locks:

| File | Invariant |
| --- | --- |
| `remote/http.rs` | one sized request per read, keep-alive rules, chunked and oversized bodies refused before they are read, ambiguous `Content-Length` refused, only loopback `Host` values pass |
| `remote/devices.rs` | an empty store allows no client (`none`), a token is found only by its hash, pairing again replaces the same phone, the device cap, invalid client keys refused, the store round trip drops invalid entries |
| `remote/sidecar.rs` | address recognition, the address is read from the JSON line only, diagnostics never keep an address, only a plain absolute socket path is served |
| `remote/server.rs` | the command allowlist and its write split, registry commands outside the list refused, asset names cannot leave `assets/`, only JSON bodies reach POST routes, bearer parsing |
| `remote/host.rs` | pairing payload encoding, one error code per pairing failure |
| `lib/remoteCommands.test.ts` | input encoding (text, submit, every key), control characters refused as text, private or cold panes never written to, a pane that turns private mid-call, agent projection order and privacy |
| `lib/allowlistParity.test.ts` | the Rust allowlist and the TypeScript table list the same commands and the same write set |
| `web/lib/view.test.ts` | token parsing from the fragment, pane grouping, fit-to-width font size and its bounds |
| `web/api.test.ts` | the token and JSON envelope on the wire, 401 as unauthorized, command failures and network failures reported distinctly |
| Android `PairingPayloadTest` | the pairing URL parser accepts only version 1, a valid address and a 32 hex code |

Exit: all green, no new clippy or lint warning.

## Phase 2: desktop bridge without a phone

Build and launch the sandbox, turn on **Settings > Remote**, then drive the socket directly. `S` is the sandbox socket path.

| # | Step | Expected |
| --- | --- | --- |
| 2.1 | Launch a fresh sandbox, do not open Settings | no `remote.sock`, no `tailcat` process, no `remote/` directory |
| 2.2 | Turn remote access on with tailcat missing from `PATH` | the switch stays off, the install hint and a clear error show |
| 2.3 | Turn it on with tailcat installed | status reads "The tunnel is up"; `remote.sock` exists with mode 0600; one `tailcat serve --allow=none` process; `server.private.json` mode 0600 |
| 2.4 | `curl --unix-socket $S http://127.0.0.1/` | the remote page, with the CSP header |
| 2.5 | `curl --unix-socket $S http://127.0.0.1/assets/../index.html`, `/assets/nope.js`, `/index.html` | 404 each, never the main window's page |
| 2.6 | `curl --unix-socket $S -H 'Host: evil.test' http://x/` | 421 |
| 2.7 | `GET /api/hello` with no token, a random token, a malformed header | 401 each |
| 2.8 | `POST /api/command` with no token; with `Content-Type: text/plain` | 401; 400 |
| 2.9 | `POST /api/pair` with no pairing in progress | 409 `pairing_inactive` |
| 2.10 | A 70 KiB body; a chunked body; a 20 KiB header line | 413; 501; 431, and the connection closes |
| 2.11 | Turn remote access off | socket file gone, no `tailcat` process |
| 2.12 | Turn it on, quit the app | no `tailcat` process survives |
| 2.13 | Turn it on, relaunch | the bridge comes back by itself with the same address |
| 2.14 | Kill the `tailcat serve` process by hand | within about 30 s it is running again, same address |

## Phase 3: pairing and tunnel from a second machine

Before involving a phone, use the tailcat CLI on another computer as the client.

| # | Step | Expected |
| --- | --- | --- |
| 3.1 | **Show a pairing code** | a QR and a countdown from 300 s; a second `tailcat serve --key=new` process |
| 3.2 | Copy the code as text, `tailcat forward <a> 8123:80`, then `curl http://127.0.0.1:8123/api/pair` with a wrong code five times | 403 four times, then 429 and the pairing ends on the desktop |
| 3.3 | Repeat with the right code and a client key from `tailcat genkey --client` | 200 with a token and an address; the device appears in Settings; the pairing process exits; the permanent `tailcat serve` restarts with the key in `--allow` |
| 3.4 | Post the same code again | 409 |
| 3.5 | Let a code expire untouched | the QR disappears at zero; the pairing process is gone |
| 3.6 | `tailcat forward --key=<client key> <address> 8124:80`, `GET /api/hello` with the token | 200 with the desktop name |
| 3.7 | The same without `--key` (a stranger with the address) | no answer: the tunnel refuses the client |
| 3.8 | `tailcat browse` flow: open `http://127.0.0.1:8124/#t=<token>` in a desktop browser | the remote page lists the sandbox's terminals |
| 3.9 | **Remove** the device, repeat 3.6 | the tunnel refuses the key; with a stale connection the bridge answers 401 |
| 3.10 | Pair 16 devices, start a 17th pairing | refused with the cap message |

## Phase 4: end to end with the phone

| # | Step | Expected |
| --- | --- | --- |
| 4.1 | Install the APK, open it | empty list, Scan and Paste buttons |
| 4.2 | Scan the pairing QR | progress dialog, then the desktop appears by its name |
| 4.3 | Paste a pairing code instead of scanning (second pairing) | same result |
| 4.4 | Open the desktop on home Wi-Fi | page loads; `tailcat ping --until-direct` from another client shows a direct path is possible |
| 4.5 | Open it on mobile data | page loads (direct or relayed) |
| 4.6 | Terminals tab | spaces, tabs and panes match the desktop; private terminals only counted |
| 4.7 | Open a pane running a shell, type `ls`, Send | output appears within about a second; the desktop shows the same |
| 4.8 | Open a pane running Claude Code; use Esc, arrows, Enter, Ctrl-C | the TUI reacts as it does to the desktop keyboard |
| 4.9 | A 200 column terminal | the whole width is visible, scaled; **1:1** switches to horizontal scroll |
| 4.10 | Pinch to zoom, rotate the phone | zoom works; rotation does not drop the tunnel |
| 4.11 | Agents tab with one agent waiting on a question | it is listed first with the question; tapping it opens its terminal |
| 4.12 | Switch **Can type** off for the phone, reopen | keys and input are replaced by the read-only note; a forced input call answers 403 |
| 4.13 | A pane restored but not started | "Not started", then **Start it on the desktop** starts it |
| 4.14 | Mark a tab private while it is open on the phone | reads start failing with the private message; it leaves the list |
| 4.15 | Phone back button inside a terminal, then on the list | closes the terminal, then leaves the desktop |
| 4.16 | Background the app for a minute, return | it reconnects by itself |
| 4.17 | Quit Terax while connected | the phone shows the disconnected state; relaunching Terax brings it back |
| 4.18 | Remove the phone in Settings while connected | the phone shows that it is no longer paired |
| 4.19 | Pair the same phone with two desktops | both listed, each opens its own |

## Phase 5: security checks

| # | Check | Expected |
| --- | --- | --- |
| 5.1 | Another app on the phone (Termux `curl`) hits the forwarded port without the token | 401 on `/api`, only the static page is readable |
| 5.2 | A page in the phone's browser fetches `http://127.0.0.1:<port>/api/command` | blocked: no token, and no CORS grant |
| 5.3 | Send `terminal.send`, `terminal.open`, `tab.close`, `app.snapshot`, `tasks.run` with a valid token | 403 `unknown_command` each |
| 5.4 | Send `remote.terminal.input` with text holding `\n`, `\x1b`, a NUL | refused as invalid payload; nothing is written |
| 5.5 | Send it for a private pane's id | refused; nothing is written |
| 5.6 | Grep the Terax log after pairing and a session | no tailcat address, no token, no pairing code |
| 5.7 | Read `remote.json` | token hashes only; file mode 0600; directory 0700 |
| 5.8 | A second local user tries to connect to the socket | permission denied |
| 5.9 | Invoke `remote_set_enabled` from a window other than main or settings | refused |
| 5.10 | Reuse a pairing QR after it was used | the address is dead |

## Phase 6: cost and stability

- **Idle cost.** With remote access off, compare threads and child processes with a build from `qa`: no difference. With it on and no phone connected: one `tailcat` process, an accept thread and a 5 s watchdog tick.
- **Polling cost.** With a phone on a terminal view for ten minutes, the desktop's CPU use and the main window's responsiveness stay normal under the usual load (ten or more tabs with agents).
- **Binary size.** Compare the app bundle with `qa`. The bridge adds no dependency; the remote page adds one small entry chunk.
- **Soak.** Leave it enabled for 24 h across a sleep and wake and a network change, then connect from the phone.

## Exit criteria

- Phases 1 to 3 pass completely.
- In phase 4, every row passes or has a filed, understood reason.
- Phase 5 has no failure.
- No tailcat process ever outlives the app, and nothing listens while the feature is off.

## Risks to watch first

1. **The Rust module has never been compiled.** Expect a round of fixes at the first `cargo clippy`.
2. **tailcat's Android binary inside an app sandbox** is the assumption the whole phone side rests on. If it cannot run, resolve DNS or reach the relay from there, the fallback is linking tailcat's C API instead of running its CLI.
3. **Address stability across restarts.** The permanent key is created with `--fixed-region` so the address a phone stored stays valid; 2.13, 2.14 and 3.3 check it.
4. **Restarting the tunnel on every pairing and removal** drops other connected phones for a few seconds. Acceptable for now; check that they reconnect.
5. **Asset serving in a `tauri dev` run** reads from `dist/`, so the page only exists after a frontend build. Test with built sandboxes.
