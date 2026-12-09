/**
 * Turns a drawing into a plain diagram (boxes, arrows between them, frames
 * around them) and that diagram into Mermaid or GraphX, and a GraphX document
 * into Mermaid so Excalidraw's own Mermaid import can draw it.
 *
 * The converters are pure: they take Excalidraw elements as plain data, so
 * the heavy Excalidraw package never loads for them.
 */

import {
  type GraphxData,
  graphxDataOf,
  isRecordValue,
  type SceneElement,
} from "@/modules/sketch/lib/sceneTypes";

/** The fields of an Excalidraw element the converters read. */
export type SketchElement = SceneElement;

export type DiagramShape = "rect" | "rounded" | "circle" | "decision" | "text";

/** GraphX fields kept with a node, group or edge beyond what the diagram models. */
export type GraphxFields = Record<string, unknown>;

export type DiagramNode = {
  id: string;
  label: string;
  shape: DiagramShape;
  /** The frame it sits in. */
  parent?: string;
  color?: string;
  fill?: string;
  /** GraphX data drawn from the GraphX library (kind, shape, heat, owner...). */
  graphx?: GraphxFields;
};

export type DiagramGroup = {
  id: string;
  label: string;
  /** The group it sits in, for GraphX containers inside containers. */
  parent?: string;
  graphx?: GraphxFields;
};

export type DiagramEdge = {
  id: string;
  from: string;
  to: string;
  label?: string;
  arrow: boolean;
  dashed: boolean;
  /** GraphX edge kind (call, async, data...). */
  kind?: string;
  emphasis?: "hero" | "muted";
  graphx?: GraphxFields;
};

export type Diagram = {
  direction: "right" | "down";
  nodes: DiagramNode[];
  groups: DiagramGroup[];
  edges: DiagramEdge[];
  /** GraphX root data (title, owners, statuses...) kept by an imported document. */
  root?: GraphxFields;
};

const BOX_TYPES = new Set(["rectangle", "ellipse", "diamond"]);
const FRAME_TYPES = new Set(["frame", "magicframe"]);
const LINK_TYPES = new Set(["arrow", "line"]);
const HEX = /^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/;
const DEFAULT_STROKE = new Set(["#000", "#000000", "#1e1e1e", "#57606a"]);
const DEFAULT_FILL = new Set(["#fff", "#ffffff"]);
const GRAPH_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/** Keys that would carry links or markup, as `converted.ts` refuses them. */
const FORBIDDEN_KEY = /^(?:links|url|href|src|srcdoc|on[a-z]+)$|_html$/i;
/** Keys the diagram owns; data never overrides them. */
const STRUCTURAL = new Set([
  "id",
  "label",
  "parent",
  "from",
  "to",
  "nodes",
  "edges",
]);
const MAX_DATA_CHARS = 8 * 1024;

function textOf(element: SketchElement): string {
  return (element.originalText ?? element.text ?? "").trim();
}

function byPosition(a: SketchElement, b: SketchElement): number {
  return a.y - b.y || a.x - b.x || a.id.localeCompare(b.id);
}

function shapeOf(element: SketchElement): DiagramShape {
  if (element.type === "ellipse") return "circle";
  if (element.type === "diamond") return "decision";
  if (element.type === "text") return "text";
  return element.roundness ? "rounded" : "rect";
}

/** GraphX data with links, markup and structural keys removed, or undefined when too big or empty. */
export function cleanGraphxFields(data: unknown): GraphxFields | undefined {
  if (!isRecordValue(data)) return undefined;
  const scrub = (value: unknown, depth: number): unknown => {
    if (depth > 10) return undefined;
    if (Array.isArray(value))
      return value.slice(0, 200).map((item) => scrub(item, depth + 1));
    if (isRecordValue(value)) {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) {
        if (FORBIDDEN_KEY.test(key)) continue;
        const clean = scrub(item, depth + 1);
        if (clean !== undefined) out[key] = clean;
      }
      return out;
    }
    if (typeof value === "number")
      return Number.isFinite(value) ? value : undefined;
    if (typeof value === "string") return value.slice(0, 4000);
    if (typeof value === "boolean" || value === null) return value;
    return undefined;
  };
  const out: GraphxFields = {};
  for (const [key, value] of Object.entries(data)) {
    if (STRUCTURAL.has(key) || FORBIDDEN_KEY.test(key)) continue;
    const clean = scrub(value, 0);
    if (clean !== undefined) out[key] = clean;
  }
  if (!Object.keys(out).length) return undefined;
  if (JSON.stringify(out).length > MAX_DATA_CHARS) return undefined;
  return out;
}

