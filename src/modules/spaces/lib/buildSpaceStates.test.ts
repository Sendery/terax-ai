import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));

const { buildSpaceStates } = await import("./useSpacePersistence");

describe("buildSpaceStates", () => {
  it("saves a space whose last tab moved away as empty, and keeps active indices", () => {
    const states = buildSpaceStates(
      {
        tabs: [
          { id: 1, kind: "preview", spaceId: "a", title: "x", url: "http://x" },
          { id: 2, kind: "preview", spaceId: "a", title: "y", url: "http://y" },
        ],
        activeId: 2,
        activeSpaceId: "a",
      },
      ["a", "b"],
      new Map([["b", 4]]),
    );
    expect(states.a.activeTabIndex).toBe(1);
    expect(states.a.tabs).toHaveLength(2);
    expect(states.b).toEqual({ tabs: [], activeTabIndex: 0 });
  });
});
