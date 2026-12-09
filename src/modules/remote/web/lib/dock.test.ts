import {
  activeIndex,
  type DockState,
  dockOrder,
  dockReducer,
  neighbours,
  restoreDock,
  storeDock,
  terminalOf,
} from "@/modules/remote/web/lib/dock";
import { describe, expect, it } from "vitest";

const empty: DockState = { terminals: [], fresh: [], active: "flow" };

describe("dock", () => {
  it("orders Pi-Terax, Flow and Tabs before the terminals", () => {
    const state = { ...empty, terminals: [7, 3] };
    expect(dockOrder(state)).toEqual([
      "pi",
      "flow",
      "tabs",
      "term:7",
      "term:3",
    ]);
  });

  it("opens a terminal once, marks it new and shows it", () => {
    let state = dockReducer(empty, { type: "open", leafId: 5, fresh: true });
    expect(state).toEqual({ terminals: [5], fresh: [5], active: "term:5" });

    state = dockReducer(
      { ...state, active: "pi" },
      { type: "open", leafId: 5 },
    );
    expect(state.terminals).toEqual([5]);
    expect(state.active).toBe("term:5");

    state = dockReducer(state, { type: "settle", leafId: 5 });
    expect(state.fresh).toEqual([]);
  });

  it("closing the active terminal shows the view to its left", () => {
    const state: DockState = {
      terminals: [1, 2, 3],
      fresh: [],
      active: "term:2",
    };
    expect(dockReducer(state, { type: "close", leafId: 2 })).toMatchObject({
      terminals: [1, 3],
      active: "term:1",
    });
    expect(
      dockReducer({ ...state, active: "term:1" }, { type: "close", leafId: 1 })
        .active,
    ).toBe("tabs");
    expect(
      dockReducer({ ...state, active: "pi" }, { type: "close", leafId: 3 })
        .active,
    ).toBe("pi");
  });

  it("steps along the dock and stops at either end", () => {
    const state: DockState = { terminals: [9], fresh: [], active: "pi" };
    expect(dockReducer(state, { type: "step", delta: -1 })).toBe(state);
    const next = dockReducer(state, { type: "step", delta: 1 });
    expect(next.active).toBe("flow");
    const last = dockReducer(
      { ...state, active: "term:9" },
      { type: "step", delta: 1 },
    );
    expect(last.active).toBe("term:9");
  });

  it("shows only views that are open", () => {
    expect(dockReducer(empty, { type: "show", view: "term:4" })).toBe(empty);
    expect(dockReducer(empty, { type: "show", view: "pi" }).active).toBe("pi");
  });

  it("drops terminals the desktop no longer lists", () => {
    const state: DockState = {
      terminals: [1, 2, 3],
      fresh: [],
      active: "term:2",
    };
    const pruned = dockReducer(state, { type: "prune", alive: [1, 3] });
    expect(pruned).toEqual({ terminals: [1, 3], fresh: [], active: "term:1" });
    expect(dockReducer(state, { type: "prune", alive: [1, 2, 3] })).toBe(state);
  });

  it("keeps a terminal opened a moment ago that a stale list misses", () => {
    const state: DockState = {
      terminals: [1, 2],
      fresh: [2],
      active: "term:2",
    };
    expect(dockReducer(state, { type: "prune", alive: [1] })).toBe(state);
    const settled = dockReducer(state, { type: "settle", leafId: 2 });
    expect(dockReducer(settled, { type: "prune", alive: [1] }).terminals).toEqual(
      [1],
    );
  });

  it("knows the neighbours of the active view", () => {
    const state: DockState = { terminals: [4], fresh: [], active: "tabs" };
    expect(activeIndex(state)).toBe(2);
    expect(neighbours(state)).toEqual({ previous: "flow", next: "term:4" });
    expect(neighbours({ ...state, active: "pi" }).previous).toBeNull();
  });

  it("reads terminal ids out of view ids", () => {
    expect(terminalOf("term:12")).toBe(12);
    expect(terminalOf("flow")).toBeNull();
    expect(terminalOf("term:x" as never)).toBeNull();
  });
});

describe("restoreDock", () => {
  it("restores terminals and, on a reload, the last view", () => {
    const stored = storeDock({
      terminals: [2, 5],
      fresh: [5],
      active: "term:5",
    });
    expect(restoreDock(stored, true)).toEqual({
      terminals: [2, 5],
      fresh: [],
      active: "term:5",
    });
    expect(restoreDock(stored, false).active).toBe("flow");
  });

  it("trusts nothing about what was stored", () => {
    expect(restoreDock(null, true)).toEqual(empty);
    expect(
      restoreDock({ terminals: [1, "2", -1, 1.5, 1, 3], view: "term:9" }, true),
    ).toEqual({ terminals: [1, 3], fresh: [], active: "flow" });
    expect(restoreDock({ terminals: "x", view: 4 }, true)).toEqual(empty);
  });
});
