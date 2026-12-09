import {
  DEFAULT_FRAME_POLICY,
  decideFrame,
  initialScheduleState,
  markCaptured,
  markChanged,
  minGapFor,
} from "@/modules/sketch/recording/lib/frameSchedule";
import { describe, expect, it } from "vitest";

const policy = DEFAULT_FRAME_POLICY;

describe("decideFrame", () => {
  it("takes the first frame at once, then waits for the heartbeat", () => {
    const start = initialScheduleState();
    expect(decideFrame(start, 0)).toEqual({ capture: true });
    const after = markCaptured(start, 0);
    expect(decideFrame(after, 100)).toEqual({
      capture: false,
      wakeAt: policy.heartbeatMs,
    });
    expect(decideFrame(after, policy.heartbeatMs)).toEqual({ capture: true });
  });

  it("waits for a change to settle", () => {
    let state = markCaptured(initialScheduleState(), 0);
    state = markChanged(state, 1000);
    expect(decideFrame(state, 1100)).toEqual({
      capture: false,
      wakeAt: 1000 + policy.settleMs,
    });
    state = markChanged(state, 1200);
    expect(decideFrame(state, 1300)).toEqual({
      capture: false,
      wakeAt: 1200 + policy.settleMs,
    });
    expect(decideFrame(state, 1550)).toEqual({ capture: true });
  });

  it("still takes a frame while a change keeps going", () => {
    let state = markCaptured(initialScheduleState(), 0);
    for (let t = 1000; t <= 2500; t += 100) state = markChanged(state, t);
    expect(decideFrame(state, 2500)).toEqual({ capture: true });
  });

  it("never takes frames closer than the gap", () => {
    let state = markCaptured(initialScheduleState(), 1000);
    state = markChanged(state, 1010);
    expect(decideFrame(state, 1400)).toEqual({
      capture: false,
      wakeAt: 1000 + policy.minGapMs,
    });
  });

  it("spaces frames out as they add up and stops at the cap", () => {
    expect(minGapFor(0)).toBe(policy.minGapMs);
    expect(minGapFor(policy.framesPerStep)).toBe(policy.minGapMs * 2);
    expect(minGapFor(policy.framesPerStep * 2 + 1)).toBe(policy.minGapMs * 4);
    const full = {
      ...markCaptured(initialScheduleState(), 0),
      frames: policy.maxFrames,
    };
    expect(decideFrame(markChanged(full, 10), 99_999)).toEqual({
      capture: false,
      wakeAt: null,
    });
  });
});
