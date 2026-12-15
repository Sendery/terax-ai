import { DEFAULT_MAX_TOTAL } from "@/modules/tts/lib/chunk";
import { isTtsLanguage, type TtsLanguage } from "@/modules/tts/lib/engines";

export const BUBBLE_LABEL = "speech-bubble";
export const BUBBLE_ACTION = "terax:bubble-action";
export const BUBBLE_PLAYBACK = "terax:bubble-playback";
export const BUBBLE_CLOSED = "terax:bubble-closed";

export type BubbleAction =
  | { type: "play"; text: string; language: TtsLanguage; voiceId: string }
  | { type: "toggle" }
  | { type: "stop" };

export type BubblePlayback = {
  phase: "idle" | "loading" | "playing" | "paused";
  error?: string;
};

export function parseBubbleAction(value: unknown): BubbleAction | null {
  if (!value || typeof value !== "object" || !("type" in value)) return null;
  if (value.type === "toggle" || value.type === "stop") return { type: value.type };
  if (
    value.type !== "play" ||
    !("text" in value) ||
    typeof value.text !== "string" ||
    value.text.length > DEFAULT_MAX_TOTAL ||
    !("language" in value) ||
    !isTtsLanguage(value.language) ||
    !("voiceId" in value) ||
    typeof value.voiceId !== "string" ||
    !value.voiceId ||
    value.voiceId.length > 256
  ) {
    return null;
  }
  const text = value.text.trim();
  return text
    ? { type: "play", text, language: value.language, voiceId: value.voiceId }
    : null;
}
