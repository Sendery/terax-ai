import { describe, expect, it } from "vitest";
import { extractDiagram } from "./diagram";
import { shapeElement, textElement } from "./elements";
import {
  applyEdit,
  EDIT_MAX_OPS,
  EditError,
  finishLayout,
  parseEditOps,
} from "./sceneEdit";
import { graphxDataOf, type SceneElement } from "./sceneTypes";

function ids() {
  let n = 0;
  return () => `id${++n}`;
}

const box = shapeElement("rectangle", {
  id: "box",
  x: 0,
  y: 0,
  width: 100,
  height: 60,
});
const circle = shapeElement("ellipse", {
  id: "circle",
  x: 400,
  y: 0,
  width: 80,
  height: 80,
});

function run(ops: unknown, elements: SceneElement[] = [box, circle]) {
  return applyEdit(
    { elements, newId: ids(), now: 1 },
    parseEditOps(JSON.stringify(ops)),
  );
}

const live = (elements: SceneElement[]) => elements.filter((e) => !e.isDeleted);

describe("parseEditOps", () => {
  it("accepts a list or an object with ops", () => {
    expect(parseEditOps('[{"op":"canvas","grid":true}]')).toHaveLength(1);
    expect(parseEditOps('{"ops":[{"op":"canvas","grid":true}]}')).toHaveLength(
      1,
    );
  });

  it("refuses unknown ops, unknown fields and bad values with the op named", () => {
    expect(() => parseEditOps('[{"op":"explode"}]')).toThrow(/ops\[0\]\.op/);
    expect(() =>
      parseEditOps('[{"op":"update","id":"a","colour":"red"}]'),
    ).toThrow(/does not take "colour"/);
    expect(() =>
      parseEditOps('[{"op":"update","id":"a","strokeColor":"rojo"}]'),
    ).toThrow(/colour/);
    expect(() =>
      parseEditOps('[{"op":"update","id":"a","link":"javascript:alert(1)"}]'),
    ).toThrow(/https/);
    expect(() =>
      parseEditOps('[{"op":"add","type":"arrow","x":0,"y":0}]'),
    ).toThrow(/points/);
    expect(() =>
      parseEditOps('[{"op":"component","name":"kind:nope"}]'),
    ).toThrow(/GraphX kind or shape/);
    expect(() => parseEditOps("nope")).toThrow(EditError);
    expect(() => parseEditOps("[]")).toThrow(/non-empty/);
    const many = Array.from({ length: EDIT_MAX_OPS + 1 }, () => ({
      op: "canvas",
      grid: true,
    }));
    expect(() => parseEditOps(JSON.stringify(many))).toThrow(/up to/);
  });

  it("resolves palette names and clamps sizes", () => {
    const [op] = parseEditOps(
      JSON.stringify([
        {
          op: "update",
          id: "a",
          strokeColor: "red",
          backgroundColor: "blue",
          strokeWidth: 99,
          opacity: -4,
        },
      ]),
    );
    expect(op).toMatchObject({
      strokeColor: "#e03131",
      backgroundColor: "#a5d8ff",
      strokeWidth: 20,
      opacity: 0,
    });
  });
});

