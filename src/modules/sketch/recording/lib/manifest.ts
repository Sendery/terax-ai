/**
 * A finished recording on disk: one folder under `sketch-recordings/` with a
 * manifest and the files it names. The manifest is what agents and the send
 * step read; the Rust side lists the folder and only ever hands out paths to
 * the files below.
 */
import { formatClock } from "@/modules/sketch/recording/lib/clock";
import type { SpeechSegment } from "@/modules/sketch/recording/lib/transcript";

export const RECORDING_FILES = {
  manifest: "manifest.json",
  gif: "recording.gif",
  audio: "audio.wav",
  first: "first.png",
  last: "last.png",
  actions: "actions.json",
  actionsText: "actions.txt",
  transcript: "transcript.json",
  transcriptText: "transcript.txt",
} as const;

export type RecordingFile =
  (typeof RECORDING_FILES)[keyof typeof RECORDING_FILES];

export type SendTarget = "ai" | "clipboard";
export type ChangesChoice = "permanent" | "temporary";

export type TranscriptState =
  /** Waiting for the main window to transcribe it. */
  | "pending"
  | "done"
  /** Speech was recorded but dictation is not set up. */
  | "unavailable"
  | "failed"
  /** No audio, or no speech in it. */
  | "none";

export type RecordingManifest = {
  version: 1;
  status: "recording" | "ready";
  id: string;
  sketchId: string;
  title: string;
  /** ISO time the recording started. */
  startedAt: string;
  durationMs: number;
  gif: { frames: number; width: number; height: number; bytes: number } | null;
  /** Recording time of each GIF frame. */
  frameTimes: number[];
  audio: { durationMs: number; startMs: number; sampleRate: number } | null;
  /** Why there is no audio. */
  audioNote?: string;
  segments: SpeechSegment[];
  transcript: { state: TranscriptState; engine?: string; note?: string };
  actions: { count: number; dropped: number };
  changes: ChangesChoice | null;
  sentTo: SendTarget[];
};

/** Paths of a recording's files, as the Rust side lists them (only files that exist). */
export type RecordingPaths = Partial<
  Record<keyof typeof RECORDING_FILES, string>
> & {
  dir: string;
};

export function manifestSummary(manifest: RecordingManifest): string {
  const parts = [`${formatClock(manifest.durationMs)} long`];
  if (manifest.gif) parts.push(`${manifest.gif.frames} frames`);
  parts.push(manifest.audio ? "with sound" : "without sound");
  if (manifest.transcript.state === "done") parts.push("transcribed");
  return parts.join(", ");
}

function transcriptNote(manifest: RecordingManifest): string | null {
  const { state, note, engine } = manifest.transcript;
  if (state === "done") return engine ? `Transcribed with ${engine}.` : null;
  if (state === "pending") return "The transcript is not ready yet.";
  if (state === "none")
    return manifest.audio
      ? "Nothing was said."
      : (manifest.audioNote ?? "No sound was recorded.");
  return note ?? "There is no transcript.";
}

/**
 * The recording as text for a reader: what it is, where its files are, the
 * transcript and the action log, each line timed from the start.
 */
export function recordingText(
  manifest: RecordingManifest,
  paths: RecordingPaths,
  transcript: string | null,
  actions: string,
): string {
  const lines = [
    `Recording of the drawing "${manifest.title}" (${manifestSummary(manifest)}), started ${manifest.startedAt}.`,
    "Times are from the start of the recording; the GIF frames, the transcript and the actions share them.",
    "",
    "Files:",
  ];
  if (paths.gif && manifest.gif)
    lines.push(
      `- Animated GIF, ${manifest.gif.width}x${manifest.gif.height}: ${paths.gif}`,
    );
  if (paths.last) lines.push(`- Last frame (PNG): ${paths.last}`);
  if (paths.audio && manifest.audio)
    lines.push(`- Audio (WAV, 16 kHz mono): ${paths.audio}`);
  lines.push(`- Folder: ${paths.dir}`, "", "Transcript:");
  const note = transcriptNote(manifest);
  if (transcript?.trim() && manifest.transcript.state === "done")
    lines.push(transcript.trimEnd());
  if (note) lines.push(`(${note})`);
  lines.push("", "Actions on the drawing:", actions.trimEnd());
  return `${lines.join("\n")}\n`;
}

/** The message the AI chat is opened with; the files come as attachments. */
export function aiPrompt(
  manifest: RecordingManifest,
  attached: string[],
): string {
  const with_ = attached.length ? ` Attached: ${attached.join(", ")}.` : "";
  return `Here is a recording of me explaining the drawing "${manifest.title}" (${manifestSummary(manifest)}).${with_} `;
}
