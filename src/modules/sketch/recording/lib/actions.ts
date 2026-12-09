/**
 * The action log of a recording: what changed in the drawing and when, in
 * words a reader (or a model) follows alongside the frames and the voice.
 * Built by diffing compact snapshots of the scene, so it never holds the
 * elements themselves.
 */
import type { SceneElement } from "@/modules/sketch/lib/sceneTypes";
import { formatClock } from "@/modules/sketch/recording/lib/clock";

export type ActionKind = "added" | "deleted" | "changed" | "view" | "pointer";

export type SceneAction = {
  /** Recording time, in milliseconds. */
  t: number;
  kind: ActionKind;
  id?: string;
  /** Element type in words: rectangle, arrow, drawing, text... */
  type?: string;
  label?: string;
  /** For `changed`: what changed, in words. */
  changes?: string[];
  /** Several elements at once (a paste, an import, a selection deleted). */
  count?: number;
  labels?: string[];
  /** For `view`: the zoom after the change, in percent. */
  zoom?: number;
  /** A burst folded into this entry went on until then. */
  until?: number;
};

export type ActionLog = {
  actions: SceneAction[];
  /** Actions left out once the log was full. */
  dropped: number;
};

export const MAX_ACTIONS = 1000;
/** Consecutive changes to one element closer than this are one entry. */
export const MERGE_WINDOW_MS = 2500;
/** A diff with more entries than this is summarised as one. */
const BULK_THRESHOLD = 12;
const LABEL_CHARS = 60;
const BULK_LABELS = 5;

type Snap = {
  id: string;
  type: string;
  version: number;
  deleted: boolean;
  containerId: string | null;
  label: string;
  values: Record<string, string>;
};

export type SceneSnapshot = Map<string, Snap>;

const TYPE_WORDS: Record<string, string> = {
  freedraw: "drawing",
  magicframe: "frame",
  embeddable: "embed",
  iframe: "embed",
};

/** Properties worth reporting, with the word each change is told with. */
const WATCHED: readonly (readonly [keyof SceneElement, string])[] = [
  ["text", "text"],
  ["x", "moved"],
  ["y", "moved"],
  ["width", "resized"],
  ["height", "resized"],
  ["angle", "rotated"],
  ["points", "shape"],
  ["strokeColor", "stroke color"],
  ["backgroundColor", "fill color"],
  ["fillStyle", "fill style"],
  ["strokeWidth", "stroke width"],
  ["strokeStyle", "stroke style"],
  ["roughness", "sloppiness"],
  ["opacity", "opacity"],
  ["fontSize", "font size"],
  ["fontFamily", "font"],
  ["textAlign", "alignment"],
  ["roundness", "corners"],
  ["startArrowhead", "arrowheads"],
  ["endArrowhead", "arrowheads"],
  ["startBinding", "connection"],
  ["endBinding", "connection"],
  ["groupIds", "group"],
  ["frameId", "frame"],
  ["locked", "lock"],
  ["link", "link"],
  ["name", "name"],
];

const GEOMETRY = new Set(["moved", "resized", "shape", "rotated"]);
/** What making an element changes on it: these fold into its "added" entry. */
const CREATION = new Set(["moved", "resized", "shape", "text"]);

function typeWord(type: string): string {
  return TYPE_WORDS[type] ?? type;
}

function clip(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > LABEL_CHARS
    ? `${line.slice(0, LABEL_CHARS - 1)}…`
    : line;
}

function valueKey(key: keyof SceneElement, value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "number") {
    // Sub-pixel drift is not a change anyone made.
    return key === "angle" || key === "opacity"
      ? value.toFixed(3)
      : String(Math.round(value * 2) / 2);
  }
  if (typeof value === "string" || typeof value === "boolean")
    return String(value);
  if (key === "points" && Array.isArray(value)) {
    const last = value[value.length - 1] as readonly number[] | undefined;
    return `${value.length}:${last ? last.map((n) => Math.round(n)).join(",") : ""}`;
  }
  if (key === "startBinding" || key === "endBinding")
    return String((value as { elementId?: unknown }).elementId ?? "");
  return JSON.stringify(value);
}

function ownLabel(element: SceneElement): string {
  if (element.type === "text")
    return clip(element.originalText ?? element.text ?? "");
  if (element.name) return clip(element.name);
  return "";
}

/** Compact snapshots of every element, deleted ones included. */
export function snapshotScene(
  elements: readonly SceneElement[],
): SceneSnapshot {
  const byId = new Map(elements.map((element) => [element.id, element]));
  const out: SceneSnapshot = new Map();
  for (const element of elements) out.set(element.id, snap(element, byId));
  return out;
}

