import type { SketchElement } from "@/modules/sketch/lib/diagram";
import type { EditOutcome } from "@/modules/sketch/lib/sketchEditing";

/** A drawing's scene as plain data: live elements, the kept app state, its images. */
export type SceneData = {
  elements: readonly SketchElement[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
};

/**
 * The drawing on screen, reachable by its id. Only the drawing in front is
 * mounted, so at most one is registered per window; the others are read and
 * written through their store files, or through the window they are out in.
 */
export type LiveSketch = {
  elements: () => readonly SketchElement[];
  scene: () => SceneData;
  /** Draws Mermaid or GraphX as editable shapes beside what is there. */
  addDiagram: (text: string) => Promise<number>;
  /** Applies `sketch.edit` operations as one undo step. */
  edit: (ops: string) => Promise<EditOutcome>;
  /** Puts a kept copy of the scene in place of what is there, as one undo step. */
  replace: (scene: SceneData) => Promise<void>;
  /** Saves pending changes. */
  flush: () => Promise<void>;
};

const live = new Map<string, LiveSketch>();

export function registerLiveSketch(id: string, sketch: LiveSketch): () => void {
  live.set(id, sketch);
  return () => {
    if (live.get(id) === sketch) live.delete(id);
  };
}

export function liveSketch(id: string): LiveSketch | undefined {
  return live.get(id);
}
