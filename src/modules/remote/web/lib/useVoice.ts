import type {
  RemoteTranscribePayload,
  RemoteTranscribeResult,
} from "@/modules/remote/lib/protocol";
import type { RemoteApi } from "@/modules/remote/web/api";
import { companion } from "@/modules/remote/web/lib/companion";
import {
  type Recorder,
  startRecorder,
} from "@/modules/remote/web/lib/recorder";
import { planSpeech, runSpeech } from "@/modules/remote/web/lib/speech";
import { useCallback, useEffect, useRef, useState } from "react";

export type VoicePhase =
  | "idle"
  | "starting"
  | "holding"
  | "locked"
  | "transcribing";

const WAVE_BARS = 28;
const WAVE_TICK_MS = 90;

/**
 * Dictation for a text field: record (held or locked), then have the take
 * transcribed and hand the text back. The desktop transcribes it, or the
 * companion app's own model when the phone's Settings chose it (each falls
 * back to the other, see `planSpeech`). It never sends anything on its own;
 * the caller puts the text in the field for review.
 */
export function useVoice(api: RemoteApi, onText: (text: string) => void) {
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState(0);
  const [wave, setWave] = useState<number[]>([]);
  const recorder = useRef<Recorder | null>(null);
  const wanted = useRef(false);
  const latestText = useRef(onText);
  latestText.current = onText;

  const begin = useCallback(async (locked: boolean) => {
    if (recorder.current) return;
    wanted.current = true;
    setError(null);
    setPhase("starting");
    try {
      const take = await startRecorder();
      if (!wanted.current) {
        take.cancel();
        setPhase("idle");
        return;
      }
      recorder.current = take;
      setStartedAt(Date.now());
      setWave([]);
      setPhase(locked ? "locked" : "holding");
    } catch (failure) {
      wanted.current = false;
      setPhase("idle");
      setError(
        failure instanceof Error && failure.name === "NotAllowedError"
          ? "Microphone permission was denied"
          : failure instanceof Error
            ? failure.message
            : "The microphone is not available",
      );
    }
  }, []);

  const lock = useCallback(() => {
    setPhase((p) => (p === "holding" ? "locked" : p));
  }, []);

  const cancel = useCallback(() => {
    wanted.current = false;
    recorder.current?.cancel();
    recorder.current = null;
    setPhase("idle");
  }, []);

  const finish = useCallback(async () => {
    wanted.current = false;
    const take = recorder.current;
    recorder.current = null;
    if (!take) {
      setPhase("idle");
      return;
    }
    setPhase("transcribing");
    try {
      const wav = await take.stop();
      const plan = planSpeech(companion.speech().dictation);
      const result = await runSpeech(plan, async (mode) => {
        if (mode === "edge") return companion.transcribe(wav);
        const blob = new Blob([wav.buffer as ArrayBuffer], {
          type: "audio/wav",
        });
        const upload = await api.upload(blob, "audio/wav");
        const payload: RemoteTranscribePayload = { uploadId: upload.uploadId };
        return api.call<RemoteTranscribeResult>(
          "remote.voice.transcribe",
          payload,
        );
      });
      const text = result.text.trim();
      if (text) latestText.current(text);
      else setError("Nothing was heard");
    } catch (failure) {
      setError(
        failure instanceof Error && failure.message
          ? failure.message
          : "The recording could not be transcribed",
      );
    } finally {
      setPhase("idle");
    }
  }, [api]);

  const recording = phase === "holding" || phase === "locked";
  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => {
      const level = recorder.current?.level() ?? 0;
      setWave((bars) => [...bars.slice(-(WAVE_BARS - 1)), level]);
    }, WAVE_TICK_MS);
    return () => clearInterval(timer);
  }, [recording]);

  useEffect(() => () => recorder.current?.cancel(), []);

  return {
    phase,
    recording,
    error,
    clearError: () => setError(null),
    startedAt,
    wave,
    begin,
    lock,
    cancel,
    finish,
  };
}

export type Voice = ReturnType<typeof useVoice>;
