import type { AgentSession, SessionDigest } from "@/modules/agents/lib/types";
import { SPACE_COLORS } from "@/modules/spaces/lib/spaceColor";
import type { SpaceMeta } from "@/modules/spaces/lib/store";
import type { Tab } from "@/modules/tabs";
import { TAB_COLOR_CSS } from "@/modules/tabs/lib/tabColors";
import { leafIds, type PaneNode } from "@/modules/terminal/lib/panes";
import { clip } from "./commandKit";
import type {
  RemotePaneLayout,
  RemoteTab,
  RemoteTabPane,
  RemoteTabsResult,
} from "./protocol";

export type TabsSource = {
  tabs: readonly Tab[];
  activeTabId: number | null;
  spaces: readonly SpaceMeta[];
  activeSpaceId: string | null;
  sessions: Record<number, AgentSession>;
  digests: Record<number, SessionDigest>;
  isMounted: (leafId: number) => boolean;
};

const TITLE_MAX_CHARS = 80;
const QUESTION_MAX_CHARS = 400;

type TerminalTab = Extract<Tab, { kind: "terminal" }>;

export function layoutOf(node: PaneNode): RemotePaneLayout {
  if (node.kind === "leaf") return { kind: "leaf", leafId: node.id };
  return {
    kind: "split",
    dir: node.dir,
    children: node.children.map(layoutOf),
  };
}

function leafCwd(node: PaneNode, leafId: number): string | null {
  if (node.kind === "leaf")
    return node.id === leafId ? (node.cwd ?? null) : null;
  for (const child of node.children) {
    const found = leafCwd(child, leafId);
    if (found) return found;
  }
  return null;
}

function basename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

function tabTitle(tab: TerminalTab): string {
  return clip(
    (tab.customTitle?.trim() || tab.title || "Terminal").trim(),
    TITLE_MAX_CHARS,
  );
}

function paneOf(
  tab: TerminalTab,
  leafId: number,
  source: TabsSource,
): RemoteTabPane {
  const cwd = leafCwd(tab.paneTree, leafId) ?? tab.cwd ?? null;
  const session = source.sessions[leafId];
  const digest = source.digests[leafId];
  const single = tab.paneTree.kind === "leaf";
  const title =
    digest?.name?.trim() ||
    (single ? tabTitle(tab) : cwd ? basename(cwd) : tabTitle(tab));
  return {
    leafId,
    title: clip(title, TITLE_MAX_CHARS),
    cwd,
    started: !tab.cold && source.isMounted(leafId),
    focused: tab.activeLeafId === leafId,
    agent: session
      ? {
          agent: session.agent,
          harness: session.harness,
          status: session.status,
          reason: session.lastReason,
          pendingQuestion: digest?.pendingQuestion
            ? clip(
                digest.pendingQuestion.replace(/\s+/g, " ").trim(),
                QUESTION_MAX_CHARS,
              )
            : null,
        }
      : null,
  };
}

/**
 * Terminal tabs as the phone draws them. A private tab is left out whole,
 * layout and all, and only counted, so the phone can say something is hidden.
 */
export function projectRemoteTabs(source: TabsSource): RemoteTabsResult {
  const tabs: RemoteTab[] = [];
  let privateTerminals = 0;
  for (const tab of source.tabs) {
    if (tab.kind !== "terminal") continue;
    if (tab.private) {
      privateTerminals += 1;
      continue;
    }
    tabs.push({
      tabId: tab.id,
      spaceId: tab.spaceId,
      title: tabTitle(tab),
      color: tab.color ? TAB_COLOR_CSS[tab.color] : null,
      active: tab.id === source.activeTabId,
      layout: layoutOf(tab.paneTree),
      panes: leafIds(tab.paneTree).map((leafId) => paneOf(tab, leafId, source)),
    });
  }
  const activeSpace =
    source.spaces.find((s) => s.id === source.activeSpaceId)?.id ??
    source.spaces[0]?.id ??
    null;
  return {
    spaces: source.spaces.map((space) => ({
      id: space.id,
      name: space.name,
      color:
        space.color != null &&
        space.color >= 0 &&
        space.color < SPACE_COLORS.length
          ? SPACE_COLORS[space.color]
          : null,
      active: space.id === activeSpace,
    })),
    tabs,
    privateTerminals,
  };
}
