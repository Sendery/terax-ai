/**
 * A frame of what the canvas shows: Excalidraw's own view canvases (the
 * scene, the element being drawn, and the selection on top) copied into a
 * GIF-sized canvas. They are already rendered with the drawing's fonts and
 * the current scroll and zoom, so a copy is cheap and exact; dark mode is a
 * CSS filter on them, applied here to the pixels.
 */
import { letterbox } from "@/modules/sketch/recording/lib/gifTiming";

export type Box = { x: number; y: number; width: number; height: number };
export type TrailPoint = { x: number; y: number };

const LAYER_ORDER = (canvas: HTMLCanvasElement): number =>
  canvas.classList.contains("static")
    ? 0
    : canvas.classList.contains("interactive")
      ? 2
      : 1;

/** Excalidraw's view canvases, bottom layer first. */
export function viewCanvases(container: ParentNode): HTMLCanvasElement[] {
  return Array.from(
    container.querySelectorAll<HTMLCanvasElement>("canvas.excalidraw__canvas"),
  )
    .filter((canvas) => canvas.width > 0 && canvas.height > 0)
    .sort((a, b) => LAYER_ORDER(a) - LAYER_ORDER(b));
}

/**
 * Excalidraw's dark theme, `invert(93%) hue-rotate(180deg)`, on RGBA pixels:
 * the same colour matrices the CSS filter applies.
 */
export function applyDarkTheme(data: Uint8ClampedArray): void {
  const inverted = new Float32Array(256);
  for (let c = 0; c < 256; c++) inverted[c] = c + 0.93 * (255 - 2 * c);
  for (let i = 0; i < data.length; i += 4) {
    const r = inverted[data[i]];
    const g = inverted[data[i + 1]];
    const b = inverted[data[i + 2]];
    data[i] = -0.574 * r + 1.43 * g + 0.144 * b;
    data[i + 1] = 0.426 * r + 0.43 * g + 0.144 * b;
    data[i + 2] = 0.426 * r + 1.43 * g - 0.856 * b;
  }
}

/** A cheap fingerprint of a frame, to skip frames identical to the last one. */
export function frameHash(data: Uint8ClampedArray): number {
  const words = new Uint32Array(
    data.buffer,
    data.byteOffset,
    Math.floor(data.byteLength / 4),
  );
  let hash = 0x811c9dc5;
  for (let i = 0; i < words.length; i += 7) {
    hash ^= words[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Copies the canvas view into frames of one fixed size. */
export class FrameGrabber {
  readonly width: number;
  readonly height: number;
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.canvas = document.createElement("canvas");
    this.canvas.width = width;
    this.canvas.height = height;
    const context = this.canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("This webview cannot draw frames");
    this.context = context;
  }

  /**
   * The view now, or null when Excalidraw has no canvas to copy. `trail` is
   * the laser's recent path in CSS pixels of the view.
   */
  grab(
    container: HTMLElement,
    background: string,
    dark: boolean,
    trail: readonly TrailPoint[],
  ): ImageData | null {
    const layers = viewCanvases(container);
    const base = layers[0];
    if (!base) return null;
    const { context: ctx, width, height } = this;
    const box: Box = letterbox(
      { width: base.width, height: base.height },
      { width, height },
    );
    ctx.save();
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = "high";
    for (const layer of layers)
      ctx.drawImage(
        layer,
        0,
        0,
        layer.width,
        layer.height,
        box.x,
        box.y,
        box.width,
        box.height,
      );
    ctx.restore();
    let frame = ctx.getImageData(0, 0, width, height);
    if (dark) {
      applyDarkTheme(frame.data);
      ctx.putImageData(frame, 0, 0);
    }
    if (trail.length) {
      const cssWidth = base.getBoundingClientRect().width || base.width;
      drawTrail(ctx, trail, box, box.width / cssWidth);
      frame = ctx.getImageData(0, 0, width, height);
    }
    return frame;
  }

  /** The last frame grabbed, as a PNG. */
  png(frame: ImageData): Promise<Uint8Array> {
    this.context.putImageData(frame, 0, 0);
    return new Promise((resolve, reject) =>
      this.canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error("The frame could not be saved as a PNG"));
          return;
        }
        blob
          .arrayBuffer()
          .then((buffer) => resolve(new Uint8Array(buffer)), reject);
      }, "image/png"),
    );
  }
}

function drawTrail(
  ctx: CanvasRenderingContext2D,
  trail: readonly TrailPoint[],
  box: Box,
  scale: number,
): void {
  const at = (point: TrailPoint) =>
    [box.x + point.x * scale, box.y + point.y * scale] as const;
  ctx.save();
  ctx.strokeStyle = "rgba(255, 46, 46, 0.85)";
  ctx.fillStyle = "rgb(255, 46, 46)";
  ctx.lineWidth = Math.max(2, 4 * scale);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  trail.forEach((point, i) => {
    const [x, y] = at(point);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  const [x, y] = at(trail[trail.length - 1]);
  ctx.beginPath();
  ctx.arc(x, y, Math.max(3, 6 * scale), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
