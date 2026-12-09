/**
 * Edits an agent sends to a drawing (`sketch.edit`): a list of operations,
 * validated here field by field and applied together to the elements as
 * plain data. The shell measures new text with Excalidraw, runs
 * `finishLayout`, then commits the result as one undo step on screen or one
 * save to the store file.
 */
import { COLOR_HELP, resolveColor } from "@/modules/sketch/lib/colors";
import { cleanGraphxFields } from "@/modules/sketch/lib/diagram";
import {
  addBound,
  binding,
  boundaryPoint,
  centerOf,
  estimateText,
  FONT_FAMILIES,
  frameElement,
  linearElement,
  lineHeightOf,
  placeLabel,
  randomSeed,
  routeBetween,
  shapeElement,
  textElement,
} from "@/modules/sketch/lib/elements";
import {
  graphxEdgeStyle,
  resolveLibraryItem,
} from "@/modules/sketch/lib/graphxCatalog";
import {
  componentElements,
  edgeStyle,
  LABEL_FONT_SIZE,
} from "@/modules/sketch/lib/graphxLibrary";
import {
  GRAPHX_KEY,
  type GraphxData,
  graphxDataOf,
  isRecordValue,
  type SceneElement,
} from "@/modules/sketch/lib/sceneTypes";

export const EDIT_MAX_CHARS = 64 * 1024;
export const EDIT_MAX_OPS = 200;
export const EDIT_MAX_NEW_ELEMENTS = 3000;
const MAX_COORD = 1_000_000;
const MAX_SIZE = 50_000;
const MAX_POINTS = 2000;
const MAX_TEXT = 10_000;
const MAX_LINK = 2048;
const MAX_CUSTOM_DATA = 8 * 1024;
const FRAME_FIT_PADDING = 24;

export const SHAPE_TYPES = [
  "rectangle",
  "ellipse",
  "diamond",
  "text",
  "arrow",
  "line",
  "frame",
  "freedraw",
  "image",
] as const;
type AddType = (typeof SHAPE_TYPES)[number];

const FILL_STYLES = ["hachure", "cross-hatch", "solid", "zigzag"];
const STROKE_STYLES = ["solid", "dashed", "dotted"];
const TEXT_ALIGNS = ["left", "center", "right"];
const VERTICAL_ALIGNS = ["top", "middle", "bottom"];
export const ARROWHEADS = [
  "arrow",
  "bar",
  "dot",
  "circle",
  "circle_outline",
  "triangle",
  "triangle_outline",
  "diamond",
  "diamond_outline",
  "crowfoot_one",
  "crowfoot_many",
  "crowfoot_one_or_many",
];
const ORDER_TARGETS = ["front", "back", "forward", "backward"];
const BINDABLE = new Set(["rectangle", "ellipse", "diamond", "text", "image"]);
const CONTAINERS = new Set(["rectangle", "ellipse", "diamond", "arrow"]);
const LINEAR = new Set(["arrow", "line"]);

type Point = [number, number];

export type StyleFields = {
  strokeColor?: string;
  backgroundColor?: string;
  fillStyle?: string;
  strokeWidth?: number;
  strokeStyle?: string;
  roughness?: number;
  opacity?: number;
  roundness?: "sharp" | "round";
  fontSize?: number;
  fontFamily?: number;
  textAlign?: string;
  verticalAlign?: string;
  startArrowhead?: string | null;
  endArrowhead?: string | null;
  locked?: boolean;
  link?: string | null;
  customData?: Record<string, unknown>;
  angle?: number;
};

type Geometry = {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  points?: Point[];
  text?: string;
  name?: string;
};

export type EditOp =
  | ({
      op: "add";
      type: AddType;
      ref?: string;
      children?: string[];
      path?: string;
      fileId?: string;
      frame?: string | null;
    } & Geometry &
      StyleFields)
  | {
      op: "component";
      name: string;
      ref?: string;
      x?: number;
      y?: number;
      label?: string;
      data?: Record<string, unknown>;
      color?: string;
      fill?: string;
      frame?: string | null;
    }
  | ({ op: "update"; id: string; data?: Record<string, unknown> } & Geometry &
      StyleFields)
  | ({
      op: "connect";
      from: string;
      to: string;
      ref?: string;
      label?: string;
      style?: string;
    } & StyleFields)
  | { op: "delete"; ids: string[]; children?: boolean }
  | { op: "group"; ids: string[]; ref?: string }
  | { op: "ungroup"; ids: string[] }
  | { op: "frame"; ids: string[]; frame: string | null }
  | {
      op: "order";
      ids: string[];
      to: "front" | "back" | "forward" | "backward";
    }
  | { op: "move"; ids: string[]; dx: number; dy: number }
  | { op: "canvas"; background?: string; grid?: boolean };

export type EditOpName = EditOp["op"];

const STYLE_KEYS = [
  "strokeColor",
  "backgroundColor",
  "fillStyle",
  "strokeWidth",
  "strokeStyle",
  "roughness",
  "opacity",
  "roundness",
  "fontSize",
  "fontFamily",
  "textAlign",
  "verticalAlign",
  "startArrowhead",
  "endArrowhead",
  "locked",
  "link",
  "customData",
  "angle",
] as const;
const GEOMETRY_KEYS = [
  "x",
  "y",
  "width",
  "height",
  "points",
  "text",
  "label",
  "name",
] as const;

const ALLOWED: Record<EditOpName, readonly string[]> = {
  add: [
    "op",
    "type",
    "ref",
    "children",
    "path",
    "frame",
    ...GEOMETRY_KEYS,
    ...STYLE_KEYS,
  ],
  component: [
    "op",
    "name",
    "ref",
    "x",
    "y",
    "label",
    "data",
    "color",
    "fill",
    "frame",
  ],
  update: ["op", "id", "data", ...GEOMETRY_KEYS, ...STYLE_KEYS],
  connect: ["op", "from", "to", "ref", "label", "style", ...STYLE_KEYS],
  delete: ["op", "ids", "children"],
  group: ["op", "ids", "ref"],
  ungroup: ["op", "ids"],
  frame: ["op", "ids", "frame"],
  order: ["op", "ids", "to"],
  move: ["op", "ids", "dx", "dy"],
  canvas: ["op", "background", "grid"],
};

