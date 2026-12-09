import {
  captureStart,
  missingFiles,
  restoreElements,
  unchangedSince,
} from "@/modules/sketch/recording/lib/restore";
import { describe, expect, it } from "vitest";

type El = {
  id: string;
  version: number;
  versionNonce?: number;
  isDeleted?: boolean;
  x?: number;
  updated?: number;
};

describe("restore to the start of a recording", () => {
  const startElements: El[] = [
    { id: "a", version: 3, x: 0 },
    { id: "b", version: 1, x: 10 },
    { id: "gone", version: 4, isDeleted: true },
  ];
  const start = captureStart(
    startElements,
    { f1: { id: "f1" } },
    {
      viewBackgroundColor: "#fff",
      scrollX: 5,
      zoom: { value: 1 },
      selectedElementIds: { a: true },
    },
  );

  it("keeps deep copies and only the app state a drawing keeps", () => {
    startElements[0].x = 999;
    expect(start.elements[0].x).toBe(0);
    expect(start.appState).toEqual({
      viewBackgroundColor: "#fff",
      scrollX: 5,
      zoom: { value: 1 },
    });
  });

  it("brings back changed and deleted elements and deletes new ones, all with newer versions", () => {
    const current: El[] = [
      { id: "a", version: 9, x: 50 },
      { id: "b", version: 2, isDeleted: true },
      { id: "gone", version: 4, isDeleted: true },
      { id: "new", version: 2, x: 1 },
      { id: "newDeleted", version: 3, isDeleted: true },
    ];
    let nonce = 100;
    const out = restoreElements(start, current, () => nonce++, 42);
    expect(out.map((element) => element.id)).toEqual([
      "a",
      "b",
      "gone",
      "new",
      "newDeleted",
    ]);
    expect(out[0]).toEqual({
      id: "a",
      version: 10,
      x: 0,
      versionNonce: 100,
      updated: 42,
    });
    expect(out[1]).toMatchObject({ id: "b", version: 3, x: 10 });
    expect(out[1].isDeleted).toBeUndefined();
    expect(out[2]).toMatchObject({ id: "gone", version: 5, isDeleted: true });
    expect(out[3]).toMatchObject({ id: "new", version: 3, isDeleted: true });
    expect(out[4]).toBe(current[4]);
  });

  it("knows when nothing changed", () => {
    expect(unchangedSince(start, startElements)).toBe(true);
    expect(
      unchangedSince(start, [
        ...startElements,
        { id: "x", version: 1, isDeleted: true },
      ]),
    ).toBe(true);
    expect(
      unchangedSince(start, [...startElements, { id: "x", version: 1 }]),
    ).toBe(false);
    expect(
      unchangedSince(start, [
        { ...startElements[0], version: 4 },
        startElements[1],
        startElements[2],
      ]),
    ).toBe(false);
  });

  it("returns the images the start used that are gone", () => {
    expect(missingFiles(start, {})).toEqual([{ id: "f1" }]);
    expect(missingFiles(start, { f1: {} })).toEqual([]);
  });
});
