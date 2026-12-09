import { GifStream } from "@/modules/sketch/recording/lib/gifStream";
import { LAST_FRAME_MIN_MS } from "@/modules/sketch/recording/lib/gifTiming";
import { describe, expect, it } from "vitest";

function frame(
  width: number,
  height: number,
  rgb: [number, number, number],
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data.set(rgb, i);
    data[i + 3] = 255;
  }
  return data;
}

/** Delays of every frame, in hundredths of a second, from the graphic control extensions. */
function delaysOf(gif: Uint8Array): number[] {
  const delays: number[] = [];
  for (let i = 0; i + 5 < gif.length; i++)
    if (gif[i] === 0x21 && gif[i + 1] === 0xf9 && gif[i + 2] === 4)
      delays.push(gif[i + 4] | (gif[i + 5] << 8));
  return delays;
}

describe("GifStream", () => {
  it("writes each frame for as long as it was on screen", () => {
    const gif = new GifStream(8, 6);
    gif.push(frame(8, 6, [255, 255, 255]), 0);
    gif.push(frame(8, 6, [224, 49, 49]), 704);
    gif.push(frame(8, 6, [25, 113, 194]), 2100);
    const bytes = gif.finish(5000);
    expect(bytes).not.toBeNull();
    const out = bytes as Uint8Array;
    expect(new TextDecoder().decode(out.subarray(0, 6))).toBe("GIF89a");
    expect(out[out.length - 1]).toBe(0x3b);
    // Logical screen: 8 by 6.
    expect(out[6] | (out[7] << 8)).toBe(8);
    expect(out[8] | (out[9] << 8)).toBe(6);
    expect(delaysOf(out)).toEqual([70, 140, 290]);
    expect(gif.frames).toBe(3);
    expect(gif.frameTimes).toEqual([0, 704, 2100]);
    expect(gif.finish(9999)).toBe(out);
  });

  it("holds a lone frame for the minimum and has nothing without frames", () => {
    const one = new GifStream(4, 4);
    one.push(frame(4, 4, [0, 0, 0]), 1000);
    expect(delaysOf(one.finish(1200) as Uint8Array)).toEqual([
      LAST_FRAME_MIN_MS / 10,
    ]);
    expect(new GifStream(4, 4).finish(1000)).toBeNull();
  });

  it("refuses frames of another size or after the end", () => {
    const gif = new GifStream(4, 4);
    expect(() => gif.push(frame(2, 2, [0, 0, 0]), 0)).toThrow("size");
    gif.push(frame(4, 4, [0, 0, 0]), 0);
    gif.finish(100);
    expect(() => gif.push(frame(4, 4, [0, 0, 0]), 200)).toThrow("finished");
  });
});
