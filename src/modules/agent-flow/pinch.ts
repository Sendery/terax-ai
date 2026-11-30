import type { Point } from "@/modules/agent-flow/scene";

export type PointerPair = readonly [Point, Point];

/** A single move larger than this is a lost pointer, not a pinch. */
const MAX_STEP_FACTOR = 2;
/** Fingers closer than this give a ratio too noisy to zoom by. */
const MIN_SPAN = 8;

export type PinchStep = {
  /** How far the midpoint moved, to pan by. */
  pan: Point;
  /** The new midpoint, relative to `origin`: the point to zoom around. */
  center: Point;
  /** Scale change since the previous pair. */
  factor: number;
};

function midpoint([a, b]: PointerPair): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function span([a, b]: PointerPair): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * One step of a two-finger gesture: the midpoint drags the canvas and the
 * change in distance between the fingers zooms it around that midpoint.
 * Points are client coordinates; `origin` is the viewport's top left.
 */
export function pinchStep(
  previous: PointerPair,
  next: PointerPair,
  origin: Point,
): PinchStep {
  const before = midpoint(previous);
  const after = midpoint(next);
  const from = span(previous);
  const to = span(next);
  const raw = from < MIN_SPAN || to < MIN_SPAN ? 1 : to / from;
  const factor = Math.min(MAX_STEP_FACTOR, Math.max(1 / MAX_STEP_FACTOR, raw));
  return {
    pan: { x: after.x - before.x, y: after.y - before.y },
    center: { x: after.x - origin.x, y: after.y - origin.y },
    factor,
  };
}
