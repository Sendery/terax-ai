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
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

`scripts/fetch-tailcat.sh` downloads tailcat v0.8.0 for Android arm64, checks its SHA-256 and
installs it as `app/src/main/jniLibs/arm64-v8a/libtailcat.so`. The binary is not committed.
Android only allows executing files from the native library directory, which is why an
executable ships under a library name. The binary is not committed, and every build, unit tests
included (`./gradlew testDebugUnitTest`), stops with a message if it is missing. The on-device
speech models run on ONNX Runtime 1.32 (`com.microsoft.onnxruntime:onnxruntime-android` from
Maven Central): its arm64 `libonnxruntime.so` is 36.3 MB, about 14.9 MB compressed in the APK.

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
[ONNX Runtime](https://onnxruntime.ai) (MIT). Nothing is bundled: each model is downloaded on demand
(`ModelManager`), one at a time, with progress and cancel, into `<files>/models/<id>.partial/`, every
file from a Hugging Face URL pinned to a commit, HTTPS only (redirects included), never longer than
its pinned size, resumed with a Range request after a dropped connection, and checked against its
pinned SHA-256 before it takes its name (`ModelDownloader`). A complete download is renamed to
`<files>/models/<id>/` with a marker of the catalog's fingerprint; uninstalling deletes the
directory, and directories the catalog no longer owns are deleted on start (`ModelStore`). A
download needs its size plus 200 MB free.

| Model | Use | Languages | Size | License |
| --- | --- | --- | --- | --- |
| Cohere Transcribe 2 Nano (q4) | Dictation, punctuated | 14, detected or chosen | 546 MB | Apache-2.0 (Cohere) |
| Kitten TTS 2 Nano (int8) | Reader and read-aloud voice: Sofia, Eleanor | es, en | 48 MB | Apache-2.0 (KittenML) |
| Kokoro 82M (int8) | The desktop's default voices: Dora, Heart | es, en | 99 MB | Apache-2.0 (hexgrad) |

The catalog (`ModelCatalog`) pins each file's URL, size and SHA-256. Dictation is the desktop's
Light model, Cohere Transcribe 2 Nano, in onnx-community's 4-bit export of CohereLabs'
weights; `CohereAsr.kt` computes its log-mel features (the same values as transformers'
`CohereAsrFeatureExtractor`), runs the encoder once per piece and the decoder token by token with
its cache, greedy, from the model's own prompt with the `clean` transcript mode, and decodes its
byte-fallback vocabulary. The language is the one set in Settings, or `<|unklang|>` so the model
detects it. Long takes are cut at their quietest moment into pieces of at most 30 s, like the
desktop.

The voices are Kokoro-family models (StyleTTS 2 with an iSTFT vocoder): Kitten TTS 2 Nano, a 17M
model per language trained by KittenML on Kokoro's phoneme set, and Kokoro 82M itself with the
voices the desktop reads with by default. They read phonemes, and espeak-ng (GPL-3.0), which they
were trained with, is not used: `Phonemizer.kt` writes Castilian Spanish by rules that reproduce
espeak-ng 1.52's output (522 of the 526 words of a test corpus,
`src/test/resources/espeak-es.tsv`)
and US English from misaki's dictionary (Apache-2.0, as sherpa-onnx publishes it, 178,000 words),
with rough spelling rules for words it lacks. Numbers and acronyms are spelled out first. A voice
reads the language it is given, or the one `LanguageGuess` finds in the text, Spanish or English.
`EdgeSpeech` loads a model on first use and frees it after three idle minutes or when it is
uninstalled.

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

`EdgeEngineHostTest` runs the real engines on a Mac, with ONNX Runtime's desktop build: with
`TERAX_EDGE_MODELS=<dir>` the test downloads the catalog with the app's downloader, reads Spanish
and English aloud with both voices and transcribes the audio back with Cohere. Without the variable
it is skipped.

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
- `com.microsoft.onnxruntime:onnxruntime-android` 1.32.0 (MIT) for the on-device speech models;
  its desktop build `com.microsoft.onnxruntime:onnxruntime` for the host test.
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
