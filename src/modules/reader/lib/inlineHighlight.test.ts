import { describe, expect, it } from "vitest";
import { offsetOf, rangeOf, type TextIndex } from "./inlineHighlight";

type Point = { node: string; offset: number };

/** Text nodes stand-ins: only `data` and a range factory are read. */
function fakeIndex(parts: { data: string; base?: number }[]): TextIndex {
  const record = { start: null as Point | null, end: null as Point | null };
  const ownerDocument = {
    createRange: () => ({
      setStart: (node: { data: string }, offset: number) => {
        record.start = { node: node.data, offset };
      },
      setEnd: (node: { data: string }, offset: number) => {
        record.end = { node: node.data, offset };
      },
      record,
    }),
  };
  const nodes = parts.map((p) => ({
    data: p.data,
    ownerDocument,
  })) as unknown as Text[];
  const starts: number[] = [];
  const bases: number[] = [];
  let at = 0;
  for (const part of parts) {
    starts.push(at);
    bases.push(part.base ?? 0);
    at += part.data.length - (part.base ?? 0);
  }
  return {
    nodes,
    starts,
    bases,
    position: new Map(nodes.map((n, i) => [n, i])),
    text: parts.map((p) => p.data.slice(p.base ?? 0)).join(""),
  };
}

function pointsOf(index: TextIndex, span: [number, number]) {
  const range = rangeOf(index, span) as unknown as {
    record: { start: Point; end: Point };
  } | null;
  return range ? { ...range.record } : null;
}

describe("rangeOf", () => {
  // "Some " + "bold" + " text": a word split by markup sits in two nodes.
  const index = fakeIndex([
    { data: "Some " },
    { data: "bold" },
    { data: " text" },
  ]);

  it("ends a range in the node it closes, not the next one", () => {
    expect(pointsOf(index, [5, 9])).toEqual({
      start: { node: "bold", offset: 0 },
      end: { node: "bold", offset: 4 },
    });
  });

  it("spans nodes for a word split by markup", () => {
    expect(pointsOf(index, [0, 9])).toEqual({
      start: { node: "Some ", offset: 0 },
      end: { node: "bold", offset: 4 },
    });
  });

  it("counts from where a selection starts inside a node", () => {
    const scoped = fakeIndex([
      { data: "skip this read", base: 10 },
      { data: " on" },
    ]);
    expect(scoped.text).toBe("read on");
    expect(pointsOf(scoped, [0, 4])).toEqual({
      start: { node: "skip this read", offset: 10 },
      end: { node: "skip this read", offset: 14 },
    });
    expect(pointsOf(scoped, [5, 7])).toEqual({
      start: { node: " on", offset: 1 },
      end: { node: " on", offset: 3 },
    });
  });

  it("makes no range for an empty span or an empty page", () => {
    expect(rangeOf(index, [3, 3])).toBeNull();
    expect(rangeOf(fakeIndex([]), [0, 1])).toBeNull();
  });
});

describe("offsetOf", () => {
  const index = fakeIndex([{ data: "Some " }, { data: "bold" }]);

  it("turns a caret in a node into an offset in the joined text", () => {
    expect(offsetOf(index, index.nodes[1], 2)).toBe(7);
    expect(offsetOf(index, index.nodes[0], 0)).toBe(0);
  });

  it("refuses a caret outside the indexed text", () => {
    expect(
      offsetOf(index, { data: "elsewhere" } as unknown as Node, 1),
    ).toBeNull();
    const scoped = fakeIndex([{ data: "skip read", base: 5 }]);
    expect(offsetOf(scoped, scoped.nodes[0], 2)).toBeNull();
    expect(offsetOf(scoped, scoped.nodes[0], 6)).toBe(1);
  });
});
