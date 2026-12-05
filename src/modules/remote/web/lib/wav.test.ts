import {
  encodeWav,
  mixToMono,
  resample,
  toTranscriberWav,
} from "@/modules/remote/web/lib/wav";
import { describe, expect, it } from "vitest";

function ascii(bytes: Uint8Array, from: number, length: number): string {
  return String.fromCharCode(...bytes.slice(from, from + length));
}

describe("encodeWav", () => {
  it("writes a mono 16 kHz 16-bit PCM header", () => {
    const wav = encodeWav(new Float32Array([0, 0.5, -0.5, 1]));
    const view = new DataView(wav.buffer);

    expect(wav.length).toBe(44 + 8);
    expect(ascii(wav, 0, 4)).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(36 + 8);
    expect(ascii(wav, 8, 4)).toBe("WAVE");
    expect(ascii(wav, 12, 4)).toBe("fmt ");
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint32(28, true)).toBe(32_000);
    expect(view.getUint16(32, true)).toBe(2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(wav, 36, 4)).toBe("data");
    expect(view.getUint32(40, true)).toBe(8);
  });

  it("scales samples to 16-bit and clips what is out of range", () => {
    const wav = encodeWav(new Float32Array([0, 1, -1, 2, -2, 0.5]));
    const view = new DataView(wav.buffer);
    const sample = (i: number) => view.getInt16(44 + i * 2, true);

    expect(sample(0)).toBe(0);
    expect(sample(1)).toBe(32767);
    expect(sample(2)).toBe(-32768);
    expect(sample(3)).toBe(32767);
    expect(sample(4)).toBe(-32768);
    expect(sample(5)).toBe(16384);
  });
});

describe("mixToMono", () => {
  it("averages the channels", () => {
    const mono = mixToMono([
      new Float32Array([1, 0, 0.5]),
      new Float32Array([0, 1, 0.5]),
    ]);
    expect([...mono]).toEqual([0.5, 0.5, 0.5]);
  });

  it("passes one channel through and handles none", () => {
    const one = new Float32Array([0.25]);
    expect(mixToMono([one])).toBe(one);
    expect(mixToMono([])).toHaveLength(0);
  });
});

describe("resample", () => {
  it("goes from 48 kHz to 16 kHz by averaging each group of three", () => {
    const out = resample(new Float32Array([0, 0.3, 0.6, 1, 1, 1]), 48_000);
    expect(out).toHaveLength(2);
    expect(out[0]).toBeCloseTo(0.3);
    expect(out[1]).toBeCloseTo(1);
  });

  it("interpolates when the source is slower", () => {
    const out = resample(new Float32Array([0, 1]), 8_000);
    expect(out).toHaveLength(4);
    expect([...out].map((v) => Number(v.toFixed(2)))).toEqual([0, 0.5, 1, 1]);
  });

  it("keeps a signal at the target rate as it is", () => {
    const input = new Float32Array([0.1, 0.2]);
    expect(resample(input, 16_000)).toBe(input);
  });

  it("keeps the duration of a long take", () => {
    const second = new Float32Array(44_100);
    expect(resample(second, 44_100)).toHaveLength(16_000);
  });
});

describe("toTranscriberWav", () => {
  it("mixes, resamples and encodes in one go", () => {
    const left = new Float32Array(48_000).fill(0.5);
    const right = new Float32Array(48_000).fill(-0.5);
    const wav = toTranscriberWav([left, right], 48_000);
    const view = new DataView(wav.buffer);

    expect(view.getUint32(40, true)).toBe(32_000);
    expect(view.getInt16(44, true)).toBe(0);
  });
});
