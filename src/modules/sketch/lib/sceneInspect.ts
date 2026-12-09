/**
 * A drawing as structured data for an agent (`sketch.inspect`): every live
 * element with its geometry, text, style, frame, groups, bindings and GraphX
 * data, plus the scene bounds and the canvas settings. Pages of elements keep
 * the answer well under the bridge's frame limit.
 */
import { FONT_FAMILIES } from "@/modules/sketch/lib/elements";
import {
  GRAPHX_KEY,
  graphxDataOf,
  type SceneElement,
} from "@/modules/sketch/lib/sceneTypes";

export const INSPECT_DEFAULT_LIMIT = 200;
export const INSPECT_MAX_LIMIT = 500;
/** Characters of JSON a page may take before it is cut short. */
export const INSPECT_MAX_CHARS = 240 * 1024;
const MAX_POINTS_SHOWN = 24;

export type Bounds = { x: number; y: number; width: number; height: number };

const FONT_NAMES = new Map<number, string>(
  Object.entries(FONT_FAMILIES).map(([name, value]) => [value, name]),
);

const round = (value: number) => Math.round(value * 100) / 100;

/** The element's axis-aligned bounds, rotation and points included. */
export function elementBounds(element: SceneElement): Bounds {
  let xs: number[];
  let ys: number[];
  if (element.points?.length) {
    xs = element.points.map((p) => element.x + p[0]);
    ys = element.points.map((p) => element.y + p[1]);
  } else {
    xs = [element.x, element.x + element.width];
    ys = [element.y, element.y + element.height];
  }
  const angle = element.angle ?? 0;
  if (angle) {
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const corners: [number, number][] = element.points?.length
      ? xs.map((x, i) => [x, ys[i]])
      : [
          [xs[0], ys[0]],
          [xs[1], ys[0]],
          [xs[1], ys[1]],
          [xs[0], ys[1]],
        ];
    const rotated = corners.map(([x, y]) => [
      cx + (x - cx) * cos - (y - cy) * sin,
      cy + (x - cx) * sin + (y - cy) * cos,
    ]);
    xs = rotated.map((p) => p[0]);
    ys = rotated.map((p) => p[1]);
  }
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** Bounds of every live element, or null for an empty drawing. */
export function sceneBounds(elements: readonly SceneElement[]): Bounds | null {
  const live = elements.filter((e) => !e.isDeleted);
  if (!live.length) return null;
  const boxes = live.map(elementBounds);
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const right = Math.max(...boxes.map((b) => b.x + b.width));
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  return {
    x: round(x),
    y: round(y),
    width: round(right - x),
    height: round(bottom - y),
  };
}

function roundnessName(value: unknown): "round" | "sharp" {
  return value ? "round" : "sharp";
}

/** One element as the agent reads it: only the fields that mean something for its type. */
export function describeElement(
  element: SceneElement,
  byId: ReadonlyMap<string, SceneElement>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: element.id,
    type: element.type,
    x: round(element.x),
    y: round(element.y),
    width: round(element.width),
    height: round(element.height),
  };
  if (element.angle) out.angle = round(((element.angle * 180) / Math.PI) % 360);
  if (element.type === "text") {
    out.text = element.originalText ?? element.text ?? "";
    out.fontSize = element.fontSize;
    out.fontFamily =
      FONT_NAMES.get(element.fontFamily ?? 0) ?? element.fontFamily;
    out.textAlign = element.textAlign;
    out.verticalAlign = element.verticalAlign;
    if (element.containerId) out.containerId = element.containerId;
  } else {
    const label = element.boundElements?.find((item) => item.type === "text");
    const text = label ? byId.get(label.id) : undefined;
    if (text && !text.isDeleted) {
      out.label = text.originalText ?? text.text ?? "";
      out.labelId = text.id;
    }
  }
  out.strokeColor = element.strokeColor;
  if (element.type !== "text") {
    out.backgroundColor = element.backgroundColor;
    out.fillStyle = element.fillStyle;
    out.strokeWidth = element.strokeWidth;
    out.strokeStyle = element.strokeStyle;
    out.roughness = element.roughness;
    out.roundness = roundnessName(element.roundness);
  }
  if ((element.opacity ?? 100) !== 100) out.opacity = element.opacity;
  if (element.frameId) out.frameId = element.frameId;
  if (element.groupIds?.length) out.groupIds = element.groupIds;
  if (element.type === "frame" || element.type === "magicframe")
    out.name = element.name ?? "";
  if (element.type === "arrow" || element.type === "line") {
    if (element.startBinding) out.from = element.startBinding.elementId;
    if (element.endBinding) out.to = element.endBinding.elementId;
    out.startArrowhead = element.startArrowhead ?? null;
    out.endArrowhead = element.endArrowhead ?? null;
  }
  if (element.points?.length && element.type !== "freedraw") {
    out.points = element.points
      .slice(0, MAX_POINTS_SHOWN)
      .map(([px, py]) => [round(element.x + px), round(element.y + py)]);
    if (element.points.length > MAX_POINTS_SHOWN)
      out.pointCount = element.points.length;
  } else if (element.type === "freedraw")
    out.pointCount = element.points?.length ?? 0;
  const arrows = element.boundElements
    ?.filter((item) => item.type === "arrow")
    .map((item) => item.id);
  if (arrows?.length) out.arrows = arrows;
  if (element.link) out.link = element.link;
  if (element.locked) out.locked = true;
  if (element.type === "image") out.fileId = element.fileId;
  const graphx = graphxDataOf(element);
  if (graphx) out.graphx = graphx;
  if (element.customData) {
    const rest = { ...element.customData };
    delete rest[GRAPHX_KEY];
    if (Object.keys(rest).length) {
      const text = JSON.stringify(rest);
      out.customData =
        text.length > 2048 ? { truncated: true, chars: text.length } : rest;
    }
  }
  return out;
}