/** Ids for the diagram: the GraphX id an element kept when it is valid and free, else `<prefix><n>`. */
function idAllocator() {
  const used = new Set<string>();
  const counters = new Map<string, number>();
  const reserve = (elements: { data?: GraphxData }[]) => {
    for (const { data } of elements)
      if (data?.id && GRAPH_ID.test(data.id)) used.add(data.id);
  };
  const next = (
    prefix: string,
    kept: string | undefined,
    claimed: Set<string>,
  ) => {
    if (kept && GRAPH_ID.test(kept) && !claimed.has(kept)) {
      claimed.add(kept);
      return kept;
    }
    let n = counters.get(prefix) ?? 0;
    let id: string;
    do id = `${prefix}${++n}`;
    while (used.has(id) || claimed.has(id));
    counters.set(prefix, n);
    claimed.add(id);
    return id;
  };
  return { reserve, next };
}

/** The edge kind and emphasis an arrow's look stands for. */
export function edgeLookOf(link: SketchElement): {
  dashed: boolean;
  dotted: boolean;
  kind?: string;
  emphasis?: "hero" | "muted";
} {
  const dashed = link.strokeStyle === "dashed";
  const dotted = link.strokeStyle === "dotted";
  const emphasis =
    (link.strokeWidth ?? 2) >= 4
      ? "hero"
      : (link.opacity ?? 100) <= 70
        ? "muted"
        : undefined;
  return {
    dashed: dashed || dotted,
    dotted,
    kind: dotted ? "data" : dashed ? "async" : undefined,
    ...(emphasis ? { emphasis } : {}),
  };
}

const DASHED_KINDS = new Set(["event", "queue", "async", "dependency"]);

function lineOfKind(kind: string | undefined): "solid" | "dashed" | "dotted" {
  if (kind === "data") return "dotted";
  return kind && DASHED_KINDS.has(kind) ? "dashed" : "solid";
}

/**
 * The boxes, free text, frames and the arrows bound at both ends to them.
 * Ids are renumbered by position (n1, g1, e1) so the output is stable and
 * valid in both Mermaid and GraphX, except that shapes drawn from GraphX
 * keep their GraphX id. GraphX data in `customData.graphx` comes back with
 * each node, group and edge; decoration strokes of a component are skipped.
 */
