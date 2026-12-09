/**
 * Where an agent command finds a drawing: on screen in this window (its live
 * canvas), out in a window of its own (asked through `sketchRpc`), or only in
 * its store file. Reads, edits and imports go to whichever owns it now, so a
 * change is never saved over by the canvas that holds the drawing.
 */

import type { SketchElement } from "@/modules/sketch/lib/diagram";
import {
  diagramShapes,
  placeRightOf,
} from "@/modules/sketch/lib/importDiagram";
import { liveSketch, type SceneData } from "@/modules/sketch/lib/live";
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
  return { ...(await editStoredScene(sketchId, ops)), place };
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
