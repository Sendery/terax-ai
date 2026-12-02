/**
 * The horizontal swipe that moves between views. A gesture first has to show
 * its axis: a vertical one belongs to the page's scroll and is let go, a
 * horizontal one is taken. On release it switches when it went far enough or
 * fast enough.
 */

export const AXIS_SLOP_PX = 12;
export const EDGE_PX = 24;
const COMMIT_FRACTION = 0.28;
const FLICK_PX_PER_MS = 0.45;
const FLICK_MIN_PX = 40;

export type SwipeAxis = "pending" | "x" | "y";

export function swipeAxis(dx: number, dy: number): SwipeAxis {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < AXIS_SLOP_PX && ay < AXIS_SLOP_PX) return "pending";
  // Horizontal only when clearly so: diagonal drags stay with the scroll.
  return ax > ay * 1.4 ? "x" : "y";
}

/** Whether a gesture may start at this point (Flow: only from the edges). */
export function swipeMayStart(
  x: number,
  width: number,
  edgesOnly: boolean,
): boolean {
  if (!edgesOnly) return true;
  return x <= EDGE_PX || x >= width - EDGE_PX;
}

/**
 * The step a finished swipe asks for: +1 to the next view (finger moved
 * left), -1 to the previous one, 0 to stay.
 */
export function swipeResult(
  dx: number,
  elapsedMs: number,
  width: number,
): -1 | 0 | 1 {
  const distance = Math.abs(dx);
  const far = width > 0 && distance >= width * COMMIT_FRACTION;
  const flick =
    distance >= FLICK_MIN_PX &&
    elapsedMs > 0 &&
    distance / elapsedMs >= FLICK_PX_PER_MS;
  if (!far && !flick) return 0;
  return dx < 0 ? 1 : -1;
}

/**
 * How far the content follows the finger: freely towards a view that exists,
 * with resistance where there is none.
 */
export function swipeOffset(
  dx: number,
  hasPrevious: boolean,
  hasNext: boolean,
): number {
  const open = dx > 0 ? hasPrevious : hasNext;
  return open ? dx * 0.35 : dx * 0.08;
}
