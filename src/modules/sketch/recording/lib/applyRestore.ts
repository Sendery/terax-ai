import type { SceneElement } from "@/modules/sketch/lib/sceneTypes";
import {
  missingFiles,
  restoreElements,
  type StartScene,
  unchangedSince,
} from "@/modules/sketch/recording/lib/restore";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type {
  BinaryFileData,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";

type SceneUpdate = Parameters<ExcalidrawImperativeAPI["updateScene"]>[0];

/** Whether anything was drawn, changed or deleted since the recording started. */
export function drawingChanged(
  api: ExcalidrawImperativeAPI,
  start: StartScene<SceneElement>,
): boolean {
  return !unchangedSince(
    start,
    api.getSceneElementsIncludingDeleted() as unknown as SceneElement[],
  );
}

/**
 * Puts the drawing back as it was when the recording started, as one step
 * the user can undo, view and canvas settings included.
 */
export function restoreDrawing(
  api: ExcalidrawImperativeAPI,
  start: StartScene<SceneElement>,
): void {
  const current =
    api.getSceneElementsIncludingDeleted() as unknown as SceneElement[];
  const missing = missingFiles(
    start,
    api.getFiles() as unknown as Record<string, unknown>,
  );
  if (missing.length) api.addFiles(missing as BinaryFileData[]);
  api.updateScene({
    elements: restoreElements(
      start,
      current,
    ) as unknown as SceneUpdate["elements"],
    appState: {
      ...api.getAppState(),
      ...(start.appState as Partial<SceneUpdate["appState"]>),
      selectedElementIds: {},
    } as SceneUpdate["appState"],
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}
