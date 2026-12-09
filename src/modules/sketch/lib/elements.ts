/**
 * Builders for new Excalidraw elements as plain data, plus the geometry the
 * edit operations need (where an arrow meets a shape, where a label sits in
 * its container). Text sizes here are estimates; the shell measures them
 * with Excalidraw before the elements reach a drawing.
 */

import type {
  Binding,
  BoundRef,
  SceneElement,
} from "@/modules/sketch/lib/sceneTypes";
import type { Polyline } from "@/modules/sketch/lib/svgPath";

/** Excalidraw's font family numbers (0.18). */
export const FONT_FAMILIES = {
  hand: 5,
  normal: 6,
  code: 8,
  virgil: 1,
  helvetica: 2,
  cascadia: 3,
  lilita: 7,
  liberation: 9,
} as const;

const LINE_HEIGHT: Record<number, number> = {
  1: 1.25,
  2: 1.15,
  3: 1.2,
  5: 1.25,
  6: 1.35,
  7: 1.15,
  8: 1.25,
  9: 1.15,
};

export const BOUND_TEXT_PADDING = 5;
export const ARROW_GAP = 6;
const ID_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

/** A new element id in Excalidraw's own format (21 url-safe characters). */
export function randomId(): string {
  const bytes = new Uint8Array(21);
  crypto.getRandomValues(bytes);
  let id = "";
  for (const byte of bytes) id += ID_ALPHABET[byte & 63];
  return id;
}

export function randomSeed(): number {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return bytes[0] % 2_147_483_647;
}

export function lineHeightOf(fontFamily: number): number {
  return LINE_HEIGHT[fontFamily] ?? 1.25;
}

/** A rough text size; the shell replaces it with a measured one. */
export function estimateText(
  text: string,
  fontSize: number,
  fontFamily: number,
): { width: number; height: number } {
  const lines = text.split("\n");
  const longest = lines.reduce((max, line) => Math.max(max, line.length), 0);
  const factor = fontFamily === FONT_FAMILIES.normal ? 0.55 : 0.6;
  return {
    width: Math.max(1, Math.ceil(longest * fontSize * factor)),
    height: Math.ceil(lines.length * fontSize * lineHeightOf(fontFamily)),
  };
}

export type Style = {
  strokeColor?: string;
  backgroundColor?: string;
  fillStyle?: string;
  strokeWidth?: number;
  strokeStyle?: string;
  roughness?: number;
  opacity?: number;
};

type Base = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  groupIds?: string[];
  frameId?: string | null;
  customData?: Record<string, unknown>;
};

function common(type: string, base: Base, style: Style): SceneElement {
  return {
    type,
    id: base.id,
    x: base.x,
    y: base.y,
    width: base.width,
    height: base.height,
    angle: 0,
    strokeColor: style.strokeColor ?? "#1e1e1e",
    backgroundColor: style.backgroundColor ?? "transparent",
    fillStyle: style.fillStyle ?? "solid",
    strokeWidth: style.strokeWidth ?? 2,
    strokeStyle: style.strokeStyle ?? "solid",
    roughness: style.roughness ?? 1,
    opacity: style.opacity ?? 100,
    roundness: null,
    groupIds: base.groupIds ?? [],
    frameId: base.frameId ?? null,
    boundElements: [],
    isDeleted: false,
    locked: false,
    link: null,
    seed: randomSeed(),
    version: 1,
    versionNonce: randomSeed(),
    index: null,
    ...(base.customData ? { customData: base.customData } : {}),
  };
}

export function shapeElement(
  type: "rectangle" | "ellipse" | "diamond",
  base: Base & { rounded?: boolean },
  style: Style = {},
): SceneElement {
  return {
    ...common(type, base, style),
    roundness: base.rounded ? { type: type === "rectangle" ? 3 : 2 } : null,
  };
}

