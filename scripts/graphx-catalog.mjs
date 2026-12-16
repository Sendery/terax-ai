/**
 * Reads what the bundled GraphX engine knows (its icon paths and its shape
 * registry) straight from `public/graphx/engine.js`, so the drawing library
 * and the tests that hold it to the engine never guess. Run it after updating
 * the engine: `node scripts/graphx-catalog.mjs` rewrites
 * `src/modules/sketch/lib/graphxIcons.json`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ENGINE_PATH = path.join(root, "public/graphx/engine.js");
export const ICONS_PATH = path.join(root, "src/modules/sketch/lib/graphxIcons.json");

// Read the public registry of the trusted bundled engine. Minifier symbols
// change between builds even when the registry stays compatible.
function loadEngine(source) {
  const context = { setTimeout, clearTimeout };
  context.window = context.self = context;
  vm.runInNewContext(source, context, { timeout: 30000 });
  return context.GraphX;
}

export function engineIcons(source) {
  const icons = loadEngine(source)?.icons;
  if (!icons || !Object.keys(icons).length) throw new Error("Missing GraphX icons");
  return { ...icons };
}

export function engineShapes(source) {
  const names = loadEngine(source)?.shapes?.names;
  if (!Array.isArray(names) || !names.length) throw new Error("Missing GraphX shapes");
  return [...names].sort();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const source = readFileSync(ENGINE_PATH, "utf8");
  const icons = engineIcons(source);
  writeFileSync(ICONS_PATH, `${JSON.stringify(icons, null, 2)}\n`);
  console.log(`${Object.keys(icons).length} icons, ${engineShapes(source).length} shapes`);
}
