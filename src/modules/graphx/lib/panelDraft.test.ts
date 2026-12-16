import type { GraphTab } from "@/modules/tabs";
import { expect, it } from "vitest";
import { findGraph, replaceGraph } from "./document";
import { panelDraft, type GraphEdits } from "./panelDraft";

const source = '{"nodes":[{"id":"a","label":"A"}]}';
const tab: GraphTab = {
  id: 44, kind: "graphx", spaceId: "s", graphId: "orders",
  documentId: "doc", title: "Orders", placement: "tab", revision: 1,
  origin: { format: "mermaid", text: "erDiagram\nA" }, source,
};
const selection = { format: "mermaid", revision: 1 } as const;

it("tracks text replacements, then switches to stored JSON without reusing the conversion", () => {
  const origin = { format: "mermaid", text: "erDiagram\nB" } as const;
  const json = source.replace('"A"', '"B"');
  const second = findGraph(replaceGraph([tab], "orders", "doc", 1, json, origin), "orders");
  expect(panelDraft(second, selection, {})).toMatchObject({
    format: "mermaid", text: origin.text, dirty: false,
  });
  const third = findGraph(replaceGraph([second], "orders", "doc", 2, source), "orders");
  expect(panelDraft(third, selection, {})).toMatchObject({
    format: "json", draft: source, dirty: false,
  });
});

it("keeps local edits recoverable without presenting them as the incoming revision", () => {
  const edits: GraphEdits = {
    mermaid: { revision: 1, value: "erDiagram\nC" },
    json: { revision: 1, value: "unfinished" },
  };
  expect(panelDraft(tab, selection, edits)).toMatchObject({ dirty: true, text: edits.mermaid?.value });
  const next = findGraph(replaceGraph([tab], "orders", "doc", 1, source), "orders");
  expect(panelDraft(next, selection, edits)).toMatchObject({
    format: "json", draft: source, dirty: false, stale: ["mermaid", "json"],
  });
});