export function extractDiagram(elements: readonly SketchElement[]): Diagram {
  const live = elements.filter((element) => !element.isDeleted);
  const tagged = new Map<string, GraphxData>();
  for (const element of live) {
    const data = graphxDataOf(element);
    if (data) tagged.set(element.id, data);
  }
  const isPart = (element: SketchElement) => {
    const role = tagged.get(element.id)?.role;
    return role === "part" || role === "title";
  };
  const labels = new Map<string, string>();
  for (const element of live) {
    if (element.type === "text" && element.containerId) {
      const text = textOf(element);
      if (text) labels.set(element.containerId, text);
    }
  }
  const ids = idAllocator();
  ids.reserve([...tagged.values()].map((data) => ({ data })));
  const claimed = new Set<string>();
  const byGraphxId = new Map<string, string>();

  const frames = live
    .filter((element) => FRAME_TYPES.has(element.type))
    .sort(byPosition);
  const groupIds = new Map<string, string>();
  for (const frame of frames) {
    const data = tagged.get(frame.id);
    const id = ids.next("g", data?.id, claimed);
    groupIds.set(frame.id, id);
    if (data?.id) byGraphxId.set(data.id, id);
  }
  const groups = frames.map((frame, index): DiagramGroup => {
    const data = tagged.get(frame.id);
    const parentGraphx = data?.data?.parent;
    const graphx = cleanGraphxFields(data?.data);
    return {
      id: groupIds.get(frame.id) as string,
      label: (frame.name ?? "").trim() || `Frame ${index + 1}`,
      ...(typeof parentGraphx === "string" && parentGraphx !== data?.id
        ? { parentGraphx }
        : {}),
      ...(graphx ? { graphx } : {}),
    } as DiagramGroup;
  });

  const boxes = live
    .filter(
      (element) =>
        !isPart(element) &&
        (BOX_TYPES.has(element.type) ||
          (element.type === "text" && !element.containerId && textOf(element))),
    )
    .sort(byPosition);
  const nodeIds = new Map<string, string>();
  for (const box of boxes) {
    const data = tagged.get(box.id);
    const id = ids.next(
      "n",
      data?.role === "node" ? data.id : undefined,
      claimed,
    );
    nodeIds.set(box.id, id);
    if (data?.role === "node" && data.id) byGraphxId.set(data.id, id);
  }
  for (const group of groups as (DiagramGroup & { parentGraphx?: string })[]) {
    if (group.parentGraphx) {
      const parent = byGraphxId.get(group.parentGraphx);
      if (parent && parent !== group.id && groups.some((g) => g.id === parent))
        group.parent = parent;
      delete group.parentGraphx;
    }
  }
  const nodes = boxes.map((box): DiagramNode => {
    const parent = box.frameId ? groupIds.get(box.frameId) : undefined;
    const data = tagged.get(box.id);
    const graphx =
      data?.role === "node" ? cleanGraphxFields(data.data) : undefined;
    const fromGraphx = !!graphx;
    const stroke = box.strokeColor?.toLowerCase();
    const color =
      stroke && HEX.test(stroke) && !DEFAULT_STROKE.has(stroke)
        ? box.strokeColor
        : undefined;
    const background = box.backgroundColor?.toLowerCase();
    const fill =
      background &&
      HEX.test(background) &&
      !(fromGraphx && DEFAULT_FILL.has(background))
        ? box.backgroundColor
        : undefined;
    // Invisible bodies of drawn shapes carry no colour of their own.
    const visible = box.strokeColor !== "transparent";
    return {
      id: nodeIds.get(box.id) as string,
      label: box.type === "text" ? textOf(box) : (labels.get(box.id) ?? ""),
      shape: shapeOf(box),
      ...(parent ? { parent } : {}),
      ...(color && visible ? { color } : {}),
      ...(fill && visible ? { fill } : {}),
      ...(graphx ? { graphx } : {}),
    };
  });

  const links = live
    .filter((element) => LINK_TYPES.has(element.type) && !isPart(element))
    .sort(byPosition);
  const endpoint = (
    bound: { elementId: string } | null | undefined,
    graphxId: string | undefined,
  ) =>
    (bound
      ? (nodeIds.get(bound.elementId) ?? groupIds.get(bound.elementId))
      : undefined) ?? (graphxId ? byGraphxId.get(graphxId) : undefined);
  const edges: DiagramEdge[] = [];
  const edgeClaimed = new Set<string>();
  for (const link of links) {
    const data = tagged.get(link.id);
    const edgeData = data?.role === "edge" ? data : undefined;
    let from = endpoint(link.startBinding, edgeData?.from);
    let to = endpoint(link.endBinding, edgeData?.to);
    if (!from || !to) continue;
    const forward = !!link.endArrowhead;
    const backward = !!link.startArrowhead;
    // An arrow drawn backwards points at its start: flip it.
    if (backward && !forward && !edgeData) [from, to] = [to, from];
    const label = labels.get(link.id);
    const look = edgeLookOf(link);
    const graphx = cleanGraphxFields(edgeData?.data);
    // A kept kind stays while the arrow still looks like it.
    const keptKind = typeof graphx?.kind === "string" ? graphx.kind : undefined;
    const kind =
      keptKind &&
      lineOfKind(keptKind) ===
        (look.dotted ? "dotted" : look.dashed ? "dashed" : "solid")
        ? keptKind
        : look.kind;
    if (graphx) {
      delete graphx.kind;
      delete graphx.emphasis;
    }
    edges.push({
      id: ids.next("e", edgeData?.id, edgeClaimed),
      from,
      to,
      ...(label ? { label } : {}),
      arrow: forward || backward,
      dashed: look.dashed,
      ...(kind ? { kind } : {}),
      ...(look.emphasis ? { emphasis: look.emphasis } : {}),
      ...(graphx && Object.keys(graphx).length ? { graphx } : {}),
    });
  }

  const title = live.find(
    (element) => tagged.get(element.id)?.role === "title",
  );
  const root = title
    ? cleanGraphxFields(tagged.get(title.id)?.data)
    : undefined;

  return {
    direction: directionOf(edges, boxes, nodeIds),
    nodes,
    groups,
    edges,
    ...(root ? { root } : {}),
  };
}

