import { describe, expect, it } from "vitest";
import { ellipsePath, pathToPolylines, polygonPath } from "./svgPath";

describe("pathToPolylines", () => {
  it("reads absolute and relative lines and closes subpaths", () => {
    const [box, tick] = pathToPolylines("M3 3h10v4H3zM5.5 5h.01");
    expect(box.closed).toBe(true);
    expect(box.points).toEqual([
      [3, 3],
      [13, 3],
      [13, 7],
      [3, 7],
      [3, 3],
    ]);
    expect(tick.closed).toBe(false);
    expect(tick.points[1][0]).toBeCloseTo(5.51);
  });

  it("treats extra pairs after a move as lines", () => {
    const [line] = pathToPolylines("M0,0 10,0 10,10");
    expect(line.points).toEqual([
      [0, 0],
      [10, 0],
      [10, 10],
    ]);
  });

  it("samples curves and arcs and ends them exactly", () => {
    const [curve] = pathToPolylines("M0,0C5,10 15,10 20,0");
    expect(curve.points[curve.points.length - 1]).toEqual([20, 0]);
    expect(curve.points.length).toBeGreaterThan(4);
    const [arc] = pathToPolylines("M0,8a8,8 0 0 1 16,0");
    expect(arc.points[arc.points.length - 1]).toEqual([16, 8]);
    const top = Math.min(...arc.points.map((p) => p[1]));
    expect(top).toBeCloseTo(0, 0);
  });

  it("reads packed arc flags", () => {
    const [arc] = pathToPolylines("M0,0a5,5 0 011,1");
    expect(arc.points[arc.points.length - 1]).toEqual([1, 1]);
  });

  it("stops at malformed data without throwing", () => {
    expect(() => pathToPolylines("M0,0L")).not.toThrow();
    expect(pathToPolylines("garbage")).toEqual([]);
  });

  it("builds ellipses and polygons GraphX-style", () => {
    const [circle] = pathToPolylines(ellipsePath(10, 10, 10));
    expect(circle.closed).toBe(true);
    for (const [x, y] of circle.points)
      expect(Math.hypot(x - 10, y - 10)).toBeCloseTo(10, 5);
    expect(
      pathToPolylines(
        polygonPath([
          [0, 0],
          [4, 0],
          [2, 3],
        ]),
      )[0].points,
    ).toHaveLength(4);
  });
});
