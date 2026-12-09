import type {
  RemoteTab,
  RemoteTabPane,
  RemoteTabsResult,
} from "@/modules/remote/lib/protocol";
import {
  cellPosition,
  findPane,
  paneLabel,
  panePositions,
  previewCells,
  tabsBySpace,
  tabTone,
  tailLines,
} from "@/modules/remote/web/lib/tabs";
import { describe, expect, it } from "vitest";

function pane(
  leafId: number,
  extra: Partial<RemoteTabPane> = {},
): RemoteTabPane {
  return {
    leafId,
    title: `pane ${leafId}`,
    cwd: null,
    started: true,
    focused: false,
    agent: null,
    ...extra,
  };
}

const split: RemoteTab = {
  tabId: 1,
  spaceId: "default",
  title: "companion",
  color: "#3b82f6",
  active: true,
  layout: {
    kind: "split",
    dir: "row",
    children: [
      { kind: "leaf", leafId: 10 },
      {
        kind: "split",
        dir: "col",
        children: [
          { kind: "leaf", leafId: 11 },
          { kind: "leaf", leafId: 12 },
        ],
      },
    ],
  },
  panes: [pane(10), pane(11), pane(12)],
};

describe("previewCells", () => {
  it("lays a row split side by side and a col split stacked", () => {
    expect(previewCells(split.layout)).toEqual([
      { leafId: 10, x: 0, y: 0, w: 0.5, h: 1 },
      { leafId: 11, x: 0.5, y: 0, w: 0.5, h: 0.5 },
      { leafId: 12, x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
    ]);
  });

  it("gives a single pane the whole area", () => {
    expect(previewCells({ kind: "leaf", leafId: 3 })).toEqual([
      { leafId: 3, x: 0, y: 0, w: 1, h: 1 },
    ]);
  });

  it("names where each pane sits", () => {
    const positions = panePositions(split);
    expect(positions.get(10)).toBe("left");
    expect(positions.get(11)).toBe("right top");
    expect(positions.get(12)).toBe("right bottom");
    expect(cellPosition({ leafId: 1, x: 0, y: 0, w: 1, h: 1 })).toBe("whole");
    expect(cellPosition({ leafId: 1, x: 1 / 3, y: 0, w: 1 / 3, h: 1 })).toBe(
      "middle",
    );
    expect(cellPosition({ leafId: 1, x: 0, y: 0.5, w: 1, h: 0.5 })).toBe(
      "bottom",
    );
  });
});

describe("tab state", () => {
  const agent = (status: "working" | "waiting") => ({
    agent: "Claude Code",
    harness: "claude",
    status,
    reason: null,
    pendingQuestion: null,
  });

  it("lets a waiting agent win over a working one", () => {
    expect(
      tabTone({
        panes: [
          pane(1, { agent: agent("working") }),
          pane(2, { agent: agent("waiting") }),
        ],
      }),
    ).toBe("waiting");
    expect(tabTone({ panes: [pane(1, { agent: agent("working") })] })).toBe(
      "working",
    );
    expect(tabTone({ panes: [pane(1)] })).toBe("shell");
    expect(tabTone({ panes: [pane(1, { started: false })] })).toBe("idle");
  });
});

describe("lookups", () => {
  const result: RemoteTabsResult = {
    spaces: [
      { id: "default", name: "default", color: null, active: true },
      { id: "empty", name: "empty", color: null, active: false },
    ],
    tabs: [
      split,
      {
        ...split,
        tabId: 2,
        spaceId: "ghost",
        title: "notes",
        layout: { kind: "leaf", leafId: 20 },
        panes: [pane(20)],
      },
    ],
    privateTerminals: 0,
  };

  it("finds a pane and labels it for the dock", () => {
    const ref = findPane(result, 11);
    expect(ref?.tab.title).toBe("companion");
    expect(ref && paneLabel(ref)).toBe("companion · right top");
    const single = findPane(result, 20);
    expect(single && paneLabel(single)).toBe("notes");
    expect(findPane(result, 99)).toBeNull();
    expect(findPane(null, 11)).toBeNull();
  });

  it("groups tabs by space and keeps unknown spaces", () => {
    const groups = tabsBySpace(result);
    expect(groups.map((g) => g.id)).toEqual(["default", "ghost"]);
    expect(groups[1].tabs[0].title).toBe("notes");
    expect(tabsBySpace(null)).toEqual([]);
  });

  it("keeps a space that holds only drawings or diagrams", () => {
    const groups = tabsBySpace({
      spaces: [
        { id: "a", name: "A", color: null, active: true },
        { id: "b", name: "B", color: null, active: false },
      ],
      tabs: [],
      privateTerminals: 0,
      views: [
        {
          tabId: 5,
          spaceId: "b",
          kind: "sketch",
          title: "Plan",
          color: null,
          active: false,
          origin: null,
        },
      ],
    });
    expect(groups.map((g) => [g.id, g.tabs.length, g.views.length])).toEqual([
      ["b", 0, 1],
    ]);
  });
});

describe("tailLines", () => {
  it("keeps the last non-empty lines", () => {
    expect(tailLines("a\nb\nc  \n\n\n", 2)).toBe("b\nc");
    expect(tailLines("", 3)).toBe("");
  });
});
