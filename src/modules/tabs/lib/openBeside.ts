import { canLinkTab, indexLinkedTabs, linkTabs, resizeLinkedTabs, unlinkTabs } from "./linkedTabs";
import type { Tab } from "./useTabs";

/**
 * Where a view an agent opens appears. `beside` shows it side by side with
 * the tab it belongs to, `tab` opens a tab of its own as before, and `ask`
 * opens a tab and offers the user to show it beside instead.
 */
export const OPEN_LAYOUTS = ["beside", "tab", "ask"] as const;
export type OpenLayout = (typeof OPEN_LAYOUTS)[number];

export function isOpenLayout(value: unknown): value is OpenLayout {
  return typeof value === "string" && (OPEN_LAYOUTS as readonly string[]).includes(value);
}

/** Media and diagrams are watched alongside the work; other files replace it. */
export type OpenedView = "media" | "diagram" | "other";

export function resolveOpenLayout(
  requested: OpenLayout | undefined,
  view: OpenedView,
  preference: OpenLayout,
): OpenLayout {
  if (requested) return requested;
  return view === "other" ? "tab" : preference;
}

export type BesideAnchor = { tabId: number; from: "caller" | "screen" };

/**
 * The tab a view opens beside: the terminal that ran the agent when Terax
 * knows it, else the tab on screen. When the user is looking at a side view
 * that sits beside a terminal, the terminal is the anchor, so a second video
 * replaces the first instead of pushing the agent off screen.
 */
export function besideAnchor(
  tabs: readonly Tab[],
  activeId: number,
  callerTabId?: number | null,
): BesideAnchor | null {
  if (callerTabId != null && tabs.some((tab) => tab.id === callerTabId))
    return { tabId: callerTabId, from: "caller" };
  const active = tabs.find((tab) => tab.id === activeId);
  if (!active) return null;
  const pair = indexLinkedTabs(tabs).get(active.id);
  const partnerId = pair && (pair.leftId === active.id ? pair.rightId : pair.leftId);
  const partner = partnerId === undefined ? undefined : tabs.find((tab) => tab.id === partnerId);
  if (active.kind !== "terminal" && partner?.kind === "terminal")
    return { tabId: partner.id, from: "screen" };
  return { tabId: active.id, from: "screen" };
}

export type BesidePlan =
  | {
      layout: "beside";
      tabs: Tab[];
      anchorTabId: number;
      /** The view was already beside the anchor; nothing moved. */
      reused: boolean;
      /** The side view it took the place of; it stays open as a tab. */
      replacedTabId?: number;
      /** The space the view was moved from to join the anchor. */
      movedFromSpace?: string;
    }
  | { layout: "tab"; tabs: Tab[]; note: string };

const KIND_NAMES: Readonly<Record<Tab["kind"], string>> = {
  terminal: "terminal",
  editor: "editor",
  markdown: "Markdown",
  preview: "web preview",
  mermaid: "Mermaid",
  graphx: "GraphX",
  "ai-diff": "AI diff",
  "git-diff": "git diff",
  "git-history": "commit graph",
  "git-commit-file": "commit file",
  "pr-review": "branch review",
  reader: "Reader",
  sketch: "drawing",
  "agent-flow": "Agent Flow",
};

export function kindName(tab: Tab): string {
  return tab.kind === "terminal" && tab.private ? "private terminal" : KIND_NAMES[tab.kind];
}

/**
 * Shows `viewId` side by side with `anchorId` through the linked tab pair,
 * reusing the anchor's side view when it has one. A terminal beside the
 * anchor is the user's own layout and is never replaced; neither is an anchor
 * or a view that cannot be linked. Those fall back to a tab, with the reason.
 */
export function placeBeside(
  tabs: Tab[],
  anchorId: number,
  viewId: number,
  key: string,
): BesidePlan {
  const view = tabs.find((tab) => tab.id === viewId);
  const anchor = tabs.find((tab) => tab.id === anchorId);
  const asTab = (note: string): BesidePlan => ({ layout: "tab", tabs, note });
  if (!view) return asTab("The view is no longer open.");
  if (!anchor) return asTab("There was no tab to open it beside, so it opened as a tab.");
  if (anchor.id === view.id) return asTab("It is the tab on screen already.");
  if (!canLinkTab(view))
    return asTab(`A ${kindName(view)} tab cannot be shown beside another tab, so it opened as a tab.`);
  if (!canLinkTab(anchor))
    return asTab(`A ${kindName(anchor)} tab cannot have a view beside it, so it opened as a tab.`);

  const links = indexLinkedTabs(tabs);
  const pair = links.get(anchor.id);
  const partnerId = pair && (pair.leftId === anchor.id ? pair.rightId : pair.leftId);
  if (partnerId === view.id)
    return { layout: "beside", tabs, anchorTabId: anchor.id, reused: true };
  const partner = partnerId === undefined ? undefined : tabs.find((tab) => tab.id === partnerId);
  if (partner?.kind === "terminal")
    return asTab("The tab on screen already has a terminal beside it, so it opened as a tab.");

  let next = tabs;
  const movedFromSpace = view.spaceId !== anchor.spaceId ? view.spaceId : undefined;
  if (movedFromSpace !== undefined)
    next = next.map((tab) => (tab.id === view.id ? ({ ...tab, spaceId: anchor.spaceId } as Tab) : tab));
  if (links.has(view.id)) next = unlinkTabs(next, view.id);
  if (pair) next = unlinkTabs(next, anchor.id);
  const anchorOnRight = pair?.rightId === anchor.id;
  const linked = anchorOnRight
    ? linkTabs(next, view.id, anchor.id, key)
    : linkTabs(next, anchor.id, view.id, key);
  if (linked === next)
    return asTab("The two tabs could not be linked, so it opened as a tab.");
  return {
    layout: "beside",
    tabs: pair ? resizeLinkedTabs(linked, key, pair.percent) : linked,
    anchorTabId: anchor.id,
    reused: false,
    ...(partner && { replacedTabId: partner.id }),
    ...(movedFromSpace !== undefined && { movedFromSpace }),
  };
}

/** What an open command reports about where its view went. */
export type OpenPlacement = {
  mode: "beside" | "tab";
  anchorTabId?: number;
  anchor?: "caller" | "screen";
  reused?: boolean;
  replacedTabId?: number;
  asked?: boolean;
  note?: string;
};

/** Where a view goes, decided before it opens, shown once it is open. */
export type ViewPlacer = {
  layout: OpenLayout;
  show: (tabId: number, label: string) => OpenPlacement;
};

export function describePlacement(
  plan: BesidePlan,
  anchor: BesideAnchor,
  labelOf: (tabId: number) => string,
): OpenPlacement {
  if (plan.layout === "tab") return { mode: "tab", note: plan.note };
  const notes: string[] = [];
  if (plan.reused) notes.push(`Already beside ${labelOf(plan.anchorTabId)}; focused it.`);
  if (plan.replacedTabId !== undefined)
    notes.push(`Took the place of ${labelOf(plan.replacedTabId)}, which stays open as a tab.`);
  if (plan.movedFromSpace !== undefined) notes.push("Moved into the space of the tab it sits beside.");
  return {
    mode: "beside",
    anchorTabId: plan.anchorTabId,
    anchor: anchor.from,
    ...(plan.reused && { reused: true }),
    ...(plan.replacedTabId !== undefined && { replacedTabId: plan.replacedTabId }),
    ...(notes.length > 0 && { note: notes.join(" ") }),
  };
}
