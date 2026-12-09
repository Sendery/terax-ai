import { isSketchId } from "@/modules/sketch/lib/ids";
import { deleteCopies } from "@/modules/sketch/lib/sceneCopies";
import { LazyStore } from "@tauri-apps/plugin-store";

/**
 * Each drawing is its own store file, `sketches/<id>.json`, so a drawing full
 * of images never makes the other ones slow to save. The Rust side keeps one
 * instance per path for every window, so the tab and its detached window read
 * and write the same data.
 */

const KEY = "scene";

/** The parts of Excalidraw's app state worth keeping between sessions. */
export const KEPT_APP_STATE = [
  "viewBackgroundColor",
  "gridSize",
  "gridStep",
  "gridModeEnabled",
  "scrollX",
  "scrollY",
  "zoom",
  "currentItemStrokeColor",
  "currentItemBackgroundColor",
  "currentItemFillStyle",
  "currentItemStrokeWidth",
  "currentItemStrokeStyle",
  "currentItemRoughness",
  "currentItemOpacity",
  "currentItemFontFamily",
  "currentItemFontSize",
  "currentItemTextAlign",
  "currentItemRoundness",
  "currentItemStartArrowhead",
  "currentItemEndArrowhead",
  "currentItemArrowType",
  "objectsSnapModeEnabled",
] as const;

export type StoredScene = {
  version: 1;
  elements: unknown[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
};

const stores = new Map<string, LazyStore>();
/** Drawings whose tab closed: a late save from the closing canvas must not bring them back. */
const forgotten = new Set<string>();

function storeFor(id: string): LazyStore {
  if (!isSketchId(id)) throw new Error("Invalid drawing id");
  let store = stores.get(id);
  if (!store) {
    store = new LazyStore(`sketches/${id}.json`, {
      defaults: {},
      autoSave: false,
    });
    stores.set(id, store);
  }
  return store;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Only what Excalidraw restores safely: arrays and plain objects, nothing else. */
export function parseStoredScene(value: unknown): StoredScene | null {
  if (!isRecord(value) || !Array.isArray(value.elements)) return null;
  const appState: Record<string, unknown> = {};
  if (isRecord(value.appState))
    for (const key of KEPT_APP_STATE)
      if (key in value.appState) appState[key] = value.appState[key];
  return {
    version: 1,
    elements: value.elements.filter(isRecord),
    appState,
    files: isRecord(value.files) ? value.files : {},
  };
}

type SceneInput = {
  elements: readonly {
    id: string;
    isDeleted?: boolean;
    fileId?: string | null;
  }[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
};

/** The scene to store: live elements, the kept app state, and only the files still used. */
export function sceneToStore(scene: SceneInput): StoredScene {
  const elements = scene.elements.filter((element) => !element.isDeleted);
  const used = new Set(
    elements
      .map((element) => element.fileId)
      .filter((id): id is string => !!id),
  );
  const files: Record<string, unknown> = {};
  for (const [id, file] of Object.entries(scene.files))
    if (used.has(id)) files[id] = file;
  const appState: Record<string, unknown> = {};
  for (const key of KEPT_APP_STATE)
    if (key in scene.appState) appState[key] = scene.appState[key];
  return { version: 1, elements: [...elements], appState, files };
}

export async function loadScene(id: string): Promise<StoredScene | null> {
  return parseStoredScene(await storeFor(id).get(KEY));
}

export async function saveScene(id: string, scene: StoredScene): Promise<void> {
  if (forgotten.has(id)) return;
  const store = storeFor(id);
  await store.set(KEY, scene);
  await store.save();
}

/** Forgets a drawing whose tab was closed. */
export async function deleteScene(id: string): Promise<void> {
  forgotten.add(id);
  const store = storeFor(id);
  await store.clear();
  await store.save();
  stores.delete(id);
  await deleteCopies(id).catch(() => {});
}
