/**
 * The edit pipeline every place a drawing lives shares: read the images an
 * edit adds, apply the operations, measure and lay out with Excalidraw. The
 * canvas commits the result with `updateScene`; a drawing that is not on
 * screen commits it to its store file.
 */

import { native } from "@/modules/ai/lib/native";
import { checkReadableCanonical } from "@/modules/ai/lib/security";
import { randomId } from "@/modules/sketch/lib/elements";
import { prepareEdit } from "@/modules/sketch/lib/excalidrawShell";
import {
  type CopyInfo,
  copyInfo,
  describeDeleted,
  keepCopy,
  needsCopy,
} from "@/modules/sketch/lib/sceneCopies";
import {
  applyEdit,
  type EditOp,
  type EditResult,
  parseEditOps,
} from "@/modules/sketch/lib/sceneEdit";
import type { SceneElement } from "@/modules/sketch/lib/sceneTypes";
import { loadScene, saveScene, sceneToStore } from "@/modules/sketch/lib/store";
import { currentWorkspaceEnv } from "@/modules/workspace";
import { invoke } from "@tauri-apps/api/core";

export const IMAGE_MAX_BYTES = 4 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

export type EditOutcome = {
  created: string[];
  refs: Record<string, string>;
  updated: string[];
  deleted: string[];
  summary: string;
  /** The copy kept before an edit Excalidraw cannot undo (`sketch.restore`). */
  keptCopy?: CopyInfo;
};

export type EditImage = {
  fileId: string;
  width: number;
  height: number;
  file: { id: string; mimeType: string; dataURL: string; created: number };
};

/** The magic bytes decide the type, never the file name. */
export function imageMime(bytes: Uint8Array): string | null {
  const starts = (...sig: number[]) =>
    sig.every((value, i) => bytes[i] === value);
  if (starts(0x89, 0x50, 0x4e, 0x47)) return IMAGE_TYPES.png;
  if (starts(0xff, 0xd8, 0xff)) return IMAGE_TYPES.jpg;
  if (starts(0x47, 0x49, 0x46, 0x38)) return IMAGE_TYPES.gif;
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45)
    return IMAGE_TYPES.webp;
  return null;
}

async function readImage(path: string): Promise<EditImage> {
  const safety = await checkReadableCanonical(path, native.canonicalize);
  if (!safety.ok) throw new Error(safety.reason);
  const buffer = await invoke<ArrayBuffer>("fs_read_chat_attachment", {
    path: safety.canonical,
    workspace: currentWorkspaceEnv(),
  });
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength > IMAGE_MAX_BYTES)
    throw new Error(
      `Images in a drawing are limited to ${IMAGE_MAX_BYTES / 1024 / 1024} MB`,
    );
  const mimeType = imageMime(bytes);
  if (!mimeType)
    throw new Error("The file is not a PNG, JPEG, GIF or WebP image");
  const blob = new Blob([bytes], { type: mimeType });
  const bitmap = await createImageBitmap(blob);
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  const dataURL = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("The image could not be read"));
    reader.readAsDataURL(blob);
  });
  const fileId = randomId();
  return {
    fileId,
    ...size,
    file: { id: fileId, mimeType, dataURL, created: Date.now() },
  };
}

/** Reads every image the edit adds, once, before the edit is computed. */
export async function readEditImages(
  ops: readonly EditOp[],
): Promise<Map<number, EditImage>> {
  const images = new Map<number, EditImage>();
  for (const [index, op] of ops.entries())
    if (op.op === "add" && op.type === "image" && op.path) {
      try {
        images.set(index, await readImage(op.path));
      } catch (error) {
        throw new Error(
          `ops[${index}] (add): ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  return images;
}

export type ComputedEdit = {
  elements: SceneElement[];
  result: EditResult;
};

export async function computeEdit(
  elements: readonly SceneElement[],
  ops: readonly EditOp[],
  images: ReadonlyMap<number, EditImage>,
): Promise<ComputedEdit> {
  const result = applyEdit(
    {
      elements,
      images: new Map([...images].map(([index, image]) => [index, image])),
      newId: randomId,
    },
    ops,
  );
  return { elements: await prepareEdit(result), result };
}

export function outcomeOf(result: EditResult): EditOutcome {
  return {
    created: result.created,
    refs: result.refs,
    updated: result.updated,
    deleted: result.deleted,
    summary: result.summary,
  };
}

/** Edits a drawing that is not on screen, through its store file. */
export async function editStoredScene(
  sketchId: string,
  text: string,
): Promise<EditOutcome> {
  const ops = parseEditOps(text);
  const images = await readEditImages(ops);
  const scene = (await loadScene(sketchId)) ?? {
    version: 1 as const,
    elements: [],
    appState: {},
    files: {},
  };
  const { elements, result } = await computeEdit(
    scene.elements as SceneElement[],
    ops,
    images,
  );
  const previous = scene.elements as SceneElement[];
  let keptCopy: CopyInfo | undefined;
  // Excalidraw cannot undo a change to a drawing that is not open: keep the scene first.
  if (needsCopy(result, previous.filter((e) => !e.isDeleted).length)) {
    const deleted = describeDeleted(previous, result.deleted);
    keptCopy = copyInfo(
      await keepCopy(sketchId, scene, {
        reason: deleted.count
          ? "Before an agent deleted elements"
          : "Before an agent changed most of the drawing",
        deleted: deleted.count,
        summary: deleted.summary,
      }),
    );
  }
  const files: Record<string, unknown> = { ...scene.files };
  for (const image of images.values()) files[image.fileId] = image.file;
  await saveScene(
    sketchId,
    sceneToStore({
      elements,
      appState: { ...scene.appState, ...result.appState },
      files,
    }),
  );
  return { ...outcomeOf(result), ...(keptCopy ? { keptCopy } : {}) };
}
