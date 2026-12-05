import { deleteScene } from "@/modules/sketch/lib/store";
import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";

/**
 * A drawing can leave the main window for a window of its own (another
 * screen, for instance). Only one side edits it at a time: while it is out,
 * its tab shows a placeholder, so the store file has a single writer and no
 * stroke is lost. Each side saves before handing the drawing over.
 */

/** Emitted by the backend to the main window when a drawing's window is gone. */
export const SKETCH_CLOSED = "sketch:closed";
/** Sent by a drawing's window to the main window. */
export const SKETCH_REQUEST = "sketch:request";

export type SketchWindowRequest =
  | { kind: "open-graphx"; source: string }
  | { kind: "open-mermaid"; source: string; title: string };

type DetachedState = {
  ids: ReadonlySet<string>;
  add: (id: string) => void;
  remove: (id: string) => void;
};

export const useDetachedSketches = create<DetachedState>((set) => ({
  ids: new Set(),
  add: (id) => set((state) => ({ ids: new Set(state.ids).add(id) })),
  remove: (id) =>
    set((state) => {
      if (!state.ids.has(id)) return state;
      const ids = new Set(state.ids);
      ids.delete(id);
      return { ids };
    }),
}));

/**
 * Saves the drawing, then opens it in its own window. The tab turns into a
 * placeholder first so the main window stops writing before the window loads.
 */
export async function detachSketch(
  id: string,
  title: string,
  flush: () => Promise<void>,
): Promise<void> {
  await flush();
  const { add, remove } = useDetachedSketches.getState();
  add(id);
  try {
    await invoke("open_sketch_window", { sketchId: id, title });
  } catch (error) {
    remove(id);
    throw error;
  }
}

/** Closes the drawing's window; it saves before it goes, then the tab takes it back. */
export async function dockSketch(id: string): Promise<void> {
  try {
    await invoke("close_sketch_window", { sketchId: id });
  } catch {
    // The window is already gone: take the drawing back.
    sketchWindowClosed(id);
  }
}

/** Drawings whose tab closed while their window was open: deleted once it is gone. */
const closingOut = new Set<string>();

/**
 * Forgets the drawing of a closed tab, as closing a GraphX or Mermaid tab
 * forgets its source. A drawing out in its window is deleted once that
 * window has saved and gone, so its last save cannot bring it back.
 */
export function forgetSketch(id: string): void {
  if (useDetachedSketches.getState().ids.has(id)) {
    closingOut.add(id);
    void dockSketch(id);
    return;
  }
  void deleteScene(id).catch(() => {});
}

/** The main window learned that a drawing's window is gone. */
export function sketchWindowClosed(id: string): void {
  useDetachedSketches.getState().remove(id);
  if (closingOut.delete(id)) void deleteScene(id).catch(() => {});
}
