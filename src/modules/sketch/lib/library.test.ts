import { describe, expect, it } from "vitest";
import { mergeLibraryChange, parseUserLibrary } from "./library";
import { imageMime } from "./sketchEditing";

const item = (id: string) => ({ id, status: "unpublished", elements: [] });

describe("user library", () => {
  it("keeps only well-formed user items", () => {
    expect(
      parseUserLibrary([
        item("a"),
        { id: 3 },
        "x",
        item("graphx-lib-kind-service"),
      ]).map((i) => i.id),
    ).toEqual(["a"]);
    expect(parseUserLibrary(null)).toEqual([]);
  });

  it("applies one window's additions and removals without losing another's", () => {
    const stored = [item("a"), item("b"), item("fromOtherWindow")];
    const baseline = new Set(["a", "b"]);
    const next = [item("c"), item("a"), item("graphx-lib-shape-kpi")];
    expect(mergeLibraryChange(stored, baseline, next).map((i) => i.id)).toEqual(
      ["c", "a", "fromOtherWindow"],
    );
  });
});

describe("imageMime", () => {
  it("reads the type from the bytes", () => {
    expect(imageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0]))).toBe(
      "image/png",
    );
    expect(imageMime(new Uint8Array([0xff, 0xd8, 0xff, 0]))).toBe("image/jpeg");
    expect(imageMime(new Uint8Array([0x47, 0x49, 0x46, 0x38]))).toBe(
      "image/gif",
    );
    expect(
      imageMime(
        new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45]),
      ),
    ).toBe("image/webp");
    expect(imageMime(new TextEncoder().encode("<svg"))).toBeNull();
  });
});