export type InspectOptions = {
  offset?: number;
  limit?: number;
  ids?: readonly string[];
  /** Skip the decoration strokes of GraphX components. */
  skipParts?: boolean;
};

export type InspectScene = {
  elements: readonly SceneElement[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
};

export function inspectScene(
  scene: InspectScene,
  options: InspectOptions = {},
) {
  const live = scene.elements.filter((e) => !e.isDeleted);
  const byId = new Map(live.map((e) => [e.id, e]));
  const wanted = options.ids?.length ? new Set(options.ids) : null;
  const missing = wanted ? [...wanted].filter((id) => !byId.has(id)) : [];
  const listed = live.filter(
    (e) =>
      (!wanted || wanted.has(e.id)) &&
      !(options.skipParts && graphxDataOf(e)?.role === "part"),
  );
  const offset = Math.max(0, options.offset ?? 0);
  const limit = Math.min(
    INSPECT_MAX_LIMIT,
    Math.max(1, options.limit ?? INSPECT_DEFAULT_LIMIT),
  );
  const page: Record<string, unknown>[] = [];
  let chars = 0;
  let index = offset;
  for (; index < listed.length && page.length < limit; index++) {
    const described = describeElement(listed[index], byId);
    const size = JSON.stringify(described).length;
    if (page.length && chars + size > INSPECT_MAX_CHARS) break;
    chars += size;
    page.push(described);
  }
  const counts: Record<string, number> = {};
  for (const element of live)
    counts[element.type] = (counts[element.type] ?? 0) + 1;
  const parts = live.filter((e) => graphxDataOf(e)?.role === "part").length;
  return {
    total: listed.length,
    offset,
    returned: page.length,
    ...(index < listed.length
      ? { nextOffset: index, truncated: true }
      : { truncated: false }),
    ...(missing.length ? { missing } : {}),
    counts,
    ...(parts ? { graphxParts: parts } : {}),
    bounds: sceneBounds(live),
    canvas: {
      background: scene.appState.viewBackgroundColor ?? "#ffffff",
      grid: !!scene.appState.gridModeEnabled,
      gridSize: scene.appState.gridSize ?? null,
    },
    files: Object.keys(scene.files).length,
    elements: page,
  };
}
