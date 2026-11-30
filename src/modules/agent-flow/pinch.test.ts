import { describe, expect, it } from "vitest";
import { pinchStep } from "@/modules/agent-flow/pinch";
import { zoomCamera } from "@/modules/agent-flow/scene";

const origin = { x: 100, y: 50 };

describe("pinchStep", () => {
  it("zooms in when the fingers spread, around their midpoint", () => {
    const step = pinchStep(
      [{ x: 200, y: 200 }, { x: 300, y: 200 }],
      [{ x: 150, y: 200 }, { x: 350, y: 200 }],
      origin,
    );
    expect(step.factor).toBeCloseTo(2);
    expect(step.pan).toEqual({ x: 0, y: 0 });
    expect(step.center).toEqual({ x: 150, y: 150 });
  });

  it("zooms out when they close", () => {
    const step = pinchStep(
      [{ x: 100, y: 100 }, { x: 300, y: 100 }],
      [{ x: 150, y: 100 }, { x: 250, y: 100 }],
      origin,
    );
    expect(step.factor).toBeCloseTo(0.5);
  });

  it("pans with the midpoint when both fingers move together", () => {
    const step = pinchStep(
      [{ x: 100, y: 100 }, { x: 200, y: 100 }],
      [{ x: 130, y: 140 }, { x: 230, y: 140 }],
      origin,
    );
    expect(step.factor).toBeCloseTo(1);
    expect(step.pan).toEqual({ x: 30, y: 40 });
  });

  it("ignores a ratio from fingers that nearly touch", () => {
    const step = pinchStep(
      [{ x: 100, y: 100 }, { x: 102, y: 100 }],
      [{ x: 100, y: 100 }, { x: 160, y: 100 }],
      origin,
    );
    expect(step.factor).toBe(1);
  });

  it("caps one step so a jumping pointer cannot fling the zoom", () => {
    const step = pinchStep(
      [{ x: 100, y: 100 }, { x: 120, y: 100 }],
      [{ x: 0, y: 100 }, { x: 900, y: 100 }],
      origin,
    );
    expect(step.factor).toBe(2);
  });

  it("keeps the point under the fingers fixed once applied to a camera", () => {
    const camera = { x: 10, y: 20, scale: 0.5 };
    const step = pinchStep(
      [{ x: 200, y: 200 }, { x: 300, y: 200 }],
      [{ x: 175, y: 200 }, { x: 325, y: 200 }],
      origin,
    );
    const next = zoomCamera(camera, step.center, step.factor);
    const worldBefore = (step.center.x - camera.x) / camera.scale;
    const worldAfter = (step.center.x - next.x) / next.scale;
    expect(worldAfter).toBeCloseTo(worldBefore);
  });
});
