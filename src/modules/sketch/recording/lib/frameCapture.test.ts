import {
  applyDarkTheme,
  frameHash,
} from "@/modules/sketch/recording/lib/frameCapture";
import { describe, expect, it } from "vitest";

describe("frame pixels", () => {
  it("applies Excalidraw's dark theme the way its CSS filter does", () => {
    const pixels = new Uint8ClampedArray([
      255, 255, 255, 255, 0, 0, 0, 255, 224, 49, 49, 255,
    ]);
    applyDarkTheme(pixels);
    // White paper turns near black, black ink near white; alpha stays.
    expect([...pixels.slice(0, 4)]).toEqual([18, 18, 18, 255]);
    expect([...pixels.slice(4, 8)]).toEqual([237, 237, 237, 255]);
    // Red stays reddish.
    expect(pixels[8]).toBeGreaterThan(pixels[9]);
  });

  it("fingerprints frames so identical ones are skipped", () => {
    const a = new Uint8ClampedArray(4 * 64).fill(200);
    const b = new Uint8ClampedArray(4 * 64).fill(200);
    expect(frameHash(a)).toBe(frameHash(b));
    b[0] = 1;
    expect(frameHash(a)).not.toBe(frameHash(b));
  });
});
