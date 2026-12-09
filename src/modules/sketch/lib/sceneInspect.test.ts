import { describe, expect, it } from "vitest";
import { linearElement, shapeElement, textElement } from "./elements";
import { elementBounds, inspectScene, sceneBounds } from "./sceneInspect";

const box = {
  ...shapeElement("rectangle", {
    id: "box",
    x: 10,
    y: 20,
    width: 100,
    height: 50,
  }),
  boundElements: [
    { id: "label", type: "text" as const },
    { id: "arrow", type: "arrow" as const },
  ],
};
const label = textElement({
  id: "label",
  text: "Hi",
  containerId: "box",
  fontFamily: 6,
});
const arrow = {
  ...linearElement(
    "arrow",
    [
      [110, 45],
      [300, -20],
    ],
    { id: "arrow" },
    {},
  ),
  startBinding: { elementId: "box", focus: 0, gap: 6 },
};
const gone = {
  ...shapeElement("ellipse", {
    id: "gone",
    x: 9000,
    y: 9000,
    width: 1,
    height: 1,
  }),
  isDeleted: true,
};

describe("sceneInspect", () => {
  it("measures points and rotation in the bounds", () => {
    expect(elementBounds(arrow)).toEqual({
      x: 110,
      y: -20,
      width: 190,
      height: 65,
    });
    const turned = elementBounds({ ...box, angle: Math.PI / 2 });
    expect(turned.width).toBeCloseTo(50);
    expect(turned.height).toBeCloseTo(100);
    expect(sceneBounds([box, arrow, gone])).toEqual({
      x: 10,
      y: -20,
      width: 290,
      height: 90,
    });
  });

  it("describes elements with labels, bindings and style, skipping deleted ones", () => {
    const result = inspectScene({
      elements: [box, label, arrow, gone],
      appState: { viewBackgroundColor: "#fafafa", gridModeEnabled: true },
      files: {},
    });
    expect(result.total).toBe(3);
    expect(result.canvas).toEqual({
      background: "#fafafa",
      grid: true,
      gridSize: null,
    });
    const [first, second, third] = result.elements;
    expect(first).toMatchObject({
      id: "box",
      label: "Hi",
      labelId: "label",
      arrows: ["arrow"],
      roundness: "sharp",
    });
    expect(second).toMatchObject({
      type: "text",
      text: "Hi",
      containerId: "box",
      fontFamily: "normal",
    });
    expect(third).toMatchObject({
      from: "box",
      endArrowhead: "arrow",
      points: [
        [110, 45],
        [300, -20],
      ],
    });
  });

  it("pages and reports what is missing", () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      shapeElement("rectangle", {
        id: `r${i}`,
        x: i,
        y: 0,
        width: 1,
        height: 1,
      }),
    );
    const page = inspectScene(
      { elements: many, appState: {}, files: {} },
      { offset: 10, limit: 5 },
    );
    expect(page).toMatchObject({
      total: 30,
      offset: 10,
      returned: 5,
      nextOffset: 15,
      truncated: true,
    });
    const picked = inspectScene(
      { elements: many, appState: {}, files: {} },
      { ids: ["r1", "nope"] },
    );
    expect(picked.returned).toBe(1);
    expect(picked.missing).toEqual(["nope"]);
  });
});
