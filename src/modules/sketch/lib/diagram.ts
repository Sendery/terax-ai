/**
 * Turns a drawing into a plain diagram (boxes, arrows between them, frames
 * around them) and that diagram into Mermaid or GraphX, and a GraphX document
 * into Mermaid so Excalidraw's own Mermaid import can draw it.
 *
 * The converters are pure: they take Excalidraw elements as plain data, so
 * the heavy Excalidraw package never loads for them.
 */

/** The fields of an Excalidraw element the converters read. */
export type SketchElement = {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isDeleted?: boolean;
  text?: string;
  originalText?: string;
  containerId?: string | null;
  frameId?: string | null;
  name?: string | null;
  roundness?: unknown;
  strokeColor?: string;
  backgroundColor?: string;
  strokeStyle?: string;
  startBinding?: { elementId: string } | null;
  endBinding?: { elementId: string } | null;
  startArrowhead?: string | null;
  endArrowhead?: string | null;
};

export type DiagramShape = "rect" | "rounded" | "circle" | "decision" | "text";

export type DiagramNode = {
  id: string;
  label: string;
  shape: DiagramShape;
  /** The frame it sits in. */
  parent?: string;
  color?: string;
  fill?: string;
};

export type DiagramGroup = { id: string; label: string };

export type DiagramEdge = {
  id: string;
  from: string;
  to: string;
  label?: string;
  arrow: boolean;
  dashed: boolean;
};

export type Diagram = {
  direction: "right" | "down";
  nodes: DiagramNode[];
  groups: DiagramGroup[];
  edges: DiagramEdge[];
};

const BOX_TYPES = new Set(["rectangle", "ellipse", "diamond"]);
const FRAME_TYPES = new Set(["frame", "magicframe"]);
const LINK_TYPES = new Set(["arrow", "line"]);
const HEX = /^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/;
const DEFAULT_STROKE = new Set(["#000", "#000000", "#1e1e1e"]);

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

/**
 * The boxes, free text, frames and the arrows bound at both ends to them.
 * Ids are renumbered by position (n1, g1, e1) so the output is stable and
 * valid in both Mermaid and GraphX.
 */
export function extractDiagram(elements: readonly SketchElement[]): Diagram {
  const live = elements.filter((element) => !element.isDeleted);
  const labels = new Map<string, string>();
  for (const element of live) {
    if (element.type === "text" && element.containerId) {
      const text = textOf(element);
      if (text) labels.set(element.containerId, text);
    }
  }
  const frames = live
    .filter((element) => FRAME_TYPES.has(element.type))
    .sort(byPosition);
  const groupIds = new Map(
    frames.map((frame, index) => [frame.id, `g${index + 1}`]),
  );
  const groups = frames.map((frame, index) => ({
    id: `g${index + 1}`,
    label: (frame.name ?? "").trim() || `Frame ${index + 1}`,
  }));

  const boxes = live
    .filter(
      (element) =>
        BOX_TYPES.has(element.type) ||
        (element.type === "text" && !element.containerId && textOf(element)),
    )
    .sort(byPosition);
  const nodeIds = new Map(boxes.map((box, index) => [box.id, `n${index + 1}`]));
  const nodes = boxes.map((box): DiagramNode => {
    const parent = box.frameId ? groupIds.get(box.frameId) : undefined;
    const color =
      box.strokeColor &&
      HEX.test(box.strokeColor) &&
      !DEFAULT_STROKE.has(box.strokeColor.toLowerCase())
        ? box.strokeColor
        : undefined;
    const fill =
      box.backgroundColor && HEX.test(box.backgroundColor)
        ? box.backgroundColor
        : undefined;
    return {
      id: nodeIds.get(box.id) as string,
      label: box.type === "text" ? textOf(box) : (labels.get(box.id) ?? ""),
      shape: shapeOf(box),
      ...(parent ? { parent } : {}),
      ...(color ? { color } : {}),
      ...(fill ? { fill } : {}),
    };
  });

  const links = live
    .filter((element) => LINK_TYPES.has(element.type))
    .sort(byPosition);
  const edges: DiagramEdge[] = [];
  for (const link of links) {
    let from = link.startBinding
      ? nodeIds.get(link.startBinding.elementId)
      : undefined;
    let to = link.endBinding
      ? nodeIds.get(link.endBinding.elementId)
      : undefined;
    if (!from || !to) continue;
    const forward = !!link.endArrowhead;
    const backward = !!link.startArrowhead;
    // An arrow drawn backwards points at its start: flip it.
    if (backward && !forward) [from, to] = [to, from];
    const label = labels.get(link.id);
    edges.push({
      id: `e${edges.length + 1}`,
      from,
      to,
      ...(label ? { label } : {}),
      arrow: forward || backward,
      dashed: link.strokeStyle === "dashed" || link.strokeStyle === "dotted",
    });
  }

  return {
    direction: directionOf(edges, boxes, nodeIds),
    nodes,
    groups,
    edges,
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

/** A GraphX document, as the JSON a GraphX tab opens. Frames become parent nodes. */
export function diagramToGraphx(diagram: Diagram, title = "Drawing"): string {
  if (diagram.nodes.length === 0)
    throw new Error("Draw at least one box or text to make a GraphX diagram");
  if (diagram.nodes.length + diagram.groups.length > 160)
    throw new Error("GraphX takes up to 160 boxes and frames");
  const nodes = [
    ...diagram.groups.map((group) => ({
      id: group.id,
      label: clip(group.label, GRAPH_LABEL_MAX),
      frame: "dashed" as const,
    })),
    ...diagram.nodes.map((node) => ({
      id: node.id,
      label: clip(node.label, GRAPH_LABEL_MAX),
      shape: node.shape,
      ...(node.parent ? { parent: node.parent } : {}),
      ...(node.color ? { color: node.color } : {}),
      ...(node.fill ? { fill: node.fill } : {}),
    })),
  ];
  const edges = diagram.edges.slice(0, 500).map((edge) => ({
    id: edge.id,
    from: edge.from,
    to: edge.to,
    ...(edge.label ? { label: clip(edge.label, GRAPH_LABEL_MAX) } : {}),
    ...(edge.arrow ? {} : { head: "none" }),
    ...(edge.dashed ? { emphasis: "muted" } : {}),
  }));
  return JSON.stringify(
    {
      title: clip(title.trim() || "Drawing", GRAPH_TITLE_MAX),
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
