/**
 * Recordings as agents read them (`sketch.recordings`, `sketch.recording`).
 * Paths come from the Rust listing, never from the manifest; the texts are
 * cut short so an answer stays well under the bridge's frame limit.
 */
import type { RecordingEntry } from "@/modules/sketch/recording/lib/files";

export const AGENT_TEXT_MAX_CHARS = 24 * 1024;
const RECORDING_ID = /^rec-\d{1,20}-\d{1,20}-\d{1,20}$/;

export function isRecordingId(value: string): boolean {
  return RECORDING_ID.test(value);
}

export function recordingSummary(entry: RecordingEntry) {
  const manifest = entry.manifest;
  if (manifest?.status !== "ready")
    return {
      recordingId: entry.id,
      state: "unfinished" as const,
      bytes: entry.bytes,
    };
  return {
    recordingId: entry.id,
    state: "ready" as const,
    sketchId: manifest.sketchId,
    title: manifest.title,
    startedAt: manifest.startedAt,
    durationMs: manifest.durationMs,
    frames: manifest.gif?.frames ?? 0,
    sound: !!manifest.audio,
    transcript: manifest.transcript.state,
    actions: manifest.actions.count,
    changes: manifest.changes ?? "permanent",
    sentTo: manifest.sentTo,
    bytes: entry.bytes,
  };
}

function cut(text: string | null): { text: string | null; truncated: boolean } {
  if (text === null) return { text: null, truncated: false };
  if (text.length <= AGENT_TEXT_MAX_CHARS) return { text, truncated: false };
  return { text: text.slice(0, AGENT_TEXT_MAX_CHARS), truncated: true };
}

export function recordingDetail(
  entry: RecordingEntry,
  texts: { transcript: string | null; actions: string | null },
) {
  const manifest = entry.manifest;
  const transcript = cut(texts.transcript);
  const actions = cut(texts.actions);
  return {
    ...recordingSummary(entry),
    dir: entry.dir,
    paths: entry.files,
    gif: manifest?.gif ?? null,
    frameTimesMs: manifest?.frameTimes ?? [],
    audio: manifest?.audio ?? null,
    audioNote: manifest?.audioNote,
    transcriptNote: manifest?.transcript.note,
    transcriptEngine: manifest?.transcript.engine,
    transcriptText: transcript.text,
    transcriptTruncated: transcript.truncated,
    actionLog: actions.text,
    actionLogTruncated: actions.truncated,
    actionsDropped: manifest?.actions.dropped ?? 0,
    usage:
      "frameTimesMs are milliseconds from the start of the recording; each transcript and action log line starts with its time from the start as m:ss, so the three line up. Read the GIF or the PNGs from their paths to see the drawing.",
  };
}
