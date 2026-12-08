# Publishing native core prebuilts

The app links the patched terminal core (`terax-native-core-v1`, see
[README.md](README.md)) from a prebuilt static archive. Archives are **not**
stored in git. Each one is:

- **stored** as an asset of the GitHub release
  [`terax-native-core-v1`](https://github.com/Sendery/terax-ai/releases/tag/terax-native-core-v1)
  of `Sendery/terax-ai`, named `libghostty-vt-0.2.2-a887df4-<target>.tar.gz`,
  next to its `.sha256` file;
- **pinned** by SHA-256 in the repo: `consumer.json` for `aarch64-macos`,
  `scripts/libghostty/pin.json` → `nativeCoreTargets` for every other target.
  `scripts/with-zig.mjs --native-core` downloads the asset and refuses any
  byte that does not match the pin;
- **signed** where possible: archives built in GitHub Actions carry a build
  provenance attestation (Sigstore), bound to the archive digest, the workflow
  file and the commit that built it.

Assets are never replaced. A changed archive needs a new name (new upstream
commit or crate version) and a new pin; the publish steps below refuse to
overwrite an existing asset.

## Windows (`x86_64-windows`) — built in CI

The MSVC target cannot be cross-built on the Apple Silicon producer: Zig needs
the Windows SDK and MSVC CRT headers, which only exist on Windows. It is built
natively by `.github/workflows/libghostty-native-core-windows.yml` on
`windows-2022` (free for this public repository). The workflow:

1. clones Ghostty at `upstreamCommit` from `manifest.json` with
   `core.autocrlf=false` (the source hashes are byte-exact);
2. runs `produce-cross.mjs <checkout> <output> x86_64-windows`, which verifies
   the source and license hashes, applies `core.patch`, builds with the
   checksum-pinned Zig 0.15.2 (`-Dtarget=x86_64-windows-msvc -Dcpu=baseline
   -Doptimize=ReleaseFast`), checks both patched exports with `llvm-nm`, lists
   the archive members and packages headers, pkg-config file, manifest and
   license notices;
3. links and runs `scripts/libghostty/smoke` against the archive through
   `with-zig.mjs --native-core` (the pin is only edited inside the runner);
4. attests the archive with `actions/attest-build-provenance` and uploads it,
   with `exports.log` and `build.json`, as a workflow artifact;
5. only when run manually with **publish** checked: uploads the archive and its
   `.sha256` to the `terax-native-core-v1` release, creating the release if it
   is missing and failing if the asset already exists.

Any push touching `scripts/libghostty/native-core/**`, `source.mjs`,
`core.mjs` or the workflow builds and attests without publishing.

### Publishing a new Windows archive

```sh
gh workflow run libghostty-native-core-windows.yml -R Sendery/terax-ai --ref main -f publish=true
gh run watch -R Sendery/terax-ai   # note the SHA-256 in the run summary
```

Then set `nativeCoreTargets.x86_64-windows.sha256` in `scripts/libghostty/pin.json`
to that value, `publication` to `"published"`, and commit. (`workflow_dispatch`
only lists workflows present on the default branch; from another branch, let
the push build attest it and upload the downloaded artifact with
`gh release upload`; the attestation stays valid because it is bound to the
digest, not to where the file is hosted.)

### Producing it locally on Windows (optional)

Requirements: Windows 10/11 x64, Visual Studio Build Tools with the C++ workload
and a Windows 10/11 SDK, Node 24, Git, `rustup component add llvm-tools`, and
about 5 GB free disk (Zig cache and build). Then, from the repo root:

```sh
git clone --config core.autocrlf=false --filter=blob:none --no-checkout https://github.com/ghostty-org/ghostty.git ../ghostty-source
git -C ../ghostty-source checkout a887df42c56f6de86c0fe6da9c4eeca37931e083
TERAX_EXPLICIT_SOURCE_PRODUCER=1 node scripts/libghostty/native-core/produce-cross.mjs ../ghostty-source ../native-core-out x86_64-windows
```

A local build is not attested; publish the CI one.

### Verifying the signature

```sh
gh attestation verify libghostty-vt-0.2.2-a887df4-x86_64-windows.tar.gz -R Sendery/terax-ai
```

## Using the prebuilts locally (any OS)

Run cargo through the wrapper; it downloads the pinned archive for the host,
verifies its SHA-256 and package identity, and points pkg-config at it:

```sh
node scripts/with-zig.mjs --native-core -- cargo build --manifest-path src-tauri/Cargo.toml
node scripts/with-zig.mjs --native-core -- cargo test  --manifest-path src-tauri/Cargo.toml
```

The wrapper needs `pkg-config` on PATH. On Windows install it once with
`choco install pkgconfiglite` (what CI uses) or
`winget install bloodrock.pkg-config-lite`; on macOS `brew install pkgconf`.

Offline, or before an archive is published, put the archive in a folder and
set `TERAX_GHOSTTY_ARCHIVE_DIR=<folder>`, or set `TERAX_GHOSTTY_ARCHIVE=<file>`
for the host archive. The checksum must still match the pin.

## macOS producer — same requirements

The `aarch64-macos`, `x86_64-macos`, `x86_64-linux` and `aarch64-linux`
archives come from the authorized Apple Silicon producer (README.md, "Producer
and compatibility gates" and "Additional targets"). Their pins already exist,
but the archives are only on that Mac (`"publication": "pending"`). To bring
them to the same state as Windows:

1. **Produce** as documented in README.md (`produce.mjs` for `aarch64-macos`,
   `produce-cross.mjs` for the other three) from a clean checkout of
   `a887df42c56f6de86c0fe6da9c4eeca37931e083`.
2. **Check** that each `.sha256` equals its pin (`consumer.json` for
   `aarch64-macos`, `pin.json` → `nativeCoreTargets` for the rest). Never
   publish bytes that differ from the pin; investigate instead.
3. **Sign.** Build provenance attestations need GitHub Actions' OIDC token,
   so a Mac cannot create one. Sign each archive with Sigstore keyless
   signing instead (free; it opens a browser to log in with GitHub):

   ```sh
   brew install cosign
   cosign sign-blob --yes --bundle libghostty-vt-0.2.2-a887df4-<target>.tar.gz.sigstore.json \
     libghostty-vt-0.2.2-a887df4-<target>.tar.gz
   ```

   Verify with
   `cosign verify-blob --bundle <file>.sigstore.json --certificate-oidc-issuer https://github.com/login/oauth --certificate-identity <github account email> <file>`.
4. **Publish** without replacing anything:

   ```sh
   gh release view terax-native-core-v1 -R Sendery/terax-ai >/dev/null 2>&1 || \
     gh release create terax-native-core-v1 -R Sendery/terax-ai --prerelease --title terax-native-core-v1 \
       --notes "Patched static terminal core (terax-native-core-v1). Consumers pin each archive's SHA-256 in scripts/libghostty/pin.json."
   gh release upload terax-native-core-v1 -R Sendery/terax-ai \
     libghostty-vt-0.2.2-a887df4-<target>.tar.gz \
     libghostty-vt-0.2.2-a887df4-<target>.tar.gz.sha256 \
     libghostty-vt-0.2.2-a887df4-<target>.tar.gz.sigstore.json
   ```

   (`gh release upload` without `--clobber` fails if the asset exists.)
5. **Record** it: set `"publication": "published"` for the target in
   `pin.json` (and `"distribution": "published"` in `consumer.json` for
   `aarch64-macos`), and add a line to the log below.

## Publication log

| Target | SHA-256 | Built by | Signature | Date |
| --- | --- | --- | --- | --- |
| x86_64-windows | `6a29f4da9ef8552b4414d5122464e33670b39bfed4073fefaa0d0a34854be0a3` | [Actions run 48184036588](https://github.com/Sendery/terax-ai/actions/runs/48184036588) (windows-2022, commit 620fbbc) | Build provenance attestation | 2026-12-09 |
