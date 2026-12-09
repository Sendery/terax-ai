import type { AgentSession, SessionDigest } from "@/modules/agents/lib/types";
import { SPACE_COLORS } from "@/modules/spaces/lib/spaceColor";
import type { SpaceMeta } from "@/modules/spaces/lib/store";
import type { Tab } from "@/modules/tabs";
import { describe, expect, it } from "vitest";
import { layoutOf, projectRemoteTabs, type TabsSource } from "./tabsCommands";

const split = {
  kind: "split",
  id: 100,
  dir: "row",
  children: [
    { kind: "leaf", id: 11, cwd: "/work/api" },
    {
      kind: "split",
      id: 101,
      dir: "col",
      children: [
        { kind: "leaf", id: 12, cwd: "/work/web" },
        { kind: "leaf", id: 13 },
      ],
    },
  ],
} as const;

function tab(id: number, extra: Record<string, unknown> = {}): Tab {
  return {
    id,
    kind: "terminal",
    spaceId: "work",
    title: "zsh",
    cwd: "/work",
    paneTree: { kind: "leaf", id: id * 10, cwd: "/work" },
    activeLeafId: id * 10,
    ...extra,
  } as Tab;
}

function space(id: string, color?: number): SpaceMeta {
  return {
    id,
    name: id.toUpperCase(),
    root: null,
    env: { kind: "local" },
    color,
    createdAt: 0,
    updatedAt: 0,
  } as SpaceMeta;
}

function source(overrides: Partial<TabsSource> = {}): TabsSource {
  return {
    tabs: [],
    activeTabId: null,
    spaces: [space("work", 1), space("home")],
    activeSpaceId: "work",
    sessions: {},
    digests: {},
    isMounted: () => true,
    ...overrides,
  };
}

describe("layoutOf", () => {
  it("keeps the split tree and drops pane ids of splits", () => {
    expect(layoutOf(split as never)).toEqual({
      kind: "split",
      dir: "row",
      children: [
        { kind: "leaf", leafId: 11 },
        {
          kind: "split",
          dir: "col",
          children: [
            { kind: "leaf", leafId: 12 },
            { kind: "leaf", leafId: 13 },
          ],
        },
      ],
    });
  });
});

describe("projectRemoteTabs", () => {
  it("leaves private tabs out entirely and counts them", () => {
    const result = projectRemoteTabs(
      source({
        tabs: [
          tab(1),
          tab(2, { private: true, paneTree: split, activeLeafId: 11 }),
          { id: 3, kind: "editor", spaceId: "work", path: "/a.ts" } as Tab,
        ],
      }),
    );
    expect(result.tabs.map((t) => t.tabId)).toEqual([1]);
    expect(result.privateTerminals).toBe(1);
    expect(JSON.stringify(result)).not.toContain("/work/api");
  });

  it("describes every pane with its cwd, focus and start state", () => {
    const result = projectRemoteTabs(
      source({
        tabs: [
          tab(4, {
            paneTree: split,
            activeLeafId: 12,
            color: "blue",
            customTitle: "Stack",
          }),
        ],
        activeTabId: 4,
        isMounted: (leafId) => leafId !== 13,
      }),
    );
    const [only] = result.tabs;
    expect(only).toMatchObject({
      tabId: 4,
      title: "Stack",
      color: "#3b82f6",
      active: true,
    });
    expect(only.panes).toEqual([
      {
        leafId: 11,
        title: "api",
        cwd: "/work/api",
        started: true,
        focused: false,
        agent: null,
      },
      {
        leafId: 12,
        title: "web",
        cwd: "/work/web",
        started: true,
        focused: true,
        agent: null,
      },
      {
        leafId: 13,
        title: "work",
        cwd: "/work",
        started: false,
        focused: false,
        agent: null,
      },
    ]);
  });

  it("reports a cold tab as not started", () => {
    const result = projectRemoteTabs(
      source({ tabs: [tab(5, { cold: true })] }),
    );
    expect(result.tabs[0].panes[0].started).toBe(false);
    expect(result.tabs[0].color).toBeNull();
  });

  it("adds the agent running in a pane", () => {
    const session = {
      agent: "claude",
      harness: "claude",
      status: "waiting",
      lastReason: "question",
    } as AgentSession;
    const digest = {
      name: "Fix login",
      pendingQuestion: "Ship\n it?",
    } as SessionDigest;
    const result = projectRemoteTabs(
      source({
        tabs: [tab(6)],
        sessions: { 60: session },
        digests: { 60: digest },
      }),
    );
    expect(result.tabs[0].panes[0]).toMatchObject({
      title: "Fix login",
      agent: {
        agent: "claude",
        harness: "claude",
        status: "waiting",
        reason: "question",
        pendingQuestion: "Ship it?",
      },
    });
  });

  it("lists spaces with their accent and the active one", () => {
    const result = projectRemoteTabs(source());
    expect(result.spaces).toEqual([
      { id: "work", name: "WORK", color: SPACE_COLORS[1], active: true },
      { id: "home", name: "HOME", color: null, active: false },
    ]);
    const fallback = projectRemoteTabs(source({ activeSpaceId: "gone" }));
    expect(fallback.spaces[0].active).toBe(true);
  });
});

describe("drawings and diagrams in remote.tabs", () => {
  it("lists them read-only beside the terminals, in tab order", () => {
    const tabs = [
      tab(1),
      {
        id: 2,
        kind: "sketch",
        spaceId: "work",
        title: "Drawing",
        customTitle: "  Plan ",
        sketchId: "s-1",
        color: "blue",
      },
      {
        id: 3,
        kind: "graphx",
        spaceId: "home",
        title: "Flow",
        graphId: "g",
        documentId: "d",
        source: "{}",
        revision: 4,
        placement: "tab",
        origin: { format: "plantuml", text: "@startuml" },
      },
      { id: 4, kind: "mermaid", spaceId: "work", title: "", source: "graph TD" },
      { id: 5, kind: "editor", spaceId: "work", title: "a.ts", path: "/a.ts" },
    ] as unknown as Tab[];
    const result = projectRemoteTabs(source({ tabs, activeTabId: 3 }));

    expect(result.tabs.map((t) => t.tabId)).toEqual([1]);
    expect(result.views).toEqual([
      {
        tabId: 2,
        spaceId: "work",
        kind: "sketch",
        title: "Plan",
        color: expect.stringMatching(/^#/),
        active: false,
        origin: null,
      },
      {
        tabId: 3,
        spaceId: "home",
        kind: "graphx",
        title: "Flow",
        color: null,
        active: true,
        origin: "plantuml",
      },
      {
        tabId: 4,
        spaceId: "work",
        kind: "mermaid",
        title: "Mermaid",
        color: null,
        active: false,
        origin: null,
      },
    ]);
  });
});
