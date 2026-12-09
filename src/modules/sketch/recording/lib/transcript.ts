/**
 * The recording's transcript: the speech segments the recorder cut at
 * pauses, each placed on the recording's timeline, transcribed with the
 * engine dictation uses.
 */
import type { SttProvider } from "@/modules/ai/config";
import { formatClock } from "@/modules/sketch/recording/lib/clock";

export type SpeechSegment = { startMs: number; endMs: number };
export type TranscriptLine = SpeechSegment & { text: string };

/** Segments closer than this, and short enough together, go to the engine as one. */
const JOIN_GAP_MS = 1200;
const JOIN_MAX_MS = 25_000;

/**
 * Fewer, longer requests: neighbouring segments are joined while the gap
 * between them is short and the result stays well under the engine's cap.
 */
export function joinSegments(
  segments: readonly SpeechSegment[],
): SpeechSegment[] {
  const out: SpeechSegment[] = [];
  for (const segment of [...segments].sort((a, b) => a.startMs - b.startMs)) {
    const last = out[out.length - 1];
    if (
      last &&
      segment.startMs - last.endMs <= JOIN_GAP_MS &&
      segment.endMs - last.startMs <= JOIN_MAX_MS
    ) {
      last.endMs = Math.max(last.endMs, segment.endMs);
      continue;
    }
    out.push({ ...segment });
  }
  return out;
}

/** The sample range of a segment in audio that started at `audioStartMs`. */
export function sampleRange(
  segment: SpeechSegment,
  audioStartMs: number,
  sampleRate: number,
  totalSamples: number,
): [number, number] {
  const toSample = (ms: number) =>
    Math.min(
      totalSamples,
      Math.max(0, Math.round(((ms - audioStartMs) * sampleRate) / 1000)),
    );
  return [toSample(segment.startMs), toSample(segment.endMs)];
}

export function formatTranscript(lines: readonly TranscriptLine[]): string {
  const spoken = lines.filter((line) => line.text.trim());
  if (!spoken.length) return "Nothing was said.\n";
  return `${spoken.map((line) => `[${formatClock(line.startMs)}] ${line.text.trim()}`).join("\n")}\n`;
}

export type TranscriptionAvailability =
  | { ok: true; engine: string }
  | { ok: false; reason: string };

export type TranscriptionInputs = {
  provider: SttProvider;
  /** Whether the provider's API key is set (OpenAI, Groq). */
  hasKey: boolean;
  /** Whether Terax's own dictation model is installed (provider `local`). */
  localInstalled: boolean;
  engineLabel: string;
};

/**
 * Whether the engine dictation uses can transcribe the recording, and if not,
 * what to do in Settings so it can.
 */
export function transcriptionAvailability(
  inputs: TranscriptionInputs,
): TranscriptionAvailability {
  const { provider, engineLabel } = inputs;
  if (provider === "local" && !inputs.localInstalled)
    return {
      ok: false,
      reason:
        "No transcript: the dictation model is not installed. Install it in Settings, Dictation, or choose another dictation engine there.",
    };
  if ((provider === "openai" || provider === "groq") && !inputs.hasKey)
    return {
      ok: false,
      reason: `No transcript: dictation uses ${engineLabel}, which needs an API key. Add it in Settings, Models, or choose another dictation engine in Settings, Dictation.`,
    };
  return { ok: true, engine: engineLabel };
}
