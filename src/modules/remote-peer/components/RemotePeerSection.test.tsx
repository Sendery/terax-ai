import type {
  RemoteTab,
  RemoteTabsResult,
} from "@/modules/remote/lib/protocol";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RemotePeer } from "../lib/native";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => []),
  Channel: class {},
}));
// The menu opens in a portal; render its content in place.
vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PopoverTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  PopoverContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));

const { useRemotePeers } = await import("../lib/peerStore");
const {
  PeerTabList,
  RemotePeerRow,
  RemotePeerSection,
  groupPeerTabs,
  peerSubtitle,
  peerTabSubtitle,
} = await import("./RemotePeerSection");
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

function row(
  over: Partial<RemotePeer> = {},
  active = false,
  extra: { expanded?: boolean; tabCount?: number | null; nested?: string } = {},
): string {
  return renderToStaticMarkup(
    <RemotePeerRow
      peer={peer(over)}
      active={active}
      editing={false}
      expanded={extra.expanded ?? false}
      tabCount={extra.tabCount ?? null}
      onToggle={noop}
      onNewTab={noop}
      onSelect={noop}
      onStartRename={noop}
      onCommitRename={noop}
      onCancelRename={noop}
      onSetColor={noop}
      onDisconnect={noop}
      onRemove={noop}
    >
      {extra.nested ? <div>{extra.nested}</div> : null}
    </RemotePeerRow>,
  );
}

function remoteTab(over: Partial<RemoteTab> & { tabId: number }): RemoteTab {
  return {
    spaceId: "hs1",
    title: `tab ${over.tabId}`,
    color: null,
    active: false,
    layout: { kind: "leaf", leafId: over.tabId * 10 },
    panes: [
      {
        leafId: over.tabId * 10,
        title: "zsh",
        cwd: "/Users/me/code/terax",
        started: true,
        focused: true,
        agent: null,
      },
    ],
    ...over,
  };
}

function tabsResult(over: Partial<RemoteTabsResult> = {}): RemoteTabsResult {
  return {
    spaces: [{ id: "hs1", name: "Work", color: null, active: true }],
    tabs: [remoteTab({ tabId: 1 }), remoteTab({ tabId: 2, title: "Build" })],
    privateTerminals: 0,
    ...over,
  };
}

function list(
  over: Partial<RemotePeer> = {},
  result: RemoteTabsResult | null = tabsResult(),
) {
  return renderToStaticMarkup(
    <PeerTabList
      peer={peer(over)}
      result={result}
      error={null}
      shownTabId={2}
      onConnect={noop}
      onOpen={noop}
      onCloseTab={noop}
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

  it("folds like a space: a chevron, the tab count, and its tabs only when unfolded", () => {
    const folded = row({}, false, { tabCount: 4, nested: "NESTED" });
    expect(folded).toContain('aria-label="Expand"');
    expect(folded).toContain('aria-expanded="false"');
    expect(folded).toContain(">4<");
    expect(folded).not.toContain("NESTED");
    const open = row({}, false, { expanded: true, nested: "NESTED" });
    expect(open).toContain('aria-label="Collapse"');
    expect(open).toContain("NESTED");
  });

  it("renames, opens a tab, offers more and removes from the row itself", () => {
    const html = row();
    expect(html).toContain('aria-label="Rename"');
    expect(html).toContain('aria-label="New tab"');
    expect(html).toContain('aria-label="More"');
    expect(html).toContain('aria-label="Remove"');
    // A host that removed this device takes no new tab.
    expect(row({ status: "revoked" })).not.toContain('aria-label="New tab"');
  });

  it("lists the host's tabs under the peer, the shown one marked", () => {
    const html = list();
    expect(html).toContain("tab 1");
    expect(html).toContain("Build");
    expect(html).toContain("code/terax");
    expect(html).toMatch(/data-remote-tab-id="2"[^>]*bg-accent\/70/);
    // One host space: no space headings.
    expect(html).not.toContain(">Work<");
  });

  it("groups the tabs by host space when the host has several, and counts private ones", () => {
    const result = tabsResult({
      spaces: [
        { id: "hs1", name: "Work", color: null, active: true },
        { id: "hs2", name: "Side", color: null, active: false },
        { id: "hs3", name: "Empty", color: null, active: false },
      ],
      tabs: [remoteTab({ tabId: 1 }), remoteTab({ tabId: 5, spaceId: "hs2" })],
      privateTerminals: 2,
    });
    expect(groupPeerTabs(result).map((g) => g.name)).toEqual(["Work", "Side"]);
    const html = list({}, result);
    expect(html).toContain(">Work<");
    expect(html).toContain(">Side<");
    expect(html).not.toContain(">Empty<");
    expect(html).toContain("2 private terminals not shared");
  });

  it("says why a peer has no tabs to list", () => {
    expect(list({ status: "offline" }, null)).toContain(
      "Offline. Connect to list its tabs",
    );
    expect(list({ status: "revoked" }, null)).toContain(
      "The host removed this device",
    );
    expect(list({}, null)).toContain("Loading tabs…");
    expect(list({}, tabsResult({ tabs: [] }))).toContain("No tabs");
  });

  it("puts a tab's agents, else its panes or folder, under its title", () => {
    expect(peerTabSubtitle(remoteTab({ tabId: 1 }))).toBe("code/terax");
    const agent = remoteTab({ tabId: 2 });
    agent.panes[0].agent = {
      agent: "claude",
      harness: "claude-code",
      status: "waiting",
      reason: "permission",
      pendingQuestion: null,
    };
    expect(peerTabSubtitle(agent)).toBe("1 agent · permission");
  });

  it("always shows the Remote group with a way to connect a remote Terax", () => {
    const empty = renderToStaticMarkup(<RemotePeerSection onSelected={noop} />);
    expect(empty).toContain("Remote");
    expect(empty).toContain("Connect a remote Terax…");
    seedPeers({ peers: [peer(), peer({ id: "p2", name: "Lab" })] });
    const html = renderToStaticMarkup(<RemotePeerSection onSelected={noop} />);
    expect(html).toContain("Studio");
    expect(html).toContain("Lab");
    expect(html.indexOf("Lab")).toBeLessThan(
      html.indexOf("Connect a remote Terax…"),
    );
  });

  it("lists paired remote Teraxes with the way to connect one, above New space", () => {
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
    expect(html.indexOf("Studio")).toBeLessThan(
      html.indexOf("Connect a remote Terax…"),
    );
    expect(html.indexOf("Connect a remote Terax…")).toBeLessThan(
      html.indexOf("New space"),
    );

    seedPeers({ activePeerId: "p1" });
    const remote = renderToStaticMarkup(<SpaceSwitcher {...props} />);
    // The trigger names the remote Terax while it is shown.
    expect(remote.indexOf("Studio")).toBeLessThan(remote.indexOf("Local work"));
  });
});
