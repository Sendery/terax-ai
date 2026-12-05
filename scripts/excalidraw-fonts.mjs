/**
 * Serves Excalidraw's drawing fonts from the app instead of its CDN, which the
 * CSP blocks anyway. Only the Latin families ship: the hand-drawn and normal
 * fonts and the code font of the font picker, plus the three that older
 * drawings use. The 12 MB Chinese/Japanese/Korean set (Xiaolai) stays out;
 * those characters fall back to the system font.
 *
 * Excalidraw asks for `<EXCALIDRAW_ASSET_PATH>fonts/<Family>/<file>.woff2`;
 * the drawing module sets the path to `/excalidraw/`. The UI font (Assistant)
 * comes through Excalidraw's own CSS and is bundled by Vite with it.
 *
 * `excalidrawEnglishOnly` drops Excalidraw's 54 interface translations
 * (about 1.7 MB): Terax is in English and the drawing has no language menu.
 */
import { createReadStream, existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const EXCALIDRAW_FONT_FAMILIES = [
  "Excalifont",
  "Nunito",
  "ComicShanns",
  "Lilita",
  // Older drawings: the previous hand-drawn font, Helvetica and Cascadia.
  "Virgil",
  "Liberation",
  "Cascadia",
];

const PREFIX = "/excalidraw/fonts/";

function fontsDir(root) {
  return path.join(root, "node_modules", "@excalidraw", "excalidraw", "dist", "prod", "fonts");
}

/** `Family/file.woff2` for every font that ships. */
export function listExcalidrawFonts(root) {
  const dir = fontsDir(root);
  if (!existsSync(dir)) return [];
  return EXCALIDRAW_FONT_FAMILIES.flatMap((family) => {
    const folder = path.join(dir, family);
    if (!existsSync(folder)) return [];
    return readdirSync(folder)
      .filter((name) => name.endsWith(".woff2"))
      .map((name) => `${family}/${name}`);
  });
}

/** The font a request asks for, or null when it is not one that ships. */
export function resolveExcalidrawFont(root, url) {
  const pathname = decodeURIComponent((url ?? "").split("?")[0]);
  if (!pathname.startsWith(PREFIX)) return null;
  const relative = pathname.slice(PREFIX.length);
  const [family, file, ...rest] = relative.split("/");
  if (rest.length || !file || !EXCALIDRAW_FONT_FAMILIES.includes(family)) return null;
  if (!/^[\w.-]+\.woff2$/.test(file)) return null;
  const full = path.join(fontsDir(root), family, file);
  return existsSync(full) ? full : null;
}

export function excalidrawFonts() {
  let root = process.cwd();
  return {
    name: "terax-excalidraw-fonts",
    configResolved(config) {
      root = config.root;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith(PREFIX)) return next();
        const file = resolveExcalidrawFont(root, req.url);
        if (!file) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader("Content-Type", "font/woff2");
        res.setHeader("Cache-Control", "max-age=31536000, immutable");
        createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const font of listExcalidrawFonts(root)) {
        this.emitFile({
          type: "asset",
          fileName: `excalidraw/fonts/${font}`,
          source: readFileSync(path.join(fontsDir(root), font)),
        });
      }
    },
  };
}

const LOCALE_STUB = "\0terax-excalidraw-locale";

/** Whether an import from Excalidraw's bundle is a translation Terax never loads. */
export function isDroppedExcalidrawLocale(source, importer) {
  if (!importer?.replace(/\\/g, "/").includes("/@excalidraw/excalidraw/dist/")) return false;
  const match = /^\.\/locales\/([\w-]+?)-[A-Z0-9]{8}\.js$/.exec(source);
  return !!match && match[1] !== "en" && match[1] !== "percentages";
}

export function excalidrawEnglishOnly() {
  return {
    name: "terax-excalidraw-english-only",
    enforce: "pre",
    resolveId(source, importer) {
      return isDroppedExcalidrawLocale(source, importer) ? LOCALE_STUB : null;
    },
    load(id) {
      // An empty translation: Excalidraw falls back to English for every key.
      return id === LOCALE_STUB ? "export default {};" : null;
    },
  };
}
