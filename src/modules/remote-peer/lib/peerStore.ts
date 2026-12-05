import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { create } from "zustand";
import {
  isPeerError,
  peerNative,
  REMOTE_PEERS_CHANGED_EVENT,
  type RemotePeer,
} from "./native";

type State = {
  peers: RemotePeer[];
  loaded: boolean;
  /**
   * The remote Terax shown in place of the local workspace. Never persisted:
   * a restart opens the local spaces as before.
   */
  activePeerId: string | null;
  refresh: () => Promise<void>;
  apply: (peers: RemotePeer[]) => void;
  upsert: (peer: RemotePeer) => void;
  pair: (text: string, name: string) => Promise<RemotePeer>;
  select: (id: string) => Promise<void>;
  leave: () => void;
  rename: (id: string, name: string) => Promise<void>;
  setColor: (id: string, color: string | null) => Promise<void>;
  disconnect: (id: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
};

export const useRemotePeers = create<State>((set, get) => ({
  peers: [],
  loaded: false,
  activePeerId: null,

  refresh: async () => {
    try {
      get().apply(await peerNative.list());
    } catch (error) {
      if (!isPeerError(error) || error.code !== "forbidden")
        console.warn("remote peers: list failed", error);
      set({ loaded: true });
    }
  },

  apply: (peers) => {
    const active = get().activePeerId;
    set({
      peers,
      loaded: true,
      activePeerId:
        active && peers.some((peer) => peer.id === active) ? active : null,
    });
  },

  upsert: (peer) => {
    const peers = get().peers;
    const index = peers.findIndex((p) => p.id === peer.id);
    set({
      peers:
        index < 0
          ? [...peers, peer]
          : peers.map((p, i) => (i === index ? peer : p)),
    });
  },

  pair: async (text, name) => {
    const peer = await peerNative.pair(text, name);
    get().upsert(peer);
    return peer;
  },

  select: async (id) => {
    const peer = get().peers.find((p) => p.id === id);
    if (!peer) return;
    set({ activePeerId: id });
    if (peer.status === "offline") {
      try {
        get().upsert(await peerNative.connect(id));
      } catch (error) {
        // The view shows the peer's state; a refresh brings the reason.
        console.warn("remote peers: connect failed", error);
        void get().refresh();
      }
    }
  },

  leave: () => {
    if (get().activePeerId !== null) set({ activePeerId: null });
  },

  rename: async (id, name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    get().upsert(await peerNative.update(id, { name: trimmed }));
  },

  setColor: async (id, color) => {
    get().upsert(await peerNative.update(id, { color }));
  },

  disconnect: async (id) => {
    if (get().activePeerId === id) set({ activePeerId: null });
    get().upsert(await peerNative.disconnect(id));
  },

  remove: async (id) => {
    await peerNative.remove(id);
    const peers = get().peers.filter((p) => p.id !== id);
    set({
      peers,
      activePeerId: get().activePeerId === id ? null : get().activePeerId,
    });
  },
}));

export function activePeer(state: {
  peers: RemotePeer[];
  activePeerId: string | null;
}): RemotePeer | null {
  if (!state.activePeerId) return null;
  return state.peers.find((p) => p.id === state.activePeerId) ?? null;
}

/** Loads the paired peers once and follows Rust's change events. */
export function useRemotePeersBoot(): void {
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void useRemotePeers.getState().refresh();
    void listen(REMOTE_PEERS_CHANGED_EVENT, () => {
      void useRemotePeers.getState().refresh();
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    });
    // Only a debug build's self-test hook emits this (host.rs).
    let unlistenTest: (() => void) | null = null;
    void listen<string>("terax:remote-peer-test-select", (event) => {
      void useRemotePeers
        .getState()
        .refresh()
        .then(() => useRemotePeers.getState().select(event.payload));
    }).then((stop) => {
      if (disposed) stop();
      else unlistenTest = stop;
    });
    return () => {
      disposed = true;
      unlisten?.();
      unlistenTest?.();
    };
  }, []);
}

export const PEER_STATUS_LABEL: Record<RemotePeer["status"], string> = {
  connected: "Connected",
  connecting: "Connecting",
  offline: "Offline",
  revoked: "Removed by the host",
};
