import type { RemoteTab, RemoteTabsResult } from "@/modules/remote/lib/protocol";
import { describe, expect, it } from "vitest";
import {
  cycleLeaf,
  cycleTab,
  layoutLeaves,
  looksLikePairingText,
  pickLeaf,
  pickSpace,
  pickTab,
  remoteOwnsShortcut,
  tabAgentMark,
  tabColorName,
  tabsInSpace,
  tabTitle,
} from "./remoteTabs";

function tab(over: Partial<RemoteTab> & { tabId: number }): RemoteTab {
  return {
    spaceId: "a",
    title: `tab ${over.tabId}`,
    color: null,
    active: false,
    layout: { kind: "leaf", leafId: over.tabId * 10 },
    panes: [
      {
        leafId: over.tabId * 10,
        title: "zsh",
        cwd: null,
        started: true,
        focused: true,
        agent: null,
      },
    ],
    ...over,
  };
}

const split: RemoteTab = tab({
  tabId: 3,
  layout: {
    kind: "split",
    dir: "row",
    children: [
      { kind: "leaf", leafId: 31 },
      {
        kind: "split",
        dir: "col",
        children: [
          { kind: "leaf", leafId: 32 },
          { kind: "leaf", leafId: 33 },
        ],
      },
    ],
  },
  panes: [31, 32, 33].map((leafId) => ({
    leafId,
    title: "zsh",
    cwd: null,
    started: true,
    focused: leafId === 32,
    agent: null,
  })),
});

const result: RemoteTabsResult = {
  spaces: [
    { id: "a", name: "Work", color: null, active: false },
    { id: "b", name: "Home", color: null, active: true },
  ],
  tabs: [tab({ tabId: 1 }), tab({ tabId: 2, spaceId: "b", active: true }), split],
  privateTerminals: 0,
};

describe("remote tabs", () => {
  it("maps the tab colour hex back to its palette name", () => {
    expect(tabColorName("#3B82F6")).toBe("blue");
    expect(tabColorName("#123456")).toBeNull();
    expect(tabColorName(null)).toBeNull();
  });

  it("keeps the picked space and tab while they exist, else follows the host", () => {
    expect(pickSpace(result, "a")).toBe("a");
    expect(pickSpace(result, "gone")).toBe("b");
    const inA = tabsInSpace(result, "a");
    expect(inA.map((t) => t.tabId)).toEqual([1, 3]);
    expect(pickTab(inA, 3)).toBe(3);
    expect(pickTab(inA, 99)).toBe(1);
    expect(pickTab(tabsInSpace(result, "b"), null)).toBe(2);
    expect(pickTab([], null)).toBeNull();
  });

  it("walks a split layout in order and picks the focused pane", () => {
    expect(layoutLeaves(split.layout)).toEqual([31, 32, 33]);
    expect(pickLeaf(split, null)).toBe(32);
    expect(pickLeaf(split, 33)).toBe(33);
    expect(pickLeaf(split, 99)).toBe(32);
    expect(cycleLeaf(split, 33, 1)).toBe(31);
    expect(cycleLeaf(split, 31, -1)).toBe(33);
    expect(cycleTab(tabsInSpace(result, "a"), 3, 1)).toBe(1);
  });

  it("marks a tab like the local agent badge: waiting wins over working", () => {
    expect(tabAgentMark(split)).toBeNull();
    const busy = tab({
      tabId: 4,
      panes: [
        { leafId: 1, title: "", cwd: null, started: true, focused: false, agent: { agent: "claude", harness: "claude", status: "working", reason: null, pendingQuestion: null } },
        { leafId: 2, title: "", cwd: null, started: true, focused: false, agent: { agent: "codex", harness: "codex", status: "waiting", reason: "permission", pendingQuestion: null } },
      ],
    });
    expect(tabAgentMark(busy)).toEqual({
      state: "attention",
      count: 2,
      label: "2 agents · permission",
    });
  });

  it("titles an untitled tab after its first pane", () => {
    expect(tabTitle(tab({ tabId: 5, title: "  " }))).toBe("zsh");
    expect(tabTitle(tab({ tabId: 6, title: "", panes: [] }))).toBe("Terminal");
  });

  it("takes over the tab and pane shortcuts, not the app's own", () => {
    expect(remoteOwnsShortcut("tab.new")).toBe(true);
    expect(remoteOwnsShortcut("pane.splitRight")).toBe(true);
    expect(remoteOwnsShortcut("terminal.clear")).toBe(true);
    expect(remoteOwnsShortcut("space.overview")).toBe(false);
    expect(remoteOwnsShortcut("commandPalette.open")).toBe(false);
    expect(remoteOwnsShortcut("settings.open")).toBe(false);
  });

  it("recognises the text a host copies for pairing", () => {
    expect(looksLikePairingText(" terax://pair?v=1&a=tc&c=00\n")).toBe(true);
    expect(looksLikePairingText("TERAX://PAIR/?v=1")).toBe(true);
    expect(looksLikePairingText("https://terax.app")).toBe(false);
  });
});
