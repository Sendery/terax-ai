import { validateConvertedSpec } from "@/modules/graphx/lib/converted";
import { parseGraphSource } from "@/modules/graphx/lib/document";
import { describe, expect, it } from "vitest";
import { diagramToGraphx, extractDiagram } from "./diagram";
import { engineRects, graphxToScene } from "./graphxScene";
import { graphxDataOf } from "./sceneTypes";

const doc = {
  title: "Payments",
  direction: "right",
  owners: { pay: { label: "Payments", color: "#1971c2" } },
  statuses: { ok: { label: "Healthy", color: "#2f9e44" } },
  nodes: [
    { id: "web", label: "Web app", kind: "ui" },
    { id: "backend", label: "Backend", frame: "dashed" },
    {
      id: "api",
      label: "Payments API",
      kind: "service",
      parent: "backend",
      heat: 85,
      owner: "pay",
      status: "ok",
      tags: ["core"],
      spark: "40 52 61 58",
      links: [{ url: "https://example.com" }],
    },
    { id: "db", label: "Ledger", kind: "datastore", parent: "backend" },
    {
      id: "jobs",
      label: "Jobs",
      shape: "cylinder-h",
      kind: "queue",
      parent: "backend",
    },
    { id: "orders", label: "Orders/h", shape: "kpi", value: 820, change: 4.2 },
  ],
  edges: [
    { id: "e1", from: "web", to: "api", label: "HTTPS", kind: "http" },
    { id: "e2", from: "api", to: "db", label: "writes", kind: "data" },
    { id: "e3", from: "api", to: "jobs", kind: "async" },
    { id: "e4", from: "jobs", to: "orders", emphasis: "hero" },
    {
      id: "e5",
      from: "web",
      to: "backend",
      label: "deploys",
      kind: "dependency",
    },
  ],
};

function roundTrip(source: unknown) {
  const scene = graphxToScene(JSON.stringify(source));
  const diagram = extractDiagram(scene.elements);
  const text = diagramToGraphx(diagram, "Drawing");
  return { scene, diagram, spec: JSON.parse(text), text };
}

describe("graphxToScene", () => {
  it("draws leaves as components, containers as frames and edges as bound arrows", () => {
    const scene = graphxToScene(JSON.stringify(doc));
    expect(scene).toMatchObject({
      nodes: 5,
      groups: 1,
      edges: 5,
      warnings: [],
    });
    const frame = scene.elements.find((e) => e.type === "frame");
    expect(frame?.name).toBe("Backend");
    const bodies = scene.elements.filter(
      (e) => graphxDataOf(e)?.role === "node",
    );
    expect(bodies.map((b) => graphxDataOf(b)?.id).sort()).toEqual([
      "api",
      "db",
      "jobs",
      "orders",
      "web",
    ]);
    const api = bodies.find((b) => graphxDataOf(b)?.id === "api");
    expect(api?.frameId).toBe(frame?.id);
    expect(graphxDataOf(api ?? { customData: {} })?.data).not.toHaveProperty(
      "links",
    );
    const arrow = scene.elements.find(
      (e) => e.type === "arrow" && graphxDataOf(e)?.id === "e1",
    );
    expect(arrow?.startBinding?.elementId).toBe(
      bodies.find((b) => graphxDataOf(b)?.id === "web")?.id,
    );
    expect(api?.boundElements).toContainEqual({ id: arrow?.id, type: "arrow" });
    const hero = scene.elements.find((e) => graphxDataOf(e)?.id === "e4");
    expect(hero?.strokeWidth).toBe(4);
    const async = scene.elements.find((e) => graphxDataOf(e)?.id === "e3");
    expect(async?.strokeStyle).toBe("dashed");
    // An edge to a container cannot bind to a frame: it keeps its ends as data.
    const toFrame = scene.elements.find((e) => graphxDataOf(e)?.id === "e5");
    expect(toFrame?.endBinding).toBeNull();
  });

  it("keeps frames clear of nodes outside them", () => {
    const scene = graphxToScene(JSON.stringify(doc));
    const frame = scene.elements.find((e) => e.type === "frame");
    const outside = scene.elements.filter(
      (e) => graphxDataOf(e)?.role === "node" && !e.frameId,
    );
    expect(frame).toBeTruthy();
    for (const node of outside) {
      if (!frame) break;
      const overlaps =
        node.x < frame.x + frame.width &&
        node.x + node.width > frame.x &&
        node.y < frame.y + frame.height &&
        node.y + node.height > frame.y;
      expect(overlaps, graphxDataOf(node)?.id).toBe(false);
    }
  });

  it("lays out top to bottom when the document says down", () => {
    const scene = graphxToScene(
      JSON.stringify({
        direction: "down",
        nodes: [{ id: "a" }, { id: "b" }],
        edges: [{ from: "a", to: "b" }],
      }),
    );
    const [a, b] = scene.elements.filter(
      (e) => graphxDataOf(e)?.role === "node",
    );
    expect(b.y).toBeGreaterThan(a.y + a.height);
  });

  it("survives cycles and self loops", () => {
    const scene = graphxToScene(
      JSON.stringify({
        nodes: [{ id: "a" }, { id: "b" }],
        edges: [
          { from: "a", to: "b" },
          { from: "b", to: "a" },
          { from: "a", to: "a" },
        ],
      }),
    );
    expect(scene.edges).toBe(3);
  });

  it("refuses what is not GraphX", () => {
    expect(() => graphxToScene("nope")).toThrow(/JSON/);
    expect(() => graphxToScene("{}")).toThrow(/no nodes/);
    expect(() =>
      graphxToScene(JSON.stringify({ nodes: [{ id: "a" }, { id: "a" }] })),
    ).toThrow(/Duplicate/);
  });
});

