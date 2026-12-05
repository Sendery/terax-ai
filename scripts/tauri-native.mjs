import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { updateGraphxEngine } from "./graphx-engine.mjs";
import { ensureTailcat, hostTriple, targetOf, withExternalBin } from "./tailcat.mjs";

let args = process.argv.slice(2);
// A build looks for a newer GraphX engine and vendors it when it passes its
// check (scripts/graphx-engine.mjs); offline it keeps the vendored one.
// TERAX_GRAPHX_UPDATE=0 skips the lookup, for builds that must match a commit.
if (args[0] === "build" && process.env.TERAX_GRAPHX_UPDATE !== "0") {
  updateGraphxEngine();
}
// A built app carries its own tailcat (scripts/tailcat.mjs) so remote access
// needs nothing installed; TERAX_BUNDLE_TAILCAT=0 builds without it.
if (["build", "bundle"].includes(args[0]) && process.env.TERAX_BUNDLE_TAILCAT !== "0") {
  if (ensureTailcat(targetOf(args) ?? hostTriple())) {
    args = withExternalBin(args, {
      writeConfig: (json) => {
        const path = join(mkdtempSync(join(tmpdir(), "terax-tailcat-config-")), "tauri.tailcat.json");
        writeFileSync(path, json);
        return path;
      },
    });
  }
}
const cli = fileURLToPath(new URL("../node_modules/@tauri-apps/cli/tauri.js", import.meta.url));
const withZig = fileURLToPath(new URL("./with-zig.mjs", import.meta.url));
const command = ["dev", "build", "bundle"].includes(args[0])
  ? [withZig, "--native-core", "--", process.execPath, cli, ...args]
  : [cli, ...args];
const result = spawnSync(process.execPath, command, { stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
