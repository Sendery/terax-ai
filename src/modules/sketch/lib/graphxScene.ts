/**
 * A GraphX document drawn as Excalidraw elements without going through
 * Mermaid: nodes become GraphX library components carrying their GraphX data,
 * containers (nodes that are a parent) become frames, edges become arrows
 * bound to their ends and styled by kind, and the document's root data
 * (title, owners, statuses, tour...) rides on a title text. `extractDiagram`
 * reads all of it back, so GraphX -> drawing -> GraphX keeps it.
 *
 * Layout is a layered one computed here: GraphX's own ELK layout runs only
 * inside its sandboxed frame.
 */
import { cleanGraphxFields } from "@/modules/sketch/lib/diagram";
import {
  addBound,
  binding,
  boundaryPoint,
  centerOf,
  FONT_FAMILIES,
  frameElement,
  linearElement,
  randomId,
  routeBetween,
  textElement,
} from "@/modules/sketch/lib/elements";
import { edgeStyleFor, KIND_CARD } from "@/modules/sketch/lib/graphxCatalog";
import {
  componentElements,
  edgeStyle,
  itemForNode,
  LABEL_FONT_SIZE,
} from "@/modules/sketch/lib/graphxLibrary";
import {
  GRAPHX_KEY,
  type GraphxData,
  isRecordValue,
  type SceneElement,
} from "@/modules/sketch/lib/sceneTypes";

export const GRAPHX_IMPORT_MAX_NODES = 300;
export const GRAPHX_IMPORT_MAX_EDGES = 800;

const LAYER_GAP = 110;
const NODE_GAP = 40;
const FRAME_PADDING = 28;
const BAND_GAP = 70;
const TITLE_GAP = 50;

type GraphxNode = Record<string, unknown> & { id: string };
type GraphxEdge = Record<string, unknown> & { from: string; to: string };

export type GraphxScene = {
  elements: SceneElement[];
  /** Whose layout placed the nodes. */
  layout: "graphx" | "layered";
  nodes: number;
  groups: number;
  edges: number;
  warnings: string[];
};

type Size = { w: number; h: number };
type Rect = { x: number; y: number; width: number; height: number };

const HEX = /^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/;

/** GraphX heads as Excalidraw arrowheads; the GraphX value is kept in the data. */
const ARROWHEADS: Record<string, string | null> = {
  arrow: "arrow",
  open: "arrow",
  none: null,
  line: null,
  triangle: "triangle_outline",
  diamond: "diamond",
  odiamond: "diamond_outline",
  circle: "circle_outline",
  lollipop: "circle_outline",
  cross: "bar",
  one: "crowfoot_one",
  "zero-one": "crowfoot_one",
  "one-many": "crowfoot_one_or_many",
  "zero-many": "crowfoot_many",
};

function parse(source: string): {
  root: Record<string, unknown>;
  nodes: GraphxNode[];
  edges: GraphxEdge[];
} {
  let json: unknown;
  try {
    json = JSON.parse(source);
  } catch {
    throw new Error("The GraphX document is not valid JSON");
  }
  if (!isRecordValue(json) || !Array.isArray(json.nodes))
    throw new Error("The GraphX document has no nodes");
  const seen = new Set<string>();
  const nodes: GraphxNode[] = [];
  for (const raw of json.nodes) {
    if (
      !isRecordValue(raw) ||
      typeof raw.id !== "string" ||
      !raw.id ||
      raw.id.length > 64
    )
      continue;
    if (seen.has(raw.id)) throw new Error(`Duplicate GraphX node id ${raw.id}`);
    seen.add(raw.id);
    nodes.push(raw as GraphxNode);
  }
  if (!nodes.length) throw new Error("The GraphX document has no nodes");
  if (nodes.length > GRAPHX_IMPORT_MAX_NODES)
    throw new Error(
      `GraphX import takes up to ${GRAPHX_IMPORT_MAX_NODES} nodes`,
    );
  const edges = (Array.isArray(json.edges) ? json.edges : []).filter(
    (raw): raw is GraphxEdge =>
      isRecordValue(raw) &&
      typeof raw.from === "string" &&
      typeof raw.to === "string" &&
      seen.has(raw.from) &&
      seen.has(raw.to),
  );
  if (edges.length > GRAPHX_IMPORT_MAX_EDGES)
    throw new Error(
      `GraphX import takes up to ${GRAPHX_IMPORT_MAX_EDGES} edges`,
    );
  const root: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(json))
    if (key !== "nodes" && key !== "edges" && key !== "schema")
      root[key] = value;
  return { root, nodes, edges };
}