export class EditError extends Error {}

function fail(where: string, message: string): never {
  throw new EditError(`${where}: ${message}`);
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

function num(where: string, value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    fail(where, "must be a number");
  return clamp(value, min, max);
}

function str(
  where: string,
  value: unknown,
  max: number,
  allowEmpty = false,
): string {
  if (typeof value !== "string") fail(where, "must be text");
  if (!allowEmpty && !value.trim()) fail(where, "must not be empty");
  if (value.length > max) fail(where, `is limited to ${max} characters`);
  return value;
}

function oneOf(
  where: string,
  value: unknown,
  values: readonly string[],
): string {
  if (typeof value !== "string" || !values.includes(value))
    fail(where, `must be one of: ${values.join(", ")}`);
  return value;
}

function refName(where: string, value: unknown): string {
  const text = str(where, value, 64);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(text))
    fail(where, "must be 1 to 64 letters, digits, _ or -");
  return text;
}

/** An element id from the drawing, or `$name` for one made earlier in the same edit. */
function target(where: string, value: unknown): string {
  const text = str(where, value, 80);
  if (!/^\$?[A-Za-z0-9_-]{1,80}$/.test(text))
    fail(where, "must be an element id or $ref");
  return text;
}

function targets(where: string, value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 1000)
    fail(where, "must be a list of 1 to 1000 element ids");
  return value.map((item, index) => target(`${where}[${index}]`, item));
}

function points(where: string, value: unknown): Point[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_POINTS)
    fail(where, `must be a list of 2 to ${MAX_POINTS} [x, y] pairs`);
  return value.map((pair, index) => {
    if (!Array.isArray(pair) || pair.length !== 2)
      fail(`${where}[${index}]`, "must be [x, y]");
    return [
      num(`${where}[${index}]`, pair[0], -MAX_COORD, MAX_COORD),
      num(`${where}[${index}]`, pair[1], -MAX_COORD, MAX_COORD),
    ];
  });
}

function color(where: string, value: unknown, use: "stroke" | "fill"): string {
  const resolved = resolveColor(value, use);
  if (!resolved) fail(where, `must be a colour: ${COLOR_HELP}`);
  return resolved;
}

function fontFamily(where: string, value: unknown): number {
  if (typeof value === "string" && value in FONT_FAMILIES)
    return FONT_FAMILIES[value as keyof typeof FONT_FAMILIES];
  if (
    typeof value === "number" &&
    Object.values(FONT_FAMILIES).includes(value as never)
  )
    return value;
  fail(where, `must be one of: ${Object.keys(FONT_FAMILIES).join(", ")}`);
}

function link(where: string, value: unknown): string | null {
  if (value === null || value === "") return null;
  const text = str(where, value, MAX_LINK);
  if (!/^(?:https?:\/\/|mailto:)/i.test(text))
    fail(where, "must start with https://, http:// or mailto:");
  return text;
}

