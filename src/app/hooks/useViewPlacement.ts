import { planGraphBeside } from "@/modules/graphx/lib/placementFocus";
import type { GraphPlacement } from "@/modules/graphx/lib/document";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { useSpaces } from "@/modules/spaces";
import { type GraphTab, labelFor, type Tab } from "@/modules/tabs";
import {
  type BesideAnchor,
  type BesidePlan,
  besideAnchor,
  describePlacement,
  type OpenedView,
  type OpenLayout,
  type OpenPlacement,
  resolveOpenLayout,
  type ViewPlacer,
} from "@/modules/tabs/lib/openBeside";
import { type RefObject, useCallback, useMemo } from "react";
import { toast } from "sonner";

export type PlacementArgs = { open?: OpenLayout; callerPtyId?: number };

export type GraphPlacer = {
  layout: OpenLayout;
  show: (graph: GraphTab) => OpenPlacement;
};

type Params = {
  tabsRef: RefObject<Tab[]>;
  activeIdRef: RefObject<number>;
  setActiveId: (id: number) => void;
  tabOfPty: (ptyId: number) => number | null;
  placeTabBeside: (anchorId: number, viewId: number, dryRun?: boolean) => BesidePlan;
  setGraphPlacement: (graphId: string, placement: GraphPlacement) => GraphTab;
  moveTabToSpace: (tabId: number, spaceId: string) => boolean;
};

const ASK_DURATION_MS = 12_000;
const NO_ANCHOR = "There was no tab to open it beside, so it opened as a tab.";

/**
 * Where the views agents open go: beside the agent's own terminal or the tab
 * on screen, in a tab, or in a tab with an offer to move it beside. The
 * decisions are the pure `placeBeside` and `planGraphBeside`; this only
 * resolves the anchor, commits and moves focus.
 */
