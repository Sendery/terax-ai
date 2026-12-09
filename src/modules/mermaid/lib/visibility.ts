import type { MermaidTab } from "@/modules/tabs";

/** The Mermaid tab in front, plus the one shown beside it in a linked pair. */
export function selectMountedMermaidTabs(
  tabs: MermaidTab[],
  activeId: number | null,
  besideId?: number,
): MermaidTab[] {
  return tabs.filter(
    (tab) => !tab.cold && (tab.id === activeId || tab.id === besideId),
  );
}
