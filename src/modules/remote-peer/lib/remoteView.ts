import type { RemoteTabsResult } from "@/modules/remote/lib/protocol";
import type { TabColor } from "@/modules/tabs/lib/tabColors";
import { useEffect } from "react";
import { create } from "zustand";
import {
  isPeerError,
  type PeerError,
  peerCommand,
  peerErrorMessage,
} from "./native";
import { useRemotePeers } from "./peerStore";
import {
  cycleLeaf,
  cycleTab,
  pickLeaf,
  pickSpace,
  pickTab,
  tabsInSpace,
} from "./remoteTabs";

export const REMOTE_TABS_POLL_MS = 1500;

type State = {
  peerId: string | null;
  result: RemoteTabsResult | null;
  /** Why the last `remote.tabs` failed, while it keeps failing. */
  error: PeerError | null;
  spaceId: string | null;
  tabId: number | null;
  leafId: number | null;
  /** A write the host refused, typically for lack of "Can type". */
  notice: PeerError | null;
  /** Bumped to poll at once after an action changed the host. */
  refreshTick: number;
  /**
   * A tab or host space asked for before the peer's tabs arrived, as when a
   * tab is picked in the Spaces menu; the next `remote.tabs` shows it.
   */
  pending: PendingView | null;
  reset: (peerId: string | null) => void;
  /** Shows that tab or host space of the peer once its tabs are known. */
  want: (pending: PendingView) => void;
  setResult: (result: RemoteTabsResult) => void;
  setError: (error: PeerError | null) => void;
  selectSpace: (spaceId: string) => void;
  selectTab: (tabId: number) => void;
  focusLeaf: (leafId: number) => void;
  setNotice: (notice: PeerError | null) => void;
  refresh: () => void;
};

export type PendingView = {
  peerId: string;
  tabId?: number;
  spaceId?: string;
};

const empty = {
  result: null,
  error: null,
  spaceId: null,
  tabId: null,
  leafId: null,
  notice: null,
};

export const useRemoteView = create<State>((set, get) => ({
  peerId: null,
  ...empty,
  refreshTick: 0,
  pending: null,

  reset: (peerId) => {
    if (get().peerId === peerId) return;
    const pending = get().pending;
    set({
      peerId,
      ...empty,
      pending: pending && pending.peerId === peerId ? pending : null,
    });
  },

  want: (pending) => {
    const state = get();
    const shown = useRemotePeers.getState().activePeerId === pending.peerId;
    if (shown && state.peerId === pending.peerId && state.result) {
      if (pending.tabId !== undefined) state.selectTab(pending.tabId);
      else if (pending.spaceId !== undefined)
        state.selectSpace(pending.spaceId);
      set({ pending: null });
      return;
    }
    set({ pending });
  },

  setResult: (result) => {
    const pending = get().pending;
    const wanted = pending && pending.peerId === get().peerId ? pending : null;
    const wantedTab =
      wanted?.tabId !== undefined
        ? result.tabs.find((tab) => tab.tabId === wanted.tabId)
        : undefined;
    const spaceId = pickSpace(
      result,
      wantedTab?.spaceId ?? wanted?.spaceId ?? get().spaceId,
    );
    const tabs = tabsInSpace(result, spaceId);
    const tabId = pickTab(tabs, wantedTab?.tabId ?? get().tabId);
    const tab = tabs.find((t) => t.tabId === tabId);
    set({
      result,
      error: null,
      spaceId,
      tabId,
      leafId: tab ? pickLeaf(tab, get().leafId) : null,
      pending: wanted ? null : pending,
    });
  },

  setError: (error) => set({ error }),

  selectSpace: (spaceId) => {
    const result = get().result;
    if (!result) return;
    const tabs = tabsInSpace(result, spaceId);
    const tabId = pickTab(tabs, null);
    const tab = tabs.find((t) => t.tabId === tabId);
    set({ spaceId, tabId, leafId: tab ? pickLeaf(tab, null) : null });
  },

  selectTab: (tabId) => {
    const tab = get().result?.tabs.find((t) => t.tabId === tabId);
    if (!tab) return;
    set({ spaceId: tab.spaceId, tabId, leafId: pickLeaf(tab, null) });
  },

  focusLeaf: (leafId) => set({ leafId }),
  setNotice: (notice) => set({ notice }),
  refresh: () => set({ refreshTick: get().refreshTick + 1 }),
}));

export function shownTabs(state: Pick<State, "result" | "spaceId">) {
  return state.result ? tabsInSpace(state.result, state.spaceId) : [];
}

export function shownTab(state: Pick<State, "result" | "spaceId" | "tabId">) {
  return shownTabs(state).find((tab) => tab.tabId === state.tabId) ?? null;
}

