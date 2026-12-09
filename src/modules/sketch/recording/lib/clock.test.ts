import {
  formatClock,
  RecordingClock,
} from "@/modules/sketch/recording/lib/clock";
import { describe, expect, it } from "vitest";

describe("RecordingClock", () => {
  it("leaves paused stretches out", () => {
    let now = 1000;
    const clock = new RecordingClock(() => now);
    now = 3000;
    expect(clock.elapsed()).toBe(2000);
    clock.pause();
    now = 10_000;
    expect(clock.elapsed()).toBe(2000);
    expect(clock.paused).toBe(true);
    clock.resume();
    now = 11_000;
    expect(clock.elapsed()).toBe(3000);
  });

  it("formats minutes and hours", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(65_400)).toBe("1:05");
    expect(formatClock(3_725_000)).toBe("1:02:05");
  });
});