export type TextOptions = {
  id: string;
  text: string;
  x?: number;
  y?: number;
  fontSize?: number;
  fontFamily?: number;
  textAlign?: string;
  verticalAlign?: string;
  containerId?: string | null;
  strokeColor?: string;
  groupIds?: string[];
  frameId?: string | null;
  customData?: Record<string, unknown>;
};

export function textElement(options: TextOptions): SceneElement {
  const fontSize = options.fontSize ?? 20;
  const fontFamily = options.fontFamily ?? FONT_FAMILIES.hand;
  const size = estimateText(options.text, fontSize, fontFamily);
  return {
    ...common(
      "text",
      {
        id: options.id,
        x: options.x ?? 0,
        y: options.y ?? 0,
        width: size.width,
        height: size.height,
        groupIds: options.groupIds,
        frameId: options.frameId,
        customData: options.customData,
      },
      { strokeColor: options.strokeColor, backgroundColor: "transparent" },
    ),
    text: options.text,
    originalText: options.text,
    fontSize,
    fontFamily,
    textAlign: options.textAlign ?? (options.containerId ? "center" : "left"),
    verticalAlign:
      options.verticalAlign ?? (options.containerId ? "middle" : "top"),
    containerId: options.containerId ?? null,
    lineHeight: lineHeightOf(fontFamily),
    autoResize: true,
  };
}

/** A polyline in local coordinates as a line element at `origin`, scaled. */
export function polylineElement(
  polyline: Polyline,
  origin: { x: number; y: number },
  scale: number,
  base: Omit<Base, "x" | "y" | "width" | "height">,
  style: Style,
): SceneElement {
  const absolute = polyline.points.map(
    ([px, py]) => [origin.x + px * scale, origin.y + py * scale] as const,
  );
  return linearElement("line", absolute, base, style);
}

/** A line or arrow through absolute points. */
export function linearElement(
  type: "line" | "arrow",
  absolute: readonly (readonly [number, number])[],
  base: Omit<Base, "x" | "y" | "width" | "height">,
  style: Style,
): SceneElement {
  const [x0, y0] = absolute[0];
  const points = absolute.map(([px, py]) => [px - x0, py - y0] as const);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return {
    ...common(
      type,
      {
        ...base,
        x: x0,
        y: y0,
        width: Math.max(...xs) - Math.min(...xs),
        height: Math.max(...ys) - Math.min(...ys),
      },
      style,
    ),
    points,
    startBinding: null,
    endBinding: null,
    startArrowhead: null,
    endArrowhead: type === "arrow" ? "arrow" : null,
    ...(type === "arrow" ? { elbowed: false } : {}),
  };
}

export function frameElement(base: Base & { name: string }): SceneElement {
  return {
    ...common("frame", base, {
      strokeColor: "#bbb",
      backgroundColor: "transparent",
      roughness: 0,
      strokeWidth: 2,
    }),
    name: base.name,
  };
}

type Box = Pick<SceneElement, "x" | "y" | "width" | "height" | "type">;

export function centerOf(box: Box): [number, number] {
  return [box.x + box.width / 2, box.y + box.height / 2];
}

/**
 * Where the segment from the shape's centre toward `toward` leaves the shape,
 * pushed out by `gap`. Rectangles, ellipses and diamonds use their own outline.
 */
export function boundaryPoint(
  box: Box,
  toward: readonly [number, number],
  gap = ARROW_GAP,
): [number, number] {
  const [cx, cy] = centerOf(box);
  const dx = toward[0] - cx;
  const dy = toward[1] - cy;
  if (dx === 0 && dy === 0) return [cx, cy];
  const hw = Math.max(box.width / 2, 0.5);
  const hh = Math.max(box.height / 2, 0.5);
  let t: number;
  if (box.type === "ellipse")
    t = 1 / Math.sqrt((dx * dx) / (hw * hw) + (dy * dy) / (hh * hh));
  else if (box.type === "diamond")
    t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else t = Math.min(hw / Math.abs(dx || 1e-9), hh / Math.abs(dy || 1e-9));
  const length = Math.hypot(dx, dy);
  const extra = gap / length;
  return [cx + dx * (t + extra), cy + dy * (t + extra)];
}

