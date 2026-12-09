// gifenc ships no type declarations; these cover the part the recorder uses.
declare module "gifenc" {
  export type Palette = number[][];
  export type QuantizeFormat = "rgb565" | "rgb444" | "rgba4444";
  type Rgba = Uint8Array | Uint8ClampedArray;

  export function quantize(
    rgba: Rgba,
    maxColors: number,
    options?: { format?: QuantizeFormat; oneBitAlpha?: boolean | number },
  ): Palette;

  export function applyPalette(
    rgba: Rgba,
    palette: Palette,
    format?: QuantizeFormat,
  ): Uint8Array;

  export type GifFrameOptions = {
    palette?: Palette;
    /** Milliseconds; written as hundredths of a second. */
    delay?: number;
    /** -1 plays once, 0 loops forever. */
    repeat?: number;
    dispose?: number;
  };

  export interface GifEncoder {
    writeFrame(
      index: Uint8Array,
      width: number,
      height: number,
      options?: GifFrameOptions,
    ): void;
    finish(): void;
    bytes(): Uint8Array;
    bytesView(): Uint8Array;
    reset(): void;
  }

  export function GIFEncoder(options?: {
    auto?: boolean;
    initialCapacity?: number;
  }): GifEncoder;
}
