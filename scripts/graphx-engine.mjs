#!/usr/bin/env node
/**
 * Keeps the vendored GraphX engine (`public/graphx/engine.js`) on the newest
 * published GraphX, checked at build time (docs/graphx-engine.md).
 *
 * Upstream publishes versions as git tags (`v1.9.0`, `v1.9.0-rc.3`) with the
 * built bundle committed under `dist/`. A build lists the tags of the upstream
 * repository, and when one is newer than the vendored version it downloads that
 * tag's `dist/graphx.bundle.min.js`, checks that it loads and converts Mermaid
 * the way the frame adapter needs, and only then replaces the vendored copy and
 * its record (`src/modules/graphx/engine.json`, `public/graphx/NOTICE.md`).
 * Offline, a refused download or a bundle that fails the check keeps the
 * vendored engine: the build goes on with it and says why.
 *
 *   node scripts/graphx-engine.mjs            update to the newest tag, if newer
 *   node scripts/graphx-engine.mjs --check    only report what would change
 *   TERAX_GRAPHX_SOURCE=<checkout> node scripts/graphx-engine.mjs
 *                                             take a local checkout's dist instead
 *   TERAX_GRAPHX_UPDATE=0                     builds skip the lookup
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { isMainModule } from "./cli-entrypoint.mjs";

export const UPSTREAM = "https://github.com/Sendery/graphx";
const RAW = "https://raw.githubusercontent.com/Sendery/graphx";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const ENGINE_PATH = join(ROOT, "public", "graphx", "engine.js");
export const RECORD_PATH = join(ROOT, "src", "modules", "graphx", "engine.json");
export const NOTICE_PATH = join(ROOT, "public", "graphx", "NOTICE.md");

/** What the frame adapter (public/graphx/frame.js) and the editor call. */
export const REQUIRED_API = ["mount", "injectCSS", "fromMermaid", "mermaidTypes"];
/** Optional converters; the editor offers a format only when its converter exists. */
export const OPTIONAL_API = ["fromPlantUML"];

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

/** `{ major, minor, patch, pre }` of a version or tag, or null. */
export function parseVersion(text) {
  const match = SEMVER.exec(String(text).trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] ? match[4].split(".") : [],
  };
}

/** Semver precedence: negative when `a` is older than `b`. */
export function compareVersions(a, b) {
  const x = typeof a === "string" ? parseVersion(a) : a;
  const y = typeof b === "string" ? parseVersion(b) : b;
  for (const key of ["major", "minor", "patch"]) {
    if (x[key] !== y[key]) return x[key] - y[key];
  }
  // A release outranks its prereleases.
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn && Number(p) !== Number(q)) return Number(p) - Number(q);
    if (pn !== qn) return pn ? -1 : 1;
    if (p !== q) return p < q ? -1 : 1;
  }
  return 0;
}

/**
 * The version tags of `git ls-remote --tags` output, peeled to the commit
 * they name: `[{ tag, version, commit }]`, newest first.
 */
export function parseRemoteTags(output) {
  const commits = new Map();
  for (const line of output.split("\n")) {
    const [sha, ref] = line.trim().split(/\s+/);
    if (!sha || !ref?.startsWith("refs/tags/")) continue;
    const name = ref.slice("refs/tags/".length);
    const peeled = name.endsWith("^{}");
    const tag = peeled ? name.slice(0, -3) : name;
    // An annotated tag lists its own object and then the commit (`^{}`).
    if (peeled || !commits.has(tag)) commits.set(tag, sha);
  }
  return [...commits]
    .map(([tag, commit]) => ({ tag, commit, version: tag.replace(/^v/, "") }))
    .filter((entry) => parseVersion(entry.tag))
    .sort((a, b) => compareVersions(b.version, a.version));
}

/** The newest tag strictly newer than `current`, or null. */
export function newerTag(tags, current) {
  return tags.find((entry) => compareVersions(entry.version, current) > 0) ?? null;
}

