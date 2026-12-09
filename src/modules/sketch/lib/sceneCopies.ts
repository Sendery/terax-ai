/**
 * Copies of a drawing kept before an agent edit that Excalidraw cannot undo:
 * one applied to the store file of a drawing that is not on screen, which
 * deletes elements or rewrites most of the scene. They live next to the
 * drawing (`sketches/<id>.copies.json`): the last 10, for 3 days, within
 * 24 MB, and go when the drawing does.
 */

import { isSketchId } from "@/modules/sketch/lib/ids";
import type { EditResult } from "@/modules/sketch/lib/sceneEdit";
import {
  graphxDataOf,
  type SceneElement,
} from "@/modules/sketch/lib/sceneTypes";
import type { StoredScene } from "@/modules/sketch/lib/store";
import { LazyStore } from "@tauri-apps/plugin-store";

export const COPIES_MAX = 10;
export const COPY_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;
export const COPIES_MAX_CHARS = 24 * 1024 * 1024;
const KEY = "copies";
const SUMMARY_ITEMS = 4;

export type SceneCopy = {
  id: string;
  /** When it was kept, in ms since the epoch. */
  at: number;
  reason: string;
  /** Elements the edit deleted, labels not counted twice. */
  deleted: number;
  /** A few of them in words, such as rectangle "API". */
  summary: string[];
  /** Live elements in the copy. */
  elements: number;
  scene: StoredScene;
};

export type CopyInfo = Omit<SceneCopy, "scene">;

/** Whether an edit needs a copy first: it deletes, or rewrites most of the scene. */
export function needsCopy(
  result: Pick<EditResult, "deleted" | "updated">,
  previousLive: number,
): boolean {
  if (result.deleted.length > 0) return true;
  return previousLive >= 4 && result.updated.length > previousLive / 2;
}

function quoted(text: string): string {
  const line = text.trim().split("\n")[0] ?? "";
  return `"${line.length > 40 ? `${line.slice(0, 39)}...` : line}"`;
}

/** What an edit deleted, for the notification: labels and component strokes go with their owner. */
export function describeDeleted(
  previous: readonly SceneElement[],
  deletedIds: readonly string[],
): { count: number; summary: string[] } {
  const byId = new Map(previous.map((element) => [element.id, element]));
  const gone = new Set(deletedIds);
  const counted: SceneElement[] = [];
  for (const id of deletedIds) {
    const element = byId.get(id);
    if (!element || element.isDeleted) continue;
    if (
      element.type === "text" &&
      element.containerId &&
      gone.has(element.containerId)
    )
      continue;
    if (graphxDataOf(element)?.role === "part") continue;
    counted.push(element);
  }
  const labelOf = (element: SceneElement) => {
    if (element.type === "text")
      return element.originalText ?? element.text ?? "";
    const ref = element.boundElements?.find((item) => item.type === "text");
    const text = ref ? byId.get(ref.id) : undefined;
    return text?.originalText ?? text?.text ?? element.name ?? "";
  };
  const summary = counted.slice(0, SUMMARY_ITEMS).map((element) => {
    const graphx = graphxDataOf(element);
    const kind =
      graphx?.role === "node" && graphx.item
        ? `GraphX ${graphx.item.split(":")[1]}`
        : element.type;
    const label = labelOf(element);
    return label.trim() ? `${kind} ${quoted(label)}` : kind;
  });
  if (counted.length > SUMMARY_ITEMS)
    summary.push(`${counted.length - SUMMARY_ITEMS} more`);
  return { count: counted.length, summary };
}

function isCopy(value: unknown): value is SceneCopy {
  if (typeof value !== "object" || value === null) return false;
  const copy = value as Record<string, unknown>;
  const scene = copy.scene as Record<string, unknown> | undefined;
  return (
    typeof copy.id === "string" &&
    typeof copy.at === "number" &&
    typeof copy.reason === "string" &&
    typeof scene === "object" &&
    scene !== null &&
    Array.isArray(scene.elements)
  );
}

/** Newest first, within the count, age and size limits. */
export function pruneCopies(
  copies: readonly unknown[],
  now: number,
): SceneCopy[] {
  const kept = copies
    .filter(isCopy)
    .filter((copy) => now - copy.at <= COPY_MAX_AGE_MS)
    .sort((a, b) => b.at - a.at)
    .slice(0, COPIES_MAX);
  let chars = 0;
  return kept.filter((copy) => {
    chars += JSON.stringify(copy.scene).length;
    return chars <= COPIES_MAX_CHARS;
  });
}

const stores = new Map<string, LazyStore>();

function storeFor(sketchId: string): LazyStore {
  if (!isSketchId(sketchId)) throw new Error("Invalid drawing id");
  let store = stores.get(sketchId);
  if (!store) {
    store = new LazyStore(`sketches/${sketchId}.copies.json`, {
      defaults: {},
      autoSave: false,
    });
    stores.set(sketchId, store);
  }
  return store;
}

export async function loadCopies(sketchId: string): Promise<SceneCopy[]> {
  const raw = await storeFor(sketchId).get<unknown>(KEY);
  return pruneCopies(Array.isArray(raw) ? raw : [], Date.now());
}

/** The canvas settings a kept scene brings back: its background and grid. */
export function pickCanvas(appState: Record<string, unknown>): {
  viewBackgroundColor?: string;
  gridModeEnabled?: boolean;
} {
  return {
    ...(typeof appState.viewBackgroundColor === "string"
      ? { viewBackgroundColor: appState.viewBackgroundColor }
      : {}),
    ...(typeof appState.gridModeEnabled === "boolean"
      ? { gridModeEnabled: appState.gridModeEnabled }
      : {}),
  };
}

/** A copy's scene as the canvas takes it. */
export function sceneOfCopy(copy: SceneCopy): {
  elements: readonly SceneElement[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
} {
  return {
    elements: copy.scene.elements as SceneElement[],
    appState: copy.scene.appState,
    files: copy.scene.files,
  };
}

export function copyInfo({ scene: _scene, ...info }: SceneCopy): CopyInfo {
  return info;
}

/** Keeps a copy of `scene` before it changes. Refused when the copy alone is over the size limit. */
export async function keepCopy(
  sketchId: string,
  scene: StoredScene,
  info: { reason: string; deleted: number; summary: string[] },
): Promise<SceneCopy> {
  if (JSON.stringify(scene).length > COPIES_MAX_CHARS)
    throw new Error(
      "The drawing is too large to keep a copy of before this change; open it so Excalidraw can undo the edit, then try again",
    );
  const copy: SceneCopy = {
    id: crypto.randomUUID(),
    at: Date.now(),
    ...info,
    elements: scene.elements.filter(
      (e) => !(e as { isDeleted?: boolean }).isDeleted,
    ).length,
    scene,
  };
  const store = storeFor(sketchId);
  const current = await loadCopies(sketchId);
  await store.set(KEY, pruneCopies([copy, ...current], copy.at));
  await store.save();
  return copy;
}

/** The copy with `copyId`, or the newest one. */
export async function findCopy(
  sketchId: string,
  copyId?: string,
): Promise<SceneCopy | undefined> {
  const copies = await loadCopies(sketchId);
  return copyId ? copies.find((copy) => copy.id === copyId) : copies[0];
}

/** Drops every copy of a drawing whose tab closed. */
export async function deleteCopies(sketchId: string): Promise<void> {
  const store = storeFor(sketchId);
  await store.clear();
  await store.save();
  stores.delete(sketchId);
}
