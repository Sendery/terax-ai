# Terax Companion for Android

A thin native shell that connects a phone to one or more desktop Terax apps. The desktop serves
its own web UI; this app only opens a private tunnel to it and shows that UI in a WebView.

The app does four things:

1. Keeps a list of paired desktops.
2. Pairs a new desktop from a QR code or a pasted pairing link.
3. Runs [tailcat](https://github.com/tailscale/tailcat) as a child process to tunnel a loopback
   port to the desktop.
4. Hosts a WebView pointed at that loopback port.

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
executable ships under a library name. Every build, unit tests included
(`./gradlew testDebugUnitTest`), stops with a message if the file is missing.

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

Opening a desktop starts `tailcat forward` to its permanent address on a free loopback port,
polls `GET /api/hello` with the token until the tunnel is up, then loads
`http://127.0.0.1:<port>/#t=<token>`. If the desktop answers 401, the phone was revoked there
and the app offers to remove the entry.

## Security notes

- Backups and device transfer are disabled for all app data.
- Cleartext HTTP is allowed only for `127.0.0.1` and `localhost`.
- The WebView only navigates within `http://127.0.0.1:<tunnel port>` and exposes no JavaScript
  interface.
- Tokens, desktop addresses and the client key live in app-private storage. Wrapping the tokens
  with an Android Keystore key is a planned follow-up.

## Dependencies

App code uses only the Kotlin standard library and Android framework APIs. QR scanning comes
from `zxing-android-embedded` 4.3.0. That library calls `androidx.core` at runtime without
declaring it in its POM, so `androidx.core:core` 1.6.0 is added as a `runtimeOnly` dependency.

## Known limits

- The tunnel runs only while the app is in the foreground. Android may stop the tailcat process
  in the background; the app reconnects when it returns.
- arm64 only.
- Tokens are stored in private preferences, not yet protected by the Keystore.
- The loopback port changes on every connection, so the web UI gets a new origin each time and
  its browser storage does not persist between connections.
