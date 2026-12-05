/**
 * GraphX documents converted from Mermaid or PlantUML.
 *
 * The engine's converters (`GraphX.fromMermaid`, `GraphX.fromPlantUML`) emit a
 * `"schema": "graphx/1"` spec that carries much more than the strict document
 * schema in `document.ts`: per-theme colours, legends, icons, layout modes
 * (gantt, git, grid, sankey...), pie parts, `%% @gx` annotations (blocks, KPIs,
 * effects, owners, tours). Those documents are checked here instead: bounded
 * in size, depth and length, free of links and markup, and with every id they
 * reference present. The engine draws the rest as data inside its sandbox.
 */
import type { GraphSpec } from "./document";
import { MAX_GRAPH_BYTES } from "./document";

export const CONVERTED_SCHEMA = "graphx/1";
export const GRAPH_ORIGIN_FORMATS = ["mermaid", "plantuml"] as const;
export type GraphOriginFormat = (typeof GRAPH_ORIGIN_FORMATS)[number];
/** The Mermaid or PlantUML text a converted document was made from. */
export type GraphOrigin = { format: GraphOriginFormat; text: string };
export const MAX_ORIGIN_CHARS = 48 * 1024;

const MAX_DEPTH = 12;
const MAX_STRING = 4000;
const MAX_ARRAY = 1000;
const MAX_VALUES = 20000;
const MAX_NODES = 300;
const MAX_EDGES = 800;
const ID = /^[^\s<>"'&`]{1,64}$/;
/** Keys that would carry links or markup into the frame. */
const FORBIDDEN = /^(?:links|url|href|src|srcdoc|on[a-z]+)$|_html$/i;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function parseGraphOrigin(value: unknown): GraphOrigin | undefined {
  if (!isObject(value)) return undefined;
  const { format, text } = value;
  if (
    typeof format !== "string" ||
    !(GRAPH_ORIGIN_FORMATS as readonly string[]).includes(format) ||
    typeof text !== "string" ||
    text.length > MAX_ORIGIN_CHARS
  )
    return undefined;
  return { format: format as GraphOriginFormat, text };
}

function fail(message: string): never {
  throw new Error(`Invalid GraphX ${message}`);
}

/** Bounds every value of a converted spec; throws on links, markup or excess. */
function checkValues(root: unknown) {
  let count = 0;
  const walk = (value: unknown, path: string, depth: number) => {
    if (++count > MAX_VALUES) fail("document: too many values");
    if (depth > MAX_DEPTH) fail(`${path}: nested too deeply`);
    if (typeof value === "string") {
      if (value.length > MAX_STRING)
        fail(`${path}: text longer than ${MAX_STRING}`);
      return;
    }
    if (typeof value === "number") {
      if (!Number.isFinite(value)) fail(`${path}: not a finite number`);
      return;
    }
    if (value === null || typeof value === "boolean") return;
    if (Array.isArray(value)) {
      if (value.length > MAX_ARRAY)
        fail(`${path}: more than ${MAX_ARRAY} items`);
      for (const [i, item] of value.entries())
        walk(item, `${path}.${i}`, depth + 1);
      return;
    }
    if (!isObject(value)) fail(`${path}: unsupported value`);
    for (const [key, item] of Object.entries(value)) {
      if (FORBIDDEN.test(key))
        fail(`${path}.${key}: links and markup are not allowed`);
      walk(item, path ? `${path}.${key}` : key, depth + 1);
    }
  };
  walk(root, "", 0);
}

const idsOf = (items: unknown, what: string): Set<string> => {
  const ids = new Set<string>();
  if (items === undefined) return ids;
  if (!Array.isArray(items)) fail(`${what}: expected a list`);
  for (const item of items) {
    if (!isObject(item) || typeof item.id !== "string" || !ID.test(item.id))
      fail(`${what}: every item needs an id of 1 to 64 characters`);
    if (ids.has(item.id)) fail(`${what}: duplicate id ${item.id}`);
    ids.add(item.id);
  }
  return ids;
};

/**
 * Checks a converted spec (`"schema": "graphx/1"`) the way `parseGraphSource`
 * checks the strict schema, and answers it for rendering.
 */
export function validateConvertedSpec(value: unknown): GraphSpec {
  if (!isObject(value) || value.schema !== CONVERTED_SCHEMA)
    fail("document: not a converted GraphX spec");
  checkValues(value);
  if (
    value.title !== undefined &&
    (typeof value.title !== "string" ||
      !value.title.trim() ||
      value.title.length > 80)
  )
    fail("title: 1 to 80 characters");
  if (!Array.isArray(value.nodes) || value.nodes.length < 1)
    fail("nodes: at least one node");
  if (value.nodes.length > MAX_NODES) fail(`nodes: at most ${MAX_NODES}`);
  const nodes = idsOf(value.nodes, "nodes");
  if (Array.isArray(value.edges) && value.edges.length > MAX_EDGES)
    fail(`edges: at most ${MAX_EDGES}`);
  const lanes = idsOf(value.lanes, "lanes");
  const flows = idsOf(value.flows, "flows");
  const parents = new Map<string, string | undefined>();
  for (const node of value.nodes as JsonObject[]) {
    if (typeof node.label !== "string" || node.label.length > 160)
      fail(`nodes.${node.id}.label: up to 160 characters`);
    if (
      node.parent !== undefined &&
      (typeof node.parent !== "string" || !nodes.has(node.parent))
    )
      fail(`nodes.${node.id}.parent: unknown node`);
    if (
      node.lane !== undefined &&
      (typeof node.lane !== "string" || !lanes.has(node.lane))
    )
      fail(`nodes.${node.id}.lane: unknown lane`);
    parents.set(node.id as string, node.parent as string | undefined);
  }
  for (const id of nodes) {
    const seen = new Set([id]);
    for (let parent = parents.get(id); parent; parent = parents.get(parent)) {
      if (seen.has(parent)) fail("nodes: parent cycle");
      seen.add(parent);
    }
  }
  if (value.edges !== undefined && !Array.isArray(value.edges))
    fail("edges: expected a list");
  for (const edge of (value.edges ?? []) as Json[]) {
    if (
      !isObject(edge) ||
      typeof edge.from !== "string" ||
      typeof edge.to !== "string"
    )
      fail("edges: every edge needs from and to");
    if (!nodes.has(edge.from) || !nodes.has(edge.to))
      fail(`edges: unknown node in ${edge.from} -> ${edge.to}`);
  }
  for (const flow of (value.flows ?? []) as JsonObject[]) {
    const participants = flow.participants;
    if (
      !Array.isArray(participants) ||
      participants.some((p) => typeof p !== "string" || !nodes.has(p))
    )
      fail(`flows.${flow.id}.participants: unknown node`);
  }
  const view = value.initialView;
  if (
    view !== undefined &&
    view !== "graph" &&
    !(
      typeof view === "string" &&
      view.startsWith("flow:") &&
      flows.has(view.slice(5))
    )
  )
    fail("initialView: unknown view");
  return value as unknown as GraphSpec;
}

const stripTags = (html: string) =>
  html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");

/**
 * Shapes what a converter returned into a document `validateConvertedSpec`
 * accepts: links and markup go (a tour step's `body_html` becomes its plain
 * `body`), long text is cut, and references to ids that are not there are
 * removed. Answers the spec and what was left out.
 */
export function cleanConvertedSpec(
  input: unknown,
  title?: string,
): { spec: JsonObject; dropped: string[] } {
  if (!isObject(input)) fail("document: the converter returned nothing");
  const dropped = new Set<string>();
  const clean = (
    value: Json,
    path: string,
    depth: number,
  ): Json | undefined => {
    if (depth > MAX_DEPTH) {
      dropped.add(path);
      return undefined;
    }
    if (typeof value === "string")
      return value.length > MAX_STRING ? value.slice(0, MAX_STRING) : value;
    if (typeof value === "number")
      return Number.isFinite(value) ? value : undefined;
    if (Array.isArray(value)) {
      if (value.length > MAX_ARRAY)
        dropped.add(`${path} (items past ${MAX_ARRAY})`);
      return value
        .slice(0, MAX_ARRAY)
        .map((item) => clean(item, path, depth + 1))
        .filter((item): item is Json => item !== undefined);
    }
    if (!isObject(value)) return value;
    const out: JsonObject = {};
    for (const [key, item] of Object.entries(value)) {
      if (
        key === "body_html" &&
        typeof item === "string" &&
        path.endsWith("steps")
      ) {
        if (typeof value.body !== "string")
          out.body = stripTags(item).slice(0, MAX_STRING);
        continue;
      }
      if (FORBIDDEN.test(key)) {
        dropped.add(key);
        continue;
      }
      const next = clean(item, key, depth + 1);
      if (next !== undefined) out[key] = next;
    }
    return out;
  };
  const spec = clean(input as Json, "", 0) as JsonObject;
  spec.schema = CONVERTED_SCHEMA;
  if (title?.trim() && (spec.title === undefined || spec.title === "Diagram"))
    spec.title = title.trim().slice(0, 80);
  if (typeof spec.title === "string")
    spec.title = spec.title.slice(0, 80) || "GraphX diagram";
  const nodes = Array.isArray(spec.nodes)
    ? (spec.nodes as JsonObject[]).filter(
        (n) => isObject(n) && typeof n.id === "string" && ID.test(n.id),
      )
    : [];
  if (nodes.length > MAX_NODES) dropped.add(`nodes past ${MAX_NODES}`);
  spec.nodes = nodes.slice(0, MAX_NODES);
  const nodeIds = new Set(
    spec.nodes.map((n) => (n as JsonObject).id as string),
  );
  const laneIds = new Set(
    Array.isArray(spec.lanes)
      ? (spec.lanes as JsonObject[]).map((l) => l.id)
      : [],
  );
  for (const node of spec.nodes as JsonObject[]) {
    if (typeof node.label !== "string") node.label = String(node.id);
    node.label = (node.label as string).slice(0, 160);
    if (node.parent !== undefined && !nodeIds.has(node.parent as string))
      delete node.parent;
    if (node.lane !== undefined && !laneIds.has(node.lane as string))
      delete node.lane;
  }
  if (Array.isArray(spec.edges)) {
    const edges = (spec.edges as JsonObject[]).filter(
      (e) =>
        isObject(e) &&
        nodeIds.has(e.from as string) &&
        nodeIds.has(e.to as string),
    );
    if (edges.length < spec.edges.length) dropped.add("edges to missing nodes");
    if (edges.length > MAX_EDGES) dropped.add(`edges past ${MAX_EDGES}`);
    spec.edges = edges.slice(0, MAX_EDGES);
  }
  if (Array.isArray(spec.flows)) {
    for (const flow of spec.flows as JsonObject[]) {
      if (Array.isArray(flow.participants))
        flow.participants = flow.participants.filter((p) =>
          nodeIds.has(p as string),
        );
    }
  }
  return { spec, dropped: [...dropped] };
}

/**
 * The stored text of a converted spec: indented when that fits the 48 KiB
 * document limit, compact when only that fits. Throws when neither does.
 */
export function convertedSource(spec: JsonObject): string {
  const bytes = (text: string) => new TextEncoder().encode(text).length;
  const pretty = JSON.stringify(spec, null, 2);
  if (bytes(pretty) <= MAX_GRAPH_BYTES) return pretty;
  const compact = JSON.stringify(spec);
  if (bytes(compact) <= MAX_GRAPH_BYTES) return compact;
  throw new Error(
    `This diagram converts to ${Math.ceil(bytes(compact) / 1024)} KiB of GraphX; the limit is 48 KiB. Split it into smaller diagrams.`,
  );
}

export type GraphConversion =
  | {
      ok: true;
      source: string;
      nodes: number;
      edges: number;
      warnings: string[];
      dropped: string[];
    }
  | { ok: false; message: string };

/**
 * A converter's answer as a document to store: cleaned, sized and checked by
 * the same validation `parseGraphSource` applies when the tab opens again.
 */
export function toGraphDocument(
  result:
    | { ok: true; spec: unknown; warnings: string[] }
    | { ok: false; message: string },
  title?: string,
): GraphConversion {
  if (!result.ok) return result;
  try {
    const { spec, dropped } = cleanConvertedSpec(result.spec, title);
    const checked = validateConvertedSpec(spec);
    const source = convertedSource(spec);
    return {
      ok: true,
      source,
      nodes: checked.nodes.length,
      edges: checked.edges?.length ?? 0,
      warnings: result.warnings,
      dropped,
    };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? error.message
          : "The converted diagram is not valid GraphX.",
    };
  }
}

export const STARTER_TEXT: Record<GraphOriginFormat, string> = {
  mermaid: `flowchart LR
  web[Web app] --> api{{Orders API}}
  api --> db[(Orders DB)]
  api -.-> events>Order events]
  %% @gx api { "summary": "Takes and validates orders", "blocks": [ { "type": "callout", "tone": "info", "text": "p95 **80 ms**" } ] }
`,
  plantuml: `@startuml
actor Customer
participant "Web" as web
participant "Orders API" as api
database "Orders DB" as db
Customer -> web : Pay
web -> api : POST /orders
api -> db : INSERT
db --> api : ok
api --> web : 201 Created
@enduml
`,
};

/** The format of a dropped or imported file, by its name; null when it is JSON or unknown. */
export function originFormatOf(name: string): GraphOriginFormat | null {
  if (/\.(mmd|mermaid)$/i.test(name)) return "mermaid";
  if (/\.(puml|plantuml|pu|iuml|wsd)$/i.test(name)) return "plantuml";
  return null;
}