function jsonObject(
  where: string,
  value: unknown,
  max: number,
): Record<string, unknown> {
  if (!isRecordValue(value)) fail(where, "must be an object");
  let size: number;
  try {
    size = JSON.stringify(value).length;
  } catch {
    fail(where, "must be plain JSON");
  }
  if (size > max) fail(where, `is limited to ${max} characters of JSON`);
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function arrowhead(where: string, value: unknown): string | null {
  if (value === null || value === "none") return null;
  return oneOf(where, value, ARROWHEADS);
}

function readStyle(where: string, input: Record<string, unknown>): StyleFields {
  const out: StyleFields = {};
  const at = (key: string) => `${where}.${key}`;
  if ("strokeColor" in input)
    out.strokeColor = color(at("strokeColor"), input.strokeColor, "stroke");
  if ("backgroundColor" in input)
    out.backgroundColor = color(
      at("backgroundColor"),
      input.backgroundColor,
      "fill",
    );
  if ("fillStyle" in input)
    out.fillStyle = oneOf(at("fillStyle"), input.fillStyle, FILL_STYLES);
  if ("strokeWidth" in input)
    out.strokeWidth = num(at("strokeWidth"), input.strokeWidth, 0.5, 20);
  if ("strokeStyle" in input)
    out.strokeStyle = oneOf(
      at("strokeStyle"),
      input.strokeStyle,
      STROKE_STYLES,
    );
  if ("roughness" in input)
    out.roughness = Math.round(num(at("roughness"), input.roughness, 0, 2));
  if ("opacity" in input)
    out.opacity = Math.round(num(at("opacity"), input.opacity, 0, 100));
  if ("roundness" in input) {
    const value = input.roundness;
    if (value === true || value === "round") out.roundness = "round";
    else if (value === false || value === "sharp" || value === null)
      out.roundness = "sharp";
    else fail(at("roundness"), "must be round or sharp");
  }
  if ("fontSize" in input)
    out.fontSize = num(at("fontSize"), input.fontSize, 4, 400);
  if ("fontFamily" in input)
    out.fontFamily = fontFamily(at("fontFamily"), input.fontFamily);
  if ("textAlign" in input)
    out.textAlign = oneOf(at("textAlign"), input.textAlign, TEXT_ALIGNS);
  if ("verticalAlign" in input)
    out.verticalAlign = oneOf(
      at("verticalAlign"),
      input.verticalAlign,
      VERTICAL_ALIGNS,
    );
  if ("startArrowhead" in input)
    out.startArrowhead = arrowhead(at("startArrowhead"), input.startArrowhead);
  if ("endArrowhead" in input)
    out.endArrowhead = arrowhead(at("endArrowhead"), input.endArrowhead);
  if ("locked" in input) {
    if (typeof input.locked !== "boolean")
      fail(at("locked"), "must be true or false");
    out.locked = input.locked;
  }
  if ("link" in input) out.link = link(at("link"), input.link);
  if ("customData" in input)
    out.customData = jsonObject(
      at("customData"),
      input.customData,
      MAX_CUSTOM_DATA,
    );
  if ("angle" in input)
    out.angle = num(at("angle"), input.angle, -36000, 36000);
  return out;
}

function readGeometry(where: string, input: Record<string, unknown>): Geometry {
  const out: Geometry = {};
  const at = (key: string) => `${where}.${key}`;
  if ("x" in input) out.x = num(at("x"), input.x, -MAX_COORD, MAX_COORD);
  if ("y" in input) out.y = num(at("y"), input.y, -MAX_COORD, MAX_COORD);
  if ("width" in input) out.width = num(at("width"), input.width, 1, MAX_SIZE);
  if ("height" in input)
    out.height = num(at("height"), input.height, 1, MAX_SIZE);
  if ("points" in input) out.points = points(at("points"), input.points);
  if ("text" in input && "label" in input)
    fail(where, "give text or label, not both");
  if ("text" in input) out.text = str(at("text"), input.text, MAX_TEXT, true);
  if ("label" in input)
    out.text = str(at("label"), input.label, MAX_TEXT, true);
  if ("name" in input) out.name = str(at("name"), input.name, 200, true);
  return out;
}

function readOp(raw: unknown, index: number): EditOp {
  const where = `ops[${index}]`;
  if (!isRecordValue(raw)) fail(where, "must be an object");
  const name = oneOf(`${where}.op`, raw.op, Object.keys(ALLOWED)) as EditOpName;
  for (const key of Object.keys(raw))
    if (!ALLOWED[name].includes(key))
      fail(
        where,
        `${name} does not take "${key}"; it takes ${ALLOWED[name].filter((k) => k !== "op").join(", ")}`,
      );
  const at = (key: string) => `${where}.${key}`;
  const optionalRef = () =>
    "ref" in raw ? { ref: refName(at("ref"), raw.ref) } : {};
  const optionalFrame = () =>
    "frame" in raw
      ? { frame: raw.frame === null ? null : target(at("frame"), raw.frame) }
      : {};
  switch (name) {
    case "add": {
      const type = oneOf(at("type"), raw.type, SHAPE_TYPES) as AddType;
      const geometry = readGeometry(where, raw);
      const style = readStyle(where, raw);
      if (
        (type === "arrow" || type === "line" || type === "freedraw") &&
        !geometry.points
      )
        fail(where, `${type} needs points, absolute [x, y] pairs`);
      if (type === "text" && !geometry.text?.trim())
        fail(where, "text needs text");
      if (
        type !== "arrow" &&
        type !== "line" &&
        type !== "freedraw" &&
        type !== "frame" &&
        type !== "image" &&
        (geometry.x === undefined || geometry.y === undefined)
      )
        fail(where, `${type} needs x and y`);
      if (type === "image" && typeof raw.path !== "string")
        fail(where, "image needs path, a local image file");
      if (
        type === "frame" &&
        !("children" in raw) &&
        (geometry.x === undefined || geometry.width === undefined)
      )
        fail(where, "frame needs x, y, width and height, or children to fit");
      return {
        op: "add",
        type,
        ...optionalRef(),
        ...optionalFrame(),
        ...("children" in raw
          ? { children: targets(at("children"), raw.children) }
          : {}),
        ...(type === "image" ? { path: str(at("path"), raw.path, 4096) } : {}),
        ...geometry,
        ...style,
      };
    }
    case "component": {
      const item = str(at("name"), raw.name, 80);
      const resolved = resolveLibraryItem(item);
      if (!resolved || resolved.category === "edge")
        fail(
          at("name"),
          "must be a GraphX kind or shape from sketch.library, such as kind:service or shape:kpi",
        );
      return {
        op: "component",
        name: item,
        ...optionalRef(),
        ...optionalFrame(),
        ...("x" in raw
          ? { x: num(at("x"), raw.x, -MAX_COORD, MAX_COORD) }
          : {}),
        ...("y" in raw
          ? { y: num(at("y"), raw.y, -MAX_COORD, MAX_COORD) }
          : {}),
        ...("label" in raw
          ? { label: str(at("label"), raw.label, 160, true) }
          : {}),
        ...("data" in raw
          ? { data: jsonObject(at("data"), raw.data, MAX_CUSTOM_DATA) }
          : {}),
        ...("color" in raw
          ? { color: color(at("color"), raw.color, "stroke") }
          : {}),
        ...("fill" in raw ? { fill: color(at("fill"), raw.fill, "fill") } : {}),
      };
    }
    case "update": {
      const geometry = readGeometry(where, raw);
      const style = readStyle(where, raw);
      const data =
        "data" in raw
          ? { data: jsonObject(at("data"), raw.data, MAX_CUSTOM_DATA) }
          : {};
      if (
        Object.keys(geometry).length +
          Object.keys(style).length +
          Object.keys(data).length ===
        0
      )
        fail(where, "update needs at least one field to change");
      return {
        op: "update",
        id: target(at("id"), raw.id),
        ...geometry,
        ...style,
        ...data,
      };
    }
    case "connect": {
      const style = readStyle(where, raw);
      return {
        op: "connect",
        from: target(at("from"), raw.from),
        to: target(at("to"), raw.to),
        ...optionalRef(),
        ...("label" in raw
          ? { label: str(at("label"), raw.label, 160, true) }
          : {}),
        ...("style" in raw
          ? {
              style: oneOf(at("style"), raw.style, [
                "call",
                "http",
                "rpc",
                "event",
                "queue",
                "async",
                "data",
                "dependency",
                "render",
                "other",
                "hero",
                "muted",
              ]),
            }
          : {}),
        ...style,
      };
    }
    case "delete":
      if ("children" in raw && typeof raw.children !== "boolean")
        fail(at("children"), "must be true or false");
      return {
        op: "delete",
        ids: targets(at("ids"), raw.ids),
        ...(raw.children === true ? { children: true } : {}),
      };
    case "group":
      return {
        op: "group",
        ids: targets(at("ids"), raw.ids),
        ...optionalRef(),
      };
    case "ungroup":
      return { op: "ungroup", ids: targets(at("ids"), raw.ids) };
    case "frame":
      if (!("frame" in raw))
        fail(where, "frame needs frame: a frame id, or null to take them out");
      return {
        op: "frame",
        ids: targets(at("ids"), raw.ids),
        frame: raw.frame === null ? null : target(at("frame"), raw.frame),
      };
    case "order":
      return {
        op: "order",
        ids: targets(at("ids"), raw.ids),
        to: oneOf(at("to"), raw.to, ORDER_TARGETS) as "front",
      };
    case "move":
      return {
        op: "move",
        ids: targets(at("ids"), raw.ids),
        dx: num(at("dx"), raw.dx ?? 0, -MAX_COORD, MAX_COORD),
        dy: num(at("dy"), raw.dy ?? 0, -MAX_COORD, MAX_COORD),
      };
    case "canvas": {
      if (!("background" in raw) && !("grid" in raw))
        fail(where, "canvas needs background or grid");
      if ("grid" in raw && typeof raw.grid !== "boolean")
        fail(at("grid"), "must be true or false");
      return {
        op: "canvas",
        ...("background" in raw
          ? { background: color(at("background"), raw.background, "fill") }
          : {}),
        ...("grid" in raw ? { grid: raw.grid as boolean } : {}),
      };
    }
  }
}

/** Parses `sketch.edit` ops: a JSON list, or an object with an `ops` list. */
export function parseEditOps(text: string): EditOp[] {
  if (text.length > EDIT_MAX_CHARS)
    throw new EditError(`ops is limited to ${EDIT_MAX_CHARS} characters`);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new EditError("ops must be JSON: a list of operations");
  }
  const list = isRecordValue(json) && Array.isArray(json.ops) ? json.ops : json;
  if (!Array.isArray(list) || list.length === 0)
    throw new EditError("ops must be a non-empty list of operations");
  if (list.length > EDIT_MAX_OPS)
    throw new EditError(`ops takes up to ${EDIT_MAX_OPS} operations`);
  const ops = list.map(readOp);
  const refs = new Set<string>();
  for (const [index, op] of ops.entries())
    if ("ref" in op && op.ref) {
      if (refs.has(op.ref))
        throw new EditError(`ops[${index}].ref: ${op.ref} is used twice`);
      refs.add(op.ref);
    }
  return ops;
}

