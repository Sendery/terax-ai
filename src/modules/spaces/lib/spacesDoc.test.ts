import { describe, expect, it } from "vitest";
import qaStore from "@/modules/session/__fixtures__/qa-terax-spaces.json";
import type { Tab } from "@/modules/tabs";
import {
  hydrateTabsWithReport,
  serializeTabs,
  type SerializedTab,
} from "./serialize";
import {
  emptySpacesDoc,
  fromLegacySpacesStore,
  orphanStates,
  parseSpacesDoc,
  SPACES_SCHEMA,
  type SpacesDoc,
} from "./spacesDoc";

function counter() {
  let n = 0;
  return () => ++n;
}

function hydrateAll(doc: SpacesDoc): Tab[] {
  const alloc = counter();
  return doc.spaces.flatMap(
    (space) =>
      hydrateTabsWithReport(doc.states[space.id]?.tabs ?? [], space.id, alloc)
        .tabs,
  );
}

describe("the store the current qa build writes", () => {
  it("migrates into a spaces document with every space and tab", () => {
    const parsed = fromLegacySpacesStore(qaStore);
    if (!parsed.ok) throw new Error(parsed.reason);
    const { doc, dropped } = parsed;
    expect(dropped).toEqual([]);
    expect(doc.schema).toBe(SPACES_SCHEMA);
    expect(doc.spaces.map((s) => s.id)).toEqual([
      "default",
      "sp-mf3k2a-x7q2pd",
    ]);
    expect(doc.spaces[1].color).toBe(3);
    expect(doc.activeId).toBe("sp-mf3k2a-x7q2pd");
    expect(doc.states.default.tabs).toHaveLength(6);
    expect(doc.states["sp-mf3k2a-x7q2pd"].activeTabIndex).toBe(1);
  });

  it("hydrates every tab kind it holds and saves them back unchanged", () => {
    const parsed = fromLegacySpacesStore(qaStore);
    if (!parsed.ok) throw new Error(parsed.reason);
    const alloc = counter();
    for (const space of parsed.doc.spaces) {
      const saved = parsed.doc.states[space.id].tabs;
      const { tabs, skipped } = hydrateTabsWithReport(saved, space.id, alloc);
      expect(skipped).toEqual([]);
      expect(tabs).toHaveLength(saved.length);
      expect(serializeTabs(tabs)).toEqual(saved);
    }
  });

  it("keeps the linked pair, notes, colours, split panes and floating graph", () => {
    const parsed = fromLegacySpacesStore(qaStore);
    if (!parsed.ok) throw new Error(parsed.reason);
    const tabs = hydrateAll(parsed.doc);
    const terminal = tabs[0];
    expect(terminal.kind).toBe("terminal");
    expect(terminal.color).toBe("blue");
    expect(terminal.notes?.[0]).toMatchObject({
      kind: "text",
      body: "Ship the restore fix",
    });
    expect(terminal.linkedView).toMatchObject({ side: "left", percent: 60 });
    expect(tabs[1].linkedView).toMatchObject({ side: "right" });
    const graph = tabs.find((tab) => tab.kind === "graphx");
    expect(graph).toMatchObject({
      placement: "floating",
      revision: 3,
      customTitle: "Architecture",
    });
  });
});

