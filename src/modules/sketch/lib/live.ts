import type { SketchElement } from "@/modules/sketch/lib/diagram";

/**
 * The drawing on screen, reachable by its id. Only the drawing in front is
 * mounted, so at most one is registered per window; the others are read and
 * written through their store files.
 */
export type LiveSketch = {
  elements: () => readonly SketchElement[];
  /** Draws Mermaid or GraphX as editable shapes beside what is there. */
  addDiagram: (text: string) => Promise<void>;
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