export type EditInput = {
  elements: readonly SceneElement[];
  /** Images an `add image` op resolved in the shell, by op index. */
  images?: ReadonlyMap<
    number,
    { fileId: string; width: number; height: number }
  >;
  newId: () => string;
  now?: number;
};

export type EditResult = {
  elements: SceneElement[];
  /** New or changed element ids, for the shell to measure and lay out. */
  changed: Set<string>;
  created: string[];
  refs: Record<string, string>;
  updated: string[];
  deleted: string[];
  appState: { viewBackgroundColor?: string; gridModeEnabled?: boolean };
  summary: string;
};

type Work = {
  order: string[];
  byId: Map<string, SceneElement>;
  changed: Set<string>;
  created: string[];
  updated: Set<string>;
  deleted: Set<string>;
  refs: Record<string, string>;
  now: number;
};

function bump(
  work: Work,
  element: SceneElement,
  patch: Partial<SceneElement>,
): SceneElement {
  const next: SceneElement = {
    ...element,
    ...patch,
    version: (element.version ?? 1) + 1,
    versionNonce: randomSeed(),
    updated: work.now,
  };
  work.byId.set(next.id, next);
  work.changed.add(next.id);
  if (!work.created.includes(next.id)) work.updated.add(next.id);
  return next;
}

function insert(work: Work, element: SceneElement, after?: string) {
  work.byId.set(element.id, element);
  if (after) {
    const at = work.order.indexOf(after);
    work.order.splice(at + 1, 0, element.id);
  } else work.order.push(element.id);
  work.changed.add(element.id);
  work.created.push(element.id);
}

function resolve(work: Work, where: string, ref: string): SceneElement {
  const id = ref.startsWith("$") ? work.refs[ref.slice(1)] : ref;
  if (!id) fail(where, `${ref} names nothing made earlier in this edit`);
  const element = work.byId.get(id);
  if (!element || element.isDeleted)
    fail(where, `no element ${ref} in the drawing`);
  return element;
}

function boundText(
  work: Work,
  element: SceneElement,
): SceneElement | undefined {
  const ref = element.boundElements?.find((item) => item.type === "text");
  const text = ref ? work.byId.get(ref.id) : undefined;
  return text && !text.isDeleted ? text : undefined;
}

/** The element and its label, which always travel together. */
function withLabel(work: Work, element: SceneElement): SceneElement[] {
  const text = boundText(work, element);
  return text ? [element, text] : [element];
}

function liveElements(work: Work): SceneElement[] {
  return work.order
    .map((id) => work.byId.get(id) as SceneElement)
    .filter((element) => !element.isDeleted);
}

function sceneRight(work: Work): { x: number; y: number } {
  const live = liveElements(work);
  if (!live.length) return { x: 0, y: 0 };
  const right = Math.max(...live.map((e) => e.x + e.width));
  const top = Math.min(...live.map((e) => e.y));
  return { x: right + 80, y: top };
}

function styleFrom(style: StyleFields): Partial<SceneElement> {
  const out: Partial<SceneElement> = {};
  for (const key of [
    "strokeColor",
    "backgroundColor",
    "fillStyle",
    "strokeWidth",
    "strokeStyle",
    "roughness",
    "opacity",
    "locked",
    "link",
    "startArrowhead",
    "endArrowhead",
  ] as const)
    if (style[key] !== undefined)
      (out as Record<string, unknown>)[key] = style[key];
  if (style.angle !== undefined)
    out.angle = (((style.angle % 360) + 360) % 360) * (Math.PI / 180);
  if (style.customData !== undefined) out.customData = style.customData;
  return out;
}

