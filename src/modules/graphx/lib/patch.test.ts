import { expect, it } from "vitest";
import { patchGraphSource } from "./document";

const base = {
  title: "Orders",
  lanes: [{ id: "in", label: "Input" }],
  nodes: [
    { id: "A", label: "User", shape: "table", lane: "in" },
    { id: "B", label: "Order" },
  ],
  edges: [{ id: "e", from: "A", to: "B" }],
};

it("updates just the specified fields and adds a lane in the same patch", () => {
  const patch = {
    lanes: [{ id: "out", label: "Output" }],
    nodes: [{ id: "A", color: "#ac0", lane: "out", rows: [{ name: "orderId" }] }],
  };
  const updated = JSON.parse(patchGraphSource(JSON.stringify(base), JSON.stringify(patch)));
  expect(updated).toEqual({
    ...base,
    lanes: [...base.lanes, ...patch.lanes],
    nodes: [{ ...base.nodes[0], ...patch.nodes[0] }, base.nodes[1]],
  });
});

it("preserves converted fields and permits clearing a lane", () => {
  const converted = { ...base, schema: "graphx/1", legend: ["x"] };
  const result = patchGraphSource(JSON.stringify(converted), '{"nodes":[{"id":"A","lane":null}]}');
  expect(JSON.parse(result).legend).toEqual(["x"]);
  expect(JSON.parse(result).nodes[0]).not.toHaveProperty("lane");
});

it.each([
  {}, { nodes: [] }, { nodes: [{ id: "A" }] },
  { nodes: [{ id: "A", color: "#123" }, { id: "missing", label: "oops" }] },
  { nodes: [{ id: "A", color: "#123" }, { id: "A", label: "duplicate" }] },
  { nodes: [{ id: "A", lane: "missing" }] },
  { nodes: [{ id: "A", color: "url(unsafe)" }] },
  { nodes: [{ id: "A", links: [] }] },
  { nodes: [{ id: "A", lane: "B" }], lanes: [{ id: "B", label: "conflict" }] },
])("rejects invalid patches atomically: %j", (patch) => {
  expect(() => patchGraphSource(JSON.stringify(base), JSON.stringify(patch))).toThrow();
});

it("opens the first lanes added to a flat converted ER diagram", () => {
  const graph = { ...base, schema: "graphx/1", lanes: [], initialDepth: 0, nodes: [base.nodes[1]], edges: [] };
  const patch = { nodes: [{ id: "B", lane: "out" }], lanes: [{ id: "out", label: "Output" }] };
  expect(JSON.parse(patchGraphSource(JSON.stringify(graph), JSON.stringify(patch))).initialDepth).toBe(1);
});
