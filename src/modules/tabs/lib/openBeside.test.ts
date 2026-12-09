import { describe, expect, it } from "vitest";
import { indexLinkedTabs, linkTabs, resizeLinkedTabs } from "./linkedTabs";
import {
  besideAnchor,
  describePlacement,
  isOpenLayout,
  placeBeside,
  resolveOpenLayout,
} from "./openBeside";
import type { Tab } from "./useTabs";

const key = "e07bc755-0de0-4052-a077-45caa0ec1ffc";
const key2 = "4b7c3f0e-9a3d-4c55-8f0e-2d1c7a6b5e41";

function terminal(id: number, spaceId = "work", privateTerminal = false): Tab {
  return {
    id, kind: "terminal", title: "shell", spaceId, private: privateTerminal,
    paneTree: { kind: "leaf", id: id + 100 }, activeLeafId: id + 100,
  };
}
function editor(id: number, path: string, spaceId = "work"): Tab {
  return { id, kind: "editor", title: path, spaceId, path, dirty: false, preview: false };
}
function mermaid(id: number, spaceId = "work"): Tab {
  return { id, kind: "mermaid", title: "Diagram", spaceId, source: "flowchart LR\nA-->B" };
}
const history: Tab = { id: 9, kind: "git-history", title: "History", spaceId: "work", repoRoot: "/repo" };

function partnerOf(tabs: Tab[], id: number) {
  const pair = indexLinkedTabs(tabs).get(id);
  return pair && (pair.leftId === id ? pair.rightId : pair.leftId);
}

describe("open layout", () => {
  it("defaults media and diagrams to the preference and other files to a tab", () => {
    expect(resolveOpenLayout(undefined, "media", "beside")).toBe("beside");
    expect(resolveOpenLayout(undefined, "diagram", "ask")).toBe("ask");
    expect(resolveOpenLayout(undefined, "other", "beside")).toBe("tab");
    expect(resolveOpenLayout("beside", "other", "tab")).toBe("beside");
    expect(resolveOpenLayout("tab", "media", "beside")).toBe("tab");
    expect(isOpenLayout("ask")).toBe(true);
    expect(isOpenLayout("right")).toBe(false);
  });
});

describe("besideAnchor", () => {
  const tabs = [terminal(1), terminal(2), editor(3, "/a.mp4")];

  it("prefers the terminal that ran the agent over the tab on screen", () => {
    expect(besideAnchor(tabs, 2, 1)).toEqual({ tabId: 1, from: "caller" });
    expect(besideAnchor(tabs, 2, 77)).toEqual({ tabId: 2, from: "screen" });
    expect(besideAnchor(tabs, 2, null)).toEqual({ tabId: 2, from: "screen" });
    expect(besideAnchor([], 2)).toBeNull();
  });

  it("anchors on the terminal when the user is looking at its side view", () => {
    const linked = linkTabs(tabs, 1, 3, key);
    expect(besideAnchor(linked, 3)).toEqual({ tabId: 1, from: "screen" });
    expect(besideAnchor(linked, 1)).toEqual({ tabId: 1, from: "screen" });
  });
});

describe("placeBeside", () => {
  it("links a new view to the right of the anchor and keeps the anchor in place", () => {
    const tabs = [terminal(1), editor(2, "/clip.mp4")];
    const plan = placeBeside(tabs, 1, 2, key);
    expect(plan).toMatchObject({ layout: "beside", anchorTabId: 1, reused: false });
    expect(indexLinkedTabs(plan.tabs).get(1)).toMatchObject({ leftId: 1, rightId: 2, percent: 50 });
  });

  it("focuses a view that is already beside the anchor instead of stacking it again", () => {
    const tabs = linkTabs([terminal(1), editor(2, "/clip.mp4")], 1, 2, key);
    const plan = placeBeside(tabs, 1, 2, key2);
    expect(plan).toMatchObject({ layout: "beside", reused: true });
    expect(plan.tabs).toBe(tabs);
  });

  it("reuses the anchor's side view and keeps its width and side", () => {
    const tabs = resizeLinkedTabs(
      linkTabs([terminal(1), editor(2, "/a.mp4"), mermaid(3)], 2, 1, key),
      key,
      35,
    );
    const plan = placeBeside(tabs, 1, 3, key2);
    expect(plan).toMatchObject({ layout: "beside", replacedTabId: 2 });
    expect(indexLinkedTabs(plan.tabs).get(1)).toEqual({ key: key2, leftId: 3, rightId: 1, percent: 35 });
    expect(partnerOf(plan.tabs, 2)).toBeUndefined();
  });

  it("never replaces a terminal the user put beside the anchor", () => {
    const tabs = linkTabs([terminal(1), terminal(2), mermaid(3)], 1, 2, key);
    const plan = placeBeside(tabs, 1, 3, key2);
    expect(plan.layout).toBe("tab");
    expect(plan.tabs).toBe(tabs);
  });

  it("takes a view out of another pair and into the anchor's space", () => {
    const tabs = linkTabs(
      [terminal(1), terminal(2, "other"), editor(3, "/a.mp4", "other")],
      2,
      3,
      key,
    );
    const plan = placeBeside(tabs, 1, 3, key2);
    expect(plan).toMatchObject({ layout: "beside", movedFromSpace: "other" });
    expect(plan.tabs.find((tab) => tab.id === 3)?.spaceId).toBe("work");
    expect(partnerOf(plan.tabs, 3)).toBe(1);
    expect(partnerOf(plan.tabs, 2)).toBeUndefined();
  });

  it("falls back to a tab, with the reason, when a side view cannot be shown", () => {
    const privateShell = placeBeside([terminal(1, "work", true), mermaid(2)], 1, 2, key);
    expect(privateShell).toMatchObject({ layout: "tab" });
    expect(privateShell.layout === "tab" && privateShell.note).toContain("private terminal");
    const unlinkable = placeBeside([history, mermaid(2)], 9, 2, key);
    expect(unlinkable.layout === "tab" && unlinkable.note).toContain("commit graph");
    const missing = placeBeside([mermaid(2)], 1, 2, key);
    expect(missing.layout).toBe("tab");
    const same = placeBeside([mermaid(2)], 2, 2, key);
    expect(same.layout === "tab" && same.note).toContain("on screen already");
  });

  it("describes the outcome for the agent", () => {
    const tabs = linkTabs([terminal(1), editor(2, "/a.mp4"), mermaid(3)], 1, 2, key);
    const plan = placeBeside(tabs, 1, 3, key2);
    const label = (id: number) => `tab ${id}`;
    expect(describePlacement(plan, { tabId: 1, from: "caller" }, label)).toEqual({
      mode: "beside",
      anchorTabId: 1,
      anchor: "caller",
      replacedTabId: 2,
      note: "Took the place of tab 2, which stays open as a tab.",
    });
    expect(
      describePlacement(placeBeside(plan.tabs, 1, 3, key), { tabId: 1, from: "screen" }, label),
    ).toMatchObject({ mode: "beside", reused: true });
  });
});
