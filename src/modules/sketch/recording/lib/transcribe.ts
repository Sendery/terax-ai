/**
 * Transcribes a finished recording with the engine dictation is set to, one
 * speech segment at a time so each line keeps its place on the timeline.
 * Runs in the main window, which holds the API keys and the local engine's
 * idle timer; a drawing's own window asks it through `mainRequests.ts`.
 */
import { STT_PROVIDER_LABELS } from "@/modules/ai/config";
import { transcribeAudio } from "@/modules/ai/lib/stt";
import { useChatStore } from "@/modules/ai/store/chatStore";
import { usePreferencesStore } from "@/modules/settings/preferences";
import {
  readRecordingFile,
  readRecordingText,
  writeManifest,
  writeRecordingText,
} from "@/modules/sketch/recording/lib/files";
import {
  RECORDING_FILES,
  type RecordingManifest,
} from "@/modules/sketch/recording/lib/manifest";
import {
  formatTranscript,
  joinSegments,
  sampleRange,
  type TranscriptLine,
  transcriptionAvailability,
} from "@/modules/sketch/recording/lib/transcript";
import { readWav16 } from "@/modules/sketch/recording/lib/wav";
import { STT_MODEL_ENGINE, STT_MODEL_LABELS } from "@/modules/stt/lib/catalog";
import {
  cancelTranscriberIdleStop,
  resolveTranscriber,
  scheduleTranscriberIdleStop,
  transcribePcm,
} from "@/modules/stt/lib/client";
import { sttNative, transcriberStatusOf } from "@/modules/stt/lib/native";
import {
  dictionaryContext,
  finishDictation,
  modeQuery,
} from "@/modules/stt/lib/postprocess";
import { encodeWav16 } from "@/modules/tts/lib/wav";

export async function readManifest(id: string): Promise<RecordingManifest> {
  const manifest = JSON.parse(
    await readRecordingText(id, RECORDING_FILES.manifest),
  ) as RecordingManifest;
  if (manifest?.version !== 1 || manifest.id !== id)
    throw new Error("The recording's manifest is not one Terax wrote");
  return manifest;
}

async function localInstalled(): Promise<boolean> {
  const model = usePreferencesStore.getState().sttLocalModel;
  try {
    return (
      transcriberStatusOf(await sttNative.status(), STT_MODEL_ENGINE[model])
        ?.installed ?? false
    );
  } catch {
    return false;
  }
}

type Transcriber = (pcm: Float32Array) => Promise<string>;

/** One segment through the engine dictation is set to, tidied the way dictation tidies. */
async function makeTranscriber(): Promise<{
  transcribe: Transcriber;
  done: () => void;
}> {
  const prefs = usePreferencesStore.getState();
  if (prefs.sttProvider === "local") {
    cancelTranscriberIdleStop();
    const endpoint = await resolveTranscriber(
      prefs.sttLocalModel,
      prefs.sttDevice,
    );
    const context = dictionaryContext(prefs.sttDictionary);
    return {
      transcribe: async (pcm) => {
        const { text } = await transcribePcm(endpoint, pcm, {
          model: prefs.sttLocalModel,
          language: prefs.sttLanguage,
          ...modeQuery(prefs.sttMode),
          context,
        });
        return finishDictation([text], prefs.sttMode, prefs.sttDictionary);
      },
      done: () =>
        scheduleTranscriberIdleStop(
          prefs.sttLocalModel,
          prefs.ttsIdleStopMinutes,
        ),
    };
  }
  const keys = useChatStore.getState().apiKeys;
  return {
    transcribe: (pcm) =>
      transcribeAudio(
        new Blob([encodeWav16(pcm, 16_000) as Uint8Array<ArrayBuffer>], {
          type: "audio/wav",
        }),
        prefs.sttProvider,
        keys,
        {
          groqSttModel: prefs.groqSttModel,
          whispercppBaseURL: prefs.whispercppBaseURL,
        },
      ),
    done: () => undefined,
  };
}

function engineLabel(): string {
  const prefs = usePreferencesStore.getState();
  return prefs.sttProvider === "local"
    ? STT_MODEL_LABELS[prefs.sttLocalModel]
    : STT_PROVIDER_LABELS[prefs.sttProvider];
}

/**
 * Writes `transcript.json` and `transcript.txt` and records the outcome in
 * the manifest, which it returns. A recording with nothing to transcribe,
 * or with dictation not set up, gets a manifest that says why.
 */
export async function transcribeRecording(
  id: string,
  onProgress?: (done: number, total: number) => void,
): Promise<RecordingManifest> {
  const manifest = await readManifest(id);
  if (!manifest.audio || !manifest.segments.length) {
    manifest.transcript = { state: "none" };
    await writeManifest(manifest);
    return manifest;
  }
  const prefs = usePreferencesStore.getState();
  const label = engineLabel();
  const providerKey =
    prefs.sttProvider === "openai" || prefs.sttProvider === "groq"
      ? useChatStore.getState().apiKeys[prefs.sttProvider]
      : null;
  const availability = transcriptionAvailability({
    provider: prefs.sttProvider,
    hasKey: !!providerKey,
    localInstalled:
      prefs.sttProvider === "local" ? await localInstalled() : true,
    engineLabel: label,
  });
  if (!availability.ok) {
    manifest.transcript = { state: "unavailable", note: availability.reason };
    await writeManifest(manifest);
    return manifest;
  }
  try {
    const { samples, sampleRate } = readWav16(
      await readRecordingFile(id, RECORDING_FILES.audio),
    );
    const segments = joinSegments(manifest.segments);
    const engine = await makeTranscriber();
    const lines: TranscriptLine[] = [];
    try {
      for (const [index, segment] of segments.entries()) {
        onProgress?.(index, segments.length);
        const [from, to] = sampleRange(
          segment,
          manifest.audio.startMs,
          sampleRate,
          samples.length,
        );
        if (to - from < sampleRate / 10) continue;
        const text = await engine.transcribe(samples.slice(from, to));
        lines.push({ ...segment, text: text.trim() });
      }
      onProgress?.(segments.length, segments.length);
    } finally {
      engine.done();
    }
    await writeRecordingText(
      id,
      RECORDING_FILES.transcript,
      `${JSON.stringify({ engine: label, lines }, null, 1)}\n`,
    );
    await writeRecordingText(
      id,
      RECORDING_FILES.transcriptText,
      formatTranscript(lines),
    );
    manifest.transcript = { state: "done", engine: label };
  } catch (error) {
    manifest.transcript = {
      state: "failed",
      engine: label,
      note: `The transcript failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  await writeManifest(manifest);
  return manifest;
}
