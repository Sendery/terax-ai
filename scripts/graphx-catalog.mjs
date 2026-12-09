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

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ENGINE_PATH = path.join(root, "public/graphx/engine.js");
export const ICONS_PATH = path.join(root, "src/modules/sketch/lib/graphxIcons.json");

/** The object literal that starts at `start` (its opening brace), as text. */
function objectAt(source, start) {
  let depth = 0;
  let quote = null;
  for (let i = start; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error("Unterminated object in the GraphX engine");
}

/** The engine's icon paths by kind: `GraphX.icons`. */
export function engineIcons(source) {
  const marker = source.indexOf("={service:\"M");
  if (marker < 0) throw new Error("GraphX icons not found in the engine");
  const literal = objectAt(source, marker + 1);
  const icons = JSON.parse(literal.replace(/([{,])([a-zA-Z_][\w-]*):/g, '$1"$2":'));
  return icons;
}

/** The ids of the engine's shape registry (the shapes `shape` accepts). */
export function engineShapes(source) {
  const start = source.indexOf(",p={rect:L(");
  if (start < 0) throw new Error("GraphX shape registry not found in the engine");
  const end = source.indexOf("const qt=", start);
  const segment = source.slice(start, end > start ? end : start + 60000);
  const keys = new Set();
  for (const m of segment.matchAll(/[{,]\s*("?)([a-z][a-z0-9-]*)\1:L\(/g)) keys.add(m[2]);
  for (const m of segment.matchAll(/\bp(?:\.([a-z][a-z0-9]*)|\["([a-z0-9-]+)"\])=/g))
    keys.add(m[1] || m[2]);
  return [...keys].sort();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const source = readFileSync(ENGINE_PATH, "utf8");
  const icons = engineIcons(source);
  writeFileSync(ICONS_PATH, `${JSON.stringify(icons, null, 2)}\n`);
  console.log(`${Object.keys(icons).length} icons, ${engineShapes(source).length} shapes`);
}
