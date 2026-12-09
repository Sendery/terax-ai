import type { SceneElement } from "@/modules/sketch/lib/sceneTypes";
import {
  type ActionLog,
  appendActions,
  describeAction,
  diffScene,
  formatActionLog,
  MAX_ACTIONS,
  pointerAction,
  snapshotScene,
  viewAction,
} from "@/modules/sketch/recording/lib/actions";
import { describe, expect, it } from "vitest";

function rect(id: string, extra: Partial<SceneElement> = {}): SceneElement {
  return {
    id,
    type: "rectangle",
    x: 0,
    y: 0,
    width: 100,
    height: 50,
    version: 1,
    ...extra,
  };
}

function label(
  id: string,
  containerId: string,
  text: string,
  extra: Partial<SceneElement> = {},
): SceneElement {
  return {
    id,
    type: "text",
    x: 10,
    y: 10,
    width: 80,
    height: 20,
    text,
    originalText: text,
    containerId,
    version: 1,
    ...extra,
  };
}

function bump(
  element: SceneElement,
  extra: Partial<SceneElement>,
): SceneElement {
  return { ...element, ...extra, version: (element.version ?? 0) + 1 };
}

describe("diffScene", () => {
  it("reports added, deleted and changed elements with what changed", () => {
    const a = rect("a");
    const b = rect("b", { type: "ellipse" });
    const before = snapshotScene([a, b]);
    const { actions } = diffScene(
      before,
      [
        bump(a, { x: 40, backgroundColor: "#ffc9c9" }),
        bump(b, { isDeleted: true }),
        rect("c", { type: "arrow" }),
      ],
      1200,
    );
    expect(actions).toEqual([
      {
        t: 1200,
        kind: "changed",
        id: "a",
        type: "rectangle",
        changes: ["moved", "fill color"],
      },
      { t: 1200, kind: "deleted", id: "b", type: "ellipse" },
      { t: 1200, kind: "added", id: "c", type: "arrow" },
    ]);
  });

  it("ignores elements whose version did not move and sub-pixel drift", () => {
    const a = rect("a");
    const before = snapshotScene([a]);
    expect(diffScene(before, [a], 10).actions).toEqual([]);
    expect(diffScene(before, [bump(a, { x: 0.1 })], 10).actions).toEqual([]);
  });

  it("tells a shape's label as the shape's text", () => {
    const box = rect("box", { boundElements: [{ id: "t", type: "text" }] });
    const before = snapshotScene([box, label("t", "box", "API")]);
    const { actions } = diffScene(
      before,
      [box, label("t", "box", "API gateway", { version: 2 })],
      500,
    );
    expect(actions).toEqual([
      {
        t: 500,
        kind: "changed",
        id: "box",
        type: "rectangle",
        label: "API gateway",
        changes: ["text"],
      },
    ]);
  });

  it("does not report labels and arrows that only followed a moved shape", () => {
    const box = rect("box", {
      boundElements: [
        { id: "t", type: "text" },
        { id: "arrow", type: "arrow" },
      ],
    });
    const text = label("t", "box", "DB");
    const arrow: SceneElement = {
      id: "arrow",
      type: "arrow",
      x: 200,
      y: 0,
      width: 100,
      height: 0,
      points: [
        [0, 0],
        [-100, 0],
      ],
      endBinding: { elementId: "box", focus: 0, gap: 4 },
      version: 1,
    };
    const before = snapshotScene([box, text, arrow]);
    const { actions } = diffScene(
      before,
      [
        bump(box, { x: 30 }),
        bump(text, { x: 40 }),
        bump(arrow, {
          points: [
            [0, 0],
            [-70, 0],
          ],
        }),
      ],
      800,
    );
    expect(actions).toEqual([
      {
        t: 800,
        kind: "changed",
        id: "box",
        type: "rectangle",
        label: "DB",
        changes: ["moved"],
      },
    ]);
  });

  it("names deleted shapes by the label they had", () => {
    const box = rect("box", { boundElements: [{ id: "t", type: "text" }] });
    const text = label("t", "box", "Cache");
    const before = snapshotScene([box, text]);
    const { actions } = diffScene(
      before,
      [bump(box, { isDeleted: true }), bump(text, { isDeleted: true })],
      900,
    );
    expect(actions).toEqual([
      { t: 900, kind: "deleted", id: "box", type: "rectangle", label: "Cache" },
    ]);
  });

  it("summarises a paste of many elements as one entry", () => {
    const pasted = Array.from({ length: 20 }, (_, i) =>
      i % 2
        ? rect(`r${i}`)
        : {
            ...rect(`t${i}`),
            type: "text",
            text: `Item ${i}`,
            originalText: `Item ${i}`,
          },
    );
    const { actions } = diffScene(new Map(), pasted, 300);
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ kind: "added", count: 20 });
    expect(actions[0].labels).toEqual([
      "Item 0",
      "Item 2",
      "Item 4",
      "Item 6",
      "Item 8",
    ]);
    expect(describeAction(actions[0])).toBe(
      'Added 20 elements ("Item 0", "Item 2", "Item 4", "Item 6", "Item 8", ...)',
    );
  });
});

