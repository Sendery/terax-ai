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

Speech Bubble is a desktop window that stays above other applications.
On the phone, playback remains available through the existing Reader
controls and Android media session.

## Phone page ↔ Android shell

The page is opened as `http://127.0.0.1:<port>/#t=<token>&d=<desktopId>`.
The shell injects `window.TeraxCompanion` (a `@JavascriptInterface`); every
method is optional for the page, which must keep working in a plain browser.

| Method | Purpose |
| --- | --- |
| `appearance(): string` | JSON `{mode: "dark"\|"light"\|"system", followDesktop: boolean, theme: string, accent: string\|null, uiFont: string, monoFont: string, textScale: number}` |
| `desktop(): string` | JSON `{id, name, color, icon}` of the connection as the user customised it |
| `readerPlay(json)` | Hands a reading to the native player: `{docId, title, voiceKey, speed, start, segments: [{index, key, text}], engine?}`. URLs are built by the shell from its forward port and token. `engine: "edge"` asks for the phone's own voice (see below); absent or `"remote"`, the desktop's audio. |
| `readerControl(op)` | `"pause"`, `"resume"`, `"next"`, `"previous"`, `"stop"`, `"speed:<percent>"`, or `"forget:<docId>"` (the reading was deleted: stop it if it is the one playing) |
| `openHome()` | Back to the connections screen |
| `openSettings()` | Opens the app's Settings over the desktop page; back returns to the page, which re-reads `appearance()` |
| `appVersion(): string` | The companion's own version (`BuildConfig.VERSION_NAME`), for example `0.9.0-dev.33` |
| `speech(): string` | JSON `{dictation: {mode, edgeReady}, listening: {mode, edgeReady}, language}`: who does each function (`"remote"` or `"edge"`, chosen in the app's Settings) and whether the phone's model for it is installed |
| `transcribe(json)` | `{id, wav, language?}`: transcribes a base64 mono 16 kHz WAV (at most 18 MiB) with the phone's dictation model |
| `speak(json)` | `{id, text}`: renders up to 4000 characters with the phone's reading voice |
| `cancelSpeech(id)` | Drops the answer of a `transcribe` or `speak` still running |

The shell calls back into the page with
`window.teraxReaderEvent({segmentIndex, playing, positionMs, mark?})`; `mark`
is set when the user marked the spot from the headset or the lock screen.

`transcribe` and `speak` answer through
`window.teraxSpeechEvent({id, type: "text", text, audioMs})`,
`({id, type: "audio", url, durationMs})` or `({id, type: "error", message})`.
The `url` of a clip is `/__companion/speech/<id>.wav` on the page's own origin:
the shell serves it from its cache (it never reaches the desktop), so the page
fetches it like the desktop's audio.

### Remote or edge speech

The app's Settings choose, per function, who does dictation and who reads
aloud (the Reader and read-aloud of Pi-Terax replies): **Desktop** (`remote`,
the default, as before) or **This phone** (`edge`, the models of
Settings > Speech models). The page and the shell apply the same rule
(`planSpeech` in `web/lib/speech.ts`, `SpeechRoute` in the app):

| Choice | Phone model installed | First | Fallback |
| --- | --- | --- | --- |
| This phone | yes | phone | desktop, when the phone fails |
| This phone | no | desktop | none |
| Desktop | yes | desktop | phone, when the desktop cannot do it (unreachable, 502 to 504, or 403 for a device that may only read) |
| Desktop | no | desktop | none |

Dictation records the same WAV either way and inserts the text where it did
before; only who transcribes it changes. On the phone the language is the one
set in Settings (empty, or a language Cohere Transcribe 2 Nano does not take:
the model detects it); the desktop's writing style and dictionary do not apply
to an edge take. The phone's voices (Kitten TTS 2 Nano, Kokoro 82M) read
Spanish and English, the language the text is guessed to be in. Read-aloud fetches
the clip from the shell instead of `/api/media/<id>`. The Reader hands the
reading to the shell with `engine: "edge"` and stops asking the desktop to
prepare segments; `ReaderService` renders each segment with the phone's voice
into its cache and plays it with the same notification, lock screen and screen
off controls. A reading on the desktop's audio whose segment cannot be fetched
(the tunnel is down or the desktop errs) is rendered on the phone when its
voice is installed.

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

The terminal field sends the same way from the Send button, the keyboard's
action key (`enterkeyhint="send"`, which the WebView turns into the IME's send
action) and a hardware Enter: the text, then Enter as its own key on the
desktop; an empty field sends a bare Enter. The field takes line breaks only
from a paste; a pasted block shows "N lines: sent as one paste, then Enter" and
reaches the desktop as one bracketed paste, which a plain shell without
bracketed paste refuses rather than running line by line. A refused text comes
back to the field.

The Tabs view's `+` (and its empty state) opens the desktop's New tab menu as
far as the phone can follow it: a terminal (`terminal.open` with no command,
in the desktop's working folder; the phone opens it at once, and the dock keeps
it while a tab list sent before it existed arrives), an empty drawing
(`sketch.open` with no source; the phone then shows it read-only) and a new Terax AI chat (`remote.chat.new`, then
the Pi-Terax view). Private terminals, editors, previews, GraphX from scratch
and git views stay on the desktop. The commands go to the paired desktop only:
a desktop it shows as a remote space is not reachable from the phone, which
pairs with that desktop directly instead.

Drawings and diagrams are listed in the Tabs view beside the terminals (cards
and tree), each with its kind. Tapping one shows it read-only over the view,
as Reader does (`ViewerView`): a drawing or a Mermaid diagram as the picture
`remote.tab.view` renders on the desktop, in the phone's light or dark, which
pans with a finger, zooms with two, a double tap or the header's buttons, and
fits the screen at first; a GraphX tab, converted from Mermaid or PlantUML or
not, in the desktop's own GraphX frame (`/graphx/index.html`, sandboxed
without same-origin), which pans and zooms it itself. The view asks every 3
seconds whether the tab changed and redraws only then; a tab closed on the
desktop says so. Nothing is edited from the phone: the drawing is edited on
the desktop and its window, detached or not. A drawing opened from New tab
shows here at once, empty until something is drawn on the desktop.

Views agents open beside a tab on the desktop (a video, a diagram or a
drawing linked side by side with the agent's terminal, or GraphX docked
beside it) are still separate tabs, and the phone lists and shows them one at
a time like any other. Side by side is a desktop layout the phone does not
reproduce: its screen holds one view. A drawing the phone creates with New tab
asks for `open: "tab"`, so it never lands beside the desktop's current tab.

A tapped link to anything but the tunnel (http, https or mailto) opens in the
phone's browser; the page stays where it was.

Links and file paths inside a terminal are clickable on the desktop only,
where they open beside the terminal by default. The phone's terminal view does
not make them tappable: a path names a file on the desktop, and the phone
shows desktop files only through the views listed above.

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