describe("GraphX -> drawing -> GraphX", () => {
  it("keeps nodes, kinds, shapes, labels, data, groups and edges", () => {
    const { spec, text } = roundTrip(doc);
    expect(() => validateConvertedSpec(JSON.parse(text))).not.toThrow();
    expect(spec.schema).toBe("graphx/1");
    expect(spec.title).toBe("Payments");
    expect(spec.owners).toEqual(doc.owners);
    expect(spec.statuses).toEqual(doc.statuses);
    const nodes = new Map(spec.nodes.map((n: { id: string }) => [n.id, n]));
    expect([...nodes.keys()].sort()).toEqual([
      "api",
      "backend",
      "db",
      "jobs",
      "orders",
      "web",
    ]);
    expect(nodes.get("api")).toMatchObject({
      label: "Payments API",
      kind: "service",
      parent: "backend",
      heat: 85,
      owner: "pay",
      status: "ok",
      tags: ["core"],
      spark: "40 52 61 58",
    });
    expect(nodes.get("api")).not.toHaveProperty("links");
    expect(nodes.get("jobs")).toMatchObject({
      shape: "cylinder-h",
      kind: "queue",
    });
    expect(nodes.get("orders")).toMatchObject({
      shape: "kpi",
      value: 820,
      change: 4.2,
    });
    expect(nodes.get("web")).toMatchObject({ kind: "ui", label: "Web app" });
    expect(nodes.get("backend")).toMatchObject({
      label: "Backend",
      frame: "dashed",
    });
    const edges = new Map(spec.edges.map((e: { id: string }) => [e.id, e]));
    expect(edges.get("e1")).toMatchObject({
      from: "web",
      to: "api",
      label: "HTTPS",
      kind: "http",
    });
    expect(edges.get("e2")).toMatchObject({
      from: "api",
      to: "db",
      label: "writes",
      kind: "data",
    });
    expect(edges.get("e3")).toMatchObject({
      from: "api",
      to: "jobs",
      kind: "async",
    });
    expect(edges.get("e4")).toMatchObject({
      from: "jobs",
      to: "orders",
      emphasis: "hero",
    });
    expect(edges.get("e5")).toMatchObject({
      from: "web",
      to: "backend",
      label: "deploys",
      kind: "dependency",
    });
  });

  it("keeps a plain document in the strict schema", () => {
    const { text, spec } = roundTrip({
      title: "Plain",
      nodes: [
        { id: "a", label: "A" },
        { id: "b", label: "B", shape: "decision" },
      ],
      edges: [{ id: "x", from: "a", to: "b", label: "go" }],
    });
    expect(spec.schema).toBeUndefined();
    expect(() => parseGraphSource(text)).not.toThrow();
    expect(spec.nodes.find((n: { id: string }) => n.id === "b").shape).toBe(
      "decision",
    );
    expect(spec.edges[0]).toMatchObject({ from: "a", to: "b", label: "go" });
  });

  it("follows a user's restyle over the kept data", () => {
    const scene = graphxToScene(JSON.stringify(doc));
    const restyled = scene.elements.map((e) =>
      graphxDataOf(e)?.id === "e3" ? { ...e, strokeStyle: "solid" } : e,
    );
    const spec = JSON.parse(diagramToGraphx(extractDiagram(restyled)));
    const e3 = spec.edges.find((e: { id: string }) => e.id === "e3");
    expect(e3.kind).toBeUndefined();
  });
});

