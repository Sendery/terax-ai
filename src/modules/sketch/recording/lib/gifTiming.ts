/**
 * The arithmetic of the recording's GIF: its size, how long each frame
 * shows, and when the file is full. GIF delays are whole hundredths of a
 * second, so each delay is the difference of rounded timestamps: rounding
 * never accumulates, and frame N still shows at its real time.
 */

export const GIF_MAX_WIDTH = 960;
export const GIF_MAX_HEIGHT = 720;
/** Leaves room for a PNG under the chat's 10 MB limit on images. */
export const GIF_MAX_BYTES = 8 * 1024 * 1024;
/** Browsers show delays under 20 ms as 100 ms. */
const MIN_DELAY_CS = 2;
/** The last frame stays on screen at least this long before the loop. */
export const LAST_FRAME_MIN_MS = 1500;

/** The GIF's size for a view of this size: scaled down to fit, never up, in even pixels. */
export function fitSize(
  width: number,
  height: number,
  maxWidth = GIF_MAX_WIDTH,
  maxHeight = GIF_MAX_HEIGHT,
): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: 2, height: 2 };
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  const even = (n: number) => Math.max(2, Math.floor((n * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}

/** Where a picture of `src` sits inside a GIF of `dst`: scaled to fit and centred. */
export function letterbox(
  src: { width: number; height: number },
  dst: { width: number; height: number },
): { x: number; y: number; width: number; height: number } {
  const scale = Math.min(dst.width / src.width, dst.height / src.height);
  const width = Math.round(src.width * scale);
  const height = Math.round(src.height * scale);
  return {
    x: Math.floor((dst.width - width) / 2),
    y: Math.floor((dst.height - height) / 2),
    width,
    height,
  };
}

/** Delay of a frame shown from `fromMs` until `toMs`, in milliseconds that are whole centiseconds. */
export function delayBetween(fromMs: number, toMs: number): number {
  const cs = Math.round(toMs / 10) - Math.round(fromMs / 10);
  return Math.max(MIN_DELAY_CS, cs) * 10;
}

/** Delays for frames taken at `times`, the last one held until `endMs`. */
export function frameDelays(times: readonly number[], endMs: number): number[] {
  return times.map((t, i) => {
    const next =
      i + 1 < times.length
        ? times[i + 1]
        : Math.max(endMs, t + LAST_FRAME_MIN_MS);
    return delayBetween(t, next);
  });
}

export type GifBudget = "ok" | "sparse" | "full";

/**
 * Whether another frame fits: past three quarters of the budget frames get
 * sparser, and the last stretch is kept for the final frame.
 */
export function gifBudget(
  bytes: number,
  averageFrameBytes: number,
  maxBytes = GIF_MAX_BYTES,
): GifBudget {
  if (bytes + averageFrameBytes * 2 > maxBytes) return "full";
  if (bytes > maxBytes * 0.75) return "sparse";
  return "ok";
}