/**
 * Line-trailing blanks sit only inside template literals in the minified
 * bundle; they are written as escapes, with the same string value, so editors
 * and whitespace checks never strip them.
 */
export function escapeTrailingBlanks(code) {
  return code.replace(/[ \t]+$/gm, (blanks) =>
    blanks.replace(/ /g, "\\x20").replace(/\t/g, "\\t"),
  );
}

export const sha256 = (text) => createHash("sha256").update(text).digest("hex");

/** The GraphX version a bundle reports, read the way the engine prints it. */
function bannerVersion(code) {
  return /GraphX (\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/.exec(code.slice(0, 400))?.[1] ?? null;
}

/**
 * Loads a bundle in a bare window-like VM and checks the API the frame
 * adapter calls, including one real Mermaid conversion. Answers the converters
 * it found, or throws why it is unusable.
 */
export function checkBundle(code) {
  if (code.length < 200_000 || code.length > 8_000_000) throw new Error(`unexpected size ${code.length}`);
  const context = { console: { warn() {}, log() {}, error() {}, info() {} }, setTimeout, clearTimeout };
  context.globalThis = context;
  context.self = context;
  context.window = context;
  // A loaded page: the engine's load-time code adds its stylesheet and
  // `GraphX.injectCSS`, and auto-mounts nothing.
  const element = () => ({ setAttribute() {}, appendChild() {}, style: {}, dataset: {} });
  context.document = {
    readyState: "complete",
    head: element(),
    documentElement: element(),
    createElement: element,
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener() {},
  };
  vm.createContext(context);
  vm.runInContext(code, context, { timeout: 30_000 });
  const engine = context.GraphX;
  if (!engine) throw new Error("the bundle defines no GraphX");
  for (const name of REQUIRED_API) {
    if (engine[name] == null) throw new Error(`GraphX.${name} is missing`);
  }
  const { spec } = engine.fromMermaid("flowchart LR\n  A[Start] --> B{Ok?}\n  B -->|yes| C[Done]", { lang: "en" });
  if (!Array.isArray(spec?.nodes) || spec.nodes.length !== 3 || !Array.isArray(spec.edges)) {
    throw new Error("GraphX.fromMermaid returned no usable graph");
  }
  const converters = ["mermaid"];
  if (typeof engine.fromPlantUML === "function") {
    const plant = engine.fromPlantUML("@startuml\nAlice -> Bob: hi\n@enduml", { lang: "en" });
    if (!Array.isArray(plant?.spec?.nodes) || plant.spec.nodes.length < 2) {
      throw new Error("GraphX.fromPlantUML returned no usable graph");
    }
    converters.push("plantuml");
  }
  return { converters, version: engine.version ?? bannerVersion(code) };
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")}: ${result.stderr.trim() || `exit ${result.status}`}`);
  return result.stdout;
}

function fetchText(url) {
  return run(
    "curl",
    [
      "--fail", "--location", "--silent", "--show-error",
      "--proto", "=https", "--proto-redir", "=https", "--tlsv1.2",
      "--retry", "2", "--connect-timeout", "10", "--max-time", "120",
      url,
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  );
}

export function readRecord() {
  return JSON.parse(readFileSync(RECORD_PATH, "utf8"));
}

/** The newest upstream tag and its bundle, when newer than `current`. */
function remoteCandidate(current) {
  const tags = parseRemoteTags(run("git", ["ls-remote", "--tags", `${UPSTREAM}.git`], { timeout: 30_000 }));
  const tag = newerTag(tags, current);
  if (!tag) return { latest: tags[0]?.version ?? null };
  const pkg = JSON.parse(fetchText(`${RAW}/${tag.commit}/package.json`));
  return {
    latest: tag.version,
    candidate: {
      version: tag.version,
      packageVersion: pkg.version,
      tag: tag.tag,
      commit: tag.commit,
      code: fetchText(`${RAW}/${tag.commit}/dist/graphx.bundle.min.js`),
    },
  };
}

/** A local checkout's built bundle (`TERAX_GRAPHX_SOURCE`). */
function localCandidate(dir) {
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const commit = run("git", ["-C", dir, "rev-parse", "HEAD"]).trim();
  const tag = spawnSync("git", ["-C", dir, "describe", "--tags", "--exact-match"], { encoding: "utf8" });
  return {
    version: pkg.version,
    packageVersion: pkg.version,
    tag: tag.status === 0 ? tag.stdout.trim() : null,
    commit,
    code: readFileSync(join(dir, "dist", "graphx.bundle.min.js"), "utf8"),
  };
}

function updateNotice(record) {
  let notice = readFileSync(NOTICE_PATH, "utf8");
  const lines = [
    [/^Pinned commit: .*$/m, `Pinned commit: ${record.commit}`],
    [/^Upstream package version: .*$/m, `Upstream package version: ${record.version}${record.tag ? ` (tag ${record.tag})` : ""}.`],
    [/^Bundled SHA-256: .*$/m, `Bundled SHA-256: ${record.bundledSha256}`],
    [/^Upstream SHA-256: .*$/m, `Upstream SHA-256: ${record.upstreamSha256}`],
  ];
  for (const [pattern, line] of lines) notice = notice.replace(pattern, line);
  // The 1.7 bundle's banner still said 1.4; newer banners carry the real version.
  notice = notice.replace(/^Upstream package version: (.*)\n(?:The supplied bundle header still says .*\n)?/m, "Upstream package version: $1\n");
  writeFileSync(NOTICE_PATH, notice);
}

/**
 * Looks for a newer GraphX and vendors it. Never throws: answers
 * `{ status, ... }` where status is `current`, `updated`, `would-update`,
 * `skipped` or `failed`.
 */
export function updateGraphxEngine({ check = false, source = process.env.TERAX_GRAPHX_SOURCE, log = console.error } = {}) {
  const record = readRecord();
  try {
    let candidate;
    if (source) {
      candidate = localCandidate(source);
      if (candidate.commit === record.commit) return { status: "current", version: record.version };
    } else {
      const found = remoteCandidate(record.version);
      if (!found.candidate) {
        log(`GraphX ${record.version} is current (newest upstream tag: ${found.latest ?? "none"}).`);
        return { status: "current", version: record.version, latest: found.latest };
      }
      candidate = found.candidate;
      // Prerelease tags keep the release's number in package.json.
      if (candidate.packageVersion !== candidate.version.replace(/-.*$/, "")) {
        throw new Error(`tag ${candidate.tag} carries package version ${candidate.packageVersion}`);
      }
    }
    const { converters } = checkBundle(candidate.code);
    if (check) {
      log(`GraphX ${candidate.version} (${candidate.tag ?? candidate.commit.slice(0, 7)}) would replace ${record.version}.`);
      return { status: "would-update", from: record.version, to: candidate.version };
    }
    const bundled = escapeTrailingBlanks(candidate.code);
    const next = {
      version: candidate.version,
      tag: candidate.tag,
      commit: candidate.commit,
      converters,
      upstreamSha256: sha256(candidate.code),
      bundledSha256: sha256(bundled),
    };
    writeFileSync(ENGINE_PATH, bundled);
    writeFileSync(RECORD_PATH, `${JSON.stringify(next, null, 2)}\n`);
    updateNotice(next);
    log(`GraphX updated from ${record.version} to ${next.version} (${converters.join(", ")}). Commit public/graphx and src/modules/graphx/engine.json.`);
    return { status: "updated", from: record.version, to: next.version };
  } catch (error) {
    log(`GraphX stays at ${record.version}: ${error.message}`);
    return { status: "failed", version: record.version, reason: error.message };
  }
}

if (isMainModule(import.meta.url)) {
  const result = updateGraphxEngine({ check: process.argv.includes("--check") });
  if (result.status === "failed" && process.argv.includes("--strict")) process.exit(1);
}