function directionOf(
  edges: DiagramEdge[],
  boxes: SketchElement[],
  ids: Map<string, string>,
): Diagram["direction"] {
  const centers = new Map<string, { x: number; y: number }>();
  for (const box of boxes)
    centers.set(ids.get(box.id) as string, {
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
    });
  let dx = 0;
  let dy = 0;
  for (const edge of edges) {
    const a = centers.get(edge.from);
    const b = centers.get(edge.to);
    if (!a || !b) continue;
    dx += Math.abs(b.x - a.x);
    dy += Math.abs(b.y - a.y);
  }
  return dx > dy ? "right" : "down";
}

/** A label quoted for Mermaid: quotes become entities, lines become breaks. */
function mermaidText(text: string): string {
  return `"${text.replace(/"/g, "#quot;").replace(/\r?\n/g, "<br/>")}"`;
}

function mermaidNode(node: DiagramNode): string {
  const text = mermaidText(node.label || " ");
  switch (node.shape) {
    case "circle":
      return `${node.id}((${text}))`;
    case "decision":
      return `${node.id}{${text}}`;
    case "rounded":
      return `${node.id}(${text})`;
    default:
      return `${node.id}[${text}]`;
  }
}

/** A Mermaid flowchart of the diagram, frames as subgraphs. */
export function diagramToMermaid(diagram: Diagram): string {
  const lines = [`flowchart ${diagram.direction === "right" ? "LR" : "TD"}`];
  const loose = diagram.nodes.filter((node) => !node.parent);
  for (const group of diagram.groups) {
    lines.push(`  subgraph ${group.id}[${mermaidText(group.label)}]`);
    for (const node of diagram.nodes.filter((item) => item.parent === group.id))
      lines.push(`    ${mermaidNode(node)}`);
    lines.push("  end");
  }
  for (const node of loose) lines.push(`  ${mermaidNode(node)}`);
  for (const edge of diagram.edges) {
    const link = edge.dashed
      ? edge.arrow
        ? "-.->"
        : "-.-"
      : edge.emphasis === "hero"
        ? edge.arrow
          ? "==>"
          : "==="
        : edge.arrow
          ? "-->"
          : "---";
    const label = edge.label
      ? `|${mermaidText(edge.label.replace(/\|/g, "/"))}|`
      : "";
    lines.push(`  ${edge.from} ${link}${label} ${edge.to}`);
  }
  const free = diagram.nodes
    .filter((node) => node.shape === "text")
    .map((node) => node.id);
  if (free.length) {
    lines.push("  classDef text fill:none,stroke:none");
    lines.push(`  class ${free.join(",")} text`);
  }
  for (const node of diagram.nodes) {
    const style = [
      node.fill ? `fill:${node.fill}` : "",
      node.color ? `stroke:${node.color}` : "",
    ].filter(Boolean);
    if (style.length) lines.push(`  style ${node.id} ${style.join(",")}`);
  }
  return `${lines.join("\n")}\n`;
}

