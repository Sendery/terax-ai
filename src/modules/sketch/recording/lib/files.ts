/**
 * A recording's folder, through the Rust side (`sketch_recording_*`): only
 * the file names in `RECORDING_FILES`, each checked by content there.
 */
import {
  RECORDING_FILES,
  type RecordingFile,
  type RecordingManifest,
  type RecordingPaths,
} from "@/modules/sketch/recording/lib/manifest";
import { invoke } from "@tauri-apps/api/core";

export type RecordingEntry = {
  id: string;
  dir: string;
  manifest: RecordingManifest | null;
  files: Partial<Record<keyof typeof RECORDING_FILES, string>>;
  bytes: number;
};

export function beginRecording(): Promise<{ id: string; dir: string }> {
  return invoke("sketch_recording_begin");
}

export function writeRecordingFile(
  id: string,
  file: RecordingFile,
  bytes: Uint8Array,
): Promise<number> {
  return invoke<number>("sketch_recording_write", bytes, {
    headers: { "x-recording-id": id, "x-recording-file": file },
  });
}

export function writeRecordingText(
  id: string,
  file: RecordingFile,
  text: string,
): Promise<number> {
  return writeRecordingFile(id, file, new TextEncoder().encode(text));
}

export function writeManifest(manifest: RecordingManifest): Promise<number> {
  return writeRecordingText(
    manifest.id,
    RECORDING_FILES.manifest,
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
}

export async function readRecordingFile(
  id: string,
  file: RecordingFile,
): Promise<Uint8Array> {
  return new Uint8Array(
    await invoke<ArrayBuffer>("sketch_recording_read", { id, file }),
  );
}

export async function readRecordingText(
  id: string,
  file: RecordingFile,
): Promise<string> {
  return new TextDecoder().decode(await readRecordingFile(id, file));
}

export function discardRecording(id: string): Promise<void> {
  return invoke("sketch_recording_discard", { id });
}

export function listRecordings(limit?: number): Promise<RecordingEntry[]> {
  return invoke("sketch_recording_list", { limit });
}

export function getRecording(id: string): Promise<RecordingEntry> {
  return invoke("sketch_recording_get", { id });
}

export function pathsOf(entry: RecordingEntry): RecordingPaths {
  return { ...entry.files, dir: entry.dir };
}