function labelOf(node: GraphxNode): string {
  const label =
    typeof node.label === "string" && node.label.trim() ? node.label : node.id;
  return label.slice(0, 160);
}

function sizeOf(node: GraphxNode): Size {
  const item = itemForNode(node);
  if (item.category === "kind") return { w: KIND_CARD.w, h: KIND_CARD.h };
  if (item.category === "shape")
    return { w: item.shape.geometry.w, h: item.shape.geometry.h };
  return { w: 180, h: 64 };
}

/** A node box from GraphX's own layout (`GraphConverter.layout`). */
export type EngineBox = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
};

/**
 * Positions from GraphX's layout, kept centre for centre. Library components
 * are larger than GraphX's cards, so the layout is spread by how much larger
 * they are on each axis; then it starts at `start`. Null unless every leaf
 * has a box.
 */
export function engineRects(
  leafIds: readonly string[],
  sizes: ReadonlyMap<string, { w: number; h: number }>,
  boxes: readonly EngineBox[] | undefined,
  start: { x: number; y: number },
): Map<string, Rect> | null {
  if (!boxes?.length || !leafIds.length) return null;
  const byId = new Map(boxes.map((box) => [box.id, box]));
  if (!leafIds.every((id) => byId.has(id) && sizes.has(id))) return null;
  let sx = 1;
  let sy = 1;
  for (const id of leafIds) {
    const box = byId.get(id) as EngineBox;
    const size = sizes.get(id) as { w: number; h: number };
    sx = Math.max(sx, size.w / Math.max(box.w, 1));
    sy = Math.max(sy, size.h / Math.max(box.h, 1));
  }
  sx = Math.min(sx, 3);
  sy = Math.min(sy, 3);
  const placed = leafIds.map((id) => {
    const box = byId.get(id) as EngineBox;
    const size = sizes.get(id) as { w: number; h: number };
    return {
      id,
      x: (box.x + box.w / 2) * sx - size.w / 2,
      y: (box.y + box.h / 2) * sy - size.h / 2,
      width: size.w,
      height: size.h,
    };
  });
  const minX = Math.min(...placed.map((r) => r.x));
  const minY = Math.min(...placed.map((r) => r.y));
  return new Map(
    placed.map(({ id, ...rect }) => [
      id,
      { ...rect, x: rect.x - minX + start.x, y: rect.y - minY + start.y },
    ]),
  );
}

/** Longest-path layers, cycles broken where a depth-first walk meets them. */
function layersOf(
  ids: string[],
  edges: [string, string][],
): Map<string, number> {
  const out = new Map<string, string[]>();
  for (const id of ids) out.set(id, []);
  for (const [from, to] of edges) if (from !== to) out.get(from)?.push(to);
  const state = new Map<string, 1 | 2>();
  const order: string[] = [];
  const forward = new Set<string>();
  for (const start of ids) {
    if (state.has(start)) continue;
    const stack: [string, number][] = [[start, 0]];
    state.set(start, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const next = out.get(top[0]) ?? [];
      if (top[1] < next.length) {
        const child = next[top[1]++];
        if (!state.has(child)) {
          state.set(child, 1);
          forward.add(`${top[0]}\u0000${child}`);
          stack.push([child, 0]);
        } else if (state.get(child) === 2)
          forward.add(`${top[0]}\u0000${child}`);
      } else {
        state.set(top[0], 2);
        order.push(top[0]);
        stack.pop();
      }
    }
  }
  order.reverse();
  const layer = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const id of order)
    for (const child of out.get(id) ?? [])
      if (forward.has(`${id}\u0000${child}`))
        layer.set(
          child,
          Math.max(layer.get(child) ?? 0, (layer.get(id) ?? 0) + 1),
        );
  return layer;
}

