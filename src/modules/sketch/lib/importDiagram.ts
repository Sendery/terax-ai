import { graphxToMermaid, looksLikeGraphx } from "@/modules/sketch/lib/diagram";
import type { BinaryFileData } from "@excalidraw/excalidraw/types";

/** The bounds `placeRightOf` reads from an element. */
type Placed = { x: number; width: number };

/** Gap between what is drawn and what is added, in canvas units. */
export const IMPORT_GAP = 120;

/**
 * Shifts `added` so it starts to the right of `existing`. A drawing with
 * nothing in it, or nothing added, keeps the positions as they are.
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
  const dx =
    Number.isFinite(right) && Number.isFinite(left)
      ? right + IMPORT_GAP - left
      : 0;
  return added.map((element) => ({ ...element, x: element.x + dx }));
}

export type DiagramShapes = {
  elements: (Placed & { id: string })[];
  files: BinaryFileData[];
};

/**
 * Mermaid or GraphX text as Excalidraw elements, through Excalidraw's own
 * Mermaid import. Both packages load on first use.
 */
export async function diagramShapes(text: string): Promise<DiagramShapes> {
  const mermaid = looksLikeGraphx(text) ? graphxToMermaid(text) : text;
  const [{ parseMermaidToExcalidraw }, { convertToExcalidrawElements }] =
    await Promise.all([
      import("@excalidraw/mermaid-to-excalidraw"),
      import("@excalidraw/excalidraw"),
    ]);
  const parsed = await parseMermaidToExcalidraw(mermaid);
  const elements = convertToExcalidrawElements(
    parsed.elements as Parameters<typeof convertToExcalidrawElements>[0],
    { regenerateIds: true },
  );
  return {
    elements: elements as unknown as DiagramShapes["elements"],
    files: Object.values(parsed.files ?? {}) as BinaryFileData[],
  };
}
