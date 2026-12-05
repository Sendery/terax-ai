#!/usr/bin/env node
/**
 * Puts a pinned tailcat next to the app, so remote access works without the
 * user installing anything (docs/remote-access.md).
 *
 * macOS and Windows build tailcat from the pinned source with Go, using the
 * same flags and build tags as its own releases plus
 * `OMIT_TAGS` (Terax only runs `genkey`, `serve` and `forward`), and the two
 * architectures are joined for a universal build. A build for one
 * architecture carries only that slice, half the size. Linux takes the official
 * release archive. Every download is checked against a pinned SHA-256; Go
 * checks the modules against the source's go.sum.
 *
 * The result is `src-tauri/binaries/tailcat-<target triple>[.exe]`, the name Tauri's
 * `bundle.externalBin` expects; the bundled app finds it next to its own
 * executable. A stamp beside it skips the work while the pin is unchanged.
 *
 *   node scripts/tailcat.mjs [<target triple>]   default: this machine's
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainModule } from "./cli-entrypoint.mjs";

export const TAILCAT_VERSION = "0.8.0";

/** The tag's source archive; the same checksum Homebrew pins for its formula. */
export const TAILCAT_SOURCE = {
  url: `https://github.com/tailscale/tailcat/archive/refs/tags/v${TAILCAT_VERSION}.tar.gz`,
  sha256: "4bcf86535445f1160f29958dbce57fda54bb203ffb89e5a153b6ecc933e91814",
  dir: `tailcat-${TAILCAT_VERSION}`,
};

/** Official release archives, from the release's checksums.txt. */
export const TAILCAT_ARCHIVES = {
  "x86_64-unknown-linux-gnu": {
    name: `tailcat_${TAILCAT_VERSION}_linux_amd64.tar.gz`,
    sha256: "46a243659c28249f42702ecad4af136a388d5c8f7a77a7eaaa77f98495d5ba61",
  },
  "aarch64-unknown-linux-gnu": {
    name: `tailcat_${TAILCAT_VERSION}_linux_arm64.tar.gz`,
    sha256: "15146751ae42730c93fa13ebf609c462c8d167bcfda0b67f8f9c337eb4981e99",
  },
};

/**
 * Features of tailcat itself that Terax never uses, left out of the source
 * build on top of the release's own tags. `ts_omit_ssh` drops the SSH and SFTP
 * server and its dependencies (about 1 MB per architecture).
 */
export const OMIT_TAGS = ["ts_omit_ssh"];

/** The release's comma-separated tag list with `OMIT_TAGS` added once. */
export function buildTags(releaseTags) {
  const tags = releaseTags.trim().split(",").filter(Boolean);
  for (const tag of OMIT_TAGS) if (!tags.includes(tag)) tags.push(tag);
  return tags.join(",");
}

const DARWIN_ARCH = {
  "aarch64-apple-darwin": "arm64",
  "x86_64-apple-darwin": "amd64",
};

const WINDOWS_ARCH = {
  "aarch64-pc-windows-msvc": "arm64",
  "x86_64-pc-windows-msvc": "amd64",
};

export const UNIVERSAL_DARWIN = "universal-apple-darwin";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const BINARIES_DIR = join(ROOT, "src-tauri", "binaries");
/** What `bundle.externalBin` names; Tauri appends the target triple. */
export const EXTERNAL_BIN = "binaries/tailcat";

/** The triple of this machine, as Tauri names its sidecars. */
export function hostTriple(platform = process.platform, arch = process.arch) {
  const cpu = { arm64: "aarch64", x64: "x86_64" }[arch];
  if (!cpu) return null;
  if (platform === "darwin") return `${cpu}-apple-darwin`;
  if (platform === "linux") return `${cpu}-unknown-linux-gnu`;
  if (platform === "win32") return `${cpu}-pc-windows-msvc`;
  return null;
}

/** Whether remote access, and so tailcat, exists for a target. */
export function bundlesTailcat(triple) {
  return (
    triple === UNIVERSAL_DARWIN ||
    Object.hasOwn(DARWIN_ARCH, triple) ||
    Object.hasOwn(WINDOWS_ARCH, triple) ||
    Object.hasOwn(TAILCAT_ARCHIVES, triple)
  );
}

/** The `--target` of `tauri build` arguments, or null for this machine. */
export function targetOf(args) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--target" || args[i] === "-t") return args[i + 1] ?? null;
    if (args[i].startsWith("--target=")) return args[i].slice("--target=".length);
  }
  return null;
}

export function stampFor(triple) {
  return `${TAILCAT_VERSION} ${triple} ${TAILCAT_SOURCE.sha256} ${OMIT_TAGS.join(",")}\n`;
}

export function outputPath(triple) {
  const suffix = Object.hasOwn(WINDOWS_ARCH, triple) ? ".exe" : "";
  return join(BINARIES_DIR, `tailcat-${triple}${suffix}`);
}

