import { describe, expect, it, vi } from "vitest";
import { runRemoteHandler } from "./commandKit";
import {
  concatWavs,
  createVoiceCommands,
  parseSpeakPayload,
  parseTranscribePayload,
  SPEAK_BUDGET_MS,
  SPEAK_MAX_CHARS,
  type VoiceDeps,
  wavDurationMs,
  wavInfo,
} from "./voiceCommands";

const UPLOAD = "0123456789abcdef0123456789abcdef";

/** 16-bit mono PCM at `rate`, optionally with a LIST chunk before the data. */
function wav(samples: number[], rate = 24_000, list = false): Uint8Array {
  const listChunk = list ? 8 + 4 : 0;
  const out = new Uint8Array(44 + listChunk + samples.length * 2);
  const view = new DataView(out.buffer);
  const put = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++) out[at + i] = text.charCodeAt(i);
  };
  put(0, "RIFF");
  view.setUint32(4, out.length - 8, true);
  put(8, "WAVE");
  put(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  let at = 36;
  if (list) {
    put(at, "LIST");
    view.setUint32(at + 4, 4, true);
    put(at + 8, "INFO");
    at += 12;
  }
  put(at, "data");
  view.setUint32(at + 4, samples.length * 2, true);
  samples.forEach((s, i) => {
    view.setInt16(at + 8 + i * 2, s, true);
  });
  return out;
}

function refusal(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as { code: string }).code;
  }
  throw new Error("expected a refusal");
}

describe("wav helpers", () => {
  it("reads the format and the data, skipping other chunks", () => {
    const info = wavInfo(wav([1, 2, 3], 24_000, true));
    expect(info).toMatchObject({
      byteRate: 48_000,
      dataLength: 6,
      dataOffset: 56,
    });
    expect(wavInfo(new TextEncoder().encode("RIFF....WEBPVP8 "))).toBeNull();
  });

  it("computes the duration from the header", () => {
    const info = wavInfo(wav(new Array(24_000).fill(0)));
    expect(info && wavDurationMs(info)).toBe(1000);
  });

  it("joins clips of one format into one valid file", () => {
    const joined = concatWavs([
      wav([1, 2]),
      wav([3], 24_000, true),
      wav([4, 5]),
    ]);
    const info = wavInfo(joined);
    expect(info?.dataLength).toBe(10);
    const view = new DataView(joined.buffer);
    expect(view.getUint32(4, true)).toBe(joined.length - 8);
    const samples = Array.from({ length: 5 }, (_, i) =>
      view.getInt16((info?.dataOffset ?? 0) + i * 2, true),
    );
    expect(samples).toEqual([1, 2, 3, 4, 5]);
  });

  it("refuses to join different formats or non-WAV audio", () => {
    expect(() => concatWavs([wav([1], 24_000), wav([1], 16_000)])).toThrow();
    expect(() => concatWavs([new Uint8Array(4)])).toThrow();
    expect(() => concatWavs([])).toThrow();
  });
});

describe("payloads", () => {
  it("validates a transcription", () => {
    expect(
      parseTranscribePayload({ uploadId: UPLOAD, language: "es" }),
    ).toEqual({
      uploadId: UPLOAD,
      language: "es",
    });
    expect(refusal(() => parseTranscribePayload({ uploadId: "x" }))).toBe(
      "invalid_payload",
    );
    expect(
      refusal(() =>
        parseTranscribePayload({ uploadId: UPLOAD, language: "../x" }),
      ),
    ).toBe("invalid_payload");
  });

  it("caps the text to speak", () => {
    expect(parseSpeakPayload({ text: " hola " })).toEqual({
      text: "hola",
      voiceId: undefined,
    });
    expect(
      refusal(() =>
        parseSpeakPayload({ text: "x".repeat(SPEAK_MAX_CHARS + 1) }),
      ),
    ).toBe("invalid_payload");
    expect(refusal(() => parseSpeakPayload({ text: "  " }))).toBe(
      "invalid_payload",
    );
  });
});

function deps(overrides: Partial<VoiceDeps> = {}): VoiceDeps {
  return {
    readUpload: vi.fn(async () => wav([0, 0]).buffer as ArrayBuffer),
    transcribe: vi.fn(async () => ({ text: "hola", audioMs: 1200 })),
    speaker: vi.fn(
      async () => async (text: string) =>
        wav(new Array(text.length * 2400).fill(0)),
    ),
    split: async (text) => text.split("|"),
    putMedia: vi.fn(async () => "f".repeat(32)),
    idle: vi.fn(),
    now: () => 0,
    ...overrides,
  };
}

describe("createVoiceCommands", () => {
  it("transcribes a WAV upload and refuses anything else", async () => {
    const d = deps();
    const handlers = createVoiceCommands(d);
    expect(
      await runRemoteHandler(handlers, "remote.voice.transcribe", {
        uploadId: UPLOAD,
      }),
    ).toEqual({
      ok: true,
      value: { text: "hola", audioMs: 1200 },
    });
    const png = createVoiceCommands(
      deps({
        readUpload: async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer,
      }),
    );
    expect(
      await runRemoteHandler(png, "remote.voice.transcribe", {
        uploadId: UPLOAD,
      }),
    ).toMatchObject({
      ok: false,
      error: { code: "command_failed" },
    });
  });

  it("renders every chunk into one stored clip", async () => {
    const d = deps();
    const result = await runRemoteHandler(
      createVoiceCommands(d),
      "remote.voice.speak",
      { text: "ab|cd" },
    );
    expect(result).toEqual({
      ok: true,
      value: { mediaId: "f".repeat(32), durationMs: 400 },
    });
    const stored = vi.mocked(d.putMedia).mock.calls[0][0];
    expect(wavInfo(stored)?.dataLength).toBe(2 * 2 * 4800);
    expect(d.idle).toHaveBeenCalled();
  });

  it("stops at the time budget and says the text was cut", async () => {
    let clock = 0;
    const d = deps({
      now: () => clock,
      speaker: async () => async () => {
        clock += SPEAK_BUDGET_MS;
        return wav([0]);
      },
    });
    const result = await runRemoteHandler(
      createVoiceCommands(d),
      "remote.voice.speak",
      { text: "a|b|c" },
    );
    expect(result).toMatchObject({ ok: true, value: { truncated: true } });
  });

  it("lets the engine idle even when rendering fails", async () => {
    const d = deps({
      speaker: async () => async () => {
        throw new Error("engine down");
      },
    });
    const result = await runRemoteHandler(
      createVoiceCommands(d),
      "remote.voice.speak",
      { text: "x" },
    );
    expect(result).toEqual({
      ok: false,
      error: { code: "command_failed", message: "engine down" },
    });
    expect(d.idle).toHaveBeenCalled();
  });
});
