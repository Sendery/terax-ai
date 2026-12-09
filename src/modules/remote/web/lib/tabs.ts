import type {
  RemotePaneLayout,
  RemoteTab,
  RemoteTabPane,
  RemoteTabsResult,
  RemoteViewTab,
} from "@/modules/remote/lib/protocol";

/** One pane of a tab's split layout, as fractions of the tab's area. */
export type PreviewCell = {
  leafId: number;
  x: number;
  y: number;
  w: number;
  h: number;
};

/**
 * The tab's split tree flattened into rectangles. A `row` split lays its
 * children side by side, a `col` split stacks them; children share equally,
 * which is close enough for a thumbnail.
 */
export function previewCells(layout: RemotePaneLayout): PreviewCell[] {
  const out: PreviewCell[] = [];
  const walk = (
    node: RemotePaneLayout,
    x: number,
    y: number,
    w: number,
    h: number,
  ) => {
    if (node.kind === "leaf") {
      out.push({ leafId: node.leafId, x, y, w, h });
      return;
    }
    const n = node.children.length;
    if (n === 0) return;
    node.children.forEach((child, i) => {
      if (node.dir === "row") walk(child, x + (w * i) / n, y, w / n, h);
      else walk(child, x, y + (h * i) / n, w, h / n);
    });
  };
  walk(layout, 0, 0, 1, 1);
  return out;
}

const EPS = 1e-6;

/**
 * Where a pane sits in its tab, in a few words: "whole", "left",
 * "right top", "bottom"... What tells two panes of one tab apart.
 */
export function cellPosition(cell: PreviewCell): string {
  const horizontal =
    cell.w >= 1 - EPS
      ? ""
      : cell.x + cell.w / 2 < 0.5 - EPS
        ? "left"
        : cell.x + cell.w / 2 > 0.5 + EPS
          ? "right"
          : "middle";
  const vertical =
    cell.h >= 1 - EPS
      ? ""
      : cell.y + cell.h / 2 < 0.5 - EPS
        ? "top"
        : cell.y + cell.h / 2 > 0.5 + EPS
          ? "bottom"
          : "middle";
  const words = [horizontal, vertical].filter(Boolean);
  return words.length === 0 ? "whole" : words.join(" ");
}

/** Pane id to its position label, for every pane of the tab. */
export function panePositions(tab: RemoteTab): Map<number, string> {
  const cells = previewCells(tab.layout);
  const positions = new Map<number, string>();
  for (const cell of cells) positions.set(cell.leafId, cellPosition(cell));
  if (cells.length <= 1)
    for (const pane of tab.panes) positions.set(pane.leafId, "whole");
  return positions;
}

export type TabTone = "waiting" | "working" | "shell" | "idle";

/** The tab's state badge: a waiting agent wins, then a working one. */
export function tabTone(tab: Pick<RemoteTab, "panes">): TabTone {
  if (tab.panes.some((p) => p.agent?.status === "waiting")) return "waiting";
  if (tab.panes.some((p) => p.agent?.status === "working")) return "working";
  if (tab.panes.some((p) => p.started)) return "shell";
  return "idle";
}

export const TONE_LABEL: Record<TabTone, string> = {
  waiting: "Waiting",
  working: "Working",
  shell: "Shell",
  idle: "Idle",
};

export function paneTone(pane: RemoteTabPane): TabTone {
  if (pane.agent) return pane.agent.status;
  return pane.started ? "shell" : "idle";
}

/** The agent's name, or the pane's own title for a plain shell. */
export function paneName(pane: RemoteTabPane): string {
  return pane.agent?.agent || pane.title || "Shell";
}

export type PaneRef = { tab: RemoteTab; pane: RemoteTabPane };

export function findPane(
  tabs: RemoteTabsResult | null,
  leafId: number,
): PaneRef | null {
  for (const tab of tabs?.tabs ?? []) {
    const pane = tab.panes.find((p) => p.leafId === leafId);
    if (pane) return { tab, pane };
  }
  return null;
}

/** The label of a terminal in the dock: its tab, plus where it sits. */
export function paneLabel(ref: PaneRef): string {
  if (ref.tab.panes.length <= 1) return ref.tab.title;
  const position = panePositions(ref.tab).get(ref.pane.leafId);
  return position && position !== "whole"
    ? `${ref.tab.title} · ${position}`
    : ref.tab.title;
}

export type SpaceGroup = {
  id: string;
  name: string;
  color: string | null;
  active: boolean;
  tabs: RemoteTab[];
  /** Drawings and diagrams, shown read-only. */
  views: RemoteViewTab[];
};

/** Tabs by space, in the desktop's order; empty spaces are dropped. */
export function tabsBySpace(result: RemoteTabsResult | null): SpaceGroup[] {
  if (!result) return [];
  const groups = new Map<string, SpaceGroup>();
  for (const space of result.spaces)
    groups.set(space.id, { ...space, tabs: [], views: [] });
  const groupOf = (spaceId: string) => {
    let group = groups.get(spaceId);
    if (!group) {
      group = {
        id: spaceId,
        name: spaceId,
        color: null,
        active: false,
        tabs: [],
        views: [],
      };
      groups.set(spaceId, group);
    }
    return group;
  };
  for (const tab of result.tabs) groupOf(tab.spaceId).tabs.push(tab);
  for (const view of result.views ?? []) groupOf(view.spaceId).views.push(view);
  return [...groups.values()].filter(
    (g) => g.tabs.length > 0 || g.views.length > 0,
  );
}

/** The last few non-empty lines of a terminal, for a card's thumbnail. */
export function tailLines(text: string, count: number): string {
  const lines = text.split("\n").map((l) => l.replace(/\s+$/, ""));
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.slice(-count).join("\n");
}