function snap(
  element: SceneElement,
  byId: ReadonlyMap<string, SceneElement>,
): Snap {
  let label = ownLabel(element);
  if (!label) {
    const bound = element.boundElements?.find((ref) => ref.type === "text");
    const text = bound ? byId.get(bound.id) : undefined;
    if (text && !text.isDeleted) label = ownLabel(text);
  }
  const values: Record<string, string> = {};
  for (const [key] of WATCHED) values[key] = valueKey(key, element[key]);
  return {
    id: element.id,
    type: element.type,
    version: element.version ?? 0,
    deleted: !!element.isDeleted,
    containerId: element.containerId ?? null,
    label,
    values,
  };
}

function changesBetween(before: Snap, after: Snap): string[] {
  const words = new Set<string>();
  for (const [key, word] of WATCHED)
    if (before.values[key] !== after.values[key]) words.add(word);
  // Text reflows its box; the box change is the text change.
  if (words.has("text")) {
    words.delete("resized");
    words.delete("moved");
  }
  return [...words];
}

function entryFor(
  kind: ActionKind,
  current: Snap,
  t: number,
  changes?: string[],
): SceneAction {
  const action: SceneAction = {
    t,
    kind,
    id: current.id,
    type: typeWord(current.type),
  };
  if (current.label) action.label = current.label;
  if (changes?.length) action.changes = changes;
  return action;
}

/**
 * What changed between the last snapshot and the scene now. Labels follow
 * their shape: typing into a rectangle reads as the rectangle's text
 * changing, and a label or an arrow that only moved along with what it is
 * attached to is not reported on its own.
 */
export function diffScene(
  previous: SceneSnapshot,
  elements: readonly SceneElement[],
  t: number,
): { actions: SceneAction[]; next: SceneSnapshot } {
  const next = snapshotScene(elements);
  const touched = new Set<string>();
  const raw: SceneAction[] = [];
  const containerText = new Map<string, Snap>();

  for (const current of next.values()) {
    const before = previous.get(current.id);
    if (before && before.version === current.version) continue;
    const wasLive = !!before && !before.deleted;
    if (current.containerId) {
      // A shape's label: reported as the shape's text, below.
      if (!current.deleted || wasLive)
        containerText.set(current.containerId, current);
      continue;
    }
    if (!wasLive && !current.deleted) {
      raw.push(entryFor("added", current, t));
      touched.add(current.id);
    } else if (wasLive && current.deleted) {
      raw.push(entryFor("deleted", before, t));
      touched.add(current.id);
    } else if (wasLive && before) {
      const changes = changesBetween(before, current);
      if (changes.length) {
        raw.push(entryFor("changed", current, t, changes));
        touched.add(current.id);
      }
    }
  }

  for (const [containerId, text] of containerText) {
    if (touched.has(containerId)) {
      // The label of a shape added or deleted in the same step comes with it.
      const entry = raw.find((action) => action.id === containerId);
      if (entry && entry.kind !== "deleted" && text.label && !text.deleted)
        entry.label = text.label;
      if (entry?.kind !== "changed") continue;
    }
    const before = previous.get(text.id);
    const words = before ? changesBetween(before, text) : ["text"];
    if (!words.includes("text") && before?.deleted === text.deleted) continue;
    const container = next.get(containerId);
    if (!container || container.deleted) continue;
    const existing = raw.find(
      (action) => action.id === containerId && action.kind === "changed",
    );
    const label = text.deleted ? "" : text.label;
    if (existing) {
      existing.changes = unique([...(existing.changes ?? []), "text"]);
      if (label) existing.label = label;
      else delete existing.label;
      continue;
    }
    const entry = entryFor("changed", { ...container, label }, t, ["text"]);
    raw.push(entry);
  }

  const kept = raw.filter((action) => {
    if (action.kind !== "changed" || !action.id) return true;
    if (!action.changes?.every((word) => GEOMETRY.has(word))) return true;
    // An arrow redrawn because a shape it connects moved.
    const current = next.get(action.id);
    if (!current) return true;
    const ends = [current.values.startBinding, current.values.endBinding];
    return !ends.some((id) => id && touched.has(id) && id !== action.id);
  });

  return { actions: summarise(kept, t), next };
}

function unique(words: string[]): string[] {
  return [...new Set(words)];
}

function summarise(actions: SceneAction[], t: number): SceneAction[] {
  if (actions.length <= BULK_THRESHOLD) return actions;
  const out: SceneAction[] = [];
  for (const kind of ["added", "deleted", "changed"] as const) {
    const group = actions.filter((action) => action.kind === kind);
    if (!group.length) continue;
    if (group.length <= 2) {
      out.push(...group);
      continue;
    }
    const labels = group
      .map((action) => action.label)
      .filter((label): label is string => !!label)
      .slice(0, BULK_LABELS);
    const entry: SceneAction = { t, kind, count: group.length };
    if (labels.length) entry.labels = labels;
    if (kind === "changed")
      entry.changes = unique(group.flatMap((action) => action.changes ?? []));
    out.push(entry);
  }
  return out;
}

