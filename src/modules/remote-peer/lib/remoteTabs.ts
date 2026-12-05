import type {
  RemotePaneLayout,
  RemoteTab,
  RemoteTabsResult,
} from "@/modules/remote/lib/protocol";
import type { ShortcutId } from "@/modules/shortcuts/shortcuts";
import { TAB_COLOR_CSS, type TabColor } from "@/modules/tabs/lib/tabColors";

/** `remote.tabs` sends a tab's colour as its hex; the registry takes a name. */
export function tabColorName(hex: string | null): TabColor | null {
  if (!hex) return null;
  const wanted = hex.toLowerCase();
  for (const [name, value] of Object.entries(TAB_COLOR_CSS)) {
    if (value.toLowerCase() === wanted) return name as TabColor;
  }
  return null;
}

/** The host space shown: the one picked before while it exists, else the host's active one. */
export function pickSpace(
  result: RemoteTabsResult,
  current: string | null,
): string | null {
  if (current && result.spaces.some((space) => space.id === current))
    return current;
  return (
    result.spaces.find((space) => space.active)?.id ??
    result.tabs[0]?.spaceId ??
    result.spaces[0]?.id ??
    null
  );
}

export function tabsInSpace(
  result: RemoteTabsResult,
  spaceId: string | null,
): RemoteTab[] {
  return result.tabs.filter((tab) => tab.spaceId === spaceId);
}

/** The tab shown: the one picked before while it exists, else the host's active one. */
export function pickTab(tabs: RemoteTab[], current: number | null): number | null {
  if (current !== null && tabs.some((tab) => tab.tabId === current))
    return current;
  return (tabs.find((tab) => tab.active) ?? tabs[0])?.tabId ?? null;
}

export function layoutLeaves(layout: RemotePaneLayout): number[] {
  if (layout.kind === "leaf") return [layout.leafId];
  return layout.children.flatMap(layoutLeaves);
}

/** The pane a tab-level action acts on: the picked one, the host's focused one, the first. */
export function pickLeaf(tab: RemoteTab, current: number | null): number | null {
  const leaves = layoutLeaves(tab.layout);
  if (current !== null && leaves.includes(current)) return current;
  const focused = tab.panes.find((pane) => pane.focused)?.leafId;
  if (focused !== undefined && leaves.includes(focused)) return focused;
  return leaves[0] ?? null;
}

/** The neighbour pane for focus next / previous, wrapping around. */
export function cycleLeaf(
  tab: RemoteTab,
  current: number | null,
  step: 1 | -1,
): number | null {
  const leaves = layoutLeaves(tab.layout);
  if (leaves.length === 0) return null;
  const index = current === null ? -1 : leaves.indexOf(current);
  const next = (index + step + leaves.length) % leaves.length;
  return leaves[index < 0 ? 0 : next] ?? null;
}

export function cycleTab(
  tabs: RemoteTab[],
  current: number | null,
  step: 1 | -1,
): number | null {
  if (tabs.length === 0) return null;
  const index = tabs.findIndex((tab) => tab.tabId === current);
  if (index < 0) return tabs[0].tabId;
  return tabs[(index + step + tabs.length) % tabs.length].tabId;
}

export type RemoteAgentMark = {
  state: "working" | "attention";
  count: number;
  label: string;
} | null;

/** The agent dot of a tab, like the local `AgentTabBadge`: waiting wins over working. */
export function tabAgentMark(tab: RemoteTab): RemoteAgentMark {
  const agents = tab.panes.flatMap((pane) => (pane.agent ? [pane.agent] : []));
  if (agents.length === 0) return null;
  const waiting = agents.filter((agent) => agent.status === "waiting");
  const state = waiting.length > 0 ? "attention" : "working";
  const reason = waiting[0]?.reason ?? (state === "attention" ? "waiting" : "working");
  const count = agents.length;
  return {
    state,
    count,
    label: `${count} agent${count === 1 ? "" : "s"} · ${reason}`,
  };
}

export function tabTitle(tab: RemoteTab): string {
  return tab.title.trim() || tab.panes[0]?.title.trim() || "Terminal";
}

/**
 * Shortcuts of the app that act on the local tabs and panes. While a remote
 * space is shown they act on the host instead, or not at all.
 */
export function remoteOwnsShortcut(id: ShortcutId): boolean {
  return (
    id.startsWith("tab.") ||
    id.startsWith("pane.") ||
    id.startsWith("terminal.") ||
    id.startsWith("blocks.") ||
    id.startsWith("editor.") ||
    id === "search.focus" ||
    id === "ai.askSelection" ||
    id === "notes.addSelection" ||
    id === "tts.readSelection" ||
    id === "reader.readHere"
  );
}

/** Pairing text a host's "Copy as text" produces, checked before it is sent to Rust. */
export function looksLikePairingText(text: string): boolean {
  return /^terax:\/\/pair\/?\?/i.test(text.trim());
}