describe("GraphX's own layout", () => {
  const boxes = [
    { id: "web", x: 0, y: 0, w: 110, h: 40 },
    { id: "api", x: 200, y: 100, w: 110, h: 40 },
    { id: "db", x: 400, y: 100, w: 110, h: 40 },
    { id: "jobs", x: 400, y: 200, w: 110, h: 40 },
    { id: "orders", x: 600, y: 0, w: 110, h: 40 },
    { id: "backend", x: 180, y: 60, w: 360, h: 200 },
  ];

  it("places nodes centre for centre, spread to fit the components", () => {
    const sizes = new Map([
      ["a", { w: 220, h: 64 }],
      ["b", { w: 220, h: 64 }],
    ]);
    const rects = engineRects(
      ["a", "b"],
      sizes,
      [
        { id: "a", x: 0, y: 0, w: 110, h: 32 },
        { id: "b", x: 200, y: 0, w: 110, h: 32 },
      ],
      { x: 10, y: 20 },
    );
    expect(rects?.get("a")).toEqual({ x: 10, y: 20, width: 220, height: 64 });
    // Spread by 2 on x: the centres stay apart in proportion and never overlap.
    expect(rects?.get("b")?.x).toBe(410);
  });

  it("falls back unless every leaf has a box", () => {
    const sizes = new Map([["a", { w: 10, h: 10 }]]);
    expect(engineRects(["a"], sizes, [], { x: 0, y: 0 })).toBeNull();
    expect(engineRects(["a"], sizes, undefined, { x: 0, y: 0 })).toBeNull();
    expect(
      engineRects(["a", "b"], sizes, [{ id: "a", x: 0, y: 0, w: 1, h: 1 }], {
        x: 0,
        y: 0,
      }),
    ).toBeNull();
  });

  it("draws with GraphX's layout and keeps the round trip", () => {
    const scene = graphxToScene(JSON.stringify(doc), { layout: boxes });
    expect(scene.layout).toBe("graphx");
    const body = (id: string) =>
      scene.elements.find(
        (e) => graphxDataOf(e)?.id === id && graphxDataOf(e)?.role === "node",
      );
    // GraphX put orders right of web on the same row; the drawing keeps that.
    const middle = (id: string) =>
      (body(id)?.y ?? 0) + (body(id)?.height ?? 0) / 2;
    expect(middle("orders")).toBeCloseTo(middle("web"));
    expect((body("orders")?.x ?? 0) > (body("web")?.x ?? 0)).toBe(true);
    const spec = JSON.parse(diagramToGraphx(extractDiagram(scene.elements)));
    expect(
      spec.nodes.find((n: { id: string }) => n.id === "api"),
    ).toMatchObject({ parent: "backend", heat: 85 });
    expect(graphxToScene(JSON.stringify(doc)).layout).toBe("layered");
  });
});
