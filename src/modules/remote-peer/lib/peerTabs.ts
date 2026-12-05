import type { RemoteTabsResult } from "@/modules/remote/lib/protocol";
import { useEffect } from "react";
import { create } from "zustand";
import { isPeerError, peerCommand, peerErrorMessage } from "./native";
import { useRemotePeers } from "./peerStore";
import { remoteActions, useRemoteView } from "./remoteView";

/** How often the Spaces menu refreshes an unfolded peer's tabs while open. */
export const PEER_TABS_POLL_MS = 3000;

type State = {
  /** The last `remote.tabs` of each peer listed in the Spaces menu. */
  byPeer: Record<string, RemoteTabsResult>;
  /** Why the last listing of a peer failed, while it keeps failing. */
  errors: Record<string, string>;
  load: (peerId: string) => Promise<void>;
  forget: (peerId: string) => void;
};

export const usePeerTabs = create<State>((set, get) => ({
  byPeer: {},
  errors: {},

  load: async (peerId) => {
    try {
      const result = await peerCommand<RemoteTabsResult>(peerId, "remote.tabs");
      const { [peerId]: _gone, ...errors } = get().errors;
      set({ byPeer: { ...get().byPeer, [peerId]: result }, errors });
    } catch (error) {
      if (isPeerError(error) && error.code === "revoked")
        void useRemotePeers.getState().refresh();
      set({ errors: { ...get().errors, [peerId]: peerErrorMessage(error) } });
    }
  },

  forget: (peerId) => {
    const { [peerId]: _tabs, ...byPeer } = get().byPeer;
    const { [peerId]: _error, ...errors } = get().errors;
    set({ byPeer, errors });
  },
}));

/**
 * A peer's tabs as the Spaces menu lists them: the shown peer's from its live
 * view, any other's from the menu's own listing (the view keeps the last
 * peer's tabs after going back to the local spaces, so it is not trusted then).
 */
export function usePeerTabsResult(peerId: string): RemoteTabsResult | null {
  const shown = useRemotePeers((s) => s.activePeerId === peerId);
  const live = useRemoteView((s) => (s.peerId === peerId ? s.result : null));
  const listed = usePeerTabs((s) => s.byPeer[peerId] ?? null);
  return (shown ? live : null) ?? listed;
}

/** Lists a connected peer's tabs while it is unfolded in the open menu. */
export function usePeerTabsPoll(peerId: string, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async () => {
      timer = null;
      if (disposed) return;
      // The shown peer is already polled by its workspace.
      if (!document.hidden && useRemotePeers.getState().activePeerId !== peerId)
        await usePeerTabs.getState().load(peerId);
      if (!disposed) timer = setTimeout(poll, PEER_TABS_POLL_MS);
    };
    void poll();
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
    };
  }, [peerId, enabled]);
}

/** What the Spaces menu does to a peer's tabs, shown or not. */
export const peerTabActions = {
  /** Shows the peer with that tab, or that host space, in front. */
  open: async (
    peerId: string,
    target: { tabId?: number; spaceId?: string },
  ) => {
    useRemoteView.getState().want({ peerId, ...target });
    await useRemotePeers.getState().select(peerId);
  },
  /** Shows the peer and opens a new terminal tab on it. */
  newTab: async (peerId: string) => {
    await useRemotePeers.getState().select(peerId);
    const peer = useRemotePeers.getState().peers.find((p) => p.id === peerId);
    if (peer?.status === "connected") await remoteActions.newTab();
  },
  closeTab: async (peerId: string, tabId: number) => {
    if (useRemotePeers.getState().activePeerId === peerId) {
      await remoteActions.closeTab(tabId);
      return;
    }
    try {
      await peerCommand(peerId, "tab.close", { tabId });
    } catch (error) {
      console.warn("remote peers: closing a tab failed", error);
    }
    await usePeerTabs.getState().load(peerId);
  },
};
