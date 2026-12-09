/**
 * GraphX components drawn with Excalidraw elements: one card per node kind,
 * one figure per shape and one arrow per edge style, each tagged with
 * `customData.graphx` so converters and agents can tell what it stands for.
 * The library panel, `sketch.edit` and the GraphX importer all draw through
 * `componentElements`, so a component looks the same however it was placed.
 */

import {
  FONT_FAMILIES,
  linearElement,
  polylineElement,
  type Style,
  shapeElement,
  textElement,
} from "@/modules/sketch/lib/elements";
import {
  CARD_STYLE,
  edgeStyleFor,
  GRAPHX_EDGE_STYLES,
  GRAPHX_ICONS,
  GRAPHX_KINDS,
  GRAPHX_SHAPES,
  type GraphxEdgeStyle,
  KIND_CARD,
  type LibraryItemRef,
  libraryEntries,
  resolveLibraryItem,
} from "@/modules/sketch/lib/graphxCatalog";
import type { GraphxData, SceneElement } from "@/modules/sketch/lib/sceneTypes";
import { GRAPHX_KEY } from "@/modules/sketch/lib/sceneTypes";
import { pathToPolylines, roundedRectPath } from "@/modules/sketch/lib/svgPath";

export const LIBRARY_ITEM_PREFIX = "graphx-lib-";
export const LABEL_FONT_SIZE = 16;

export type ComponentInput = {
  item: LibraryItemRef;
  x: number;
  y: number;
  label?: string;
  /** GraphX node fields kept with the component (kind, shape, heat, owner...). */
  data?: Record<string, unknown>;
  /** The GraphX id to keep for a round trip. */
  graphxId?: string;
  /** Stroke colour of the outline. */
  color?: string;
  /** Fill colour of the body. */
  fill?: string;
  frameId?: string | null;
  /** Extra group ids, outermost last, around the component's own group. */
  groupIds?: string[];
  newId: () => string;
};

export type Component = {
  /** The element that holds the label and the data; arrows bind to it. */
  body: SceneElement;
  /** Every element of the component, body included, in drawing order. */
  elements: SceneElement[];
};

const PART: GraphxData = { role: "part" };

function partData(): Record<string, unknown> {
  return { [GRAPHX_KEY]: PART };
}

function strokes(
  path: string,
  origin: { x: number; y: number },
  scale: number,
  style: Style,
  groupIds: string[],
  frameId: string | null,
  newId: () => string,
  closedFill?: string,
): SceneElement[] {
  return pathToPolylines(path).map((polyline) =>
    polylineElement(
      polyline,
      origin,
      scale,
      { id: newId(), groupIds, frameId, customData: partData() },
      polyline.closed && closedFill
        ? { ...style, backgroundColor: closedFill, fillStyle: "solid" }
        : { ...style, backgroundColor: "transparent" },
    ),
  );
}

function nodeData(
  input: ComponentInput,
  defaults: Record<string, unknown>,
): GraphxData {
  const name =
    input.item.category === "kind"
      ? `kind:${input.item.id}`
      : `shape:${input.item.id}`;
  return {
    role: "node",
    item: name,
    ...(input.graphxId ? { id: input.graphxId } : {}),
    data: { ...defaults, ...(input.data ?? {}) },
  };
}

/** A node component: a kind card or a shape, with its label. */
export function componentElements(input: ComponentInput): Component {
  if (input.item.category === "edge")
    throw new Error("An edge style is drawn with connect, not as a component");
  const group = input.newId();
  const groupIds = [group, ...(input.groupIds ?? [])];
  const frameId = input.frameId ?? null;
  const stroke = input.color ?? CARD_STYLE.stroke;
  const base = {
    strokeColor: stroke,
    roughness: 0,
    strokeWidth: 1,
  } satisfies Style;
  const elements: SceneElement[] = [];
  const { x, y } = input;

  if (input.item.category === "kind") {
    const { w, h } = KIND_CARD;
    const body = shapeElement(
      "rectangle",
      {
        id: input.newId(),
        x,
        y,
        width: w,
        height: h,
        rounded: true,
        groupIds,
        frameId,
        customData: { [GRAPHX_KEY]: nodeData(input, { kind: input.item.id }) },
      },
      {
        ...base,
        backgroundColor: input.fill ?? CARD_STYLE.fill,
        fillStyle: "solid",
      },
    );
    elements.push(body);
    const glyph = { x: x + 12, y: y + (h - 32) / 2 };
    elements.push(
      ...strokes(
        roundedRectPath(0, 0, 32, 32, 7),
        glyph,
        1,
        { strokeColor: CARD_STYLE.glyphFill, roughness: 0, strokeWidth: 1 },
        groupIds,
        frameId,
        input.newId,
        CARD_STYLE.glyphFill,
      ),
    );
    const icon = GRAPHX_ICONS[input.item.id] ?? GRAPHX_ICONS.other;
    if (icon)
      elements.push(
        ...strokes(
          icon,
          { x: glyph.x + 6, y: glyph.y + 6 },
          20 / 16,
          {
            strokeColor: input.color ?? CARD_STYLE.glyph,
            roughness: 0,
            strokeWidth: 1,
          },
          groupIds,
          frameId,
          input.newId,
        ),
      );
    return withLabel(body, elements, input, groupIds, frameId, "middle");
  }

  const { geometry } = input.item.shape;
  const { w, h } = geometry;
  const fill = input.fill ?? geometry.fill ?? CARD_STYLE.fill;
  if (geometry.outline)
    elements.push(
      ...strokes(
        geometry.outline(w, h),
        { x, y },
        1,
        base,
        groupIds,
        frameId,
        input.newId,
        fill,
      ),
    );
  const body = shapeElement(
    geometry.body,
    {
      id: input.newId(),
      x,
      y,
      width: w,
      height: h,
      rounded: geometry.rounded,
      groupIds,
      frameId,
      customData: { [GRAPHX_KEY]: nodeData(input, { shape: input.item.id }) },
    },
    geometry.bodyVisible
      ? { ...base, backgroundColor: fill, fillStyle: "solid" }
      : { ...base, strokeColor: "transparent", backgroundColor: "transparent" },
  );
  elements.push(body);
  if (geometry.details)
    elements.push(
      ...strokes(
        geometry.details(w, h),
        { x, y },
        1,
        base,
        groupIds,
        frameId,
        input.newId,
      ),
    );
  if (geometry.solid)
    elements.push(
      ...strokes(
        geometry.solid(w, h),
        { x, y },
        1,
        base,
        groupIds,
        frameId,
        input.newId,
        stroke,
      ),
    );
  return withLabel(
    body,
    elements,
    input,
    groupIds,
    frameId,
    geometry.label ?? "middle",
  );
}

