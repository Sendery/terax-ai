/**
 * Where an agent command finds a drawing: on screen in this window (its live
 * canvas), out in a window of its own (asked through `sketchRpc`), or only in
 * its store file. Reads, edits and imports go to whichever owns it now, so a
 * change is never saved over by the canvas that holds the drawing. An edit
 * to a drawing that is not open, which Excalidraw cannot undo, keeps a copy
 * first and tells the user, with Restore.
 */

import type { SketchElement } from "@/modules/sketch/lib/diagram";
import {
  diagramShapes,
  placeRightOf,
} from "@/modules/sketch/lib/importDiagram";
import { liveSketch, type SceneData } from "@/modules/sketch/lib/live";
import {
  type CopyInfo,
  copyInfo,
  findCopy,
  keepCopy,
  sceneOfCopy,
} from "@/modules/sketch/lib/sceneCopies";
import {
  type EditOutcome,
  editStoredScene,
} from "@/modules/sketch/lib/sketchEditing";
import { callSketchWindow } from "@/modules/sketch/lib/sketchRpc";
import { useDetachedSketches } from "@/modules/sketch/lib/sketchWindow";
import {
  loadScene,
  type StoredScene,
  saveScene,
} from "@/modules/sketch/lib/store";
import { toast } from "sonner";

export type SketchPlace = "screen" | "window" | "store";

const EMPTY: StoredScene = {
  version: 1,
  elements: [],
  appState: {},
  files: {},
};

export function sketchPlace(sketchId: string): SketchPlace {
  if (liveSketch(sketchId)) return "screen";
  if (useDetachedSketches.getState().ids.has(sketchId)) return "window";
  return "store";
}

/** The drawing as it is now; a drawing out in its window saves first. */
export async function readSketchScene(
  sketchId: string,
): Promise<{ scene: SceneData; place: SketchPlace }> {
  const place = sketchPlace(sketchId);
  const live = liveSketch(sketchId);
  if (live) return { scene: live.scene(), place };
  if (place === "window") await callSketchWindow({ sketchId, kind: "flush" });
  const stored = (await loadScene(sketchId)) ?? EMPTY;
  return {
    scene: {
      elements: (stored.elements as SketchElement[]).filter(
        (e) => !e.isDeleted,
      ),
      appState: stored.appState,
      files: stored.files,
    },
    place,
  };
}

export async function editSketch(
  sketchId: string,
  ops: string,
  title?: string,
): Promise<EditOutcome & { place: SketchPlace }> {
  const place = sketchPlace(sketchId);
  const live = liveSketch(sketchId);
  if (live) return { ...(await live.edit(ops)), place };
  if (place === "window")
    return {
      ...((await callSketchWindow({
        sketchId,
        kind: "edit",
        ops,
      })) as EditOutcome),
      place,
    };
  const outcome = await editStoredScene(sketchId, ops);
  if (outcome.keptCopy) announceKeptCopy(sketchId, title, outcome.keptCopy);
  return { ...outcome, place };
}

/** How long the notice with Restore stays up. */
const NOTICE_MS = 30_000;

/**
 * Tells the user an agent changed a drawing that is not open, what it
 * deleted, and offers the copy kept before it.
 */
function announceKeptCopy(
  sketchId: string,
  title: string | undefined,
  copy: CopyInfo,
) {
  const name = title ? `"${title}"` : "a drawing";
  const what = copy.deleted
    ? `An agent deleted ${copy.deleted} ${copy.deleted === 1 ? "element" : "elements"} from ${name}`
    : `An agent changed most of ${name}`;
  toast.message(what, {
    description: copy.summary.length
      ? `${copy.summary.join(", ")}. A copy from before is kept for 3 days.`
      : "A copy from before is kept for 3 days.",
    duration: NOTICE_MS,
    action: {
      label: "Restore",
      onClick: () => {
        restoreSketch(sketchId, copy.id).then(
          () =>
            toast.success(
              `${title ? `"${title}"` : "The drawing"} is back as it was.`,
            ),
          (error: unknown) =>
            toast.error(
              error instanceof Error
                ? error.message
                : "The copy could not be restored.",
            ),
        );
      },
    },
  });
}

/**
 * Puts a kept copy back. On screen and in its own window it is one undo step;
 * a drawing that is not open keeps what it replaces as a copy of its own.
 */
export async function restoreSketch(
  sketchId: string,
  copyId?: string,
): Promise<{ restored: CopyInfo; place: SketchPlace; keptCopy?: CopyInfo }> {
  const copy = await findCopy(sketchId, copyId);
  if (!copy)
    throw new Error(
      copyId
        ? "That copy is no longer kept; read sketch.copies"
        : "No copy of this drawing is kept",
    );
  const place = sketchPlace(sketchId);
  const live = liveSketch(sketchId);
  if (live) {
    await live.replace(sceneOfCopy(copy));
    return { restored: copyInfo(copy), place };
  }
  if (place === "window") {
    await callSketchWindow({ sketchId, kind: "restore", copyId: copy.id });
    return { restored: copyInfo(copy), place };
  }
  const current = (await loadScene(sketchId)) ?? EMPTY;
  const kept = await keepCopy(sketchId, current, {
    reason: "Before restoring a kept copy",
    deleted: 0,
    summary: [],
  });
  await saveScene(sketchId, copy.scene);
  return { restored: copyInfo(copy), place, keptCopy: copyInfo(kept) };
}

/** Adds shapes to a drawing that is not on screen, through its store file. */
async function importIntoStore(
  sketchId: string,
  text: string,
): Promise<number> {
  const scene = (await loadScene(sketchId)) ?? EMPTY;
  const shapes = await diagramShapes(text);
  const placed = placeRightOf(
    scene.elements as SketchElement[],
    shapes.elements,
  );
  const files = { ...scene.files };
  for (const file of shapes.files) files[file.id] = file;
  await saveScene(sketchId, {
    ...scene,
    elements: [...scene.elements, ...placed],
    files,
  });
  return placed.length;
}

export async function importIntoSketch(
  sketchId: string,
  text: string,
): Promise<{ shapes: number; place: SketchPlace }> {
  const place = sketchPlace(sketchId);
  const live = liveSketch(sketchId);
  if (live) return { shapes: await live.addDiagram(text), place };
  if (place === "window")
    return {
      shapes: (await callSketchWindow({
        sketchId,
        kind: "import",
        text,
      })) as number,
      place,
    };
  return { shapes: await importIntoStore(sketchId, text), place };
}
