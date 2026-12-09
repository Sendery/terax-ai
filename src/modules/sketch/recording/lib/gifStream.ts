/**
 * Encodes the recording's GIF as frames arrive, so only the compressed file
 * and one indexed frame are ever held. A frame is written when the next one
 * comes, because that is when its delay is known.
 */
import {
  delayBetween,
  GIF_MAX_BYTES,
  type GifBudget,
  gifBudget,
  LAST_FRAME_MIN_MS,
} from "@/modules/sketch/recording/lib/gifTiming";
import { applyPalette, GIFEncoder, type Palette, quantize } from "gifenc";

type Pending = { index: Uint8Array; palette: Palette; at: number };

export class GifStream {
  readonly width: number;
  readonly height: number;
  private readonly maxBytes: number;
  private readonly encoder = GIFEncoder({ initialCapacity: 256 * 1024 });
  private pending: Pending | null = null;
  private written = 0;
  private readonly times: number[] = [];
  private result: Uint8Array | null = null;

  constructor(width: number, height: number, maxBytes = GIF_MAX_BYTES) {
    this.width = width;
    this.height = height;
    this.maxBytes = maxBytes;
  }

  get frames(): number {
    return this.times.length;
  }

  get frameTimes(): number[] {
    return [...this.times];
  }

  get bytes(): number {
    return this.result?.length ?? this.encoder.bytesView().length;
  }

  budget(): GifBudget {
    const average = this.written ? this.bytes / this.written : 0;
    return gifBudget(this.bytes, average, this.maxBytes);
  }

  /** Adds a frame shown from `at` (recording time); `rgba` is the GIF's own size. */
  push(rgba: Uint8ClampedArray, at: number): void {
    if (this.result) throw new Error("The GIF is already finished");
    if (rgba.length !== this.width * this.height * 4)
      throw new Error("The frame does not match the GIF's size");
    // gifenc reads the whole buffer: hand it one that is exactly the frame.
    const own =
      rgba.byteOffset === 0 && rgba.buffer.byteLength === rgba.length
        ? rgba
        : rgba.slice();
    const palette = quantize(own, 256);
    const index = applyPalette(own, palette);
    this.writePending(at);
    this.pending = { index, palette, at };
    this.times.push(at);
  }

  private writePending(until: number): void {
    const frame = this.pending;
    if (!frame) return;
    this.encoder.writeFrame(frame.index, this.width, this.height, {
      palette: frame.palette,
      delay: delayBetween(frame.at, until),
      repeat: 0,
    });
    this.written += 1;
    this.pending = null;
  }

  /** Writes the last frame, held until `endMs`, and returns the file; null without frames. */
  finish(endMs: number): Uint8Array | null {
    if (this.result) return this.result;
    if (!this.pending && !this.written) return null;
    if (this.pending)
      this.writePending(Math.max(endMs, this.pending.at + LAST_FRAME_MIN_MS));
    this.encoder.finish();
    this.result = this.encoder.bytes();
    return this.result;
  }
}
