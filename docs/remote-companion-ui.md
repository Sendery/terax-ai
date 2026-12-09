# Companion UI: the definitive line

The design lives in the canvas artifact (row "Z · Línea definitiva"):
https://claude.ai/artifact/DiV3JAhKKB1MBVs77SxtXp. Each board has a note with
its behaviour; this file records how the pieces talk to each other.

## Who draws what

| Screen | Drawn by |
| --- | --- |
| Conexiones, Personalizar conexión | Android app, local page `assets/home/index.html` |
| Settings (version and updates, speech models, appearance) | Android app, local page `assets/home/settings.html` (`SettingsActivity`), opened from the gear on Conexiones and from the gear in a desktop's Flow and Tabs headers |
| Everything inside one desktop (Pi-Terax, Flow, Pestañas, terminals, Reader) | `remote.html`, served by that desktop |
| Reader with the screen off | Android foreground service (MediaSession) |

## Desktop ↔ phone page

The JSON command route and its allowlist are in
`src/modules/remote/lib/protocol.ts`, together with the binary routes
(`/api/upload`, `/api/media/<id>`, `/api/reader/<doc>/<voice>/<segment>.wav`).
Rust (`src-tauri/src/modules/remote/server.rs`) checks the device, the
command and write permission; the frontend (`useRemoteCommandBridge.ts`)
answers `remote.*` commands.

A desktop can also be the client of another desktop through the same routes
(`docs/remote-peers.md`): a remote Terax shown as a space. The phone does not
offer that: it is already a client of every desktop it paired with, and the
mirrored workspace draws engine frames that only the desktop renderer reads.

## Phone page ↔ Android shell

The page is opened as `http://127.0.0.1:<port>/#t=<token>&d=<desktopId>`.
The shell injects `window.TeraxCompanion` (a `@JavascriptInterface`); every
method is optional for the page, which must keep working in a plain browser.

| Method | Purpose |
| --- | --- |
| `appearance(): string` | JSON `{mode: "dark"\|"light"\|"system", followDesktop: boolean, theme: string, accent: string\|null, uiFont: string, monoFont: string, textScale: number}` |
| `desktop(): string` | JSON `{id, name, color, icon}` of the connection as the user customised it |
| `readerPlay(json)` | Hands a reading to the native player: `{docId, title, voiceKey, speed, start, segments: [{index, key, text}]}`. URLs are built by the shell from its forward port and token. |
| `readerControl(op)` | `"pause"`, `"resume"`, `"next"`, `"previous"`, `"stop"`, `"speed:<percent>"`, or `"forget:<docId>"` (the reading was deleted: stop it if it is the one playing) |
| `openHome()` | Back to the connections screen |
| `openSettings()` | Opens the app's Settings over the desktop page; back returns to the page, which re-reads `appearance()` |
| `appVersion(): string` | The companion's own version (`BuildConfig.VERSION_NAME`), for example `0.9.0-dev.33` |

The shell calls back into the page with
`window.teraxReaderEvent({segmentIndex, playing, positionMs, mark?})`; `mark`
is set when the user marked the spot from the headset or the lock screen.

Microphone (`getUserMedia`) and the file chooser (`<input type=file
accept="image/*" capture>`) work through the WebView: the shell grants
`RECORD_AUDIO` and opens the camera or gallery.

A terminal shows its pane as Agent Flow draws it: the agent's mark (or a
terminal for a shell) in a tilted tile of the tab's colour, in its header, in
the dock and in the Tabs tree. Holding the header opens the desktop's tab
menu: rename, colour and close, sent as `tab.rename`, `tab.setColor` and
`tab.close`, so the change shows on the desktop and back. The `+` beside the
terminal field copies files to the desktop and pastes their paths
(`remote.terminal.paste`); `⇧tab` sits in the key bar.

A tapped link to anything but the tunnel (http, https or mailto) opens in the
phone's browser; the page stays where it was.

## Releases

Every dev release carries the desktop DMG and the Android APK on the same tag,
named `Pi-Terax-Companion_<version>.apk` and built with
`./gradlew assembleDebug -PcompanionVersion=<version>` on the M2 (versionCode is
derived from the version, and `BuildConfig.VERSION_NAME` is the version the app
reports in `X-Terax-Client`). Dev releases are signed with the M2's debug key, so
each one installs over the previous one. Settings > Remote access shows a QR code to that asset,
built from the running desktop version (`companionReleaseUrl` in
`src/modules/updater/lib/releases.ts`). iPhone has no build yet; its button
opens the release page.

The app and the desktop compare versions after every hello
(`docs/remote-access.md#versions`). A companion older than the desktop shows
**Update Pi-Terax Companion** on the desktop's card in Conexiones and a dialog
when the desktop opens, both linking to the APK of the desktop's version on its
release, opened in the browser (no in-app installer, so no
`REQUEST_INSTALL_PACKAGES`). A desktop older than the companion shows
**Update Pi-Terax on <desktop>** on the card and as a short note.

Settings shows the companion's version and each paired desktop's last reported
version with the same offers, and **Check for updates** asks GitHub's releases
API for the newest release (pre-releases included) that carries a
`Pi-Terax-Companion_<version>.apk` on this repository's download path. When it
is newer than the app, **Download and install** opens that asset in the
browser, which hands it to Android's installer, as the card does.
