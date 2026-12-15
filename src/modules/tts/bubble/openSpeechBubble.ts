import {
  BUBBLE_ACTION,
  BUBBLE_CLOSED,
  BUBBLE_LABEL,
  BUBBLE_PLAYBACK,
  type BubblePlayback,
  parseBubbleAction,
} from "@/modules/tts/bubble/protocol";
import type { TtsLanguage } from "@/modules/tts/lib/engines";
import { findVoice } from "@/modules/tts/lib/presets";
import { hydrateVoicesState } from "@/modules/tts/lib/store";
import { speakText, togglePauseSpeaking } from "@/modules/tts/lib/useSpeaker";
import { useTtsStore } from "@/modules/tts/store/ttsStore";
import { invoke } from "@tauri-apps/api/core";
import { emitTo } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

let listeners: Promise<void> | null = null;
let active: AbortController | null = null;

function publish(playback: BubblePlayback): void {
  void emitTo(BUBBLE_LABEL, BUBBLE_PLAYBACK, playback).catch(() => {});
}

function stop(): void {
  const reading = active;
  active = null;
  reading?.abort();
  publish({ phase: "idle" });
}

async function play(text: string, voiceId: string, language: TtsLanguage): Promise<void> {
  active?.abort();
  const reading = new AbortController();
  active = reading;
  publish({ phase: "loading" });
  let unsubscribe: (() => void) | undefined;
  try {
    const { profiles } = await hydrateVoicesState({ readOnly: true });
    if (active !== reading) return;
    const voice = findVoice(profiles, voiceId);
    if (!voice || voice.language !== language) {
      throw new Error("This voice is no longer available. Choose another voice.");
    }
    let phase: BubblePlayback["phase"] = "loading";
    unsubscribe = useTtsStore.subscribe((next, prev) => {
      if (active !== reading) {
        unsubscribe?.();
        return;
      }
      const updated = next.paused ? "paused" : next.speaking ? "playing" : "idle";
      if (next.speaking || prev.speaking || next.error) {
        if (phase !== updated || next.error !== prev.error) {
          phase = updated;
          publish({ phase, error: next.error ?? undefined });
        }
        if (phase === "idle") {
          active = null;
          unsubscribe?.();
        }
      }
    });
    reading.signal.addEventListener("abort", unsubscribe, { once: true });
    const result = await speakText(text, {
      profile: voice,
      remember: false,
      signal: reading.signal,
    });
    if (result || active !== reading) return;
    stop();
  } catch (error) {
    if (active !== reading) return;
    active = null;
    publish({
      phase: "idle",
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    if (active !== reading) unsubscribe?.();
  }
}

async function listenForBubble(): Promise<void> {
  const main = getCurrentWindow();
  const unlistenClose = await main.listen(BUBBLE_CLOSED, stop);
  try {
    await main.listen<unknown>(BUBBLE_ACTION, ({ payload }) => {
      const action = parseBubbleAction(payload);
      if (!action) return;
      if (action.type === "stop") stop();
      if (action.type === "toggle" && active) togglePauseSpeaking();
      if (action.type === "play") void play(action.text, action.voiceId, action.language);
    });
  } catch (error) {
    unlistenClose();
    throw error;
  }
}

export async function openSpeechBubble(): Promise<void> {
  listeners ??= listenForBubble().catch((error: unknown) => {
    listeners = null;
    throw error;
  });
  await listeners;
  await invoke("open_speech_bubble");
}
