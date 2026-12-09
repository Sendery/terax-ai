import type { GraphTab, Tab, TerminalTab } from "@/modules/tabs";
import { kindName } from "@/modules/tabs/lib/openBeside";
import type { GraphPlacement } from "./document";

export function graphPlacementTarget(
  tabs: readonly Tab[],
  graph: Pick<GraphTab, "id" | "spaceId">,
  placement: GraphPlacement,
  activeId: number,
  remembered: ReadonlyMap<string, number>,
): number {
  if (placement === "tab") return graph.id;
  const terminals = tabs.filter(
    (tab) =>
      tab.kind === "terminal" && tab.spaceId === graph.spaceId && !tab.private,
  );
  return (
    terminals.find((tab) => tab.id === activeId)?.id ??
    terminals.find((tab) => tab.id === remembered.get(graph.spaceId))?.id ??
    terminals[0]?.id ??
    graph.id
  );
}

export function rememberGraphTerminalFocus(
  tabs: readonly Tab[],
  activeId: number,
  previous: ReadonlyMap<string, number>,
): Map<string, number> {
  const remembered = new Map<string, number>();
  let active: TerminalTab | undefined;
  for (const tab of tabs) {
    if (tab.kind !== "terminal" || tab.private) continue;
    if (previous.get(tab.spaceId) === tab.id)
      remembered.set(tab.spaceId, tab.id);
    if (tab.id === activeId) active = tab;
  }
  if (active) remembered.set(active.spaceId, active.id);
  return remembered;
}

export type GraphBesidePlan =
  | {
      dock: true;
      anchorTabId: number;
      placement: Exclude<GraphPlacement, "tab">;
      /** Already showing beside the anchor's terminals; nothing moves. */
      reused: boolean;
      /** The graph docked in that space before; it goes back to its tab. */
      replacedGraphId?: string;
      /** The anchor's space, when the graph lives in another one. */
      moveToSpace?: string;
    }
  | { dock: false; note: string };

/**
 * GraphX shows beside a terminal by docking: the panel appears next to every
 * terminal of its space, one graph per space. So "beside" docks the graph in
 * the anchor's space when the anchor is a terminal, and opens a tab otherwise.
 */
export function planGraphBeside(
  tabs: readonly Tab[],
  anchorId: number,
  graph: GraphTab,
): GraphBesidePlan {
  const anchor = tabs.find((tab) => tab.id === anchorId);
  if (!anchor)
    return { dock: false, note: "There was no tab to open it beside, so it opened as a tab." };
  if (anchor.kind !== "terminal" || anchor.private)
    return {
      dock: false,
      note: `GraphX docks beside terminal tabs and the tab on screen is a ${kindName(anchor)} tab, so it opened as a tab.`,
    };
  const sameSpace = graph.spaceId === anchor.spaceId;
  const placement = graph.placement === "tab" ? "right" : graph.placement;
  const other = tabs.find(
    (tab): tab is GraphTab =>
      tab.kind === "graphx" &&
      tab.id !== graph.id &&
      tab.spaceId === anchor.spaceId &&
      tab.placement !== "tab",
  );
  return {
    dock: true,
    anchorTabId: anchor.id,
    placement,
    reused: sameSpace && graph.placement !== "tab",
    ...(other && { replacedGraphId: other.graphId }),
    ...(!sameSpace && { moveToSpace: anchor.spaceId }),
  };
}