function roundnessFor(type: string, value: "sharp" | "round" | undefined) {
  if (value === undefined) return {};
  if (value === "sharp") return { roundness: null };
  return { roundness: { type: type === "rectangle" ? 3 : 2 } };
}

function textStyle(style: StyleFields): Partial<SceneElement> {
  const out: Partial<SceneElement> = {};
  if (style.fontSize !== undefined) out.fontSize = style.fontSize;
  if (style.fontFamily !== undefined) {
    out.fontFamily = style.fontFamily;
    out.lineHeight = lineHeightOf(style.fontFamily);
  }
  if (style.textAlign !== undefined) out.textAlign = style.textAlign;
  if (style.verticalAlign !== undefined)
    out.verticalAlign = style.verticalAlign;
  return out;
}

/** Sets, replaces or removes the label of a shape or arrow. */
function setLabel(
  work: Work,
  container: SceneElement,
  text: string,
  style: StyleFields,
  makeId: () => string,
) {
  const current = boundText(work, container);
  if (!text.trim()) {
    if (current) {
      bump(work, current, { isDeleted: true });
      work.deleted.add(current.id);
      const fresh = work.byId.get(container.id) as SceneElement;
      bump(work, fresh, {
        boundElements: (fresh.boundElements ?? []).filter(
          (item) => item.id !== current.id,
        ),
      });
    }
    return;
  }
  if (current) {
    const size = estimateText(
      text,
      current.fontSize ?? 20,
      current.fontFamily ?? 5,
    );
    bump(work, current, {
      text,
      originalText: text,
      ...size,
      ...textStyle(style),
    });
    work.changed.add(container.id);
    return;
  }
  const label = textElement({
    id: makeId(),
    text,
    containerId: container.id,
    fontSize:
      style.fontSize ?? (container.type === "arrow" ? LABEL_FONT_SIZE : 20),
    fontFamily: style.fontFamily,
    textAlign: style.textAlign,
    verticalAlign: style.verticalAlign,
    strokeColor: container.type === "arrow" ? container.strokeColor : undefined,
    groupIds: [...(container.groupIds ?? [])],
    frameId: container.frameId ?? null,
  });
  insert(work, label, container.id);
  const fresh = work.byId.get(container.id) as SceneElement;
  bump(work, fresh, {
    boundElements: [
      ...(fresh.boundElements ?? []),
      { id: label.id, type: "text" },
    ],
  });
}

/** Endpoints of a linear element as absolute points. */
function absolutePoints(element: SceneElement): Point[] {
  return (element.points ?? []).map(([px, py]) => [
    element.x + px,
    element.y + py,
  ]);
}

function linearPatch(absolute: readonly Point[]): Partial<SceneElement> {
  const [x0, y0] = absolute[0];
  const pts = absolute.map(
    ([px, py]) => [px - x0, py - y0] as [number, number],
  );
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return {
    x: x0,
    y: y0,
    points: pts,
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  };
}

/** The container of a label, or the element itself. */
function bindTarget(work: Work, element: SceneElement): SceneElement {
  if (element.type === "text" && element.containerId) {
    const container = work.byId.get(element.containerId);
    if (container && !container.isDeleted) return container;
  }
  return element;
}

function deleteOne(work: Work, element: SceneElement, children: boolean) {
  if (element.isDeleted) return;
  bump(work, element, {
    isDeleted: true,
    boundElements: element.boundElements ?? [],
  });
  work.deleted.add(element.id);
  const text = boundText(work, element);
  if (text && !text.isDeleted) {
    bump(work, text, { isDeleted: true });
    work.deleted.add(text.id);
  }
  for (const other of [...work.byId.values()]) {
    if (other.isDeleted || other.id === element.id) continue;
    const patch: Partial<SceneElement> = {};
    if (other.boundElements?.some((item) => item.id === element.id))
      patch.boundElements = other.boundElements.filter(
        (item) => item.id !== element.id,
      );
    if (LINEAR.has(other.type)) {
      if (other.startBinding?.elementId === element.id)
        patch.startBinding = null;
      if (other.endBinding?.elementId === element.id) patch.endBinding = null;
    }
    if (other.frameId === element.id) {
      if (children) {
        deleteOne(work, other, false);
        continue;
      }
      patch.frameId = null;
    }
    if (other.type === "text" && other.containerId === element.id) continue;
    if (Object.keys(patch).length)
      bump(work, work.byId.get(other.id) as SceneElement, patch);
  }
}

/** A GraphX component's own group: deleting or moving its body takes the whole component. */
function componentOf(work: Work, element: SceneElement): SceneElement[] {
  const data = graphxDataOf(element);
  const group = element.groupIds?.[0];
  if (data?.role !== "node" || !group) return [element];
  return liveElements(work).filter((other) => other.groupIds?.[0] === group);
}

function nextFree(work: Work, newId: () => string): string {
  let id = newId();
  while (work.byId.has(id)) id = newId();
  return id;
}

/**
 * Applies the operations in order. Any failure throws an EditError naming
 * the operation, and nothing is applied: the caller commits only a result.
 */
