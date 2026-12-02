import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RemotePeer } from "../lib/native";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => []),
  Channel: class {},
}));
// The menu opens in a portal; render its content in place.
vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PopoverTrigger: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PopoverContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const { useRemotePeers } = await import("../lib/peerStore");
const { RemotePeerRow, RemotePeerSection, peerSubtitle } = await import(
  "./RemotePeerSection"
);
const { useSpaces } = await import("@/modules/spaces/lib/useSpaces");
const { SpaceSwitcher } = await import("@/modules/spaces/SpaceSwitcher");

function peer(over: Partial<RemotePeer> = {}): RemotePeer {
  return {
    id: "p1",
    name: "Studio",
    desktopName: "studio-mac",
    color: "#3b82f6",
    createdAtMs: 1,
    lastSeenAtMs: 1,
    status: "connected",
    write: true,
    error: null,
    hostVersion: null,
    hostProtocol: null,
    protocol: 1,
    ...over,
  };
}

const noop = () => {};

function row(over: Partial<RemotePeer> = {}, active = false): string {
  return renderToStaticMarkup(
    <RemotePeerRow
      peer={peer(over)}
      active={active}
      editing={false}
      onSelect={noop}
      onStartRename={noop}
      onCommitRename={noop}
      onCancelRename={noop}
      onSetColor={noop}
      onDisconnect={noop}
      onRemove={noop}
    />,
  );
}

// Server rendering reads a zustand store's initial state (its server
// snapshot), so the tests seed that state rather than the live one.
function seedPeers(state: Partial<ReturnType<typeof useRemotePeers.getState>>) {
  Object.assign(useRemotePeers.getInitialState(), state);
  useRemotePeers.setState(state);
}

beforeEach(() => {
  seedPeers({ peers: [], activePeerId: null, loaded: true });
});

describe("remote peers in the Spaces menu", () => {
  it("shows a peer with its name, host and status dot", () => {
    const html = row();
    expect(html).toContain("Studio");
    expect(html).toContain("studio-mac · Connected");
    expect(html).toContain('aria-label="Connected"');
    expect(html).toContain("bg-emerald-500");
  });

  it("tells each state apart", () => {
    expect(row({ status: "connecting" })).toContain("bg-amber-500");
    expect(row({ status: "offline" })).toContain("studio-mac · Offline");
    const revoked = row({ status: "revoked" });
    expect(revoked).toContain("Removed by the host");
    expect(revoked).toContain("bg-destructive");
  });

  it("drops the host name when it is the peer's own name", () => {
    expect(peerSubtitle(peer({ name: "studio-mac" }))).toBe("Connected");
  });

  it("renders no Remote group until a peer is paired", () => {
    expect(renderToStaticMarkup(<RemotePeerSection onSelected={noop} />)).toBe("");
    seedPeers({ peers: [peer(), peer({ id: "p2", name: "Lab" })] });
    const html = renderToStaticMarkup(<RemotePeerSection onSelected={noop} />);
    expect(html).toContain("Remote");
    expect(html).toContain("Studio");
    expect(html).toContain("Lab");
  });

  it("offers to connect a remote Terax under New space, and lists paired ones", () => {
    Object.assign(useSpaces.getInitialState(), {
      spaces: [
        {
          id: "s1",
          name: "Local work",
          root: null,
          env: { kind: "local" },
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      activeId: "s1",
      hydrated: true,
    });
    seedPeers({ peers: [peer()], activePeerId: null });
    const props = {
      open: true,
      onOpenChange: noop,
      tabs: [],
      onNewSpace: noop,
      onDeleteSpace: noop,
      onNewTabInSpace: noop,
      onJumpTab: noop,
      onCloseTab: noop,
      onMoveTabToSpace: noop,
      onReorderTab: noop,
      onReorderSpaces: noop,
    };
    const html = renderToStaticMarkup(<SpaceSwitcher {...props} />);
    expect(html).toContain("Spaces");
    expect(html).toContain("New space");
    expect(html).toContain("Connect a remote Terax…");
    expect(html.indexOf("New space")).toBeLessThan(
      html.indexOf("Connect a remote Terax…"),
    );
    expect(html).toContain("Studio");

    seedPeers({ activePeerId: "p1" });
    const remote = renderToStaticMarkup(<SpaceSwitcher {...props} />);
    // The trigger names the remote Terax while it is shown.
    expect(remote.indexOf("Studio")).toBeLessThan(remote.indexOf("Local work"));
  });
});