function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${command} ${args.join(" ")} failed with exit code ${result.status}`);
}

function download(url, file, expected) {
  run("curl", [
    "--fail", "--location", "--silent", "--show-error",
    "--proto", "=https", "--proto-redir", "=https", "--tlsv1.2",
    "--retry", "3", "--connect-timeout", "20", "--max-time", "600",
    "--output", file, url,
  ]);
  const actual = sha256(file);
  if (actual !== expected)
    throw new Error(`sha256 mismatch for ${url}\n  expected ${expected}\n  actual   ${actual}`);
}

function buildFromSource(work, goos, goarch, out) {
  const archive = join(work, "source.tar.gz");
  if (!existsSync(join(work, TAILCAT_SOURCE.dir))) {
    download(TAILCAT_SOURCE.url, archive, TAILCAT_SOURCE.sha256);
    run("tar", ["-xzf", archive, "-C", work]);
  }
  const src = join(work, TAILCAT_SOURCE.dir);
  // The release's own tag list, kept in the source (build-tags.txt).
  const tags = buildTags(readFileSync(join(src, "build-tags.txt"), "utf8"));
  run(
    "go",
    [
      "build",
      "-trimpath",
      "-mod=readonly",
      `-tags=${tags}`,
      "-ldflags", `-s -w -buildid= -X main.version=v${TAILCAT_VERSION}`,
      "-o", out,
      "./cmd/tailcat",
    ],
    {
      cwd: src,
      env: {
        ...process.env,
        CGO_ENABLED: "0",
        GOOS: goos,
        GOARCH: goarch,
        // go.mod asks for a newer Go than many machines have; let Go fetch it.
        GOTOOLCHAIN: "auto",
      },
    },
  );
}

function fetchLinux(work, archive, out) {
  const file = join(work, archive.name);
  download(
    `https://github.com/tailscale/tailcat/releases/download/v${TAILCAT_VERSION}/${archive.name}`,
    file,
    archive.sha256,
  );
  const extract = join(work, "extract");
  mkdirSync(extract, { recursive: true });
  run("tar", ["-xzf", file, "-C", extract, "tailcat"]);
  copyFileSync(join(extract, "tailcat"), out);
}

/**
 * Makes sure `src-tauri/binaries/tailcat-<triple>` is the pinned tailcat.
 * Answers its path, or null for a target without remote access.
 */
export function ensureTailcat(triple = hostTriple()) {
  if (!triple || !bundlesTailcat(triple)) return null;
  const out = outputPath(triple);
  const stamp = `${out}.stamp`;
  if (existsSync(out) && existsSync(stamp) && readFileSync(stamp, "utf8") === stampFor(triple))
    return out;
  mkdirSync(BINARIES_DIR, { recursive: true });
  const work = mkdtempSync(join(tmpdir(), "terax-tailcat-"));
  try {
    if (triple === UNIVERSAL_DARWIN || Object.hasOwn(DARWIN_ARCH, triple)) {
      const arches =
        triple === UNIVERSAL_DARWIN ? Object.entries(DARWIN_ARCH) : [[triple, DARWIN_ARCH[triple]]];
      const slices = arches.map(([, goarch]) => {
        const slice = join(work, `tailcat-${goarch}`);
        buildFromSource(work, "darwin", goarch, slice);
        return slice;
      });
      if (slices.length > 1) run("lipo", ["-create", "-output", out, ...slices]);
      else copyFileSync(slices[0], out);
      // Bundled code must be signed for the app's deep signature check; the
      // app's own signing re-signs it with the app's identity.
      run("codesign", ["--force", "--sign", "-", out]);
    } else if (Object.hasOwn(WINDOWS_ARCH, triple)) {
      const binary = join(work, "tailcat.exe");
      buildFromSource(work, "windows", WINDOWS_ARCH[triple], binary);
      copyFileSync(binary, out);
    } else {
      fetchLinux(work, TAILCAT_ARCHIVES[triple], out);
    }
    chmodSync(out, 0o755);
    writeFileSync(stamp, stampFor(triple));
    console.error(`tailcat ${TAILCAT_VERSION} ready for ${triple}: ${out}`);
    return out;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * `tauri build` arguments with tailcat added to `bundle.externalBin`, merged
 * into the `--config` they already pass (a path or inline JSON) or added as a
 * new one. `readFile` and `writeConfig` are injectable for tests.
 */
export function withExternalBin(
  args,
  { readFile = (path) => readFileSync(path, "utf8"), writeConfig } = {},
) {
  const index = args.findIndex((arg) => arg === "--config" || arg === "-c");
  let config = {};
  if (index >= 0) {
    const value = args[index + 1] ?? "";
    config = JSON.parse(value.trim().startsWith("{") ? value : readFile(value));
  }
  const bundle = config.bundle ?? {};
  const external = Array.isArray(bundle.externalBin) ? bundle.externalBin : [];
  const merged = {
    ...config,
    bundle: {
      ...bundle,
      externalBin: external.includes(EXTERNAL_BIN) ? external : [...external, EXTERNAL_BIN],
    },
  };
  const path = writeConfig(JSON.stringify(merged));
  return index >= 0
    ? [...args.slice(0, index), "--config", path, ...args.slice(index + 2)]
    : [...args, "--config", path];
}

if (isMainModule(import.meta.url)) {
  const triple = process.argv[2] ?? hostTriple();
  try {
    const path = ensureTailcat(triple);
    if (!path) console.error(`tailcat is not bundled for ${triple}: it has no remote access`);
  } catch (error) {
    console.error(`error: ${error.message}`);
    process.exit(1);
  }
}
