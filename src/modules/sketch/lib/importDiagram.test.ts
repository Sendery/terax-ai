import { describe, expect, it } from "vitest";
import { IMPORT_GAP, placeRightOf } from "./importDiagram";

describe("placeRightOf", () => {
  it("starts what is added to the right of what is drawn", () => {
    const existing = [
      { x: 0, width: 100 },
      { x: 300, width: 50 },
    ];
    const added = [
      { id: "a", x: -40, width: 10 },
      { id: "b", x: 10, width: 10 },
    ];
    const placed = placeRightOf(existing, added);
    expect(placed.map((e) => e.x)).toEqual([
      350 + IMPORT_GAP,
      400 + IMPORT_GAP,
    ]);
    expect(placed[0].id).toBe("a");
  });

  it("top-aligns what is added with what is drawn", () => {
    const placed = placeRightOf(
      [{ x: 0, y: 5000, width: 100 }],
      [
        { id: "a", x: 0, y: 20, width: 10 },
        { id: "b", x: 0, y: 80, width: 10 },
      ],
    );
    expect(placed.map((e) => e.y)).toEqual([5000, 5060]);
  });

  it("keeps positions on an empty drawing or with nothing added", () => {
    const added = [{ x: 5, width: 1 }];
    expect(placeRightOf([], added)).toEqual(added);
    expect(placeRightOf([{ x: 0, width: 10 }], [])).toEqual([]);
  });
});
