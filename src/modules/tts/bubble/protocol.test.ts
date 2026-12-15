import { DEFAULT_MAX_TOTAL } from "@/modules/tts/lib/chunk";
import { parseBubbleAction } from "@/modules/tts/bubble/protocol";
import { describe, expect, it } from "vitest";

describe("speech bubble actions", () => {
  const request = {
    type: "play",
    text: " Hola. ",
    language: "es-ES",
    voiceId: "preset:kokoro-82m:es-ES:ef_dora",
  };

  it("passes the exact voice and language to the shared player", () => {
    expect(parseBubbleAction(request)).toEqual({ ...request, text: "Hola." });
  });

  it("rejects malformed, empty and oversized requests", () => {
    for (const action of [
      null,
      { ...request, text: " " },
      { ...request, text: "x".repeat(DEFAULT_MAX_TOTAL + 1) },
      { ...request, language: "auto" },
      { ...request, voiceId: "" },
    ]) {
      expect(parseBubbleAction(action)).toBeNull();
    }
  });
});
