import type {
  RemoteTab,
  RemoteTabsResult,
} from "@/modules/remote/lib/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => []),
  Channel: class {},
}));

const { useRemoteView } = await import("./remoteView");
const { useRemotePeers } = await import("./peerStore");

function tab(tabId: number, spaceId: string, active = false): RemoteTab {
  return {
    tabId,
    spaceId,
    title: `tab ${tabId}`,
    color: null,
    active,
    layout: { kind: "leaf", leafId: tabId * 10 },
    panes: [
      {
        leafId: tabId * 10,
        title: "zsh",
        cwd: null,
        started: true,
        focused: true,
        agent: null,
      },
    ],
  };
}

const result: RemoteTabsResult = {
  spaces: [
    { id: "a", name: "A", color: null, active: true },
    { id: "b", name: "B", color: null, active: false },
  ],
  tabs: [tab(1, "a", true), tab(2, "a"), tab(3, "b")],
  privateTerminals: 0,
};

beforeEach(() => {
  useRemotePeers.setState({ activePeerId: "p1" });
  useRemoteView.setState({
    peerId: null,
    result: null,
    spaceId: null,
    tabId: null,
    leafId: null,
    pending: null,
  });
});

describe("opening a peer on a tab picked in the Spaces menu", () => {
  it("shows the wanted tab, in its space, once the peer's tabs arrive", () => {
    const view = useRemoteView.getState();
    view.want({ peerId: "p1", tabId: 3 });
    view.reset("p1");
    useRemoteView.getState().setResult(result);
    const state = useRemoteView.getState();
    expect(state.spaceId).toBe("b");
    expect(state.tabId).toBe(3);
    expect(state.leafId).toBe(30);
    expect(state.pending).toBeNull();
  });

  it("shows a wanted host space on its active tab", () => {
    useRemoteView.getState().want({ peerId: "p1", spaceId: "b" });
    useRemoteView.getState().reset("p1");
    useRemoteView.getState().setResult(result);
    expect(useRemoteView.getState().tabId).toBe(3);
  });

  it("acts at once when the peer is already shown", () => {
    useRemoteView.getState().reset("p1");
    useRemoteView.getState().setResult(result);
    expect(useRemoteView.getState().tabId).toBe(1);
    useRemoteView.getState().want({ peerId: "p1", tabId: 2 });
    expect(useRemoteView.getState().tabId).toBe(2);
    expect(useRemoteView.getState().pending).toBeNull();
  });

  it("waits for fresh tabs when the view still holds the peer's tabs from before", () => {
    useRemoteView.getState().reset("p1");
    useRemoteView.getState().setResult(result);
    // Back on the local spaces: the view keeps p1's last listing.
    useRemotePeers.setState({ activePeerId: null });
    useRemoteView.getState().want({ peerId: "p1", tabId: 3 });
    expect(useRemoteView.getState().tabId).toBe(1);
    expect(useRemoteView.getState().pending).toEqual({
      peerId: "p1",
      tabId: 3,
    });
    useRemoteView.getState().setResult(result);
    expect(useRemoteView.getState().tabId).toBe(3);
  });

  it("drops a wish for another peer when a different one is shown", () => {
    useRemoteView.getState().want({ peerId: "p2", tabId: 3 });
    useRemoteView.getState().reset("p1");
    expect(useRemoteView.getState().pending).toBeNull();
    useRemoteView.getState().setResult(result);
    expect(useRemoteView.getState().tabId).toBe(1);
  });
});
