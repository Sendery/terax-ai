import { parseGraphSource } from "@/modules/graphx/lib/document";
import { describe, expect, it } from "vitest";
import {
  diagramToGraphx,
  diagramToMermaid,
  extractDiagram,
  graphxToMermaid,
  looksLikeGraphx,
  type SketchElement,
} from "./diagram";

function box(
  id: string,
  type: string,
  x: number,
  y: number,
  extra: Partial<SketchElement> = {},
): SketchElement {
  return { id, type, x, y, width: 100, height: 60, ...extra };
}

function label(id: string, containerId: string, text: string): SketchElement {
  return {
    id,
    type: "text",
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    containerId,
    text,
    originalText: text,
  };
}

const scene: SketchElement[] = [
  box("frame", "frame", -50, -50, { name: "Backend", width: 600, height: 300 }),
  box("api", "rectangle", 0, 0, { frameId: "frame", roundness: { type: 3 } }),
  label("t1", "api", "API"),
  box("db", "ellipse", 300, 0, {
    frameId: "frame",
    backgroundColor: "#a5d8ff",
  }),
  label("t2", "db", 'The "DB"'),
  box("check", "diamond", 0, 400),
  label("t3", "check", "Ok?\nYes"),
  box("arrow1", "arrow", 100, 30, {
    startBinding: { elementId: "api" },
    endBinding: { elementId: "db" },
    endArrowhead: "arrow",
  }),
  label("t4", "arrow1", "reads | writes"),
  box("arrow2", "arrow", 0, 100, {
    startBinding: { elementId: "check" },
    endBinding: { elementId: "api" },
    startArrowhead: "arrow",
    strokeStyle: "dashed",
  }),
  box("loose", "arrow", 0, 0, {
    startBinding: { elementId: "api" },
    endBinding: null,
  }),
  box("gone", "rectangle", 900, 900, { isDeleted: true }),
  {
    id: "note",
    type: "text",
    x: 600,
    y: 500,
    width: 50,
    height: 20,
    text: "a note",
    containerId: null,
  },
];

describe("extractDiagram", () => {
  it("keeps boxes, frames and arrows bound at both ends", () => {
    const diagram = extractDiagram(scene);
    expect(diagram.groups).toEqual([{ id: "g1", label: "Backend" }]);
    expect(
      diagram.nodes.map((node) => [
        node.id,
        node.label,
        node.shape,
        node.parent,
      ]),
    ).toEqual([
      ["n1", "API", "rounded", "g1"],
      ["n2", 'The "DB"', "circle", "g1"],
      ["n3", "Ok?\nYes", "decision", undefined],
      ["n4", "a note", "text", undefined],
    ]);
    expect(diagram.nodes[1].fill).toBe("#a5d8ff");
    expect(diagram.edges).toEqual([
      {
        id: "e1",
        from: "n1",
        to: "n2",
        label: "reads | writes",
        arrow: true,
        dashed: false,
      },
      // Drawn from the decision with the head at its start: it points back.
      {
        id: "e2",
        from: "n1",
        to: "n3",
        arrow: true,
        dashed: true,
        kind: "async",
      },
    ]);
  });
});

describe("diagramToMermaid", () => {
  it("writes a flowchart with subgraphs, escaped labels and styles", () => {
    const text = diagramToMermaid(extractDiagram(scene));
    expect(text).toContain('subgraph g1["Backend"]');
    expect(text).toContain('n1("API")');
    expect(text).toContain('n2(("The #quot;DB#quot;"))');
    expect(text).toContain('n3{"Ok?<br/>Yes"}');
    expect(text).toContain('n1 -->|"reads / writes"| n2');
    expect(text).toContain("n1 -.-> n3");
    expect(text).toContain("class n4 text");
    expect(text).toContain("style n2 fill:#a5d8ff");
  });
});

describe("diagramToGraphx", () => {
  it("makes a document the GraphX schema accepts", () => {
    const source = diagramToGraphx(extractDiagram(scene), "My drawing");
    const spec = parseGraphSource(source);
    expect(spec.title).toBe("My drawing");
    expect(spec.nodes.find((node) => node.id === "g1")).toMatchObject({
      label: "Backend",
      frame: "dashed",
    });
    expect(spec.nodes.find((node) => node.id === "n1")).toMatchObject({
      parent: "g1",
      shape: "rounded",
    });
    expect(spec.edges[1]).toMatchObject({
      from: "n1",
      to: "n3",
      kind: "async",
    });
  });

  it("refuses an empty drawing", () => {
    expect(() => diagramToGraphx(extractDiagram([]))).toThrow(/at least one/);
  });
});

describe("graphxToMermaid", () => {
  it("turns parents into subgraphs and maps shapes", () => {
    const text = graphxToMermaid(
      JSON.stringify({
        title: "x",
        direction: "down",
        nodes: [
          { id: "group-a", label: "Group" },
          { id: "start", label: "Start", shape: "circle", parent: "group-a" },
          { id: "end", label: "Done?", shape: "decision" },
        ],
        edges: [
          { id: "e", from: "start", to: "end", label: "go" },
          { id: "f", from: "end", to: "missing" },
        ],
      }),
    );
    expect(text).toBe(
      [
        "flowchart TD",
        '  subgraph n1["Group"]',
        '    n2(("Start"))',
        "  end",
        '  n3{"Done?"}',
        '  n2 -->|"go"| n3',
        "",
      ].join("\n"),
    );
  });

  it("round-trips a drawing through GraphX", () => {
    const text = graphxToMermaid(diagramToGraphx(extractDiagram(scene)));
    expect(text).toContain("subgraph");
    expect(text).toContain('-->|"reads / writes"|');
  });

  it("rejects what is not GraphX", () => {
    expect(() => graphxToMermaid("nope")).toThrow(/JSON/);
    expect(() => graphxToMermaid("{}")).toThrow(/no nodes/);
  });
});

describe("looksLikeGraphx", () => {
  it("tells GraphX JSON from Mermaid", () => {
    expect(looksLikeGraphx('{"nodes": []}')).toBe(true);
    expect(looksLikeGraphx("flowchart LR\n a --> b")).toBe(false);
    expect(looksLikeGraphx("{ broken")).toBe(false);
  });
});
