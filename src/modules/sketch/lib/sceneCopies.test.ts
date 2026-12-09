import { describe, expect, it } from "vitest";
import { shapeElement, textElement } from "./elements";
import { type LibraryItemRef, resolveLibraryItem } from "./graphxCatalog";
import { componentElements } from "./graphxLibrary";
import {
  COPIES_MAX,
  COPY_MAX_AGE_MS,
  describeDeleted,
  needsCopy,
  pickCanvas,
  pruneCopies,
} from "./sceneCopies";

const scene = { version: 1 as const, elements: [], appState: {}, files: {} };
const copy = (id: string, at: number, extra: Record<string, unknown> = {}) => ({
  id,
  at,
  reason: "r",
  deleted: 0,
  summary: [],
  elements: 0,
  scene,
  ...extra,
});

describe("kept copies", () => {
  it("are kept for deletes and for rewriting most of a drawing", () => {
    expect(needsCopy({ deleted: ["a"], updated: [] }, 10)).toBe(true);
    expect(
      needsCopy({ deleted: [], updated: ["a", "b", "c", "d", "e", "f"] }, 10),
    ).toBe(true);
    expect(needsCopy({ deleted: [], updated: ["a"] }, 10)).toBe(false);
    expect(needsCopy({ deleted: [], updated: ["a", "b"] }, 2)).toBe(false);
  });

  it("say what was deleted, counting a label and component strokes with their owner", () => {
    let n = 0;
    const component = componentElements({
      item: resolveLibraryItem("kind:service") as LibraryItemRef,
      x: 0,
      y: 0,
      label: "Checkout API",
      newId: () => `c${++n}`,
    });
    const box = {
      ...shapeElement("rectangle", {
        id: "box",
        x: 0,
        y: 0,
        width: 1,
        height: 1,
      }),
      boundElements: [{ id: "t", type: "text" as const }],
    };
    const label = textElement({ id: "t", text: "Box", containerId: "box" });
    const free = textElement({
      id: "free",
      text: "a very long note that keeps going and going past forty",
    });
    const all = [...component.elements, box, label, free];
    const result = describeDeleted(
      all,
      all.map((e) => e.id),
    );
    expect(result.count).toBe(3);
    expect(result.summary).toEqual([
      'GraphX service "Checkout API"',
      'rectangle "Box"',
      'text "a very long note that keeps going and g..."',
    ]);
  });

  it("are pruned by age, count and malformed entries, newest first", () => {
    const now = 10 * COPY_MAX_AGE_MS;
    const copies = [
      copy("old", now - COPY_MAX_AGE_MS - 1),
      ...Array.from({ length: COPIES_MAX + 2 }, (_, i) =>
        copy(`c${i}`, now - i),
      ),
      { id: "broken" },
    ];
    const kept = pruneCopies(copies, now);
    expect(kept).toHaveLength(COPIES_MAX);
    expect(kept[0].id).toBe("c0");
    expect(kept.some((c) => c.id === "old" || c.id === "broken")).toBe(false);
  });

  it("bring back only the canvas background and grid", () => {
    expect(
      pickCanvas({
        viewBackgroundColor: "#fff",
        gridModeEnabled: true,
        zoom: 3,
      }),
    ).toEqual({
      viewBackgroundColor: "#fff",
      gridModeEnabled: true,
    });
    expect(pickCanvas({ viewBackgroundColor: 3 })).toEqual({});
  });
});
