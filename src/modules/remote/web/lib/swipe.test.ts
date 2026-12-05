import {
  swipeAxis,
  swipeMayStart,
  swipeOffset,
  swipeResult,
} from "@/modules/remote/web/lib/swipe";
import { describe, expect, it } from "vitest";

describe("swipe", () => {
  it("waits until the finger shows an axis", () => {
    expect(swipeAxis(4, 3)).toBe("pending");
    expect(swipeAxis(30, 5)).toBe("x");
    expect(swipeAxis(-30, 4)).toBe("x");
    expect(swipeAxis(5, 30)).toBe("y");
    // A diagonal stays with the vertical scroll.
    expect(swipeAxis(20, 18)).toBe("y");
  });

  it("only starts from the edges when asked", () => {
    expect(swipeMayStart(180, 390, false)).toBe(true);
    expect(swipeMayStart(180, 390, true)).toBe(false);
    expect(swipeMayStart(10, 390, true)).toBe(true);
    expect(swipeMayStart(380, 390, true)).toBe(true);
  });

  it("switches after a long drag or a quick flick", () => {
    expect(swipeResult(-150, 600, 390)).toBe(1);
    expect(swipeResult(150, 600, 390)).toBe(-1);
    expect(swipeResult(-60, 80, 390)).toBe(1);
    expect(swipeResult(-60, 600, 390)).toBe(0);
    expect(swipeResult(-20, 10, 390)).toBe(0);
  });

  it("resists towards a side with no view", () => {
    expect(swipeOffset(100, true, true)).toBeCloseTo(35);
    expect(swipeOffset(100, false, true)).toBeCloseTo(8);
    expect(swipeOffset(-100, true, false)).toBeCloseTo(-8);
  });
});
