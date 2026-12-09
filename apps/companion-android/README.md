# Terax Companion for Android

A thin native shell that connects a phone to one or more desktop Terax apps. The desktop serves
its own web UI; this app only opens a private tunnel to it and shows that UI in a WebView.

The app does six things:

1. Keeps a list of paired desktops and shows them on a connections screen (a local page in
   `app/src/main/assets/home`), with live task stats per desktop and a per-card look (name,
   colour, icon).
2. Pairs a new desktop from a QR code or a pasted pairing link.
3. Runs [tailcat](https://github.com/tailscale/tailcat) as a child process to tunnel a loopback
   port to each desktop (`ForwardPool`: one forward per desktop, shared by every screen).
4. Hosts a WebView pointed at a desktop's loopback port, with the `window.TeraxCompanion`
   bridge, the microphone and a camera/gallery file chooser.
5. Plays Reader documents with the screen off from a foreground media service.
6. Has a Settings screen (`SettingsActivity`, local page `assets/home/settings.html`), opened
   from the gear on the connections screen or from inside a desktop: the app's version and each
   desktop's, an update check against the GitHub releases, on-device speech models to install
   or remove, and the app's appearance.

## Prerequisites

- JDK 17.
- Android SDK with platform 35 and its build-tools. Point Gradle at it with `ANDROID_HOME` or
  `sdk.dir` in `local.properties`.
- An arm64 device, or an emulator with an arm64 system image. tailcat is only published for
  Android on arm64.
- `curl`, `tar` and `shasum` (or `sha256sum`) for the fetch script.

## Build

```sh
cd apps/companion-android
scripts/fetch-tailcat.sh
scripts/fetch-sherpa-onnx.sh
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

`scripts/fetch-tailcat.sh` downloads tailcat v0.8.0 for Android arm64, checks its SHA-256 and
installs it as `app/src/main/jniLibs/arm64-v8a/libtailcat.so`. The binary is not committed.
Android only allows executing files from the native library directory, which is why an
executable ships under a library name. `scripts/fetch-sherpa-onnx.sh` downloads sherpa-onnx
v2.0.4's Android build with onnxruntime linked in statically, checks its SHA-256 and installs its
arm64 `libsherpa-onnx-jni.so` (26.5 MB, about 10.6 MB compressed in the APK), the engine of the
on-device speech models. Neither library is committed. Every build, unit tests included
(`./gradlew testDebugUnitTest`), stops with a message if one is missing.

## How pairing works

1. Terax on the desktop shows a QR code that encodes
   `terax://pair?v=1&a=<tailcat address>&c=<pairing code>&n=<desktop name>`. The same text can
   be pasted, or opened as a link (the app then asks for confirmation).
2. On first use the app creates a client identity with `tailcat genkey --client` and keeps the
   public key.
3. The app runs `tailcat forward` to the temporary address in the payload and sends
   `POST /api/pair` with the pairing code, the phone name and the client public key.
4. The desktop answers with a device id, a token and its permanent address. The app stores
   those and stops the pairing tunnel. A pairing code works once.

While the connections screen is visible, the app keeps one `tailcat forward` per paired desktop
on its own loopback port and polls each desktop every 10 s (`GET /api/hello`, then
`remote.agents` and `remote.tabs`, or `terminal.list` on older desktops) to draw the task ring
of its card. The last stats are saved, so an offline card shows the state it had last time. A
forward that dies is restarted with a backoff (2 s doubling up to a minute); two health checks
without an answer restart it as well, because a tailcat client does not find its way back to a
desktop that restarted.

Opening a desktop reuses that forward (or starts one), waits for `GET /api/hello`, then loads
`http://127.0.0.1:<port>/#t=<token>&d=<desktopId>`. The pool keeps each desktop on the same port
when it can, so the page keeps its origin and storage. If the desktop answers 401, the phone was
revoked there and the app offers to remove the entry.

## Phone page bridge

The desktop page sees `window.TeraxCompanion` (contract in `docs/remote-companion-ui.md`):
`appearance()`, `desktop()`, `readerPlay(json)`, `readerControl(op)`, `openHome()`,
`openSettings()`, `speech()`, `transcribe(json)`, `speak(json)` and `cancelSpeech(id)`, and receives
`window.teraxReaderEvent({segmentIndex, playing, positionMs, mark?})`. The shell also calls
`window.teraxAppearanceChanged()` when the phone switches between light and dark, and adds
`systemDark` to `appearance()` so a page in "system" mode can follow it.

## Reader with the screen off

`ReaderService` is a `mediaPlayback` foreground service with a framework `MediaSession`. It
downloads the segment WAVs through the forward (with the bearer token) into the cache a few
ahead, plays them with two chained `MediaPlayer`s for a gapless hand-over, and keeps the forward,
a wake lock and a Wi-Fi lock while it plays. Notification and lock screen: mark, previous,
play/pause, next and speed. Headset button: one press plays or pauses, two mark the spot, three
go back a sentence. It reports progress and marks with `remote.reader.progress` and asks the
desktop to render ahead with `remote.reader.prepare`. A paused reading stops after 15 minutes.

## Speech on the phone

Settings > Speech models on this phone installs models that run on the phone through
[sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache-2.0, GPL-free since 2.0, which dropped
espeak-ng). Nothing is bundled: each model is downloaded on demand (`ModelManager`), one at a time,
with progress and cancel, into `<files>/models/<id>.partial/`, every file from a Hugging Face URL
pinned to a commit, HTTPS only (redirects included), never longer than its pinned size, resumed
with a Range request after a dropped connection, and checked against its pinned SHA-256 before it
takes its name (`ModelDownloader`). A complete download is renamed to `<files>/models/<id>/` with a
marker of the catalog's fingerprint; uninstalling deletes the directory, and directories the
catalog no longer owns are deleted on start (`ModelStore`). A download needs its size plus 200 MB
free.

| Model | Use | Languages | Size | License |
| --- | --- | --- | --- | --- |
| Canary 180M Flash int8 | Dictation, punctuated | es, en, de, fr (chosen, not detected) | 207 MB | CC-BY-4.0 (NVIDIA) |
| Whisper tiny int8 | Dictation, smallest | 99, detected | 104 MB | MIT (OpenAI) |
| Supertonic 3 int8 | Reader and read-aloud voice | 31, es and en included | 145 MB | OpenRAIL-M weights, MIT code (Supertone) |

The catalog (`ModelCatalog`) pins each file's URL, size and SHA-256. `SpeechEngines.kt` loads them
with the sherpa-onnx Kotlin API, vendored unchanged from v2.0.4 under
`app/src/main/java/com/k2fsa/sherpa/onnx/` (the JNI library binds to those class and field names).
Long takes are cut at their quietest moment into pieces the recognizer can take (15 s for Whisper
tiny, which loops on a full 30 s window; 25 s for Canary). Supertonic reads the language it is
given, or the one `LanguageGuess` finds in the text. `EdgeSpeech` loads a model on first use and
frees it after three idle minutes or when it is uninstalled.

Settings > Voice chooses, for dictation and for listening (the Reader and read-aloud), **Desktop**
(the default, as before) or **This phone**, the language the phone's recognizer listens for, and,
when more than one is installed, the model each one uses (`SpeechPrefs`, in `HomeStore`). A function
set to the phone without its model installed goes to the desktop; one set to the desktop falls back
to the phone's model when the desktop cannot do it. The page asks the shell through
`TeraxCompanion.transcribe` / `speak` (`EdgeRequests`, one at a time off the main thread; rendered
clips are served to the page from the cache at `/__companion/speech/<id>.wav`), and the Reader
renders segments with the phone's voice inside `ReaderService`, so the notification, lock screen,
headset and screen-off playback work as with the desktop's audio. Contract and rules:
`docs/remote-companion-ui.md#remote-or-edge-speech`.

`EdgeEngineHostTest` runs the real engines on a Mac: `scripts/fetch-sherpa-onnx.sh --host` fetches
the macOS arm64 build of the same JNI library into `app/build/sherpa-host`, and with
`TERAX_SHERPA_HOST_LIB=app/build/sherpa-host TERAX_EDGE_MODELS=<dir>` the test downloads the
catalog with the app's downloader, reads Spanish and English aloud and transcribes the audio back
with both dictation models. Without the variables it is skipped.

## Settings and updates

**Check for updates** reads `https://api.github.com/repos/Sendery/terax-ai/releases` (unauthenticated,
so GitHub allows about 60 checks an hour per network) and looks for the newest release, pre-releases
included, carrying `Pi-Terax-Companion_<version>.apk` on this repository's download path
(`ReleaseCheck`). A newer one is offered as **Download and install**, which opens the asset in the
browser; the browser hands it to Android's installer. The app does not install APKs itself, so it
does not ask for `REQUEST_INSTALL_PACKAGES`. Each paired desktop is listed with the version it
reported last and, when it is newer than the app, the APK of its version.

## Security notes

- Backups and device transfer are disabled for all app data.
- Cleartext HTTP is allowed only for `127.0.0.1` and `localhost`.
- The desktop WebView only navigates within `http://127.0.0.1:<tunnel port>`; that page is the
  only one that sees `window.TeraxCompanion`, and only its origin is granted the microphone.
- The connections and settings pages are bundled assets that never navigate; they are the only
  pages that see `window.TeraxHome` and `window.TeraxSettings`. It loads its fonts from Google Fonts and falls back to system fonts offline.
- Tokens, desktop addresses and the client key live in app-private storage. Wrapping the tokens
  with an Android Keystore key is a planned follow-up.

## Dependencies

App code uses only the Kotlin standard library and Android framework APIs, plus:

- `com.journeyapps:zxing-android-embedded` 4.3.0 for QR scanning.
- sherpa-onnx v2.0.4 (Apache-2.0): the arm64 JNI library, fetched by
  `scripts/fetch-sherpa-onnx.sh`, and its Kotlin API, vendored in `com.k2fsa.sherpa.onnx`.
- `androidx.core:core` 1.13.1 for `FileProvider` (camera captures). zxing-android-embedded also
  calls `androidx.core` at runtime without declaring it in its POM.
- Tests: `junit:junit` 4.13.2 and `org.json:json` 20240303 (Android's `org.json` is a stub in
  local unit tests).

## Known limits

- Forwards run while the app is in the foreground, plus while the Reader plays. Android may stop
  the tailcat process in the background; the app reconnects when it returns.
- "Notify me when it needs me" is stored with the card but sends nothing yet: there is no
  background polling.
- A custom card icon is initials only; an image is not supported yet.
- arm64 only, on-device speech included.
- A model download lives as long as the app's process; one interrupted by Android resumes from
  the files already on disk the next time it is started from Settings.
- Tokens are stored in private preferences, not yet protected by the Keystore.
- The loopback port is kept per desktop when it is free; when it is not, the page gets a new
  origin and its browser storage starts empty.