/** Absolute points of a straight arrow between two shapes. */
export function routeBetween(
  from: Box,
  to: Box,
): [[number, number], [number, number]] {
  const start = boundaryPoint(from, centerOf(to));
  const end = boundaryPoint(to, centerOf(from));
  return [start, end];
}

export function binding(elementId: string): Binding {
  return { elementId, focus: 0, gap: ARROW_GAP };
}

export function addBound(element: SceneElement, ref: BoundRef): SceneElement {
  const existing = element.boundElements ?? [];
  if (existing.some((item) => item.id === ref.id)) return element;
  return { ...element, boundElements: [...existing, ref] };
}

/** Excalidraw's maximum width for a label in its container. */
export function labelMaxWidth(container: Box): number {
  if (container.type === "ellipse")
    return (
      Math.round((container.width / 2) * Math.SQRT2) - BOUND_TEXT_PADDING * 2
    );
  if (container.type === "diamond")
    return Math.round(container.width / 2) - BOUND_TEXT_PADDING * 2;
  return container.width - BOUND_TEXT_PADDING * 2;
}

function labelMaxHeight(container: Box): number {
  if (container.type === "ellipse")
    return (
      Math.round((container.height / 2) * Math.SQRT2) - BOUND_TEXT_PADDING * 2
    );
  if (container.type === "diamond")
    return Math.round(container.height / 2) - BOUND_TEXT_PADDING * 2;
  return container.height - BOUND_TEXT_PADDING * 2;
}

/** Container height that fits a label of `textHeight`. */
function heightFor(type: string, textHeight: number): number {
  const inner = textHeight + BOUND_TEXT_PADDING * 2;
  if (type === "ellipse") return Math.ceil((inner * 2) / Math.SQRT2);
  if (type === "diamond") return Math.ceil(inner * 2);
  return inner;
}

/**
 * Places a label in its container the way Excalidraw does, growing the
 * container when the label is taller than it.
 */
export function placeLabel(
  container: SceneElement,
  text: SceneElement,
): { container: SceneElement; text: SceneElement } {
  let box = container;
  if (container.type === "arrow" || container.type === "line") {
    const points = container.points ?? [[0, 0]];
    const mid =
      points.length % 2 === 1
        ? points[(points.length - 1) / 2]
        : (() => {
            const a = points[points.length / 2 - 1];
            const b = points[points.length / 2];
            return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as const;
          })();
    return {
      container,
      text: {
        ...text,
        x: container.x + mid[0] - text.width / 2,
        y: container.y + mid[1] - text.height / 2,
      },
    };
  }
  if (text.height > labelMaxHeight(box)) {
    const height = heightFor(box.type, text.height);
    box = { ...box, height };
  }
  let offsetX = BOUND_TEXT_PADDING;
  let offsetY = BOUND_TEXT_PADDING;
  if (box.type === "ellipse") {
    offsetX += (box.width / 2) * (1 - Math.SQRT2 / 2);
    offsetY += (box.height / 2) * (1 - Math.SQRT2 / 2);
  } else if (box.type === "diamond") {
    offsetX += box.width / 4;
    offsetY += box.height / 4;
  }
  const maxWidth = labelMaxWidth(box);
  const maxHeight = labelMaxHeight(box);
  const left = box.x + offsetX;
  const top = box.y + offsetY;
  const x =
    text.textAlign === "left"
      ? left
      : text.textAlign === "right"
        ? left + maxWidth - text.width
        : left + (maxWidth - text.width) / 2;
  const y =
    text.verticalAlign === "top"
      ? top
      : text.verticalAlign === "bottom"
        ? top + maxHeight - text.height
        : top + (maxHeight - text.height) / 2;
  return { container: box, text: { ...text, x, y } };
}