/** Polls `remote.tabs` while a connected peer is shown and the window is visible. */
export function useRemoteTabsPoll(peerId: string | null, connected: boolean) {
  const refreshTick = useRemoteView((s) => s.refreshTick);
  useEffect(() => {
    useRemoteView.getState().reset(peerId);
  }, [peerId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshTick polls at once after an action
  useEffect(() => {
    if (!peerId || !connected) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async () => {
      timer = null;
      if (disposed) return;
      if (!document.hidden) {
        try {
          const result = await peerCommand<RemoteTabsResult>(
            peerId,
            "remote.tabs",
          );
          if (!disposed && useRemoteView.getState().peerId === peerId)
            useRemoteView.getState().setResult(result);
        } catch (error) {
          if (!disposed)
            useRemoteView
              .getState()
              .setError(
                isPeerError(error)
                  ? error
                  : { code: "error", message: peerErrorMessage(error) },
              );
        }
      }
      if (!disposed) timer = setTimeout(poll, REMOTE_TABS_POLL_MS);
    };
    void poll();
    const onVisible = () => {
      if (!document.hidden && timer) {
        clearTimeout(timer);
        void poll();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [peerId, connected, refreshTick]);
}

/** A sentence for a refused write; "Can type" is what the host must grant. */
export function writeRefusal(error: unknown): PeerError {
  if (isPeerError(error)) {
    if (error.code === "read_only")
      return {
        code: "read_only",
        message:
          "The remote Terax lets this device read only. Turn on Can type for it in the host's Settings > Remote.",
      };
    return error;
  }
  return { code: "error", message: peerErrorMessage(error) };
}

async function act(command: string, payload: unknown): Promise<unknown> {
  const peerId = useRemotePeers.getState().activePeerId;
  if (!peerId) return null;
  try {
    const value = await peerCommand<unknown>(peerId, command, payload);
    useRemoteView.getState().setNotice(null);
    useRemoteView.getState().refresh();
    return value;
  } catch (error) {
    if (isPeerError(error) && error.code === "revoked") {
      void useRemotePeers.getState().refresh();
    }
    useRemoteView.getState().setNotice(writeRefusal(error));
    return null;
  }
}

/** Tab and pane actions of the mirrored workspace; each runs on the host. */
export const remoteActions = {
  newTab: async () => {
    const value = (await act("terminal.open", {})) as {
      tabId?: number;
    } | null;
    if (typeof value?.tabId === "number") {
      // Shown once the next poll lists it.
      const tabId = value.tabId;
      const stop = useRemoteView.subscribe((state) => {
        if (state.result?.tabs.some((tab) => tab.tabId === tabId)) {
          stop();
          useRemoteView.getState().selectTab(tabId);
        }
      });
      setTimeout(stop, 5000);
    }
  },
  closeTab: (tabId: number) => act("tab.close", { tabId }),
  split: (leafId: number, direction: "right" | "down") =>
    act("terminal.split", { leafId, direction }),
  closePane: (leafId: number) => act("terminal.close", { leafId }),
  rename: (tabId: number, title: string) => act("tab.rename", { tabId, title }),
  setColor: (tabId: number, color: TabColor | null) =>
    act("tab.setColor", { tabId, color }),
  /** Close the focused pane, or the tab when it has one pane (like the local Cmd+W). */
  closeFocused: () => {
    const state = useRemoteView.getState();
    const tab = shownTab(state);
    if (!tab) return;
    const leaf = pickLeaf(tab, state.leafId);
    if (tab.panes.length > 1 && leaf !== null) void remoteActions.closePane(leaf);
    else void remoteActions.closeTab(tab.tabId);
  },
  splitFocused: (direction: "right" | "down") => {
    const state = useRemoteView.getState();
    const tab = shownTab(state);
    const leaf = tab ? pickLeaf(tab, state.leafId) : null;
    if (leaf !== null) void remoteActions.split(leaf, direction);
  },
  cycleTab: (step: 1 | -1) => {
    const state = useRemoteView.getState();
    const next = cycleTab(shownTabs(state), state.tabId, step);
    if (next !== null) state.selectTab(next);
  },
  selectTabByIndex: (index: number) => {
    const tabs = shownTabs(useRemoteView.getState());
    const tab = tabs[index];
    if (tab) useRemoteView.getState().selectTab(tab.tabId);
  },
  cyclePane: (step: 1 | -1) => {
    const state = useRemoteView.getState();
    const tab = shownTab(state);
    const next = tab ? cycleLeaf(tab, state.leafId, step) : null;
    if (next !== null) state.focusLeaf(next);
  },
};
