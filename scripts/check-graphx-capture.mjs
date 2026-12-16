// Isolated macOS WebKit capture fixture; never starts or controls Terax.
import { build } from "vite";
import { mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
const artifacts = ".terax/pi-development/graphx-capture";
const revisions = process.argv.includes("--revisions");
mkdirSync(artifacts, { recursive: true });
await build({
  configFile: false,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  plugins: revisions ? [{
    name: "fixture-theme",
    enforce: "pre",
    load(id) {
      if (/\/modules\/(theme\/index|editor\/lib\/useEditorThemeExt)\.tsx?$/.test(id))
        return 'export const useTheme = () => ({resolvedMode:"light"}), useEditorThemeExt = () => [];';
    },
  }] : [],
  resolve: { alias: { "@": `${process.cwd()}/src` } },
  build: {
    outDir: artifacts,
    emptyOutDir: false,
    lib: {
      entry: revisions ? "scripts/graphx-revisions.fixture.jsx" : "src/modules/capture/lib/rasterize.ts",
      name: "TeraxCapture",
      formats: ["iife"],
      fileName: () => "rasterize-fixture.js",
    },
  },
});
const binary = `${artifacts}/check-webkit`;
for (const [command, args] of [
  ["swiftc", ["scripts/check-graphx-webkit.swift", "-o", binary]],
  [binary, [revisions ? "--revisions" : "--composite"]],
]) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
