/// <reference types="vitest/config" />
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import path from "path";
import { defineConfig, type PluginOption, type UserConfig } from "vite";
import Inspect from "vite-plugin-inspect";
import { configDefaults } from "vitest/config";
import { createBuildInfo } from "./scripts/build-info.mjs";
import {
  excalidrawEnglishOnly,
  excalidrawFonts,
} from "./scripts/excalidraw-fonts.mjs";

const host = process.env.TAURI_DEV_HOST;

// Bundle/treemap analysis is opt-in: `ANALYZE=true pnpm build` emits stats.html.
const analyze = process.env.ANALYZE === "true";

// Module-graph inspector is opt-in via `pnpm dev:inspect`; keeps plain
// `pnpm dev` from paying its transform-tracking overhead on every run.
const inspectGraph = process.env.INSPECT === "true";

const packageVersion = JSON.parse(
  readFileSync(path.resolve(__dirname, "package.json"), "utf8"),
).version as string;

const buildInfo = createBuildInfo({ version: packageVersion });

type ModuleInfoLookup = (
  id: string,
) => { importers: readonly string[]; dynamicImporters: readonly string[] } | null;

const excalidrawOnlyCache = new Map<string, boolean>();

/**
 * Whether only the lazy Excalidraw drawing imports a module. Excalidraw brings
 * its own older Radix versions and jotai (whose path matches the react rule);
 * pinned to the eager radix and react chunks they would load at startup for
 * everyone, so they stay with the drawing instead.
 */
function onlyExcalidraw(
  id: string,
  getModuleInfo: ModuleInfoLookup,
  visiting = new Set<string>(),
): boolean {
  if (id.includes("/@excalidraw/")) return true;
  const known = excalidrawOnlyCache.get(id);
  if (known !== undefined) return known;
  // A cycle is decided by the importers outside it.
  if (visiting.has(id)) return true;
  visiting.add(id);
  const info = getModuleInfo(id);
  const importers = info ? [...info.importers, ...info.dynamicImporters] : [];
  const only =
    importers.length > 0 &&
    importers.every((importer) => onlyExcalidraw(importer, getModuleInfo, visiting));
  excalidrawOnlyCache.set(id, only);
  return only;
}

// https://vite.dev/config/
export default defineConfig(async ({ mode }): Promise<UserConfig> => ({
  define: {
    __TERAX_BUILD_INFO__: JSON.stringify(buildInfo),
  },
  plugins: [
    babel({
      presets: [reactCompilerPreset({ target: "19" })],
    }),
    react(),
    tailwindcss(),
    excalidrawFonts(),
    excalidrawEnglishOnly(),
    // Module-graph inspector at /__inspect (who-imports-what, per-plugin
    // transforms). Opt-in via `pnpm dev:inspect`, never in a production build.
    ...(mode === "development" && inspectGraph
      ? [Inspect() as PluginOption]
      : []),
    ...(analyze
      ? [
          (await import("rollup-plugin-visualizer")).visualizer({
            filename: "stats.html",
            template: "treemap",
            gzipSize: true,
            brotliSize: true,
            open: true,
          }) as PluginOption,
        ]
      : []),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      // Shim keeps the ~117 kB CJS protocol package out of the bundle.
      "vscode-languageserver-protocol": path.resolve(
        __dirname,
        "./src/modules/lsp/lib/protocolShim.ts",
      ),
    },
  },
  build: {
    // Tauri uses Chromium on Windows; keep the release output deterministic.
    target:
      process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome120" : "es2022",
    chunkSizeWarningLimit: 1500,
    rolldownOptions: {
      input: {
        main: path.resolve(__dirname, "index.html"),
        settings: path.resolve(__dirname, "settings.html"),
        notes: path.resolve(__dirname, "notes.html"),
        "speech-bubble": path.resolve(__dirname, "speech-bubble.html"),
        "agent-flow": path.resolve(__dirname, "agent-flow.html"),
        sketch: path.resolve(__dirname, "sketch.html"),
        "terminal-lab": path.resolve(__dirname, "terminal-lab.html"),
        remote: path.resolve(__dirname, "remote.html"),
      },
      // Oxc drops `debugger` by default. These calls return undefined, so
      // marking them pure lets DCE strip them from production builds.
      treeshake: {
        manualPureFunctions: [
          "console.debug",
          "console.info",
          "console.trace",
        ],
      },
      output: {
        manualChunks(id: string, { getModuleInfo }) {
          // Vite's __vitePreload helper is a virtual module. Left to Rollup it
          // gets hoisted into whichever chunk it happens to land in (observed:
          // the 480kB streamdown chunk), and since every lazy importer pulls the
          // helper, that heavy chunk gets dragged into the eager startup graph.
          // Pin it to the always-eager react chunk so it costs nothing extra.
          if (id.includes("vite/preload-helper") || id.includes("/vite/dist/"))
            return "react";

          if (!id.includes("node_modules")) return null;

          // Ubiquitous styling utils used by `cn()` on nearly every eager
          // component. Left unassigned, Rollup absorbs them into whichever
          // feature chunk claims them first (observed: streamdown), dragging
          // that heavy chunk into the eager graph. Pin them to react (eager).
          if (
            id.includes("/clsx/") ||
            id.includes("/tailwind-merge/") ||
            id.includes("/class-variance-authority/")
          )
            return "react";

          // Each AI provider SDK in its own chunk so unused providers
          // don't bloat the initial load (lazy-imported in agent.ts).
          if (id.includes("@ai-sdk/anthropic")) return "ai-anthropic";
          if (id.includes("@ai-sdk/google")) return "ai-google";
          if (id.includes("@ai-sdk/openai-compatible"))
            return "ai-openai-compat";
          if (id.includes("@ai-sdk/openai")) return "ai-openai";
          if (id.includes("@ai-sdk/cerebras")) return "ai-cerebras";
          if (id.includes("@ai-sdk/groq")) return "ai-groq";
          if (id.includes("@ai-sdk/xai")) return "ai-xai";
          if (id.includes("@ai-sdk/")) return "ai-sdk-shared";

          // Lang packs and legacy modes are dynamically imported by
          // languageResolver; give each its own named chunk so they load on
          // demand instead of being glued into the codemirror core chunk.
          // (bundle audit, issue #551)
          {
            const m = id.match(/@codemirror\/lang-([\w-]+)/);
            if (m) return `cm-lang-${m[1]}`;
          }
          {
            const m = id.match(/@codemirror\/legacy-modes\/mode\/([\w-]+)/);
            if (m) return `cm-legacy-${m[1]}`;
          }
          if (
            id.includes("@codemirror/") ||
            id.includes("@uiw/codemirror") ||
            id.includes("@replit/codemirror")
          )
            return "codemirror";
          if (id.includes("/streamdown/") || id.includes("@streamdown/"))
            return "streamdown";
          if (
            id.includes("/react-dom/") ||
            id.includes("/react/") ||
            id.includes("/scheduler/")
          )
            // jotai/esm/react/ matches too; only the drawing uses it.
            return onlyExcalidraw(id, getModuleInfo) ? null : "react";
          if (id.includes("@radix-ui/") || id.includes("/radix-ui/"))
            return onlyExcalidraw(id, getModuleInfo) ? null : "radix";

          return null;
        },
      },
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  test: {
    // Agent worktrees live inside the checkout; their copy of the suite is not
    // this checkout's, and running it doubled the count with foreign failures.
    exclude: [...configDefaults.exclude, ".claude/**"],
  },
}));