export function applyEdit(
  input: EditInput,
  ops: readonly EditOp[],
): EditResult {
  const work: Work = {
    order: input.elements.map((e) => e.id),
    byId: new Map(input.elements.map((e) => [e.id, e])),
    changed: new Set(),
    created: [],
    updated: new Set(),
    deleted: new Set(),
    refs: {},
    now: input.now ?? Date.now(),
  };
  const id = () => nextFree(work, input.newId);
  const appState: EditResult["appState"] = {};
  const counts: Record<string, number> = {};

  for (const [index, op] of ops.entries()) {
    const where = `ops[${index}] (${op.op})`;
    counts[op.op] = (counts[op.op] ?? 0) + 1;
    switch (op.op) {
      case "add": {
        const style = styleFrom(op);
        const frame =
          op.frame === undefined || op.frame === null
            ? null
            : resolve(work, where, op.frame);
        if (frame && frame.type !== "frame")
          fail(where, `${op.frame} is not a frame`);
        let element: SceneElement;
        const elementId = id();
        if (
          op.type === "rectangle" ||
          op.type === "ellipse" ||
          op.type === "diamond"
        ) {
          element = shapeElement(op.type, {
            id: elementId,
            x: op.x as number,
            y: op.y as number,
            width: op.width ?? 160,
            height: op.height ?? 80,
            frameId: frame?.id ?? null,
          });
          element = {
            ...element,
            ...style,
            ...roundnessFor(op.type, op.roundness),
          };
        } else if (op.type === "text") {
          element = textElement({
            id: elementId,
            text: op.text as string,
            x: op.x,
            y: op.y,
            fontSize: op.fontSize,
            fontFamily: op.fontFamily,
            textAlign: op.textAlign,
            frameId: frame?.id ?? null,
          });
          element = { ...element, ...style };
        } else if (op.type === "arrow" || op.type === "line") {
          element = linearElement(
            op.type,
            op.points as Point[],
            { id: elementId, frameId: frame?.id ?? null },
            {},
          );
          element = {
            ...element,
            ...style,
            ...roundnessFor(op.type, op.roundness),
          };
        } else if (op.type === "freedraw") {
          element = {
            ...linearElement(
              "line",
              op.points as Point[],
              { id: elementId, frameId: frame?.id ?? null },
              {},
            ),
            type: "freedraw",
            pressures: [],
            simulatePressure: true,
            startArrowhead: undefined,
            endArrowhead: undefined,
          };
          element = { ...element, ...style };
        } else if (op.type === "image") {
          const image = input.images?.get(index);
          if (!image) fail(where, "the image could not be read");
          const width = op.width ?? image.width;
          const height =
            op.height ??
            (op.width ? (image.height * op.width) / image.width : image.height);
          element = {
            ...shapeElement("rectangle", {
              id: elementId,
              x: op.x ?? sceneRight(work).x,
              y: op.y ?? sceneRight(work).y,
              width,
              height,
              frameId: frame?.id ?? null,
            }),
            type: "image",
            fileId: image.fileId,
            status: "saved",
            scale: [1, 1],
            strokeColor: "transparent",
          };
          element = { ...element, ...style };
        } else {
          const children = (op.children ?? []).flatMap((ref) =>
            withLabel(work, resolve(work, `${where}.children`, ref)),
          );
          let rect = {
            x: op.x ?? 0,
            y: op.y ?? 0,
            width: op.width ?? 0,
            height: op.height ?? 0,
          };
          if (
            children.length &&
            (op.width === undefined || op.height === undefined)
          ) {
            const x0 =
              Math.min(...children.map((c) => c.x)) - FRAME_FIT_PADDING;
            const y0 =
              Math.min(...children.map((c) => c.y)) - FRAME_FIT_PADDING;
            const x1 =
              Math.max(...children.map((c) => c.x + c.width)) +
              FRAME_FIT_PADDING;
            const y1 =
              Math.max(...children.map((c) => c.y + c.height)) +
              FRAME_FIT_PADDING;
            rect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
          }
          element = frameElement({
            id: elementId,
            ...rect,
            name: op.name ?? op.text ?? "Frame",
          });
          element = { ...element, ...style };
          for (const child of children)
            bump(work, child, { frameId: elementId });
        }
        insert(work, element);
        if (op.ref) work.refs[op.ref] = element.id;
        if (
          op.text !== undefined &&
          CONTAINERS.has(element.type) &&
          op.text.trim()
        ) {
          const label = textElement({
            id: id(),
            text: op.text,
            containerId: element.id,
            fontSize:
              op.fontSize ?? (element.type === "arrow" ? LABEL_FONT_SIZE : 20),
            fontFamily: op.fontFamily,
            textAlign: op.textAlign,
            verticalAlign: op.verticalAlign,
            strokeColor:
              element.type === "arrow" ? element.strokeColor : op.strokeColor,
            frameId: element.frameId ?? null,
          });
          insert(work, label, element.id);
          work.byId.set(element.id, {
            ...element,
            boundElements: [{ id: label.id, type: "text" }],
          });
        }
        break;
      }
      case "component": {
        const item = resolveLibraryItem(op.name);
        if (!item || item.category === "edge")
          fail(where, `unknown component ${op.name}`);
        const frame = op.frame ? resolve(work, where, op.frame) : null;
        if (frame && frame.type !== "frame")
          fail(where, `${op.frame} is not a frame`);
        const place =
          op.x === undefined || op.y === undefined ? sceneRight(work) : null;
        const label =
          op.label ??
          (item.category === "kind" ? item.kind.label : item.shape.label);
        const component = componentElements({
          item,
          x: op.x ?? place?.x ?? 0,
          y: op.y ?? place?.y ?? 0,
          label,
          data: cleanGraphxFields(op.data),
          color: op.color,
          fill: op.fill,
          frameId: frame?.id ?? null,
          newId: id,
        });
        for (const element of component.elements) insert(work, element);
        if (op.ref) work.refs[op.ref] = component.body.id;
        break;
      }
      case "update": {
        let element = resolve(work, where, op.id);
        const patch: Partial<SceneElement> = {
          ...styleFrom(op),
          ...roundnessFor(element.type, op.roundness),
        };
        if (op.name !== undefined) {
          if (element.type !== "frame") fail(where, "name is only for frames");
          patch.name = op.name;
        }
        if (op.points) {
          if (!LINEAR.has(element.type) && element.type !== "freedraw")
            fail(where, "points are only for arrows, lines and freedraw");
          Object.assign(patch, linearPatch(op.points));
        }
        if (op.x !== undefined) patch.x = op.x;
        if (op.y !== undefined) patch.y = op.y;
        if (op.width !== undefined || op.height !== undefined) {
          if (LINEAR.has(element.type))
            fail(where, "resize an arrow or line through its points");
          if (element.type === "text" && element.containerId)
            fail(where, "a label follows its container; resize the container");
          if (op.width !== undefined) patch.width = op.width;
          if (op.height !== undefined) patch.height = op.height;
          if (element.type === "text") patch.autoResize = false;
        }
        if (op.data !== undefined) {
          const data = graphxDataOf(element);
          if (!data)
            fail(
              where,
              "data is for GraphX components and edges; set customData instead",
            );
          const merged: Record<string, unknown> = { ...(data.data ?? {}) };
          for (const [key, value] of Object.entries(op.data))
            if (value === null) delete merged[key];
            else merged[key] = value;
          patch.customData = {
            ...(patch.customData ?? element.customData ?? {}),
            [GRAPHX_KEY]: {
              ...data,
              data: cleanGraphxFields(merged) ?? {},
            } satisfies GraphxData,
          };
        }
        const textOnly = textStyle(op);
        if (element.type === "text") {
          Object.assign(patch, textOnly);
          if (op.text !== undefined) {
            if (!op.text.trim())
              fail(where, "a text cannot be empty; delete it instead");
            patch.text = op.text;
            patch.originalText = op.text;
          }
        }
        // Moving a component's body moves the component.
        if (
          (op.x !== undefined || op.y !== undefined) &&
          graphxDataOf(element)?.role === "node"
        ) {
          const dx = (op.x ?? element.x) - element.x;
          const dy = (op.y ?? element.y) - element.y;
          for (const part of componentOf(work, element))
            if (
              part.id !== element.id &&
              !(part.type === "text" && part.containerId === element.id)
            )
              bump(work, part, { x: part.x + dx, y: part.y + dy });
        }
        element = bump(work, element, patch);
        if (element.type !== "text" && op.text !== undefined) {
          if (!CONTAINERS.has(element.type))
            fail(where, `a ${element.type} has no label`);
          setLabel(work, element, op.text, op, id);
        } else if (element.type !== "text" && Object.keys(textOnly).length) {
          const label = boundText(work, element);
          if (!label)
            fail(
              where,
              "font and alignment fields need a text or a labelled shape",
            );
          bump(work, label, textOnly);
        }
        break;
      }
      case "connect": {
        const from = bindTarget(work, resolve(work, `${where}.from`, op.from));
        const to = bindTarget(work, resolve(work, `${where}.to`, op.to));
        for (const end of [from, to])
          if (!BINDABLE.has(end.type))
            fail(
              where,
              `${end.id} is a ${end.type}; arrows bind to rectangles, ellipses, diamonds, text and images`,
            );
        const preset = op.style ? graphxEdgeStyle(op.style) : undefined;
        const base = preset ? edgeStyle(preset) : {};
        const arrowId = id();
        let points: [number, number][];
        if (from.id === to.id) {
          const [cx, cy] = centerOf(from);
          const start = boundaryPoint(from, [cx + from.width, cy]);
          const end = boundaryPoint(from, [cx, cy - from.height]);
          points = [
            start,
            [start[0] + 40, start[1]],
            [start[0] + 40, end[1] - 40],
            [end[0], end[1] - 40],
            end,
          ];
        } else points = routeBetween(from, to);
        let arrow = linearElement("arrow", points, { id: arrowId }, base);
        arrow = {
          ...arrow,
          ...styleFrom(op),
          ...roundnessFor("arrow", op.roundness),
          startBinding: binding(from.id),
          endBinding: binding(to.id),
          ...(preset
            ? {
                customData: {
                  ...(op.customData ?? {}),
                  [GRAPHX_KEY]: {
                    role: "edge",
                    item: `edge:${preset.id}`,
                    data: {
                      ...(preset.kind ? { kind: preset.kind } : {}),
                      ...(preset.emphasis ? { emphasis: preset.emphasis } : {}),
                    },
                  } satisfies GraphxData,
                },
              }
            : {}),
        };
        insert(work, arrow);
        if (op.ref) work.refs[op.ref] = arrowId;
        bump(work, from, {
          boundElements: addBound(from, { id: arrowId, type: "arrow" })
            .boundElements,
        });
        const freshTo = work.byId.get(to.id) as SceneElement;
        bump(work, freshTo, {
          boundElements: addBound(freshTo, { id: arrowId, type: "arrow" })
            .boundElements,
        });
        if (op.label?.trim()) {
          const label = textElement({
            id: id(),
            text: op.label,
            containerId: arrowId,
            fontSize: op.fontSize ?? LABEL_FONT_SIZE,
            fontFamily: op.fontFamily ?? FONT_FAMILIES.normal,
            strokeColor: arrow.strokeColor,
          });
          insert(work, label, arrowId);
          work.byId.set(arrowId, {
            ...(work.byId.get(arrowId) as SceneElement),
            boundElements: [{ id: label.id, type: "text" }],
          });
        }
        break;
      }
      case "delete": {
        const doomed = op.ids.flatMap((ref) =>
          componentOf(work, resolve(work, where, ref)),
        );
        for (const element of doomed)
          deleteOne(
            work,
            work.byId.get(element.id) as SceneElement,
            !!op.children,
          );
        break;
      }
      case "group": {
        const members = op.ids.flatMap((ref) =>
          withLabel(work, resolve(work, where, ref)),
        );
        if (op.ids.length < 2 && members.length < 2)
          fail(where, "group needs at least two elements");
        const group = id();
        for (const member of members)
          bump(work, work.byId.get(member.id) as SceneElement, {
            groupIds: [...(member.groupIds ?? []), group],
          });
        if (op.ref) work.refs[op.ref] = group;
        break;
      }
      case "ungroup": {
        for (const ref of op.ids) {
          const element = resolve(work, where, ref);
          const outer = element.groupIds?.[element.groupIds.length - 1];
          if (!outer) continue;
          for (const other of liveElements(work))
            if (other.groupIds?.includes(outer))
              bump(work, other, {
                groupIds: other.groupIds.filter((g) => g !== outer),
              });
        }
        break;
      }
      case "frame": {
        const frame = op.frame === null ? null : resolve(work, where, op.frame);
        if (frame && frame.type !== "frame")
          fail(where, `${op.frame} is not a frame`);
        for (const ref of op.ids) {
          const element = resolve(work, where, ref);
          if (element.type === "frame")
            fail(where, "a frame cannot go into a frame");
          for (const member of componentOf(work, element).flatMap((m) =>
            withLabel(work, m),
          ))
            bump(work, work.byId.get(member.id) as SceneElement, {
              frameId: frame?.id ?? null,
            });
        }
        break;
      }
      case "order": {
        const chosen = new Set(
          op.ids.flatMap((ref) =>
            componentOf(work, resolve(work, where, ref))
              .flatMap((m) => withLabel(work, m))
              .map((m) => m.id),
          ),
        );
        const picked = work.order.filter((key) => chosen.has(key));
        const rest = work.order.filter((key) => !chosen.has(key));
        if (op.to === "front") work.order = [...rest, ...picked];
        else if (op.to === "back") work.order = [...picked, ...rest];
        else {
          const first = work.order.indexOf(picked[0]);
          const last = work.order.indexOf(picked[picked.length - 1]);
          const restIndex =
            op.to === "forward"
              ? rest.findIndex((key) => work.order.indexOf(key) > last) + 1
              : Math.max(
                  0,
                  rest.findIndex((key) => work.order.indexOf(key) >= first) - 1,
                );
          const at =
            op.to === "forward" && restIndex === 0 ? rest.length : restIndex;
          work.order = [...rest.slice(0, at), ...picked, ...rest.slice(at)];
        }
        for (const key of picked)
          bump(work, work.byId.get(key) as SceneElement, { index: null });
        break;
      }
      case "move": {
        const moving = new Map<string, SceneElement>();
        for (const ref of op.ids)
          for (const member of componentOf(
            work,
            resolve(work, where, ref),
          ).flatMap((m) => withLabel(work, m)))
            moving.set(member.id, member);
        for (const member of moving.values())
          bump(work, work.byId.get(member.id) as SceneElement, {
            x: member.x + op.dx,
            y: member.y + op.dy,
          });
        break;
      }
      case "canvas":
        if (op.background) appState.viewBackgroundColor = op.background;
        if (op.grid !== undefined) appState.gridModeEnabled = op.grid;
        break;
    }
    if (work.created.length > EDIT_MAX_NEW_ELEMENTS)
      fail(where, `an edit adds up to ${EDIT_MAX_NEW_ELEMENTS} elements`);
  }

  const elements = work.order.map((key) => work.byId.get(key) as SceneElement);
  const summary =
    Object.entries(counts)
      .map(([name, count]) => `${name} ${count}`)
      .join(", ") +
    `: ${work.created.length} created, ${[...work.updated].filter((key) => !work.deleted.has(key)).length} updated, ${work.deleted.size} deleted`;
  return {
    elements,
    changed: work.changed,
    created: work.created,
    refs: work.refs,
    updated: [...work.updated].filter((key) => !work.deleted.has(key)),
    deleted: [...work.deleted],
    appState,
    summary,
  };
}

