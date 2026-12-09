import {
  delayBetween,
  fitSize,
  frameDelays,
  GIF_MAX_BYTES,
  gifBudget,
  LAST_FRAME_MIN_MS,
  letterbox,
} from "@/modules/sketch/recording/lib/gifTiming";
import { describe, expect, it } from "vitest";

describe("fitSize", () => {
  it("scales a view down to the GIF's bounds in even pixels, never up", () => {
    expect(fitSize(1920, 1080)).toEqual({ width: 960, height: 540 });
    expect(fitSize(1000, 1200)).toEqual({ width: 600, height: 720 });
    expect(fitSize(641, 401)).toEqual({ width: 640, height: 400 });
    expect(fitSize(0, 100)).toEqual({ width: 2, height: 2 });
  });

  it("letterboxes a view of another shape", () => {
    expect(
      letterbox({ width: 2000, height: 1000 }, { width: 960, height: 720 }),
    ).toEqual({
      x: 0,
      y: 120,
      width: 960,
      height: 480,
    });
  });
});

describe("frame delays", () => {
  it("keeps every frame at its real time despite centisecond rounding", () => {
    const times = [0, 704, 1408, 2112, 2816];
    const delays = frameDelays(times, 5000);
    let at = 0;
    times.forEach((t, i) => {
      expect(Math.abs(at - t)).toBeLessThanOrEqual(5);
      at += delays[i];
    });
    expect(at).toBe(5000);
    expect(delays.every((delay) => delay % 10 === 0)).toBe(true);
  });

  it("holds the last frame a while and never goes under 20 ms", () => {
    expect(frameDelays([0, 1000], 1000)).toEqual([1000, LAST_FRAME_MIN_MS]);
    expect(delayBetween(100, 101)).toBe(20);
  });
});

describe("gifBudget", () => {
  it("gets sparse past three quarters and full before the last frames", () => {
    expect(gifBudget(0, 0)).toBe("ok");
    expect(gifBudget(GIF_MAX_BYTES * 0.8, 1000)).toBe("sparse");
    expect(gifBudget(GIF_MAX_BYTES - 1500, 1000)).toBe("full");
  });
});
