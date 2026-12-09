/**
 * The drawing library: the GraphX items, generated on each load so they
 * always match the catalog, and the user's own items, kept in one store file
 * for every drawing and window. The GraphX items are never saved: their ids
 * mark them, so a load replaces them instead of adding them twice.
 */
import { prepareNewElements } from "@/modules/sketch/lib/excalidrawShell";
import {
  graphxLibraryItems,
  isGraphxLibraryItem,
} from "@/modules/sketch/lib/graphxLibrary";
import { isRecordValue } from "@/modules/sketch/lib/sceneTypes";
import { LazyStore } from "@tauri-apps/plugin-store";

const KEY = "items";
export const USER_LIBRARY_MAX_ITEMS = 1000;
const USER_LIBRARY_MAX_CHARS = 8 * 1024 * 1024;

export type LibraryItemLike = {
  id: string;
  status?: string;
  elements: readonly unknown[];
  created?: number;
  name?: string;
};

let store: LazyStore | null = null;

function libraryStore(): LazyStore {
  store ??= new LazyStore("sketches/library.json", {
    defaults: {},
    autoSave: false,
  });
  return store;
}

/** Only well-formed items the user made; GraphX items in an old file are dropped. */
export function parseUserLibrary(value: unknown): LibraryItemLike[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (item): item is LibraryItemLike =>
        isRecordValue(item) &&
        typeof item.id === "string" &&
        Array.isArray(item.elements) &&
        !isGraphxLibraryItem(item as { id: string }),
    )
    .slice(0, USER_LIBRARY_MAX_ITEMS);
}

export async function loadUserLibrary(): Promise<LibraryItemLike[]> {
  try {
    return parseUserLibrary(await libraryStore().get(KEY));
  } catch {
    return [];
  }
}

/**
 * Applies what one window changed (added and removed since it last loaded or
 * saved) to the stored list, so two windows editing the library do not undo
 * each other's items.
 */
export function mergeLibraryChange(
  stored: readonly LibraryItemLike[],
  baseline: ReadonlySet<string>,
  next: readonly LibraryItemLike[],
): LibraryItemLike[] {
  const mine = next.filter((item) => !isGraphxLibraryItem(item));
  const nextIds = new Set(mine.map((item) => item.id));
  const removed = new Set([...baseline].filter((id) => !nextIds.has(id)));
  const kept = stored.filter(
    (item) => !removed.has(item.id) && !nextIds.has(item.id),
  );
  return [...mine, ...kept].slice(0, USER_LIBRARY_MAX_ITEMS);
}

export async function saveUserLibrary(
  baseline: ReadonlySet<string>,
  next: readonly LibraryItemLike[],
): Promise<Set<string>> {
  const merged = mergeLibraryChange(await loadUserLibrary(), baseline, next);
  if (JSON.stringify(merged).length > USER_LIBRARY_MAX_CHARS)
    throw new Error("The library is too large to save");
  const target = libraryStore();
  await target.set(KEY, merged);
  await target.save();
  return new Set(merged.map((item) => item.id));
}

let graphxItems: Promise<LibraryItemLike[]> | null = null;

/** The GraphX items, completed by Excalidraw once per window. */
export function graphxLibrary(): Promise<LibraryItemLike[]> {
  graphxItems ??= Promise.all(
    graphxLibraryItems().map(async (item) => ({
      id: item.id,
      status: "published",
      created: 0,
      name: item.name,
      elements: await prepareNewElements(item.elements),
    })),
  ).catch((error: unknown) => {
    graphxItems = null;
    throw error;
  });
  return graphxItems;
}
