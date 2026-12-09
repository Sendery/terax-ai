/**
 * The parts of the drawing work that need Excalidraw itself: measuring text,
 * filling in the fields a new element leaves out, and rendering a scene to
 * SVG, PNG or `.excalidraw` without a canvas on screen. The package loads on
 * first use, like the drawing tab.
 */
import "@/modules/sketch/lib/excalidrawAssets";
import { type EditResult, finishLayout } from "@/modules/sketch/lib/sceneEdit";
import { sceneBounds } from "@/modules/sketch/lib/sceneInspect";
import {
  graphxDataOf,
  type SceneElement,
} from "@/modules/sketch/lib/sceneTypes";

type ExcalidrawModule = typeof import("@excalidraw/excalidraw");

let loading: Promise<ExcalidrawModule> | null = null;

export function loadExcalidraw(): Promise<ExcalidrawModule> {
  loading ??= import("@excalidraw/excalidraw").catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

type Restore = ExcalidrawModule["restoreElements"];
type RestoreInput = Parameters<Restore>[0];

function restore(
  restoreElements: Restore,
  elements: readonly SceneElement[],
  refresh: boolean,
): SceneElement[] {
  return restoreElements(elements as unknown as RestoreInput, null, {
    refreshDimensions: refresh,
    repairBindings: true,
  }) as unknown as SceneElement[];
}

/**
 * A batch of new elements that stands on its own (an imported diagram, a
 * component): measured, completed and laid out.
 */
export async function prepareNewElements(
  elements: readonly SceneElement[],
): Promise<SceneElement[]> {
  if (!elements.length) return [];
  const { restoreElements } = await loadExcalidraw();
  const restored = restore(restoreElements, elements, true).map((element) => ({
    ...element,
    index: null,
  }));
  return finishLayout(restored, new Set(restored.map((element) => element.id)));
}

/**
 * The elements of an edit, with the text it touched measured against its
 * containers and every new element completed, then laid out. Only that
 * subset goes through Excalidraw: the rest of the drawing is left as it is.
 */
export async function prepareEdit(result: EditResult): Promise<SceneElement[]> {
  const { restoreElements } = await loadExcalidraw();
  const byId = new Map(result.elements.map((element) => [element.id, element]));
  const created = new Set(result.created);
  const subset = new Map<string, SceneElement>();
  for (const element of result.elements) {
    if (element.isDeleted) continue;
    const touched =
      result.changed.has(element.id) ||
      (element.containerId ? result.changed.has(element.containerId) : false);
    if (element.type === "text" && touched) {
      subset.set(element.id, element);
      const container = element.containerId
        ? byId.get(element.containerId)
        : undefined;
      if (container) subset.set(container.id, container);
    } else if (created.has(element.id)) subset.set(element.id, element);
  }
  const measured = new Map(
    restore(restoreElements, [...subset.values()], true).map((element) => [
      element.id,
      element,
    ]),
  );
  const merged = result.elements.map((element) => {
    const fresh = measured.get(element.id);
    if (!fresh) return element;
    if (element.type === "text")
      return {
        ...element,
        text: fresh.text,
        width: fresh.width,
        height: fresh.height,
        lineHeight: fresh.lineHeight,
        ...(created.has(element.id) ? { index: null } : {}),
      };
    if (!created.has(element.id)) return element;
    // The subset knows nothing of the rest of the drawing: keep the links.
    return {
      ...fresh,
      startBinding: element.startBinding ?? null,
      endBinding: element.endBinding ?? null,
      boundElements: element.boundElements ?? [],
      frameId: element.frameId ?? null,
      index: null,
    };
  });
  return finishLayout(merged, result.changed);
}

/**
 * A kept scene ready to replace what is on a canvas: completed by Excalidraw,
 * with versions above the elements it replaces so the change is one undo step.
 */
export async function prepareReplacement(
  elements: readonly SceneElement[],
  current: readonly SceneElement[],
): Promise<SceneElement[]> {
  const { restoreElements } = await loadExcalidraw();
  const restored = restoreElements(
    elements as unknown as RestoreInput,
    current as unknown as Parameters<Restore>[1],
    { repairBindings: true },
  ) as unknown as SceneElement[];
  const kept = new Set(restored.map((element) => element.id));
  // What the copy does not have goes, as a deletion Excalidraw can undo.
  const removed = current
    .filter((element) => !element.isDeleted && !kept.has(element.id))
    .map((element) => ({
      ...element,
      isDeleted: true,
      version: (element.version ?? 1) + 1,
    }));
  return [...restored, ...removed];
}

export type ExportFormat = "svg" | "png" | "excalidraw";

export type ExportOptions = {
  format: ExportFormat;
  /** PNG pixels per drawing unit; SVG size multiplier. */
  scale?: number;
  /** PNG: the longest side in pixels. */
  maxSize?: number;
  background?: boolean;
  dark?: boolean;
  padding?: number;
  elementIds?: readonly string[];
  frameId?: string;
};

export type ExportScene = {
  elements: readonly SceneElement[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
};

export type Exported = {
  bytes: Uint8Array;
  width: number;
  height: number;
  elements: number;
  scale: number;
};

export const EXPORT_MAX_SIDE = 8192;
export const EXPORT_MAX_PIXELS = 8192 * 4096;
export const EXPORT_DEFAULT_SCALE = 2;
export const EXPORT_DEFAULT_PADDING = 20;

/** The scale that keeps a PNG of `width` x `height` units inside the limits. */
export function cappedScale(
  width: number,
  height: number,
  wanted: number,
  maxSide = EXPORT_MAX_SIDE,
): number {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const side = Math.min(maxSide, EXPORT_MAX_SIDE);
  return Math.max(
    0.01,
    Math.min(
      wanted,
      side / w,
      side / h,
      Math.sqrt(EXPORT_MAX_PIXELS / (w * h)),
    ),
  );
}

/**
 * What a partial export covers: the chosen elements with their labels and,
 * for a GraphX component, its other strokes; or a frame and what it holds.
 */
export function selectForExport(
  elements: readonly SceneElement[],
  options: Pick<ExportOptions, "elementIds" | "frameId">,
): { elements: SceneElement[]; frame: SceneElement | null; missing: string[] } {
  const live = elements.filter((element) => !element.isDeleted);
  const byId = new Map(live.map((element) => [element.id, element]));
  if (options.frameId) {
    const frame = byId.get(options.frameId);
    if (!frame || (frame.type !== "frame" && frame.type !== "magicframe"))
      return { elements: [], frame: null, missing: [options.frameId] };
    const inside = new Set(
      live.filter((e) => e.frameId === frame.id).map((element) => element.id),
    );
    for (const element of live)
      if (element.containerId && inside.has(element.containerId))
        inside.add(element.id);
    return {
      elements: live.filter(
        (element) => element.id === frame.id || inside.has(element.id),
      ),
      frame,
      missing: [],
    };
  }
  if (!options.elementIds?.length)
    return { elements: live, frame: null, missing: [] };
  const chosen = new Set<string>();
  const missing: string[] = [];
  for (const id of options.elementIds) {
    const element = byId.get(id);
    if (!element) {
      missing.push(id);
      continue;
    }
    chosen.add(id);
    const group = element.groupIds?.[0];
    if (graphxDataOf(element)?.role === "node" && group)
      for (const other of live)
        if (other.groupIds?.[0] === group) chosen.add(other.id);
  }
  for (const element of live)
    if (element.containerId && chosen.has(element.containerId))
      chosen.add(element.id);
  return {
    elements: live.filter((element) => chosen.has(element.id)),
    frame: null,
    missing,
  };
}

type ExportElements = Parameters<
  ExcalidrawModule["exportToSvg"]
>[0]["elements"];
type ExportFiles = Parameters<ExcalidrawModule["exportToSvg"]>[0]["files"];
type ExportFrame = Parameters<
  ExcalidrawModule["exportToSvg"]
>[0]["exportingFrame"];

/**
 * Renders the whole scene (or the chosen part) from its data, so the result
 * never depends on where the view is scrolled or whether the drawing is on
 * screen. Fonts and images are embedded.
 */
export async function exportScene(
  scene: ExportScene,
  options: ExportOptions,
): Promise<Exported> {
  const excalidraw = await loadExcalidraw();
  const all = restore(excalidraw.restoreElements, scene.elements, false);
  const { elements, frame, missing } = selectForExport(all, options);
  if (missing.length)
    throw new Error(`No element ${missing.join(", ")} in the drawing`);
  if (!elements.length) throw new Error("The drawing has nothing to export");
  const padding = options.padding ?? EXPORT_DEFAULT_PADDING;
  const background = options.background ?? true;
  const appState = {
    exportBackground: background,
    viewBackgroundColor:
      typeof scene.appState.viewBackgroundColor === "string"
        ? scene.appState.viewBackgroundColor
        : "#ffffff",
    exportWithDarkMode: options.dark ?? false,
    exportEmbedScene: false,
    exportScale: 1,
  };
  const files = scene.files as unknown as ExportFiles;
  const input = elements as unknown as ExportElements;
  const exportingFrame = frame as unknown as ExportFrame;

  if (options.format === "excalidraw") {
    const json = excalidraw.serializeAsJSON(
      input,
      { viewBackgroundColor: appState.viewBackgroundColor },
      (files ?? {}) as Parameters<ExcalidrawModule["serializeAsJSON"]>[2],
      "local",
    );
    const bounds = sceneBounds(elements);
    return {
      bytes: new TextEncoder().encode(json),
      width: Math.round(bounds?.width ?? 0),
      height: Math.round(bounds?.height ?? 0),
      elements: elements.length,
      scale: 1,
    };
  }

  if (options.format === "svg") {
    const scale = Math.min(Math.max(options.scale ?? 1, 0.1), 10);
    const svg = await excalidraw.exportToSvg({
      elements: input,
      appState: { ...appState, exportScale: scale },
      files,
      exportPadding: padding,
      exportingFrame,
    });
    const text = new XMLSerializer().serializeToString(svg);
    return {
      bytes: new TextEncoder().encode(text),
      width: Math.round(Number.parseFloat(svg.getAttribute("width") ?? "0")),
      height: Math.round(Number.parseFloat(svg.getAttribute("height") ?? "0")),
      elements: elements.length,
      scale,
    };
  }

  const wanted = Math.min(
    Math.max(options.scale ?? EXPORT_DEFAULT_SCALE, 0.1),
    8,
  );
  let size = { width: 0, height: 0, scale: wanted };
  const blob = await excalidraw.exportToBlob({
    elements: input,
    appState,
    files,
    exportPadding: padding,
    exportingFrame,
    mimeType: "image/png",
    getDimensions: (width: number, height: number) => {
      const scale = cappedScale(width, height, wanted, options.maxSize);
      size = {
        width: Math.round(width * scale),
        height: Math.round(height * scale),
        scale,
      };
      return { ...size };
    },
  });
  return {
    bytes: new Uint8Array(await blob.arrayBuffer()),
    width: size.width,
    height: size.height,
    elements: elements.length,
    scale: Math.round(size.scale * 1000) / 1000,
  };
}
