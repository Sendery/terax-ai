/**
 * Exports leave the webview as files: Rust keeps them in a private cache
 * directory (`sketch_export_persist`) and copies one to a path the user chose
 * (`sketch_export_copy`), because bridge frames are too small for the bytes.
 */

import { native } from "@/modules/ai/lib/native";
import { checkWritableCanonical } from "@/modules/ai/lib/security";
import { invoke } from "@tauri-apps/api/core";

export type ExportFileType =
  | "png"
  | "svg"
  | "excalidraw"
  | "mermaid"
  | "graphx";

export type PersistedExport = { path: string; name: string; bytes: number };

export const EXPORT_EXTENSIONS: Record<ExportFileType, string> = {
  png: "png",
  svg: "svg",
  excalidraw: "excalidraw",
  mermaid: "mmd",
  graphx: "graphx",
};

export function persistExport(
  fileType: ExportFileType,
  bytes: Uint8Array,
): Promise<PersistedExport> {
  return invoke<PersistedExport>("sketch_export_persist", bytes, {
    headers: { "x-sketch-export": fileType },
  });
}

/**
 * Copies a cached export to `path` after the same checks the agent's file
 * writes pass (protected and secret paths refused, symlinks resolved); Rust
 * then requires an authorized workspace folder and the matching extension.
 */
export async function copyExport(
  exported: PersistedExport,
  path: string,
  fileType: ExportFileType,
): Promise<PersistedExport> {
  const extension = `.${EXPORT_EXTENSIONS[fileType]}`;
  if (!path.toLowerCase().endsWith(extension))
    throw new Error(`A ${fileType} export is written to a ${extension} file`);
  const safety = await checkWritableCanonical(path, native.canonicalize);
  if (!safety.ok) throw new Error(safety.reason);
  return invoke<PersistedExport>("sketch_export_copy", {
    name: exported.name,
    path: safety.canonical,
  });
}
