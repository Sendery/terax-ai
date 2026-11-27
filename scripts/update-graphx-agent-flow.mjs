#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const [dist, commit] = process.argv.slice(2);
if (!dist || !/^[a-f0-9]{40}$/.test(commit ?? "")) {
  console.error("Usage: node scripts/update-graphx-agent-flow.mjs <GraphX agent-flow dist> <full GraphX commit>");
  process.exit(2);
}
const destination = fileURLToPath(new URL("../vendor/graphx-agent-flow/", import.meta.url));
const expected = ["index.mjs", "index.d.mts", "FlowCanvas.d.ts", "types.d.ts", "layout.d.ts", "signals.d.ts", "agent-flow.css"];
const manifest = JSON.parse(fs.readFileSync(path.join(dist, "manifest.json"), "utf8"));
if (typeof manifest.version !== "string" || !manifest.files) {
  throw new Error("Invalid GraphX build manifest");
}
const files = expected.map((name) => {
  const content = fs.readFileSync(path.join(dist, name));
  const sha = createHash("sha256").update(content).digest("hex");
  if (sha !== manifest.files[name]) throw new Error("GraphX build hash mismatch: " + name);
  return [name, content];
});
const pin = {
  repository: "https://github.com/Sendery/graphx",
  commit,
  version: manifest.version,
  files: Object.fromEntries(expected.map((name) => [name, manifest.files[name]])),
};
fs.mkdirSync(destination, { recursive: true });
for (const [name, content] of files) fs.writeFileSync(path.join(destination, name), content);
fs.writeFileSync(path.join(destination, "PIN.json"), JSON.stringify(pin, null, 2) + "\n");
console.log("Imported GraphX Agent Flow " + manifest.version + " at " + commit);