function withLabel(
  body: SceneElement,
  elements: SceneElement[],
  input: ComponentInput,
  groupIds: string[],
  frameId: string | null,
  verticalAlign: string,
): Component {
  const label = input.label ?? "";
  if (!label) return { body, elements };
  const text = textElement({
    id: input.newId(),
    text: label,
    fontSize: LABEL_FONT_SIZE,
    fontFamily: FONT_FAMILIES.normal,
    containerId: body.id,
    verticalAlign,
    strokeColor: CARD_STYLE.ink,
    groupIds,
    frameId,
  });
  const linked = {
    ...body,
    boundElements: [{ id: text.id, type: "text" as const }],
  };
  return {
    body: linked,
    elements: [...elements.map((e) => (e.id === body.id ? linked : e)), text],
  };
}

/** Arrow style fields for an edge kind or emphasis. */
export function edgeStyle(style: GraphxEdgeStyle): Style {
  return {
    strokeColor: style.color ?? "#1e1e1e",
    strokeStyle: style.line,
    strokeWidth: style.width,
    roughness: 0,
    opacity: style.opacity ?? 100,
    backgroundColor: "transparent",
  };
}

/** The arrow of a library edge item, unbound, 200 units long. */
function edgeItemElements(
  style: GraphxEdgeStyle,
  newId: () => string,
): SceneElement[] {
  const arrow = linearElement(
    "arrow",
    [
      [0, 0],
      [200, 0],
    ],
    {
      id: newId(),
      customData: {
        [GRAPHX_KEY]: {
          role: "edge",
          item: `edge:${style.id}`,
          data: {
            ...(style.kind ? { kind: style.kind } : {}),
            ...(style.emphasis ? { emphasis: style.emphasis } : {}),
          },
        } satisfies GraphxData,
      },
    },
    edgeStyle(style),
  );
  return [arrow];
}

export type LibraryItemData = {
  id: string;
  name: string;
  elements: SceneElement[];
};

/**
 * Every library item, with ids that never change between launches so the
 * panel can replace them on each load without duplicating them.
 */
export function graphxLibraryItems(): LibraryItemData[] {
  const items: LibraryItemData[] = [];
  for (const entry of libraryEntries()) {
    const id = `${LIBRARY_ITEM_PREFIX}${entry.name.replace(":", "-")}`;
    let n = 0;
    const newId = () => `${id}-${++n}`;
    const ref = resolveLibraryItem(entry.name);
    if (!ref) continue;
    const elements =
      ref.category === "edge"
        ? edgeItemElements(ref.edge, newId)
        : componentElements({
            item: ref,
            x: 0,
            y: 0,
            label: entry.label,
            newId,
          }).elements;
    items.push({
      id,
      name: `GraphX ${entry.category}: ${entry.label}`,
      elements,
    });
  }
  return items;
}

export function isGraphxLibraryItem(item: { id: string }): boolean {
  return item.id.startsWith(LIBRARY_ITEM_PREFIX);
}

/** The library item for a GraphX node: its shape, else its kind, else a rounded box. */
export function itemForNode(node: Record<string, unknown>): LibraryItemRef {
  const shape = typeof node.shape === "string" ? node.shape : undefined;
  const kind = typeof node.kind === "string" ? node.kind : undefined;
  const byShape = shape ? resolveLibraryItem(`shape:${shape}`) : undefined;
  const byKind = kind ? resolveLibraryItem(`kind:${kind}`) : undefined;
  if (byShape && shape !== "rect" && shape !== "rounded") return byShape;
  if (byKind) return byKind;
  if (byShape) return byShape;
  return resolveLibraryItem("shape:rounded") as LibraryItemRef;
}

export { edgeStyleFor, GRAPHX_EDGE_STYLES, GRAPHX_KINDS, GRAPHX_SHAPES };
