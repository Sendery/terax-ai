/**
 * When to take a frame of the canvas. A change (to the drawing, the view or
 * the laser) asks for one once things settle, or after a short wait while
 * they keep moving; a slow heartbeat catches anything no event announced.
 * Frames get sparser as they add up, and stop at a hard cap, so a long
 * recording stays within the GIF's budget.
 */

export type FramePolicy = {
  /** Quiet time after the last change before its frame is taken. */
  settleMs: number;
  /** A change that keeps going still gets a frame after this long. */
  maxWaitMs: number;
  /** Shortest gap between frames while few have been taken. */
  minGapMs: number;
  /** The gap doubles every time this many more frames are taken. */
  framesPerStep: number;
  heartbeatMs: number;
  maxFrames: number;
};

export const DEFAULT_FRAME_POLICY: FramePolicy = {
  settleMs: 350,
  maxWaitMs: 1500,
  minGapMs: 700,
  framesPerStep: 150,
  heartbeatMs: 5000,
  maxFrames: 400,
};

export type FrameScheduleState = {
  /** Recording time of the last frame taken, null before the first. */
  lastFrameAt: number | null;
  frames: number;
  /** First change not yet in a frame. */
  dirtySince: number | null;
  lastChangeAt: number | null;
};

export function initialScheduleState(): FrameScheduleState {
  return { lastFrameAt: null, frames: 0, dirtySince: null, lastChangeAt: null };
}

export function markChanged(
  state: FrameScheduleState,
  now: number,
): FrameScheduleState {
  return { ...state, dirtySince: state.dirtySince ?? now, lastChangeAt: now };
}

export function markCaptured(
  state: FrameScheduleState,
  now: number,
): FrameScheduleState {
  return {
    lastFrameAt: now,
    frames: state.frames + 1,
    dirtySince: null,
    lastChangeAt: null,
  };
}

/** The gap between frames once `frames` have been taken. */
export function minGapFor(
  frames: number,
  policy: FramePolicy = DEFAULT_FRAME_POLICY,
): number {
  return policy.minGapMs * 2 ** Math.floor(frames / policy.framesPerStep);
}

export type FrameDecision =
  | { capture: true }
  | { capture: false; wakeAt: number | null };

/**
 * Whether to take a frame now, and otherwise when to ask again (null: wait
 * for the next change). The first frame is taken straight away.
 */
export function decideFrame(
  state: FrameScheduleState,
  now: number,
  policy: FramePolicy = DEFAULT_FRAME_POLICY,
): FrameDecision {
  if (state.frames >= policy.maxFrames) return { capture: false, wakeAt: null };
  if (state.lastFrameAt === null) return { capture: true };
  const gapOpensAt = state.lastFrameAt + minGapFor(state.frames, policy);
  let due: number;
  if (state.dirtySince !== null && state.lastChangeAt !== null) {
    due = Math.min(
      state.lastChangeAt + policy.settleMs,
      state.dirtySince + policy.maxWaitMs,
    );
  } else {
    due = state.lastFrameAt + policy.heartbeatMs;
  }
  const at = Math.max(due, gapOpensAt);
  if (now >= at) return { capture: true };
  return { capture: false, wakeAt: at };
}
