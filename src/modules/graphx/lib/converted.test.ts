import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";
import {
  cleanConvertedSpec,
  convertedSource,
  originFormatOf,
  parseGraphOrigin,
  toGraphDocument,
  validateConvertedSpec,
} from "./converted";
import { parseGraphSource, replaceGraph } from "./document";
import type { GraphTab } from "@/modules/tabs";

// The bundled engine's own converters, in a bare window-like VM.
type Engine = {
  fromMermaid: (text: string, options?: object) => { spec: unknown; warnings: string[] };
  fromPlantUML: (text: string, options?: object) => { spec: unknown; warnings: string[] };
};
const context: Record<string, unknown> = { console: { warn() {}, log() {}, error() {}, info() {} }, setTimeout, clearTimeout };
context.globalThis = context;
context.self = context;
context.window = context;
createContext(context);
runInContext(readFileSync(resolve(__dirname, "../../../../public/graphx/engine.js"), "utf8"), context);
const engine = context.GraphX as Engine;

const store = (format: "mermaid" | "plantuml", text: string, title?: string) => {
  const result = format === "mermaid" ? engine.fromMermaid(text, { lang: "en" }) : engine.fromPlantUML(text, { lang: "en" });
  return toGraphDocument({ ok: true, spec: result.spec, warnings: result.warnings }, title);
};