describe("applyEdit", () => {
  it("adds shapes with labels and returns their ids by ref", () => {
    const result = run([
      {
        op: "add",
        type: "rectangle",
        ref: "a",
        x: 0,
        y: 200,
        label: "Hello",
        backgroundColor: "yellow",
      },
      { op: "add", type: "text", x: 0, y: 400, text: "free" },
    ]);
    const added = result.elements.find(
      (e) => e.id === result.refs.a,
    ) as SceneElement;
    expect(added.backgroundColor).toBe("#ffec99");
    const label = result.elements.find((e) => e.containerId === added.id);
    expect(label?.text).toBe("Hello");
    expect(added.boundElements).toEqual([{ id: label?.id, type: "text" }]);
    expect(result.created).toHaveLength(3);
  });

  it("connects two shapes with a bound, labelled, styled arrow", () => {
    const result = run([
      {
        op: "connect",
        from: "box",
        to: "circle",
        label: "calls",
        style: "async",
        ref: "e",
      },
    ]);
    const arrow = result.elements.find(
      (e) => e.id === result.refs.e,
    ) as SceneElement;
    expect(arrow.startBinding?.elementId).toBe("box");
    expect(arrow.endBinding?.elementId).toBe("circle");
    expect(arrow.strokeStyle).toBe("dashed");
    expect(graphxDataOf(arrow)?.data).toEqual({ kind: "async" });
    const from = result.elements.find((e) => e.id === "box");
    expect(from?.boundElements).toContainEqual({ id: arrow.id, type: "arrow" });
    expect(from?.version).toBe(2);
    const diagram = extractDiagram(result.elements);
    expect(diagram.edges).toEqual([
      expect.objectContaining({ label: "calls", kind: "async" }),
    ]);
  });

  it("places a GraphX component and keeps its data", () => {
    const result = run([
      {
        op: "component",
        name: "kind:datastore",
        ref: "db",
        label: "Ledger",
        data: { owner: "pay", links: ["x"] },
      },
      { op: "connect", from: "box", to: "$db" },
    ]);
    const body = result.elements.find(
      (e) => e.id === result.refs.db,
    ) as SceneElement;
    expect(graphxDataOf(body)).toMatchObject({
      role: "node",
      item: "kind:datastore",
      data: { kind: "datastore", owner: "pay" },
    });
    expect(graphxDataOf(body)?.data).not.toHaveProperty("links");
    // Placed to the right of what is drawn.
    expect(body.x).toBeGreaterThan(480);
    const node = extractDiagram(result.elements).nodes.find(
      (n) => n.label === "Ledger",
    );
    expect(node?.graphx).toMatchObject({ kind: "datastore", owner: "pay" });
  });

  it("updates style, geometry, labels and GraphX data", () => {
    const first = run([
      {
        op: "component",
        name: "shape:kpi",
        ref: "k",
        x: 0,
        y: 300,
        data: { value: 1 },
      },
    ]);
    const kpi = first.refs.k;
    const result = applyEdit(
      { elements: first.elements, newId: ids(), now: 2 },
      parseEditOps(
        JSON.stringify([
          {
            op: "update",
            id: "box",
            strokeColor: "green",
            label: "Renamed",
            roundness: "round",
            angle: 90,
          },
          { op: "update", id: kpi, data: { value: 820, change: 4.2 }, x: 50 },
        ]),
      ),
    );
    const updated = result.elements.find((e) => e.id === "box") as SceneElement;
    expect(updated.strokeColor).toBe("#2f9e44");
    expect(updated.roundness).toEqual({ type: 3 });
    expect(updated.angle).toBeCloseTo(Math.PI / 2);
    expect(result.elements.find((e) => e.containerId === "box")?.text).toBe(
      "Renamed",
    );
    const body = result.elements.find((e) => e.id === kpi) as SceneElement;
    expect(graphxDataOf(body)?.data).toEqual({
      shape: "kpi",
      value: 820,
      change: 4.2,
    });
    // The whole component moved with its body.
    const parts = result.elements.filter(
      (e) => e.groupIds?.[0] === body.groupIds?.[0] && e.type === "line",
    );
    const before = first.elements.filter(
      (e) => e.groupIds?.[0] === body.groupIds?.[0] && e.type === "line",
    );
    expect(parts[0].x - before[0].x).toBe(50);
  });

  it("deletes an element with its label and unbinds its arrows", () => {
    const connected = run([
      { op: "update", id: "box", label: "Box" },
      { op: "connect", from: "box", to: "circle", ref: "e" },
    ]);
    const result = applyEdit(
      { elements: connected.elements, newId: ids(), now: 3 },
      parseEditOps('[{"op":"delete","ids":["box"]}]'),
    );
    expect(live(result.elements).map((e) => e.id)).not.toContain("box");
    expect(live(result.elements).some((e) => e.containerId === "box")).toBe(
      false,
    );
    const arrow = result.elements.find((e) => e.id === connected.refs.e);
    expect(arrow?.startBinding).toBeNull();
  });

  it("deletes a whole GraphX component from its body", () => {
    const first = run([
      { op: "component", name: "kind:service", ref: "s", x: 0, y: 300 },
    ]);
    const result = applyEdit(
      { elements: first.elements, newId: ids(), now: 3 },
      parseEditOps(JSON.stringify([{ op: "delete", ids: [first.refs.s] }])),
    );
    expect(
      live(result.elements)
        .map((e) => e.id)
        .sort(),
    ).toEqual(["box", "circle"]);
  });

  it("groups, frames, reorders, moves and sets the canvas", () => {
    const result = run([
      { op: "group", ids: ["box", "circle"], ref: "g" },
      { op: "add", type: "frame", ref: "f", children: ["box"], name: "Zone" },
      { op: "order", ids: ["box"], to: "front" },
      { op: "move", ids: ["circle"], dx: 10, dy: -5 },
      { op: "canvas", background: "#101010", grid: true },
    ]);
    const boxNow = result.elements.find((e) => e.id === "box") as SceneElement;
    expect(boxNow.groupIds).toEqual([result.refs.g]);
    expect(boxNow.frameId).toBe(result.refs.f);
    expect(result.elements[result.elements.length - 1].id).toBe("box");
    const circleNow = result.elements.find(
      (e) => e.id === "circle",
    ) as SceneElement;
    expect([circleNow.x, circleNow.y]).toEqual([410, -5]);
    expect(result.appState).toEqual({
      viewBackgroundColor: "#101010",
      gridModeEnabled: true,
    });
    const frame = result.elements.find(
      (e) => e.id === result.refs.f,
    ) as SceneElement;
    expect(frame.x).toBeLessThan(0);
    expect(frame.name).toBe("Zone");
  });

  it("refuses references to nothing and names the op", () => {
    expect(() =>
      run([{ op: "update", id: "ghost", strokeColor: "red" }]),
    ).toThrow(/ops\[0\] \(update\).*ghost/);
    expect(() => run([{ op: "connect", from: "box", to: "$later" }])).toThrow(
      /\$later/,
    );
    expect(() => run([{ op: "frame", ids: ["box"], frame: "circle" }])).toThrow(
      /not a frame/,
    );
  });
});

describe("finishLayout", () => {
  it("centres a label in its container and grows a container too small for it", () => {
    const container = shapeElement("rectangle", {
      id: "c",
      x: 0,
      y: 0,
      width: 200,
      height: 40,
    });
    const label = {
      ...textElement({ id: "t", text: "x", containerId: "c" }),
      width: 50,
      height: 60,
    };
    const [grown, placed] = finishLayout([container, label], new Set(["t"]));
    expect(grown.height).toBe(70);
    expect(placed.x).toBe(75);
    expect(placed.y).toBe(5);
  });

  it("re-routes the ends of arrows bound to a moved shape", () => {
    const connected = run([
      { op: "connect", from: "box", to: "circle", ref: "e" },
    ]);
    const moved = applyEdit(
      { elements: connected.elements, newId: ids(), now: 4 },
      parseEditOps('[{"op":"update","id":"circle","y":400}]'),
    );
    const laid = finishLayout(moved.elements, moved.changed);
    const arrow = laid.find((e) => e.id === connected.refs.e) as SceneElement;
    const end = arrow.points?.[arrow.points.length - 1] ?? [0, 0];
    expect(arrow.y + end[1]).toBeGreaterThan(390);
  });
});