/** Appends to the log, folding a burst of changes to one element into one entry. */
export function appendActions(
  log: ActionLog,
  actions: readonly SceneAction[],
  mergeWindowMs = MERGE_WINDOW_MS,
): void {
  for (const action of actions) {
    if (mergeInto(log.actions, action, mergeWindowMs)) continue;
    if (log.actions.length >= MAX_ACTIONS) {
      log.dropped += 1;
      continue;
    }
    log.actions.push({ ...action });
  }
}

function mergeInto(
  actions: SceneAction[],
  action: SceneAction,
  windowMs: number,
): boolean {
  const last = actions[actions.length - 1];
  if (!last || action.t - (last.until ?? last.t) > windowMs) return false;
  if (action.kind === "view" && last.kind === "view") {
    last.until = action.t;
    last.zoom = action.zoom;
    return true;
  }
  if (!action.id || last.id !== action.id || action.count || last.count)
    return false;
  const drawing =
    last.kind === "added" &&
    action.changes?.every((word) => CREATION.has(word));
  if (action.kind === "changed" && (drawing || last.kind === "changed")) {
    // Drawing a shape, or typing its text, reads as one step.
    if (last.kind === "changed")
      last.changes = unique([
        ...(last.changes ?? []),
        ...(action.changes ?? []),
      ]);
    if (action.label) last.label = action.label;
    else if (action.changes?.includes("text")) delete last.label;
    last.until = action.t;
    return true;
  }
  if (action.kind === "deleted" && last.kind === "added") {
    // Drawn and removed straight away: nothing left to tell.
    actions.pop();
    return true;
  }
  return false;
}

export type ViewState = { scrollX: number; scrollY: number; zoom: number };

/** A zoom or a pan worth logging, or null when the view barely moved. */
export function viewAction(
  before: ViewState,
  after: ViewState,
  t: number,
): SceneAction | null {
  const zoomed = Math.abs(after.zoom - before.zoom) > 0.005;
  const moved =
    Math.hypot(after.scrollX - before.scrollX, after.scrollY - before.scrollY) *
      after.zoom >
    40;
  if (!zoomed && !moved) return null;
  return { t, kind: "view", zoom: Math.round(after.zoom * 100) };
}

/** The laser pointer passed over these labels. */
export function pointerAction(
  labels: readonly string[],
  t: number,
): SceneAction {
  const unique = [...new Set(labels.filter(Boolean))].slice(0, BULK_LABELS);
  const action: SceneAction = { t, kind: "pointer" };
  if (unique.length) action.labels = unique;
  return action;
}

function quoted(text: string | undefined): string {
  return text ? ` "${text}"` : "";
}

function plural(type: string, count: number): string {
  return count === 1 ? type : `${count} elements`;
}

/** One line of the log, such as `Changed rectangle "API": moved, fill color`. */
export function describeAction(action: SceneAction): string {
  if (action.kind === "view")
    return `Moved the view (zoom ${action.zoom ?? 100}%)`;
  if (action.kind === "pointer")
    return action.labels?.length
      ? `Pointed at ${action.labels.map((label) => `"${label}"`).join(", ")}`
      : "Pointed with the laser";
  const verb =
    action.kind === "added"
      ? "Added"
      : action.kind === "deleted"
        ? "Deleted"
        : "Changed";
  if (action.count) {
    const labels = action.labels?.length
      ? ` (${action.labels.map((label) => `"${label}"`).join(", ")}${action.count > action.labels.length ? ", ..." : ""})`
      : "";
    const changes = action.changes?.length
      ? `: ${action.changes.join(", ")}`
      : "";
    return `${verb} ${plural("", action.count)}${labels}${changes}`;
  }
  const changes = action.changes?.length
    ? `: ${action.changes.join(", ")}`
    : "";
  return `${verb} ${action.type ?? "element"}${quoted(action.label)}${changes}`;
}

/** The whole log as text, one timed line per action. */
export function formatActionLog(log: ActionLog): string {
  const lines = log.actions.map(
    (action) => `[${formatClock(action.t)}] ${describeAction(action)}`,
  );
  if (log.dropped)
    lines.push(
      `(${log.dropped} more actions were not logged: the log was full)`,
    );
  return lines.length
    ? `${lines.join("\n")}\n`
    : "No changes were made to the drawing.\n";
}
