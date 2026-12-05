import {
  documentProgress,
  nextSpeed,
  prepareWindow,
  segmentPath,
  speedLabel,
  speedMultiplier,
  wordAt,
} from "@/modules/remote/web/lib/reader";
import { describe, expect, it } from "vitest";

const segments = Array.from({ length: 10 }, (_, index) => ({
  index,
  text: `Sentence ${index}.`,
  key: `s${index}`,
  ready: index < 2,
}));

describe("prepareWindow", () => {
  it("asks for the first segment ahead that is not ready", () => {
    expect(prepareWindow(segments, 0, new Set())).toEqual({
      from: 2,
      count: 4,
    });
    expect(prepareWindow(segments, 5, new Set())).toEqual({
      from: 5,
      count: 5,
    });
  });

  it("counts what the page already prepared", () => {
    expect(prepareWindow(segments, 0, new Set([2, 3, 4, 5]))).toBeNull();
    expect(prepareWindow(segments, 0, new Set([2, 3]))).toEqual({
      from: 4,
      count: 2,
    });
  });

  it("stops at the end of the document", () => {
    expect(prepareWindow(segments, 9, new Set())).toEqual({
      from: 9,
      count: 1,
    });
    expect(prepareWindow(segments, 10, new Set())).toBeNull();
  });
});

describe("wordAt", () => {
  const text = "one two three";

  it("follows the audio through the words", () => {
    expect(wordAt(text, 0)).toEqual({ start: 0, end: 3 });
    expect(wordAt(text, 0.4)).toEqual({ start: 4, end: 7 });
    expect(wordAt(text, 0.99)).toEqual({ start: 8, end: 13 });
    expect(wordAt(text, 5)).toEqual({ start: 8, end: 13 });
  });

  it("has nothing to mark in an empty text", () => {
    expect(wordAt("   ", 0.5)).toBeNull();
  });
});

describe("speed and progress", () => {
  it("reads a speed given as a multiplier or as a percent", () => {
    expect(speedMultiplier(1.2)).toBe(1.2);
    expect(speedMultiplier(120)).toBe(1.2);
    expect(speedMultiplier(0)).toBe(1);
    expect(speedMultiplier(Number.NaN)).toBe(1);
  });

  it("cycles through the speeds", () => {
    expect(nextSpeed(1)).toBe(1.2);
    expect(nextSpeed(2)).toBe(0.8);
    expect(nextSpeed(1.1)).toBe(1.2);
    expect(speedLabel(1.2)).toBe("1.2x");
    expect(speedLabel(1)).toBe("1x");
  });

  it("measures progress through the document", () => {
    expect(documentProgress(0, 4)).toBe(0);
    expect(documentProgress(1, 4, 0.5)).toBe(0.375);
    expect(documentProgress(9, 4)).toBe(1);
    expect(documentProgress(0, 0)).toBe(0);
  });

  it("builds the segment route with each part escaped", () => {
    expect(segmentPath("doc1", "kokoro_af", "s-3")).toBe(
      "/api/reader/doc1/kokoro_af/s-3.wav",
    );
    expect(segmentPath("a/b", "v", "k")).toBe("/api/reader/a%2Fb/v/k.wav");
  });
});
