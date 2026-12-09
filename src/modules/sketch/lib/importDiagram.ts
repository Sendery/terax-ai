import {
  type LayoutResult,
  sharedGraphConverter,
} from "@/modules/graphx/lib/converter";
import { looksLikeGraphx } from "@/modules/sketch/lib/diagram";
import { prepareNewElements } from "@/modules/sketch/lib/excalidrawShell";
import { graphxToScene } from "@/modules/sketch/lib/graphxScene";
import type { BinaryFileData } from "@excalidraw/excalidraw/types";

/** The bounds `placeRightOf` reads from an element. */
type Placed = { x: number; width: number; y?: number };

/** Gap between what is drawn and what is added, in canvas units. */
export const IMPORT_GAP = 120;

/**
 * Shifts `added` so it starts to the right of `existing`, top-aligned with
 * it. A drawing with nothing in it, or nothing added, keeps the positions as
 * they are.
 */
export function placeRightOf<T extends Placed>(
  existing: readonly Placed[],
  added: readonly T[],
): T[] {
  const right = existing.reduce(
    (max, element) => Math.max(max, element.x + element.width),
    -Infinity,
  );
  const left = added.reduce(
    (min, element) => Math.min(min, element.x),
    Infinity,
  );
  const top = existing.reduce(
    (min, element) => Math.min(min, element.y ?? Infinity),
    Infinity,
  );
  const addedTop = added.reduce(
    (min, element) => Math.min(min, element.y ?? Infinity),
    Infinity,
  );
  const dx =
    Number.isFinite(right) && Number.isFinite(left)
      ? right + IMPORT_GAP - left
      : 0;
  const dy =
    Number.isFinite(top) && Number.isFinite(addedTop) ? top - addedTop : 0;
  return added.map((element) => ({
    ...element,
    x: element.x + dx,
    ...(element.y === undefined ? {} : { y: element.y + dy }),
  }));
}

export type DiagramShapes = {
  elements: (Placed & { id: string })[];
  files: BinaryFileData[];
  warnings: string[];
  /** For GraphX: whether GraphX's own layout placed it, or the fallback. */
  layout?: "graphx" | "layered";
};

/** GraphX's layout of a document, or nothing when the frame is unavailable or slow. */
async function engineLayout(text: string): Promise<LayoutResult | null> {
  try {
    return await sharedGraphConverter().layout(text);
  } catch {
    return null;
  }
}

/**
 * Mermaid or GraphX text as Excalidraw elements. GraphX is drawn directly with
 * the GraphX library components, keeping its data, where GraphX's own layout
 * puts them (the layered layout when its frame cannot answer); Mermaid goes through
 * Excalidraw's own Mermaid import. Both load on first use.
 */
export async function diagramShapes(text: string): Promise<DiagramShapes> {
  if (looksLikeGraphx(text)) {
    const laid = await engineLayout(text);
    const scene = graphxToScene(text, laid?.ok ? { layout: laid.boxes } : {});
    return {
      elements: (await prepareNewElements(
        scene.elements,
      )) as DiagramShapes["elements"],
      files: [],
      warnings: scene.warnings,
      layout: scene.layout,
    };
  }
  const [{ parseMermaidToExcalidraw }, { convertToExcalidrawElements }] =
    await Promise.all([
      import("@excalidraw/mermaid-to-excalidraw"),
      import("@excalidraw/excalidraw"),
    ]);
  const parsed = await parseMermaidToExcalidraw(text);
  const elements = convertToExcalidrawElements(
    parsed.elements as Parameters<typeof convertToExcalidrawElements>[0],
    { regenerateIds: true },
  );
  return {
    elements: elements as unknown as DiagramShapes["elements"],
    files: Object.values(parsed.files ?? {}) as BinaryFileData[],
    warnings: [],
  };
}