export function useViewPlacement({
  tabsRef,
  activeIdRef,
  setActiveId,
  tabOfPty,
  placeTabBeside,
  setGraphPlacement,
  moveTabToSpace,
}: Params) {
  const labelOf = useCallback((tabId: number) => {
    const tab = tabsRef.current.find((t) => t.id === tabId);
    return tab ? labelFor(tab) : `tab ${tabId}`;
  }, [tabsRef]);

  const focus = useCallback((tabId: number, spaceId?: string) => {
    const space = spaceId ?? tabsRef.current.find((t) => t.id === tabId)?.spaceId;
    if (space) useSpaces.getState().setActive(space);
    activeIdRef.current = tabId;
    setActiveId(tabId);
  }, [tabsRef, activeIdRef, setActiveId]);

  const anchorFor = useCallback((callerPtyId: number | undefined): BesideAnchor | null => {
    const callerTab = callerPtyId === undefined ? null : tabOfPty(callerPtyId);
    return besideAnchor(tabsRef.current, activeIdRef.current, callerTab);
  }, [tabsRef, activeIdRef, tabOfPty]);

  const resolve = useCallback((view: OpenedView, args: PlacementArgs) => {
    const layout = resolveOpenLayout(args.open, view, usePreferencesStore.getState().openViewLayout);
    return { layout, anchor: layout === "tab" ? null : anchorFor(args.callerPtyId) };
  }, [anchorFor]);

  const viewPlacer = useCallback((view: OpenedView, args: PlacementArgs): ViewPlacer => {
    const { layout, anchor } = resolve(view, args);
    const show = (tabId: number, label: string): OpenPlacement => {
      if (layout === "tab") return { mode: "tab" };
      const asTab = (note: string): OpenPlacement => {
        focus(tabId);
        return { mode: "tab", note };
      };
      if (!anchor) return asTab(NO_ANCHOR);
      if (layout === "ask") {
        const trial = placeTabBeside(anchor.tabId, tabId, true);
        if (trial.layout === "tab") return asTab(trial.note);
        if (!trial.reused) {
          focus(tabId);
          const anchorLabel = labelOf(anchor.tabId);
          toast(`${label} opened in a tab`, {
            description: `Show it beside ${anchorLabel}?`,
            duration: ASK_DURATION_MS,
            action: {
              label: "Show beside",
              onClick: () => {
                const plan = placeTabBeside(anchor.tabId, tabId);
                if (plan.layout === "beside") focus(plan.anchorTabId);
                else toast(plan.note);
              },
            },
          });
          return {
            mode: "tab",
            asked: true,
            note: `Opened in a tab; the user was offered to show it beside ${anchorLabel}.`,
          };
        }
      }
      const plan = placeTabBeside(anchor.tabId, tabId);
      if (plan.layout === "tab") return asTab(plan.note);
      focus(plan.anchorTabId);
      return describePlacement(plan, anchor, labelOf);
    };
    return { layout, show };
  }, [resolve, placeTabBeside, labelOf, focus]);

  const graphPlacer = useCallback((args: PlacementArgs): GraphPlacer => {
    const { layout, anchor } = resolve("diagram", args);
    const dock = (graph: GraphTab, anchorTabId: number) => {
      const plan = planGraphBeside(tabsRef.current, anchorTabId, graph);
      if (!plan.dock) return plan;
      if (plan.moveToSpace) moveTabToSpace(graph.id, plan.moveToSpace);
      if (!plan.reused) setGraphPlacement(graph.graphId, plan.placement);
      focus(plan.anchorTabId);
      return plan;
    };
    const show = (graph: GraphTab): OpenPlacement => {
      if (layout === "tab") {
        focus(graph.id, graph.spaceId);
        return { mode: "tab" };
      }
      if (!anchor) {
        focus(graph.id, graph.spaceId);
        return { mode: "tab", note: NO_ANCHOR };
      }
      const trial = planGraphBeside(tabsRef.current, anchor.tabId, graph);
      if (!trial.dock) {
        focus(graph.id, graph.spaceId);
        return { mode: "tab", note: trial.note };
      }
      if (layout === "ask" && !trial.reused) {
        focus(graph.id, graph.spaceId);
        const anchorLabel = labelOf(anchor.tabId);
        toast(`${labelFor(graph)} opened in a tab`, {
          description: `Dock it beside ${anchorLabel}?`,
          duration: ASK_DURATION_MS,
          action: {
            label: "Dock beside",
            onClick: () => {
              const current = tabsRef.current.find(
                (t): t is GraphTab => t.kind === "graphx" && t.graphId === graph.graphId,
              );
              const plan = current && dock(current, anchor.tabId);
              if (plan && !plan.dock) toast(plan.note);
            },
          },
        });
        return {
          mode: "tab",
          asked: true,
          note: `Opened in a tab; the user was offered to dock it beside ${anchorLabel}.`,
        };
      }
      dock(graph, anchor.tabId);
      const notes = [
        trial.reused ? `Already docked beside ${labelOf(trial.anchorTabId)}; focused it.` : "",
        trial.replacedGraphId ? `The graph docked there before (${trial.replacedGraphId}) went back to its tab.` : "",
        trial.moveToSpace ? "Moved into the space of the terminal it docks beside." : "",
      ].filter(Boolean);
      return {
        mode: "beside",
        anchorTabId: trial.anchorTabId,
        anchor: anchor.from,
        ...(trial.reused && { reused: true }),
        ...(notes.length > 0 && { note: notes.join(" ") }),
      };
    };
    return { layout, show };
  }, [resolve, tabsRef, moveTabToSpace, setGraphPlacement, focus, labelOf]);

  /**
   * Shows a view the user opened from a terminal beside that terminal's tab,
   * or in a tab. Unlike an agent's view it takes focus, since the user asked
   * for it; when it cannot go beside, a toast says why.
   */
  const placeUserView = useCallback((
    anchorTabId: number | null,
    viewId: number,
    label: string,
    placement: "beside" | "tab",
  ): OpenPlacement => {
    const asTab = (note?: string): OpenPlacement => {
      focus(viewId);
      if (!note) return { mode: "tab" };
      toast(`${label} opened in a tab`, { description: note });
      return { mode: "tab", note };
    };
    if (placement === "tab") return asTab();
    if (anchorTabId === null) return asTab(NO_ANCHOR);
    const anchorSpace = tabsRef.current.find((t) => t.id === anchorTabId)?.spaceId;
    const plan = placeTabBeside(anchorTabId, viewId);
    if (plan.layout === "tab") return asTab(plan.note);
    focus(viewId, anchorSpace);
    return describePlacement(plan, { tabId: anchorTabId, from: "caller" }, labelOf);
  }, [tabsRef, placeTabBeside, labelOf, focus]);

  return useMemo(
    () => ({ viewPlacer, graphPlacer, placeUserView }),
    [viewPlacer, graphPlacer, placeUserView],
  );
}
