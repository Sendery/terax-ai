import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RemotePeer } from "./native";

const native = vi.hoisted(() => ({
  list: vi.fn(),
  pair: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
}));

vi.mock("./native", async (original) => ({
  ...(await original<typeof import("./native")>()),
  peerNative: native,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

const { activePeer, useRemotePeers } = await import("./peerStore");

function peer(id: string, over: Partial<RemotePeer> = {}): RemotePeer {
  return {
    id,
    name: `Peer ${id}`,
    desktopName: "studio",
    color: null,
    createdAtMs: 1,
    lastSeenAtMs: 1,
    status: "offline",
    write: null,
    error: null,
    hostVersion: null,
    hostProtocol: null,
    protocol: 1,
    ...over,
  };
}

beforeEach(() => {
  for (const fn of Object.values(native)) fn.mockReset();
  useRemotePeers.setState({ peers: [], loaded: false, activePeerId: null });
});

describe("remote peer store", () => {
  it("loads the peers Rust lists", async () => {
    native.list.mockResolvedValue([peer("a"), peer("b")]);
    await useRemotePeers.getState().refresh();
    expect(useRemotePeers.getState().peers.map((p) => p.id)).toEqual(["a", "b"]);
    expect(useRemotePeers.getState().loaded).toBe(true);
  });

  it("selecting an offline peer shows it and connects it", async () => {
    useRemotePeers.setState({ peers: [peer("a")] });
    native.connect.mockResolvedValue(peer("a", { status: "connecting" }));
    await useRemotePeers.getState().select("a");
    expect(native.connect).toHaveBeenCalledWith("a");
    const state = useRemotePeers.getState();
    expect(state.activePeerId).toBe("a");
    expect(activePeer(state)?.status).toBe("connecting");
  });

  it("selecting a connected peer does not reconnect it", async () => {
    useRemotePeers.setState({ peers: [peer("a", { status: "connected" })] });
    await useRemotePeers.getState().select("a");
    expect(native.connect).not.toHaveBeenCalled();
    expect(useRemotePeers.getState().activePeerId).toBe("a");
  });

  it("leaving, disconnecting or removing the shown peer returns to the local spaces", async () => {
    useRemotePeers.setState({
      peers: [peer("a", { status: "connected" }), peer("b")],
      activePeerId: "a",
    });
    useRemotePeers.getState().leave();
    expect(useRemotePeers.getState().activePeerId).toBeNull();

    useRemotePeers.setState({ activePeerId: "a" });
    native.disconnect.mockResolvedValue(peer("a"));
    await useRemotePeers.getState().disconnect("a");
    expect(useRemotePeers.getState().activePeerId).toBeNull();
    expect(activePeer(useRemotePeers.getState())).toBeNull();

    useRemotePeers.setState({ activePeerId: "b" });
    native.remove.mockResolvedValue(undefined);
    await useRemotePeers.getState().remove("b");
    expect(useRemotePeers.getState().activePeerId).toBeNull();
    expect(useRemotePeers.getState().peers.map((p) => p.id)).toEqual(["a"]);
  });

  it("a refreshed list without the shown peer leaves its view", () => {
    useRemotePeers.setState({ peers: [peer("a")], activePeerId: "a" });
    useRemotePeers.getState().apply([peer("b")]);
    expect(useRemotePeers.getState().activePeerId).toBeNull();
  });

  it("pairing adds the new peer and renaming replaces it in place", async () => {
    native.pair.mockResolvedValue(peer("n", { name: "Studio" }));
    await useRemotePeers.getState().pair("terax://pair?v=1", "Studio");
    expect(native.pair).toHaveBeenCalledWith("terax://pair?v=1", "Studio");
    native.update.mockResolvedValue(peer("n", { name: "Lab" }));
    await useRemotePeers.getState().rename("n", "  Lab ");
    expect(native.update).toHaveBeenCalledWith("n", { name: "Lab" });
    expect(useRemotePeers.getState().peers).toEqual([peer("n", { name: "Lab" })]);
    await useRemotePeers.getState().rename("n", "   ");
    expect(native.update).toHaveBeenCalledTimes(1);
  });
});