describe("GraphX documents converted from Mermaid and PlantUML", () => {
  it.each([
    ["flowchart with an @gx annotation and a link", "mermaid", 'flowchart TD\n subgraph S[Group]\n A[Start]-->B{Ok?}\n end\n B-- yes -->C((Done))\n click A href "https://x"\n %% @gx A { "blocks": [ { "type": "callout", "tone": "info", "text": "hi" } ] }\n classDef hot fill:#f00\n class A hot'],
    ["sequence", "mermaid", "sequenceDiagram\n participant A\n actor B\n A->>B: hi\n alt ok\n B-->>A: yes\n end"],
    ["class with members", "mermaid", "classDiagram\n class Animal{\n +String name\n +eat() void\n }\n Animal <|-- Dog"],
    ["pie", "mermaid", 'pie title Pets\n "Dogs": 3\n "Cats": 2'],
    ["gantt", "mermaid", "gantt\n title T\n dateFormat YYYY-MM-DD\n section S\n a :a1, 2024-01-01, 3d\n b :after a1, 2d"],
    ["git graph with lane ids such as branch:main", "mermaid", "gitGraph\n commit\n branch dev\n commit\n checkout main\n merge dev"],
    ["PlantUML sequence", "plantuml", "@startuml\nactor User\nUser -> API: call\nactivate API\nAPI --> User: ok\ndeactivate API\n@enduml"],
    ["PlantUML classes in a package", "plantuml", "@startuml\nclass A {\n +f(): int\n}\ninterface I\nA ..|> I\npackage P {\n class B\n}\n@enduml"],
  ] as const)("stores a %s as JSON that opens again", (_name, format, text) => {
    const result = store(format, text);
    if (!result.ok) throw new Error(result.message);
    expect(result.nodes).toBeGreaterThan(0);
    const reopened = parseGraphSource(result.source);
    expect(reopened.nodes.length).toBe(result.nodes);
    expect(result.source).not.toMatch(/"(?:links|details_html|url)"/);
  });

  it("keeps the engine's richer fields that the strict schema has no room for", () => {
    const result = store("mermaid", 'pie title Pets\n "Dogs": 3');
    if (!result.ok) throw new Error(result.message);
    const spec = JSON.parse(result.source);
    expect(spec.schema).toBe("graphx/1");
    expect(spec.nodes[0].parts ?? spec.nodes[0].blocks).toBeTruthy();
  });

  it("uses the tab title for an untitled diagram", () => {
    const result = store("mermaid", "flowchart LR\n A --> B", "Order flow");
    expect(result.ok && JSON.parse(result.source).title).toBe("Order flow");
  });

  it("turns a tour step's markup into plain text and drops links and dangling references", () => {
    const { spec, dropped } = cleanConvertedSpec({
      schema: "graphx/1",
      title: "T",
      nodes: [
        { id: "a", label: "A", parent: "gone", links: [{ url: "https://x" }], details_html: "<b>x</b>" },
        { id: "b", label: "B", lane: "nowhere" },
      ],
      edges: [
        { id: "e1", from: "a", to: "b" },
        { id: "e2", from: "a", to: "missing" },
      ],
      tour: { title: "Tour", steps: [{ title: "One", body_html: "<p>Hello <b>you</b></p>" }] },
    });
    expect(spec.nodes).toEqual([{ id: "a", label: "A" }, { id: "b", label: "B" }]);
    expect(spec.edges).toEqual([{ id: "e1", from: "a", to: "b" }]);
    expect((spec.tour as { steps: unknown[] }).steps[0]).toEqual({ title: "One", body: "Hello you" });
    expect(dropped).toEqual(expect.arrayContaining(["links", "details_html", "edges to missing nodes"]));
    expect(() => validateConvertedSpec(spec)).not.toThrow();
  });

  it("refuses converted documents with links, markup, unknown ids or too much of anything", () => {
    const base = { schema: "graphx/1", title: "T", nodes: [{ id: "a", label: "A" }] };
    expect(() => validateConvertedSpec({ ...base, nodes: [{ id: "a", label: "A", links: [] }] })).toThrow(/links and markup/);
    expect(() => validateConvertedSpec({ ...base, nodes: [{ id: "a", label: "A", summary_html: "<i>" }] })).toThrow(/links and markup/);
    expect(() => validateConvertedSpec({ ...base, edges: [{ from: "a", to: "z" }] })).toThrow(/unknown node/);
    expect(() => validateConvertedSpec({ ...base, nodes: [{ id: "a", label: "A", parent: "a" }] })).toThrow(/cycle/);
    expect(() => validateConvertedSpec({ ...base, nodes: [{ id: "a b", label: "A" }] })).toThrow(/id/);
    expect(() => validateConvertedSpec({ ...base, summary: "x".repeat(4001) })).toThrow(/longer/);
    expect(() => validateConvertedSpec({ ...base, nodes: [] })).toThrow(/at least one/);
    expect(() => parseGraphSource(JSON.stringify({ ...base, nodes: [{ id: "a", label: "A", onclick: "x" }] }))).toThrow(/links and markup/);
  });

  it("stores compact JSON when only that fits in 48 KiB, and says when nothing does", () => {
    const nodes = Array.from({ length: 300 }, (_, i) => ({ id: `n${i}`, label: "x".repeat(70), summary: "y".repeat(40) }));
    const fits = convertedSource({ schema: "graphx/1", title: "T", nodes });
    expect(fits.includes("\n")).toBe(false);
    const huge = Array.from({ length: 300 }, (_, i) => ({ id: `n${i}`, label: "x".repeat(160), summary: "y".repeat(400) }));
    expect(() => convertedSource({ schema: "graphx/1", title: "T", nodes: huge })).toThrow(/limit is 48 KiB/);
  });

  it("remembers the source text with the document and forgets it when JSON replaces it", () => {
    const tab: GraphTab = {
      id: 1,
      kind: "graphx",
      spaceId: "space",
      title: "T",
      graphId: "g1",
      documentId: "00000000-0000-4000-8000-000000000001",
      source: JSON.stringify({ title: "T", nodes: [{ id: "a", label: "A" }] }),
      revision: 1,
      placement: "tab",
    };
    const converted = store("mermaid", "flowchart LR\n A --> B");
    if (!converted.ok) throw new Error(converted.message);
    const origin = { format: "mermaid" as const, text: "flowchart LR\n A --> B" };
    const [withOrigin] = replaceGraph([tab], "g1", tab.documentId, 1, converted.source, origin) as GraphTab[];
    expect(withOrigin.origin).toEqual(origin);
    const [plain] = replaceGraph([withOrigin], "g1", tab.documentId, 2, tab.source) as GraphTab[];
    expect(plain.origin).toBeUndefined();
    expect(parseGraphOrigin({ format: "mermaid", text: "x" })).toEqual({ format: "mermaid", text: "x" });
    expect(parseGraphOrigin({ format: "dot", text: "x" })).toBeUndefined();
    expect(originFormatOf("flow.mmd")).toBe("mermaid");
    expect(originFormatOf("seq.puml")).toBe("plantuml");
    expect(originFormatOf("graph.json")).toBeNull();
  });
});
