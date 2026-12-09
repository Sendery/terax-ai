/**
 * Undoing what was drawn during a recording. The scene as it was when the
 * recording started is put back as one new scene update: every element it
 * had returns with a higher version (so Excalidraw, its history and the
 * store all see a change, and one undo brings the recording's work back),
 * and every element made since is deleted the same way.
 */
import { KEPT_APP_STATE } from "@/modules/sketch/lib/store";

type Versioned = {
  id: string;
  version?: number;
  versionNonce?: number;
  isDeleted?: boolean;
  updated?: number;
};

export type StartScene<E extends Versioned = Versioned> = {
  elements: readonly E[];
  files: Record<string, unknown>;
  appState: Record<string, unknown>;
};

/** What a recording keeps of the scene it starts on: deep copies, deleted elements included. */
export function captureStart<E extends Versioned>(
  elements: readonly E[],
  files: Record<string, unknown>,
  appState: Record<string, unknown>,
): StartScene<E> {
  const kept: Record<string, unknown> = {};
  for (const key of KEPT_APP_STATE)
    if (key in appState) kept[key] = appState[key];
  return {
    elements: structuredClone(elements) as E[],
    // File entries are never edited in place; a shallow copy keeps them.
    files: { ...files },
    appState: structuredClone(kept),
  };
}

/** True when the scene now is element for element the one the recording started on. */
export function unchangedSince<E extends Versioned>(
  start: StartScene<E>,
  current: readonly E[],
): boolean {
  const before = new Map(
    start.elements.map((element) => [element.id, element]),
  );
  const live = (list: readonly Versioned[]) =>
    list.filter((element) => !element.isDeleted);
  if (live(start.elements).length !== live(current).length) return false;
  for (const element of current) {
    const was = before.get(element.id);
    if (!was) {
      if (!element.isDeleted) return false;
      continue;
    }
    if ((was.version ?? 0) !== (element.version ?? 0)) return false;
  }
  return true;
}

/**
 * The elements to hand `updateScene` so the drawing reads as it did at the
 * start: the start's elements in their order, then the ones added since,
 * deleted.
 */
export function restoreElements<E extends Versioned>(
  start: StartScene<E>,
  current: readonly E[],
  nonce: () => number = () => Math.floor(Math.random() * 2 ** 31),
  now: number = Date.now(),
): E[] {
  const currentById = new Map(current.map((element) => [element.id, element]));
  const startIds = new Set(start.elements.map((element) => element.id));
  const out: E[] = start.elements.map((element) => {
    const latest = currentById.get(element.id);
    const version = Math.max(element.version ?? 0, latest?.version ?? 0) + 1;
    return { ...element, version, versionNonce: nonce(), updated: now };
  });
  for (const element of current) {
    if (startIds.has(element.id)) continue;
    out.push(
      element.isDeleted
        ? element
        : {
            ...element,
            isDeleted: true,
            version: (element.version ?? 0) + 1,
            versionNonce: nonce(),
            updated: now,
          },
    );
  }
  return out;
}

/** Images the start used that the scene no longer holds. */
export function missingFiles(
  start: StartScene,
  currentFiles: Record<string, unknown>,
): unknown[] {
  return Object.entries(start.files)
    .filter(([id]) => !(id in currentFiles))
    .map(([, file]) => file);
}
