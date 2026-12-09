import {
  formatTranscript,
  joinSegments,
  sampleRange,
  transcriptionAvailability,
} from "@/modules/sketch/recording/lib/transcript";
import { describe, expect, it } from "vitest";

describe("transcript", () => {
  it("joins close segments for fewer requests, within the cap", () => {
    expect(
      joinSegments([
        { startMs: 5000, endMs: 7000 },
        { startMs: 0, endMs: 2000 },
        { startMs: 2500, endMs: 4000 },
        { startMs: 20_000, endMs: 22_000 },
      ]),
    ).toEqual([
      { startMs: 0, endMs: 7000 },
      { startMs: 20_000, endMs: 22_000 },
    ]);
    expect(
      joinSegments([
        { startMs: 0, endMs: 20_000 },
        { startMs: 20_500, endMs: 30_000 },
      ]),
    ).toHaveLength(2);
  });

  it("maps recording time to samples of audio that started late", () => {
    expect(
      sampleRange({ startMs: 1500, endMs: 2500 }, 500, 16_000, 100_000),
    ).toEqual([16_000, 32_000]);
    expect(
      sampleRange({ startMs: 0, endMs: 99_000 }, 500, 16_000, 100_000),
    ).toEqual([0, 100_000]);
  });

  it("times each spoken line and skips empty ones", () => {
    expect(
      formatTranscript([
        { startMs: 1200, endMs: 3000, text: " This is the API. " },
        { startMs: 4000, endMs: 5000, text: "" },
        { startMs: 62_000, endMs: 64_000, text: "And the queue." },
      ]),
    ).toBe("[0:01] This is the API.\n[1:02] And the queue.\n");
    expect(formatTranscript([])).toBe("Nothing was said.\n");
  });

  it("says how to enable transcription when dictation cannot run", () => {
    const base = {
      hasKey: false,
      localInstalled: false,
      engineLabel: "OpenAI Whisper",
    };
    expect(
      transcriptionAvailability({ ...base, provider: "openai" }),
    ).toMatchObject({ ok: false });
    expect(
      transcriptionAvailability({ ...base, provider: "openai", hasKey: true }),
    ).toEqual({
      ok: true,
      engine: "OpenAI Whisper",
    });
    const local = transcriptionAvailability({
      ...base,
      provider: "local",
      engineLabel: "Rumble",
    });
    expect(local.ok).toBe(false);
    expect(!local.ok && local.reason).toContain("Settings, Dictation");
    expect(
      transcriptionAvailability({ ...base, provider: "whispercpp" }).ok,
    ).toBe(true);
  });
});