/**
 * Draws a GraphX document as elements starting at `origin`. Ids come from
 * `newId` (random by default) so they never collide with a drawing's own.
 */
export function graphxToScene(
  source: string,
  options: {
    newId?: () => string;
    origin?: { x: number; y: number };
    /** Boxes from GraphX's own layout; the layered layout is used without them. */
    layout?: readonly EngineBox[];
  } = {},
): GraphxScene {
  const newId = options.newId ?? randomId;
  const origin = options.origin ?? { x: 0, y: 0 };
  const { root, nodes, edges } = parse(source);
  const warnings: string[] = [];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const parentOf = (node: GraphxNode) =>
    typeof node.parent === "string" &&
    byId.has(node.parent) &&
    node.parent !== node.id
      ? node.parent
      : undefined;
  const containers = new Set(
    nodes.map(parentOf).filter((id): id is string => id !== undefined),
  );
  const ancestors = (id: string): string[] => {
    const chain: string[] = [];
    const seen = new Set([id]);
    let parent = parentOf(byId.get(id) as GraphxNode);
    while (parent && !seen.has(parent) && chain.length < 16) {
      chain.push(parent);
      seen.add(parent);
      parent = parentOf(byId.get(parent) as GraphxNode);
    }
    return chain;
  };
  const leaves = nodes.filter((node) => !containers.has(node.id));
  const down = root.direction === "down";
  const sizes = new Map(leaves.map((node) => [node.id, sizeOf(node)]));
  const main = (size: Size) => (down ? size.h : size.w);
  const cross = (size: Size) => (down ? size.w : size.h);

  const leafIds = leaves.map((node) => node.id);
  const leafSet = new Set(leafIds);
  const layer = layersOf(
    leafIds,
    edges
      .filter((edge) => leafSet.has(edge.from) && leafSet.has(edge.to))
      .map((edge) => [edge.from, edge.to]),
  );
  const layerCount = Math.max(0, ...layer.values()) + 1;
  const index = new Map(nodes.map((node, i) => [node.id, i]));
  const chains = new Map(leafIds.map((id) => [id, ancestors(id)]));
  const depth = Math.max(
    0,
    ...[...chains.values()].map((chain) => chain.length),
  );
  const bandOf = (id: string) => {
    const chain = chains.get(id) ?? [];
    return chain[chain.length - 1] ?? "";
  };
  const pathOf = (id: string) =>
    [...(chains.get(id) ?? [])].reverse().join("/");

  const bands: string[] = [];
  for (const id of leafIds)
    if (!bands.includes(bandOf(id))) bands.push(bandOf(id));

  const layerMain: number[] = Array.from({ length: layerCount }, () => 0);
  for (const id of leafIds) {
    const l = layer.get(id) ?? 0;
    layerMain[l] = Math.max(layerMain[l], main(sizes.get(id) as Size));
  }
  const layerStart: number[] = [];
  let cursor = 0;
  for (let l = 0; l < layerCount; l++) {
    layerStart.push(cursor);
    cursor += layerMain[l] + LAYER_GAP;
  }

  const crossPos = new Map<string, number>();
  let bandStart = 0;
  const bandGap = BAND_GAP + FRAME_PADDING * 2 * depth;
  for (const band of bands) {
    let bandSize = 0;
    for (let l = 0; l < layerCount; l++) {
      const members = leafIds
        .filter((id) => bandOf(id) === band && layer.get(id) === l)
        .sort(
          (a, b) =>
            pathOf(a).localeCompare(pathOf(b)) ||
            (index.get(a) ?? 0) - (index.get(b) ?? 0),
        );
      let offset = 0;
      let lastPath: string | undefined;
      for (const id of members) {
        // Siblings of another container keep a frame's width apart.
        if (lastPath !== undefined && pathOf(id) !== lastPath)
          offset += FRAME_PADDING * 2;
        crossPos.set(id, bandStart + offset);
        offset += cross(sizes.get(id) as Size) + NODE_GAP;
        lastPath = pathOf(id);
      }
      bandSize = Math.max(bandSize, offset);
    }
    bandStart += bandSize + bandGap;
  }

  const top =
    origin.y + (root.title ? TITLE_GAP + 10 : 0) + FRAME_PADDING * depth;
  const left = origin.x + FRAME_PADDING * depth;
  const rects = new Map<string, Rect>();
  for (const id of leafIds) {
    const size = sizes.get(id) as Size;
    const l = layer.get(id) ?? 0;
    const along = layerStart[l] + (layerMain[l] - main(size)) / 2;
    const across = crossPos.get(id) ?? 0;
    rects.set(id, {
      x: left + (down ? across : along),
      y: top + (down ? along : across),
      width: size.w,
      height: size.h,
    });
  }

  const engine = engineRects(leafIds, sizes, options.layout, {
    x: left,
    y: top,
  });
  if (engine) for (const [id, rect] of engine) rects.set(id, rect);

  // Containers become frames: deepest first, each around what it holds.
  const frameIds = new Map<string, string>();
  for (const id of containers) frameIds.set(id, newId());
  const containerDepth = (id: string) => ancestors(id).length;
  const frameRects = new Map<string, Rect>();
  for (const id of [...containers].sort(
    (a, b) => containerDepth(b) - containerDepth(a),
  )) {
    const inside = [
      ...leafIds
        .filter((leaf) => parentOf(byId.get(leaf) as GraphxNode) === id)
        .map((leaf) => rects.get(leaf)),
      ...[...containers]
        .filter((c) => parentOf(byId.get(c) as GraphxNode) === id)
        .map((c) => frameRects.get(c)),
    ].filter((rect): rect is Rect => !!rect);
    if (!inside.length) continue;
    const x0 = Math.min(...inside.map((r) => r.x)) - FRAME_PADDING;
    const y0 = Math.min(...inside.map((r) => r.y)) - FRAME_PADDING;
    const x1 = Math.max(...inside.map((r) => r.x + r.width)) + FRAME_PADDING;
    const y1 = Math.max(...inside.map((r) => r.y + r.height)) + FRAME_PADDING;
    frameRects.set(id, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  }

  const elements: SceneElement[] = [];
  if (typeof root.title === "string" && root.title.trim()) {
    const data = cleanGraphxFields(root) ?? {};
    elements.push(
      textElement({
        id: newId(),
        text: root.title.trim().slice(0, 80),
        x: origin.x,
        y: origin.y,
        fontSize: 28,
        fontFamily: FONT_FAMILIES.normal,
        customData: {
          [GRAPHX_KEY]: {
            role: "title",
            data: { ...data, title: root.title },
          } satisfies GraphxData,
        },
      }),
    );
  }

  const bodies = new Map<string, SceneElement>();
  const componentOf = new Map<string, SceneElement[]>();
  for (const node of leaves) {
    const rect = rects.get(node.id) as Rect;
    const parent = parentOf(node);
    const data = cleanGraphxFields(node) ?? {};
    delete data.color;
    delete data.fill;
    const color =
      typeof node.color === "string" && HEX.test(node.color)
        ? node.color
        : undefined;
    const fill =
      typeof node.fill === "string" && HEX.test(node.fill)
        ? node.fill
        : undefined;
    const component = componentElements({
      item: itemForNode(node),
      x: rect.x,
      y: rect.y,
      label: labelOf(node),
      data,
      graphxId: node.id,
      color,
      fill,
      frameId: parent ? frameIds.get(parent) : null,
      newId,
    });
    bodies.set(node.id, component.body);
    componentOf.set(node.id, component.elements);
  }

  const arrows: SceneElement[] = [];
  let drawnEdges = 0;
  for (const edge of edges) {
    const fromBody = bodies.get(edge.from);
    const toBody = bodies.get(edge.to);
    const fromRect = fromBody ?? frameRects.get(edge.from);
    const toRect = toBody ?? frameRects.get(edge.to);
    if (!fromRect || !toRect) {
      warnings.push(
        `Edge ${edge.from} -> ${edge.to} has an end with nothing drawn`,
      );
      continue;
    }
    const kind = typeof edge.kind === "string" ? edge.kind : undefined;
    const emphasis =
      typeof edge.emphasis === "string" ? edge.emphasis : undefined;
    const style = edgeStyle(edgeStyleFor(kind, emphasis));
    if (typeof edge.color === "string" && HEX.test(edge.color))
      style.strokeColor = edge.color;
    if (
      edge.line === "dashed" ||
      edge.line === "dotted" ||
      edge.line === "solid"
    )
      style.strokeStyle = edge.line;
    const fromBox = { ...fromRect, type: fromBody?.type ?? "rectangle" };
    const toBox = { ...toRect, type: toBody?.type ?? "rectangle" };
    let points: [number, number][];
    if (edge.from === edge.to) {
      const [cx, cy] = centerOf(fromBox);
      const start = boundaryPoint(fromBox, [cx + fromBox.width, cy]);
      const end = boundaryPoint(fromBox, [cx, cy - fromBox.height]);
      points = [
        start,
        [start[0] + 40, start[1]],
        [start[0] + 40, end[1] - 40],
        [end[0], end[1] - 40],
        end,
      ];
    } else points = routeBetween(fromBox, toBox);
    const arrowId = newId();
    const data = cleanGraphxFields(edge) ?? {};
    delete data.color;
    delete data.line;
    const head = typeof edge.head === "string" ? edge.head : undefined;
    const tail = typeof edge.tail === "string" ? edge.tail : undefined;
    let arrow = linearElement(
      "arrow",
      points,
      {
        id: arrowId,
        customData: {
          [GRAPHX_KEY]: {
            role: "edge",
            ...(typeof edge.id === "string" ? { id: edge.id } : {}),
            from: edge.from,
            to: edge.to,
            data,
          } satisfies GraphxData,
        },
      },
      style,
    );
    arrow = {
      ...arrow,
      startArrowhead: tail && tail in ARROWHEADS ? ARROWHEADS[tail] : null,
      endArrowhead: head && head in ARROWHEADS ? ARROWHEADS[head] : "arrow",
      startBinding: fromBody ? binding(fromBody.id) : null,
      endBinding: toBody ? binding(toBody.id) : null,
    };
    if (fromBody)
      bodies.set(
        edge.from,
        addBound(bodies.get(edge.from) as SceneElement, {
          id: arrowId,
          type: "arrow",
        }),
      );
    if (toBody)
      bodies.set(
        edge.to,
        addBound(bodies.get(edge.to) as SceneElement, {
          id: arrowId,
          type: "arrow",
        }),
      );
    arrows.push(arrow);
    const label =
      typeof edge.label === "string" ? edge.label.trim().slice(0, 160) : "";
    if (label) {
      const text = textElement({
        id: newId(),
        text: label,
        fontSize: LABEL_FONT_SIZE - 2,
        fontFamily: FONT_FAMILIES.normal,
        containerId: arrowId,
        strokeColor: style.strokeColor,
      });
      arrows[arrows.length - 1] = {
        ...arrow,
        boundElements: [{ id: text.id, type: "text" }],
      };
      arrows.push(text);
    }
    drawnEdges++;
  }

  for (const node of leaves) {
    const body = bodies.get(node.id) as SceneElement;
    elements.push(
      ...(componentOf.get(node.id) ?? []).map((element) =>
        element.id === body.id ? body : element,
      ),
    );
  }
  elements.push(...arrows);

  for (const id of containers) {
    const rect = frameRects.get(id);
    const node = byId.get(id) as GraphxNode;
    if (!rect) {
      warnings.push(`Container ${id} holds nothing that is drawn`);
      continue;
    }
    const data = cleanGraphxFields(node) ?? {};
    const parent = parentOf(node);
    elements.push(
      frameElement({
        id: frameIds.get(id) as string,
        ...rect,
        name: labelOf(node),
        customData: {
          [GRAPHX_KEY]: {
            role: "group",
            id,
            data: { ...data, ...(parent ? { parent } : {}) },
          } satisfies GraphxData,
        },
      }),
    );
  }

  return {
    elements,
    layout: engine ? "graphx" : "layered",
    nodes: leaves.length,
    groups: frameRects.size,
    edges: drawnEdges,
    warnings: warnings.slice(0, 20),
  };
}
