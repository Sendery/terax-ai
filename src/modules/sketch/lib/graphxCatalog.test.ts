import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ENGINE_PATH,
  engineIcons,
  engineShapes,
} from "../../../../scripts/graphx-catalog.mjs";
import {
  GRAPHX_EDGE_STYLES,
  GRAPHX_ICONS,
  GRAPHX_KINDS,
  GRAPHX_SHAPES,
  ICONS_NOT_KINDS,
  libraryEntries,
  resolveLibraryItem,
} from "./graphxCatalog";
import { graphxLibraryItems, itemForNode } from "./graphxLibrary";
import { graphxDataOf } from "./sceneTypes";

const engine = readFileSync(ENGINE_PATH, "utf8");

describe("GraphX catalog", () => {
  it("has a shape item for every shape the engine draws, and no other", () => {
    expect(GRAPHX_SHAPES.map((shape) => shape.id).sort()).toEqual(
      engineShapes(engine),
    );
  });

  it("accounts for every engine icon as a kind or with a reason it is not one", () => {
    const icons = Object.keys(engineIcons(engine)).sort();
    const accounted = [
      ...GRAPHX_KINDS.map((kind) => kind.id),
      ...Object.keys(ICONS_NOT_KINDS),
    ].sort();
    expect(accounted).toEqual(icons);
    for (const kind of GRAPHX_KINDS) expect(icons).toContain(kind.id);
  });

  it("ships the engine's own icon paths", () => {
    expect(GRAPHX_ICONS).toEqual(engineIcons(engine));
  });

  it("covers every edge kind the engine documents", () => {
    const kinds = GRAPHX_EDGE_STYLES.map((style) => style.kind).filter(Boolean);
    for (const kind of [
      "call",
      "http",
      "rpc",
      "event",
      "queue",
      "data",
      "dependency",
      "render",
      "async",
      "other",
    ])
      expect(kinds).toContain(kind);
  });

  it("resolves full and bare item names", () => {
    expect(resolveLibraryItem("kind:service")?.category).toBe("kind");
    expect(resolveLibraryItem("kpi")?.category).toBe("shape");
    expect(resolveLibraryItem("shape:file")?.category).toBe("shape");
    expect(resolveLibraryItem("file")?.category).toBe("kind");
    expect(resolveLibraryItem("edge:async")?.category).toBe("edge");
    expect(resolveLibraryItem("nope")).toBeUndefined();
  });

  it("picks the shape over the kind unless the shape is a plain box", () => {
    expect(itemForNode({ kind: "service", shape: "kpi" }).id).toBe("kpi");
    expect(itemForNode({ kind: "service", shape: "rect" }).id).toBe("service");
    expect(itemForNode({ shape: "rect" }).id).toBe("rect");
    expect(itemForNode({}).id).toBe("rounded");
  });
});

describe("GraphX library items", () => {
  const items = graphxLibraryItems();

  it("has one item per catalog entry, with stable unique ids", () => {
    expect(items).toHaveLength(libraryEntries().length);
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
    expect(graphxLibraryItems().map((item) => item.id)).toEqual(
      items.map((item) => item.id),
    );
  });

  it("tags each item's body with what it stands for", () => {
    for (const item of items) {
      const tagged = item.elements
        .map((element) => graphxDataOf(element))
        .filter((data) => data && data.role !== "part");
      expect(tagged, item.id).toHaveLength(1);
      expect(tagged[0]?.item).toBeTruthy();
    }
    const service = items.find((item) => item.id === "graphx-lib-kind-service");
    const body = service?.elements.find(
      (e) => graphxDataOf(e)?.role === "node",
    );
    expect(graphxDataOf(body ?? { customData: {} })?.data).toEqual({
      kind: "service",
    });
  });

  it("draws every element with finite geometry", () => {
    for (const item of items)
      for (const element of item.elements) {
        for (const value of [
          element.x,
          element.y,
          element.width,
          element.height,
        ])
          expect(Number.isFinite(value), `${item.id} ${element.type}`).toBe(
            true,
          );
        for (const point of element.points ?? [])
          expect(point.every(Number.isFinite), item.id).toBe(true);
      }
  });

  it("labels kind and shape items inside their body", () => {
    const kpi = items.find((item) => item.id === "graphx-lib-shape-kpi");
    const body = kpi?.elements.find((e) => graphxDataOf(e)?.role === "node");
    const label = kpi?.elements.find((e) => e.type === "text");
    expect(label?.containerId).toBe(body?.id);
    expect(body?.boundElements).toEqual([{ id: label?.id, type: "text" }]);
  });
});
