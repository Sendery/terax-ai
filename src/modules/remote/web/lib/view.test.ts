import {
  agentStateLabel,
  fitFontSize,
  groupPanes,
  layoutOnGrid,
  type RemotePane,
  relativeAge,
  shortPath,
  tokenFromHash,
  widestLine,
} from "@/modules/remote/web/lib/view";
import { describe, expect, it } from "vitest";

function pane(leafId: number, tabId: number, spaceId: string): RemotePane {
  return {
    leafId,
    tabId,
    spaceId,
    title: `tab ${tabId}`,
    focused: false,
    activeInTab: true,
    started: true,
  };
}

describe("tokenFromHash", () => {
  const token = "ab".repeat(32);

  it("reads a device token from the fragment", () => {
    expect(tokenFromHash(`#t=${token}`)).toBe(token);
    expect(tokenFromHash(`t=${token}&x=1`)).toBe(token);
  });

  it("ignores anything that is not a token", () => {
    for (const hash of [
      "",
      "#",
      "#t=",
      "#t=short",
      `#t=${token}0`,
      `#t=${token.toUpperCase()}`,
      "#x=1",
    ])
      expect(tokenFromHash(hash), hash).toBeNull();
  });
});

describe("groupPanes", () => {
  it("groups by space, then tab, in the order given", () => {
    const groups = groupPanes(
      [pane(1, 10, "b"), pane(2, 10, "b"), pane(3, 11, "a"), pane(4, 12, "b")],
      [
        { id: "a", name: "Alpha", active: false },
        { id: "b", name: "Beta", active: true },
      ],
    );

    expect(groups.map((g) => g.spaceName)).toEqual(["Alpha", "Beta"]);
    expect(groups[1].tabs.map((t) => t.tabId)).toEqual([10, 12]);
    expect(groups[1].tabs[0].panes.map((p) => p.leafId)).toEqual([1, 2]);
  });

  it("drops empty spaces and keeps panes of an unknown one", () => {
    const groups = groupPanes(
      [pane(1, 10, "ghost")],
      [{ id: "a", name: "Alpha", active: true }],
    );

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ spaceId: "ghost", spaceName: "ghost" });
  });
});

describe("fitFontSize", () => {
  it("shrinks a wide terminal until its widest line fits", () => {
    const text = `${"x".repeat(120)}\nshort`;
    const size = fitFontSize(text, 360);

    expect(widestLine(text)).toBe(120);
    expect(size).toBe(5);
    expect(120 * 0.6 * size).toBeLessThanOrEqual(360);
  });

  it("never grows past the upper bound for a narrow terminal", () => {
    expect(fitFontSize("ls", 1000)).toBe(15);
  });

  it("holds the lower bound when even that overflows", () => {
    expect(fitFontSize("x".repeat(500), 300)).toBe(5);
  });

  it("is steady before the width is known", () => {
    expect(fitFontSize("anything", 0)).toBe(15);
  });

  it("counts a surrogate pair as one column", () => {
    expect(widestLine("a\u{1F600}b")).toBe(3);
  });
});

describe("labels", () => {
  it("shortens a long path to its last two segments", () => {
    expect(shortPath("/Users/me/Workspaces/terax-ai")).toBe(
      "…/Workspaces/terax-ai",
    );
    expect(shortPath("C:\\Users\\me\\code\\app")).toBe("…/code/app");
    expect(shortPath("/tmp")).toBe("/tmp");
    expect(shortPath(undefined)).toBe("");
  });

  it("describes how long ago something happened", () => {
    const now = 10_000_000;
    expect(relativeAge(now - 5_000, now)).toBe("now");
    expect(relativeAge(now - 5 * 60_000, now)).toBe("5 min");
    expect(relativeAge(now - 3 * 3_600_000, now)).toBe("3 h");
    expect(relativeAge(now - 2 * 86_400_000, now)).toBe("2 d");
    expect(relativeAge(now + 60_000, now)).toBe("now");
  });

  it("says what a waiting agent waits for", () => {
    expect(agentStateLabel("working", null)).toBe("Working");
    expect(agentStateLabel("waiting", "permission")).toBe("Needs permission");
    expect(agentStateLabel("waiting", "question")).toBe("Asked a question");
    expect(agentStateLabel("waiting", null)).toBe("Waiting for you");
  });
});

describe("terminal grid", () => {
  it("fits the font to the terminal's columns, not its longest line", () => {
    expect(fitFontSize("$ ", 360, { min: 4, max: 15 }, 80)).toBe(7.5);
    expect(fitFontSize("$ ", 360, { min: 4, max: 15 }, 200)).toBe(4);
    expect(fitFontSize("$ ", 360)).toBe(15);
  });

  it("wraps a long line where the terminal would", () => {
    expect(layoutOnGrid("abcdefgh", 3, null)).toBe("abc\ndef\ngh");
    expect(layoutOnGrid("ab\u{1F600}cd", 2, null)).toBe("ab\n\u{1F600}c\nd");
  });

  it("pads a short screen to the terminal's height", () => {
    expect(layoutOnGrid("$ ls", 10, 3)).toBe("$ ls\n\n");
    expect(layoutOnGrid("a\nb\nc\nd", 10, 2)).toBe("a\nb\nc\nd");
  });

  it("leaves the text alone without a grid", () => {
    expect(layoutOnGrid("abcdef", null, null)).toBe("abcdef");
  });
});
