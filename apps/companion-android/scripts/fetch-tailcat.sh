#!/bin/sh
# Downloads the pinned tailcat release for Android arm64, verifies it and installs it as a
# JNI library so the APK can execute it from nativeLibraryDir.
set -eu

VERSION="0.8.0"
ARCHIVE="tailcat_${VERSION}_android_arm64.tar.gz"
URL="https://github.com/tailscale/tailcat/releases/download/v${VERSION}/${ARCHIVE}"
SHA256="b89eaad9bf187c1e7b11617c274e7fc7c70050f186ee12f9631e379ceba1bbf1"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST_DIR="${ROOT}/app/src/main/jniLibs/arm64-v8a"
DEST="${DEST_DIR}/libtailcat.so"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/tailcat-fetch.XXXXXX")"
trap 'rm -rf "${WORK}"' EXIT
trap 'exit 1' INT TERM

echo "Downloading ${URL}"
curl --fail --location --silent --show-error \
  --proto '=https' --proto-redir '=https' --tlsv1.2 \
  --retry 3 --connect-timeout 20 --max-time 600 \
  --output "${WORK}/${ARCHIVE}" "${URL}"

if command -v shasum >/dev/null 2>&1; then
  ACTUAL="$(shasum -a 256 "${WORK}/${ARCHIVE}" | awk '{print $1}')"
else
  ACTUAL="$(sha256sum "${WORK}/${ARCHIVE}" | awk '{print $1}')"
fi

if [ "${ACTUAL}" != "${SHA256}" ]; then
  echo "error: sha256 mismatch for ${ARCHIVE}" >&2
  echo "  expected ${SHA256}" >&2
  echo "  actual   ${ACTUAL}" >&2
  exit 1
fi

mkdir "${WORK}/extract"
tar -xzf "${WORK}/${ARCHIVE}" -C "${WORK}/extract" tailcat

mkdir -p "${DEST_DIR}"
install -m 755 "${WORK}/extract/tailcat" "${DEST}"
echo "Installed ${DEST}"