/**
 * After the shell has measured new text: puts labels where Excalidraw would
 * (growing containers that are too small) and re-routes the ends of arrows
 * bound to anything that moved or changed size.
 */
export function finishLayout(
  elements: readonly SceneElement[],
  changed: ReadonlySet<string>,
): SceneElement[] {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const touched = new Set(changed);
  for (const element of elements)
    if (
      element.type === "text" &&
      element.containerId &&
      changed.has(element.containerId)
    )
      touched.add(element.id);
  // Labels first: a container that grows moves its arrows' ends.
  for (const element of elements) {
    if (element.isDeleted || element.type !== "text" || !element.containerId)
      continue;
    if (!touched.has(element.id) && !touched.has(element.containerId)) continue;
    const container = byId.get(element.containerId);
    if (!container || container.isDeleted || LINEAR.has(container.type))
      continue;
    const placed = placeLabel(container, byId.get(element.id) as SceneElement);
    byId.set(element.id, placed.text);
    if (placed.container.height !== container.height) {
      byId.set(container.id, placed.container);
      touched.add(container.id);
    }
  }
  for (const element of elements) {
    if (element.isDeleted || element.type !== "arrow") continue;
    const arrow = byId.get(element.id) as SceneElement;
    const start = arrow.startBinding
      ? byId.get(arrow.startBinding.elementId)
      : undefined;
    const end = arrow.endBinding
      ? byId.get(arrow.endBinding.elementId)
      : undefined;
    const startMoved = !!start && touched.has(start.id);
    const endMoved = !!end && touched.has(end.id);
    if (!startMoved && !endMoved && !touched.has(arrow.id)) continue;
    const pts = absolutePoints(arrow);
    if (pts.length < 2) continue;
    if (start && !start.isDeleted && start.id !== end?.id) {
      const toward =
        pts.length > 2
          ? pts[1]
          : end && !end.isDeleted
            ? centerOf(end)
            : pts[pts.length - 1];
      pts[0] = boundaryPoint(start, toward);
    }
    if (end && !end.isDeleted && start?.id !== end.id) {
      const toward =
        pts.length > 2
          ? pts[pts.length - 2]
          : start && !start.isDeleted
            ? centerOf(start)
            : pts[0];
      pts[pts.length - 1] = boundaryPoint(end, toward);
    }
    const next = { ...arrow, ...linearPatch(pts) };
    byId.set(arrow.id, next);
    touched.add(arrow.id);
  }
  for (const element of elements) {
    if (element.isDeleted || element.type !== "text" || !element.containerId)
      continue;
    const container = byId.get(element.containerId);
    if (
      !container ||
      !LINEAR.has(container.type) ||
      (!touched.has(container.id) && !touched.has(element.id))
    )
      continue;
    byId.set(
      element.id,
      placeLabel(container, byId.get(element.id) as SceneElement).text,
    );
  }
  return elements.map((element) => byId.get(element.id) as SceneElement);
}