describe("appendActions", () => {
  it("folds drawing a shape and typing into it into one entry", () => {
    const log: ActionLog = { actions: [], dropped: 0 };
    appendActions(log, [{ t: 100, kind: "added", id: "a", type: "rectangle" }]);
    appendActions(log, [
      {
        t: 600,
        kind: "changed",
        id: "a",
        type: "rectangle",
        changes: ["resized"],
      },
    ]);
    appendActions(log, [
      {
        t: 1500,
        kind: "changed",
        id: "a",
        type: "rectangle",
        label: "Queue",
        changes: ["text"],
      },
    ]);
    // Logged when the drawing started; the burst ran until the label was typed.
    expect(log.actions).toEqual([
      {
        t: 100,
        until: 1500,
        kind: "added",
        id: "a",
        type: "rectangle",
        label: "Queue",
      },
    ]);
  });

  it("keeps a restyle right after adding as its own step", () => {
    const log: ActionLog = { actions: [], dropped: 0 };
    appendActions(log, [{ t: 100, kind: "added", id: "a", type: "rectangle" }]);
    appendActions(log, [
      {
        t: 900,
        kind: "changed",
        id: "a",
        type: "rectangle",
        changes: ["fill color"],
      },
    ]);
    expect(log.actions.map(describeAction)).toEqual([
      "Added rectangle",
      "Changed rectangle: fill color",
    ]);
  });

  it("merges changes to one element but keeps separate steps apart", () => {
    const log: ActionLog = { actions: [], dropped: 0 };
    appendActions(log, [
      { t: 0, kind: "changed", id: "a", type: "rectangle", changes: ["moved"] },
    ]);
    appendActions(log, [
      {
        t: 1000,
        kind: "changed",
        id: "a",
        type: "rectangle",
        changes: ["fill color"],
      },
    ]);
    appendActions(log, [
      {
        t: 9000,
        kind: "changed",
        id: "a",
        type: "rectangle",
        changes: ["rotated"],
      },
    ]);
    expect(log.actions.map((action) => action.changes)).toEqual([
      ["moved", "fill color"],
      ["rotated"],
    ]);
  });

  it("drops a shape drawn and deleted straight away", () => {
    const log: ActionLog = { actions: [], dropped: 0 };
    appendActions(log, [{ t: 0, kind: "added", id: "a", type: "line" }]);
    appendActions(log, [{ t: 400, kind: "deleted", id: "a", type: "line" }]);
    expect(log.actions).toEqual([]);
  });

  it("stops at the cap and counts what it left out", () => {
    const log: ActionLog = { actions: [], dropped: 0 };
    for (let i = 0; i < MAX_ACTIONS + 5; i++)
      appendActions(log, [
        { t: i * 10_000, kind: "added", id: `e${i}`, type: "text" },
      ]);
    expect(log.actions).toHaveLength(MAX_ACTIONS);
    expect(log.dropped).toBe(5);
    expect(formatActionLog(log)).toContain(
      "(5 more actions were not logged: the log was full)",
    );
  });
});

describe("view and pointer actions", () => {
  it("logs zooms and real pans, not jitter", () => {
    const base = { scrollX: 0, scrollY: 0, zoom: 1 };
    expect(viewAction(base, { ...base, scrollX: 5 }, 10)).toBeNull();
    expect(viewAction(base, { ...base, zoom: 1.5 }, 10)).toEqual({
      t: 10,
      kind: "view",
      zoom: 150,
    });
    expect(viewAction(base, { ...base, scrollY: 300 }, 10)).toEqual({
      t: 10,
      kind: "view",
      zoom: 100,
    });
  });

  it("names what the laser pointed at once each", () => {
    const action = pointerAction(["API", "API", "", "DB"], 2000);
    expect(describeAction(action)).toBe('Pointed at "API", "DB"');
    expect(describeAction(pointerAction([], 0))).toBe("Pointed with the laser");
  });
});

describe("formatActionLog", () => {
  it("times each line from the start", () => {
    const log: ActionLog = {
      actions: [
        { t: 3200, kind: "added", id: "a", type: "rectangle", label: "API" },
        {
          t: 65_000,
          kind: "changed",
          id: "a",
          type: "rectangle",
          label: "API",
          changes: ["moved", "stroke color"],
        },
        { t: 70_000, kind: "view", zoom: 125 },
      ],
      dropped: 0,
    };
    expect(formatActionLog(log)).toBe(
      '[0:03] Added rectangle "API"\n[1:05] Changed rectangle "API": moved, stroke color\n[1:10] Moved the view (zoom 125%)\n',
    );
    expect(formatActionLog({ actions: [], dropped: 0 })).toBe(
      "No changes were made to the drawing.\n",
    );
  });
});
