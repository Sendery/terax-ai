#!/bin/sh
# Downloads the pinned sherpa-onnx JNI library for Android arm64 (onnxruntime linked in
# statically, one file), verifies it and installs it as a JNI library for the on-device
# speech models. With --host it also fetches the macOS arm64 build of the same library into
# app/build/sherpa-host for the optional JVM test (EdgeEngineHostTest).
set -eu

VERSION="2.0.4"
BASE="https://github.com/k2-fsa/sherpa-onnx/releases/download/v${VERSION}"
ARCHIVE="sherpa-onnx-v${VERSION}-android-static-link-onnxruntime.tar.bz2"
SHA256="f2959b88ede92654116c19da10b0acc25022bbe399c289c257e080be3b15d77b"
HOST_JAR="sherpa-onnx-native-lib-osx-aarch64-${VERSION}.jar"
HOST_SHA256="6c5236d7304ccbd48440b415e5da5e8e9f38b0f1be46a297e703ed2399202b92"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST_DIR="${ROOT}/app/src/main/jniLibs/arm64-v8a"
DEST="${DEST_DIR}/libsherpa-onnx-jni.so"
HOST_DIR="${ROOT}/app/build/sherpa-host"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/sherpa-fetch.XXXXXX")"
trap 'rm -rf "${WORK}"' EXIT
trap 'exit 1' INT TERM

sha256_of() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    sha256sum "$1" | awk '{print $1}'
  fi
}

fetch() {
  echo "Downloading $1"
  curl --fail --location --silent --show-error \
    --proto '=https' --proto-redir '=https' --tlsv1.2 \
    --retry 3 --connect-timeout 20 --max-time 900 \
    --output "$2" "$1"
  ACTUAL="$(sha256_of "$2")"
  if [ "${ACTUAL}" != "$3" ]; then
    echo "error: sha256 mismatch for $1" >&2
    echo "  expected $3" >&2
    echo "  actual   ${ACTUAL}" >&2
    exit 1
  fi
}

fetch "${BASE}/${ARCHIVE}" "${WORK}/${ARCHIVE}" "${SHA256}"
mkdir "${WORK}/extract"
tar -xjf "${WORK}/${ARCHIVE}" -C "${WORK}/extract" ./jniLibs/arm64-v8a/libsherpa-onnx-jni.so
mkdir -p "${DEST_DIR}"
install -m 644 "${WORK}/extract/jniLibs/arm64-v8a/libsherpa-onnx-jni.so" "${DEST}"
echo "Installed ${DEST}"

if [ "${1:-}" = "--host" ]; then
  fetch "${BASE}/${HOST_JAR}" "${WORK}/${HOST_JAR}" "${HOST_SHA256}"
  mkdir -p "${HOST_DIR}"
  unzip -o -j -q "${WORK}/${HOST_JAR}" 'sherpa-onnx/native/osx-aarch64/*' -d "${HOST_DIR}"
  echo "Installed the macOS arm64 library in ${HOST_DIR}"
fi