describe("parseSpacesDoc", () => {
  it("round-trips a document through JSON", () => {
    const parsed = fromLegacySpacesStore(qaStore);
    if (!parsed.ok) throw new Error(parsed.reason);
    const again = parseSpacesDoc(JSON.parse(JSON.stringify(parsed.doc)));
    expect(again).toEqual({ ok: true, doc: parsed.doc, dropped: [] });
  });

  it("refuses a document from a newer Terax so the launch falls back", () => {
    expect(parseSpacesDoc({ schema: 2, spaces: [] })).toMatchObject({
      ok: false,
    });
    expect(parseSpacesDoc({ spaces: [] })).toMatchObject({ ok: false });
    expect(parseSpacesDoc([])).toMatchObject({ ok: false });
    expect(parseSpacesDoc({ schema: 1, spaces: {} })).toMatchObject({
      ok: false,
    });
  });

  it("names the entries it cannot read instead of dropping them silently", () => {
    const parsed = parseSpacesDoc({
      schema: 1,
      spaces: [
        { id: "a", name: "A" },
        { name: "no id" },
        { id: "a", name: "again" },
      ],
      activeId: "gone",
      states: { a: { tabs: [] }, b: { tabs: "nope" } },
    });
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.doc.spaces).toHaveLength(1);
    expect(parsed.doc.activeId).toBe("a");
    expect(parsed.dropped).toHaveLength(3);
  });

  it("lists saved tab lists whose space is gone", () => {
    const doc: SpacesDoc = {
      ...emptySpacesDoc(),
      spaces: [
        {
          id: "a",
          name: "A",
          root: null,
          env: { kind: "local" },
          createdAt: 0,
          updatedAt: 0,
        },
      ],
      states: {
        a: { tabs: [], activeTabIndex: 0 },
        gone: {
          tabs: [{ kind: "preview", url: "http://x" }],
          activeTabIndex: 0,
        },
      },
    };
    expect(orphanStates(doc)).toEqual(["gone"]);
  });
});

describe("a large session", () => {
  it("round-trips 8 spaces with 80 tabs and 200 panes", () => {
    const spaces = Array.from({ length: 8 }, (_, i) => ({
      id: `sp-${i}`,
      name: `Space ${i}`,
      root: `/w/${i}`,
      env: { kind: "local" as const },
      createdAt: i,
      updatedAt: i,
    }));
    const states: SpacesDoc["states"] = {};
    for (const [s, space] of spaces.entries()) {
      const tabs: SerializedTab[] = Array.from({ length: 10 }, (_, t) => ({
        kind: "terminal",
        tree: {
          kind: "split",
          dir: t % 2 ? "row" : "col",
          children: [
            { kind: "leaf", cwd: `/w/${s}/${t}/a`, active: true },
            { kind: "leaf", cwd: `/w/${s}/${t}/b` },
            ...(t % 2
              ? [{ kind: "leaf" as const, cwd: `/w/${s}/${t}/c` }]
              : []),
          ],
        },
        customTitle: `agent ${s}.${t}`,
        color: "orange",
      }));
      states[space.id] = { tabs, activeTabIndex: 9 };
    }
    const doc: SpacesDoc = { schema: 1, spaces, activeId: "sp-3", states };
    const parsed = parseSpacesDoc(JSON.parse(JSON.stringify(doc)));
    if (!parsed.ok) throw new Error(parsed.reason);
    const tabs = hydrateAll(parsed.doc);
    expect(tabs).toHaveLength(80);
    const panes = tabs.reduce(
      (sum, tab) =>
        sum +
        (tab.kind === "terminal"
          ? JSON.stringify(tab.paneTree).split('"leaf"').length - 1
          : 0),
      0,
    );
    expect(panes).toBe(200);
    for (const space of spaces) {
      expect(
        serializeTabs(tabs.filter((tab) => tab.spaceId === space.id)),
      ).toEqual(states[space.id].tabs);
    }
  });
});

describe("hydrateTabsWithReport", () => {
  it("reports damaged and invalid tabs with their position", () => {
    const { tabs, skipped } = hydrateTabsWithReport(
      [
        { kind: "preview", url: "http://ok" },
        { kind: "terminal" } as unknown as SerializedTab,
        {
          kind: "pr-review",
          repoRoot: "/r",
          head: "--evil",
          base: "main",
        } as SerializedTab,
        { kind: "nope" } as unknown as SerializedTab,
      ],
      "s",
      counter(),
    );
    expect(tabs).toHaveLength(1);
    expect(skipped.map((s) => [s.index, s.kind])).toEqual([
      [1, "terminal"],
      [2, "pr-review"],
      [3, "nope"],
    ]);
  });
});