const GRAPH_LABEL_MAX = 160;
const GRAPH_TITLE_MAX = 80;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Node shapes the strict GraphX document schema accepts (`graphx/lib/document.ts`). */
const STRICT_SHAPES = new Set([
  "rect",
  "rounded",
  "terminal",
  "subroutine",
  "datastore",
  "cylinder-h",
  "circle",
  "dcircle",
  "hexagon",
  "decision",
  "io",
  "io-l",
  "trapezoid",
  "trapezoid-t",
  "flag",
  "document",
  "cloud",
  "bang",
  "triangle",
  "triangle-down",
  "hourglass",
  "delay",
  "card",
  "text",
  "arrow-right",
  "arrow-left",
  "arrow-up",
  "arrow-down",
  "note",
  "start",
  "end",
  "junction",
  "choice",
  "fork",
  "commit",
  "table",
  "class",
  "requirement",
  "tile",
  "actor",
  "person",
  "c4",
  "bar",
  "score",
  "ticket",
  "flowbar",
  "block",
  "gbar",
  "sbar",
  "commit-merge",
  "commit-highlight",
  "commit-reverse",
  "c4-db",
  "c4-queue",
]);
/** Data keys that alone still fit the strict schema. */
const STRICT_NODE_KEYS = new Set(["kind", "shape"]);

/** Whether the diagram carries GraphX data only the engine's own schema can hold. */
function needsEngineSchema(diagram: Diagram): boolean {
  if (diagram.root && Object.keys(diagram.root).some((key) => key !== "title"))
    return true;
  const rich = (data: GraphxFields | undefined) =>
    !!data &&
    Object.entries(data).some(
      ([key, value]) =>
        !STRICT_NODE_KEYS.has(key) ||
        (key === "shape" && !STRICT_SHAPES.has(String(value))) ||
        (key === "kind" && (typeof value !== "string" || value.length > 160)),
    );
  return (
    diagram.nodes.some((node) => rich(node.graphx)) ||
    diagram.groups.some((group) => rich(group.graphx)) ||
    diagram.edges.some(
      (edge) => !!edge.graphx && Object.keys(edge.graphx).length > 0,
    )
  );
}

/**
 * A GraphX document, as the JSON a GraphX tab opens. Frames become parent
 * nodes. A drawing made from GraphX components keeps their kinds, shapes and
 * data; when that data goes beyond the strict document schema the document
 * is written in the engine's own schema (`"schema": "graphx/1"`), which
 * `converted.ts` validates.
 */
export function diagramToGraphx(diagram: Diagram, title = "Drawing"): string {
  if (diagram.nodes.length === 0)
    throw new Error("Draw at least one box or text to make a GraphX diagram");
  if (diagram.nodes.length + diagram.groups.length > 160)
    throw new Error("GraphX takes up to 160 boxes and frames");
  const engine = needsEngineSchema(diagram);
  const rootTitle =
    typeof diagram.root?.title === "string" && diagram.root.title.trim()
      ? diagram.root.title
      : title;
  const nodes = [
    ...diagram.groups.map((group) => ({
      ...(group.graphx ?? {}),
      id: group.id,
      label: clip(group.label, GRAPH_LABEL_MAX),
      ...(group.graphx?.frame === undefined
        ? { frame: "dashed" as const }
        : {}),
      ...(group.parent ? { parent: group.parent } : {}),
    })),
    ...diagram.nodes.map((node) => {
      const data = node.graphx ?? {};
      const shape =
        typeof data.shape === "string" &&
        (engine || STRICT_SHAPES.has(data.shape))
          ? data.shape
          : node.shape;
      return {
        ...data,
        id: node.id,
        label: clip(node.label, GRAPH_LABEL_MAX),
        shape,
        ...(node.parent ? { parent: node.parent } : {}),
        ...(node.color ? { color: node.color } : {}),
        ...(node.fill ? { fill: node.fill } : {}),
      };
    }),
  ];
  const edges = diagram.edges.slice(0, 500).map((edge) => ({
    ...(edge.graphx ?? {}),
    id: edge.id,
    from: edge.from,
    to: edge.to,
    ...(edge.label ? { label: clip(edge.label, GRAPH_LABEL_MAX) } : {}),
    ...(edge.kind ? { kind: edge.kind } : {}),
    ...(edge.emphasis ? { emphasis: edge.emphasis } : {}),
    ...(edge.arrow || edge.graphx?.head !== undefined ? {} : { head: "none" }),
  }));
  const root = { ...(diagram.root ?? {}) };
  delete root.title;
  delete root.direction;
  delete root.schema;
  return JSON.stringify(
    {
      ...(engine ? { schema: "graphx/1", ...root } : {}),
      title: clip(rootTitle.trim() || "Drawing", GRAPH_TITLE_MAX),
      direction: diagram.direction,
      nodes,
      edges,
    },
    null,
    2,
  );
}

