import { describe, expect, it } from "vitest";
import { shapeElement, textElement } from "./elements";
import {
  cappedScale,
  EXPORT_MAX_PIXELS,
  EXPORT_MAX_SIDE,
  selectForExport,
} from "./excalidrawShell";
import type { LibraryItemRef } from "./graphxCatalog";
import { resolveLibraryItem } from "./graphxCatalog";
import { componentElements } from "./graphxLibrary";

describe("cappedScale", () => {
  it("keeps the wanted scale when it fits", () => {
    expect(cappedScale(800, 600, 2)).toBe(2);
  });

  it("scales a huge drawing down to the side and pixel limits", () => {
    const scale = cappedScale(40_000, 1_000, 2);
    expect(40_000 * scale).toBeLessThanOrEqual(EXPORT_MAX_SIDE);
    const square = cappedScale(9_000, 9_000, 2);
    expect(9_000 * 9_000 * square * square).toBeLessThanOrEqual(
      EXPORT_MAX_PIXELS + 1,
    );
  });

  it("fits the longest side to maxSize", () => {
    expect(2000 * cappedScale(2000, 500, 2, 1024)).toBeCloseTo(1024);
  });
});

describe("selectForExport", () => {
  let n = 0;
  const newId = () => `x${++n}`;
  const component = componentElements({
    item: resolveLibraryItem("kind:service") as LibraryItemRef,
    x: 0,
    y: 0,
    label: "API",
    newId,
  });
  const frame = {
    ...shapeElement("rectangle", {
      id: "f",
      x: 500,
      y: 0,
      width: 300,
      height: 300,
    }),
    type: "frame",
  };
  const inFrame = {
    ...shapeElement("rectangle", {
      id: "in",
      x: 520,
      y: 20,
      width: 50,
      height: 50,
    }),
    frameId: "f",
    boundElements: [{ id: "inText", type: "text" as const }],
  };
  const inText = textElement({ id: "inText", text: "x", containerId: "in" });
  const loose = shapeElement("ellipse", {
    id: "loose",
    x: 0,
    y: 900,
    width: 10,
    height: 10,
  });
  const gone = {
    ...shapeElement("ellipse", { id: "gone", x: 0, y: 0, width: 1, height: 1 }),
    isDeleted: true,
  };
  const all = [...component.elements, frame, inFrame, inText, loose, gone];

  it("takes everything live by default", () => {
    expect(selectForExport(all, {}).elements).toHaveLength(all.length - 1);
  });

  it("takes a frame with what it holds and their labels", () => {
    const picked = selectForExport(all, { frameId: "f" });
    expect(picked.frame?.id).toBe("f");
    expect(picked.elements.map((e) => e.id).sort()).toEqual([
      "f",
      "in",
      "inText",
    ]);
  });

  it("takes a whole GraphX component from its body", () => {
    const picked = selectForExport(all, {
      elementIds: [component.body.id, "nope"],
    });
    expect(picked.elements).toHaveLength(component.elements.length);
    expect(picked.missing).toEqual(["nope"]);
  });
});
