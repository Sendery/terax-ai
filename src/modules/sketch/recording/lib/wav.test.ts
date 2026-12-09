import {
  readWav16,
  toInt16,
  wavFromChunks,
} from "@/modules/sketch/recording/lib/wav";
import { describe, expect, it } from "vitest";

describe("recording audio", () => {
  it("writes chunks as one WAV and reads it back", () => {
    const a = toInt16(Float32Array.of(0, 0.5, -0.5));
    const b = toInt16(Float32Array.of(1, -1));
    const wav = wavFromChunks([a, b], 16_000);
    expect(wav.length).toBe(44 + 10);
    const { sampleRate, samples } = readWav16(wav);
    expect(sampleRate).toBe(16_000);
    expect(samples).toHaveLength(5);
    expect(samples[1]).toBeCloseTo(0.5, 3);
    expect(samples[2]).toBeCloseTo(-0.5, 3);
    expect(samples[4]).toBe(-1);
  });

  it("refuses what is not 16-bit mono WAV", () => {
    expect(() => readWav16(new Uint8Array(10))).toThrow("not a WAV");
    const stereo = wavFromChunks([new Int16Array(4)], 16_000);
    new DataView(stereo.buffer).setUint16(22, 2, true);
    expect(() => readWav16(stereo)).toThrow("16-bit mono");
  });
});