type GraphxLike = {
  direction?: string;
  nodes?: { id: string; label?: string; shape?: string; parent?: string }[];
  edges?: { from: string; to: string; label?: string; head?: string }[];
};

const ROUND = new Set(["circle", "dcircle", "start", "end", "junction"]);
const DECISION = new Set(["decision", "choice"]);
const ROUNDED = new Set(["rounded", "terminal"]);

/**
 * A GraphX document as a Mermaid flowchart, for Excalidraw's own Mermaid
 * import. Parents become subgraphs; flows and tours have no drawing.
 */
export function graphxToMermaid(source: string): string {
  let spec: GraphxLike;
  try {
    spec = JSON.parse(source) as GraphxLike;
  } catch {
    throw new Error("The GraphX document is not valid JSON");
  }
  const all = Array.isArray(spec.nodes)
    ? spec.nodes.filter((node) => node && typeof node.id === "string")
    : [];
  if (all.length === 0) throw new Error("The GraphX document has no nodes");
  const ids = new Map(all.map((node, index) => [node.id, `n${index + 1}`]));
  const parents = new Set(
    all
      .map((node) => node.parent)
      .filter((id): id is string => !!id && ids.has(id)),
  );
  const children = new Map<string | undefined, typeof all>();
  for (const node of all) {
    const key = node.parent && ids.has(node.parent) ? node.parent : undefined;
    children.set(key, [...(children.get(key) ?? []), node]);
  }
  const lines = [`flowchart ${spec.direction === "down" ? "TD" : "LR"}`];
  const seen = new Set<string>();
  const emit = (parent: string | undefined, depth: number) => {
    const pad = "  ".repeat(depth);
    for (const node of children.get(parent) ?? []) {
      if (seen.has(node.id)) continue;
      seen.add(node.id);
      const id = ids.get(node.id) as string;
      const label = (node.label ?? node.id).trim() || node.id;
      if (parents.has(node.id) && depth < 16) {
        lines.push(`${pad}subgraph ${id}[${mermaidText(label)}]`);
        emit(node.id, depth + 1);
        lines.push(`${pad}end`);
        continue;
      }
      const shape: DiagramShape = ROUND.has(node.shape ?? "")
        ? "circle"
        : DECISION.has(node.shape ?? "")
          ? "decision"
          : ROUNDED.has(node.shape ?? "")
            ? "rounded"
            : "rect";
      lines.push(`${pad}${mermaidNode({ id, label, shape })}`);
    }
  };
  emit(undefined, 1);
  for (const edge of Array.isArray(spec.edges) ? spec.edges : []) {
    const from = ids.get(edge?.from);
    const to = ids.get(edge?.to);
    if (!from || !to) continue;
    const link = edge.head === "none" ? "---" : "-->";
    const label = edge.label
      ? `|${mermaidText(edge.label.replace(/\|/g, "/"))}|`
      : "";
    lines.push(`  ${from} ${link}${label} ${to}`);
  }
  return `${lines.join("\n")}\n`;
}

/** Whether pasted text is a GraphX document rather than Mermaid. */
export function looksLikeGraphx(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{")) return false;
  try {
    const value = JSON.parse(trimmed) as { nodes?: unknown };
    return Array.isArray(value.nodes);
  } catch {
    return false;
  }
}
