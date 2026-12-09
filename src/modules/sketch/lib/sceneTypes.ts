/**
 * Excalidraw elements as plain data. The pure drawing code (converters, the
 * edit operations, the inspector) works on these so the 2.5 MB Excalidraw
 * package never loads for it; the shell hands them to Excalidraw, whose
 * `restoreElements` fills in whatever a new element leaves out.
 */

export type Binding = {
  elementId: string;
  focus: number;
  gap: number;
  fixedPoint?: readonly [number, number] | null;
};

export type BoundRef = { id: string; type: "arrow" | "text" };

export type Roundness = { type: number; value?: number } | null;

export type SceneElement = {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle?: number;
  isDeleted?: boolean;
  strokeColor?: string;
  backgroundColor?: string;
  fillStyle?: string;
  strokeWidth?: number;
  strokeStyle?: string;
  roughness?: number;
  opacity?: number;
  roundness?: Roundness | unknown;
  groupIds?: readonly string[];
  frameId?: string | null;
  boundElements?: readonly BoundRef[] | null;
  locked?: boolean;
  link?: string | null;
  customData?: Record<string, unknown>;
  version?: number;
  versionNonce?: number;
  seed?: number;
  updated?: number;
  index?: string | null;
  // text
  text?: string;
  originalText?: string;
  fontSize?: number;
  fontFamily?: number;
  textAlign?: string;
  verticalAlign?: string;
  containerId?: string | null;
  lineHeight?: number;
  autoResize?: boolean;
  // linear
  points?: readonly (readonly [number, number])[];
  startBinding?: Binding | { elementId: string } | null;
  endBinding?: Binding | { elementId: string } | null;
  startArrowhead?: string | null;
  endArrowhead?: string | null;
  elbowed?: boolean;
  // frame
  name?: string | null;
  // image
  fileId?: string | null;
  status?: string;
  scale?: readonly [number, number];
  // freedraw
  pressures?: readonly number[];
  simulatePressure?: boolean;
};

/** The GraphX data an element carries in `customData.graphx`. */
export type GraphxRole = "node" | "part" | "group" | "edge" | "title";

export type GraphxData = {
  role: GraphxRole;
  /** The library item it was made from, such as `kind:service`. */
  item?: string;
  /** The GraphX id it had, kept so a round trip keeps references. */
  id?: string;
  /** For edges drawn between frames: the GraphX ids of the ends. */
  from?: string;
  to?: string;
  /** GraphX fields: node or edge data, or the document's root data for a title. */
  data?: Record<string, unknown>;
};

export const GRAPHX_KEY = "graphx";

const ROLES = new Set<GraphxRole>(["node", "part", "group", "edge", "title"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The element's GraphX data, or undefined when it has none or it is malformed. */
export function graphxDataOf(
  element: Pick<SceneElement, "customData">,
): GraphxData | undefined {
  const raw = element.customData?.[GRAPHX_KEY];
  if (!isRecord(raw) || !ROLES.has(raw.role as GraphxRole)) return undefined;
  const out: GraphxData = { role: raw.role as GraphxRole };
  if (typeof raw.item === "string") out.item = raw.item;
  if (typeof raw.id === "string") out.id = raw.id;
  if (typeof raw.from === "string") out.from = raw.from;
  if (typeof raw.to === "string") out.to = raw.to;
  if (isRecord(raw.data)) out.data = raw.data;
  return out;
}

export function withGraphx(
  customData: Record<string, unknown> | undefined,
  graphx: GraphxData,
): Record<string, unknown> {
  return { ...(customData ?? {}), [GRAPHX_KEY]: graphx };
}

export function isRecordValue(
  value: unknown,
): value is Record<string, unknown> {
  return isRecord(value);
}
