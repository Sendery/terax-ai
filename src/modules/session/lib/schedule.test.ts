import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSaveScheduler } from "./schedule";

describe("createSaveScheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("saves once things go quiet", () => {
    const run = vi.fn();
    const scheduler = createSaveScheduler(run, 1500, 5000, () => Date.now());
    scheduler.touch();
    vi.advanceTimersByTime(1000);
    scheduler.touch();
    vi.advanceTimersByTime(1000);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(600);
    expect(run).toHaveBeenCalledOnce();
  });

  it("saves within the ceiling while changes never stop", () => {
    const run = vi.fn();
    const scheduler = createSaveScheduler(run, 1500, 5000, () => Date.now());
    // A busy agent's title changes every 200 ms for 20 s.
    for (let elapsed = 0; elapsed < 20_000; elapsed += 200) {
      scheduler.touch();
      vi.advanceTimersByTime(200);
    }
    expect(run.mock.calls.length).toBeGreaterThanOrEqual(4);
  });

  it("flushes now and cancels", () => {
    const run = vi.fn();
    const scheduler = createSaveScheduler(run, 1500, 5000, () => Date.now());
    scheduler.touch();
    scheduler.flushNow();
    expect(run).toHaveBeenCalledOnce();
    scheduler.touch();
    scheduler.cancel();
    vi.advanceTimersByTime(10_000);
    expect(run).toHaveBeenCalledOnce();
  });
});
