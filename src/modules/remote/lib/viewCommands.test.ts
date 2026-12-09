import type { Tab } from "@/modules/tabs";
import { describe, expect, it, vi } from "vitest";
import { runRemoteHandler } from "./commandKit";
import { REMOTE_VIEW_MAX_BYTES, REMOTE_VIEW_MAX_SPEC_CHARS } from "./protocol";
import {
  createViewCommands,
  sceneVersion,
  svgSize,
  toBase64,
  VIEW_MAX_ELEMENTS,
  VIEW_SVG_MAX_BYTES,
  type ViewCommandDeps,
  type ViewScene,
} from "./viewCommands";

const sketchTab = {
  id: 2,
  kind: "sketch",
  spaceId: "work",
  title: "Drawing",
  sketchId: "s-1",
} as unknown as Tab;
const mermaidTab = {
  id: 3,
  kind: "mermaid",
  spaceId: "work",
  title: "Flow",
  source: "graph TD; a-->b",
} as unknown as Tab;
const graphTab = {
  id: 4,
  kind: "graphx",
  spaceId: "work",
  title: "Map",
  graphId: "g",
  documentId: "doc",
  revision: 7,
  source: '{"nodes":[]}',
  placement: "tab",
} as unknown as Tab;
const terminalTab = {
  id: 1,
  kind: "terminal",
  spaceId: "work",
  title: "zsh",
  paneTree: { kind: "leaf", id: 10 },
  activeLeafId: 10,
} as unknown as Tab;

function scene(count: number, version = 1): ViewScene {
  return {
    elements: Array.from({ length: count }, (_, i) => ({
      id: `e${i}`,
      version,
      versionNonce: 1,
    })),
    appState: { viewBackgroundColor: "#ffffff" },
    files: {},
  };
}

const bytes = (n: number) => new Uint8Array(n).fill(65);

function setup(overrides: Partial<ViewCommandDeps> = {}) {
  const state = {
    tabs: [terminalTab, sketchTab, mermaidTab, graphTab],
    scene: scene(3),
  };
  const deps: ViewCommandDeps = {
    getTabs: () => state.tabs,
    readSketch: vi.fn(async () => state.scene),
    renderSketch: vi.fn(async (_scene, { format }) => ({
      bytes: bytes(format === "svg" ? 100 : 50),
      width: 400,
      height: 300,
      scale: format === "svg" ? 1 : 2,
    })),
    renderMermaid: vi.fn(
      async () => '<svg viewBox="0 0 220.5 80" width="100%"></svg>',
    ),
    graphSpec: vi.fn((source: string) => {
      if (source.startsWith("bad")) throw new Error("not a graph");
      return source;
    }),
    ...overrides,
  };
  const handlers = createViewCommands(deps);
  const call = (payload: unknown) =>
    runRemoteHandler(handlers, "remote.tab.view", payload);
  return { state, deps, call };
}

describe("remote.tab.view", () => {
  it("sends a drawing as SVG, then only says it is unchanged", async () => {
    const { call, deps, state } = setup();
    const first = await call({ tabId: 2 });
    expect(first).toMatchObject({
      ok: true,
      value: {
        tabId: 2,
        kind: "sketch",
        title: "Drawing",
        image: {
          mime: "image/svg+xml",
          data: toBase64(bytes(100)),
          width: 400,
          height: 300,
        },
      },
    });
    const version = (first as { value: { version: string } }).value.version;
    expect(await call({ tabId: 2, since: version })).toEqual({
      ok: true,
      value: {
        tabId: 2,
        kind: "sketch",
        title: "Drawing",
        version,
        unchanged: true,
      },
    });
    expect(deps.renderSketch).toHaveBeenCalledTimes(1);

    state.scene = scene(3, 2);
    const edited = await call({ tabId: 2, since: version });
    expect((edited as { value: { version: string } }).value.version).not.toBe(
      version,
    );
    expect(deps.renderSketch).toHaveBeenCalledTimes(2);
  });

  it("renders for the phone's shade, as a different version", async () => {
    const { call, deps } = setup();
    const light = await call({ tabId: 2 });
    const dark = await call({ tabId: 2, dark: true });
    expect((light as { value: { version: string } }).value.version).not.toBe(
      (dark as { value: { version: string } }).value.version,
    );
    expect(deps.renderSketch).toHaveBeenLastCalledWith(expect.anything(), {
      format: "svg",
      dark: true,
    });
  });

  it("says an empty drawing is empty without rendering it", async () => {
    const { call, deps, state } = setup();
    state.scene = {
      ...scene(1),
      elements: [{ id: "gone", version: 3, isDeleted: true }],
    };
    expect(await call({ tabId: 2 })).toMatchObject({
      ok: true,
      value: { kind: "sketch", image: null },
    });
    expect(deps.renderSketch).not.toHaveBeenCalled();
  });

  it("falls back to a smaller PNG when the SVG is too large", async () => {
    const sides: (number | undefined)[] = [];
    const { call } = setup({
      renderSketch: vi.fn(async (_scene, { format, maxSize }) => {
        if (format === "svg")
          return {
            bytes: bytes(VIEW_SVG_MAX_BYTES + 1),
            width: 9000,
            height: 9000,
            scale: 1,
          };
        sides.push(maxSize);
        return {
          bytes: bytes(maxSize === 2400 ? REMOTE_VIEW_MAX_BYTES + 1 : 1000),
          width: maxSize ?? 0,
          height: maxSize ?? 0,
          scale: 0.4,
        };
      }),
    });
    expect(await call({ tabId: 2 })).toMatchObject({
      ok: true,
      value: {
        image: { mime: "image/png", width: 1600 },
        reduced: true,
      },
    });
    expect(sides).toEqual([2400, 1600]);
  });

  it("leaves drawings too large for any picture to the desktop", async () => {
    const tooBig = setup({
      renderSketch: vi.fn(async () => ({
        bytes: bytes(REMOTE_VIEW_MAX_BYTES + 1),
        width: 1,
        height: 1,
        scale: 1,
      })),
    });
    expect(await tooBig.call({ tabId: 2 })).toMatchObject({
      ok: false,
      error: {
        code: "command_failed",
        message: expect.stringMatching(/large/),
      },
    });

    const crowded = setup();
    crowded.state.scene = scene(VIEW_MAX_ELEMENTS + 1);
    expect(await crowded.call({ tabId: 2 })).toMatchObject({
      ok: false,
      error: { code: "command_failed" },
    });
    expect(crowded.deps.renderSketch).not.toHaveBeenCalled();
  });

  it("reports a drawing that cannot be read or drawn", async () => {
    const unreadable = setup({
      readSketch: vi.fn(async () => {
        throw new Error("The drawing window did not answer");
      }),
    });
    expect(await unreadable.call({ tabId: 2 })).toMatchObject({
      ok: false,
      error: {
        code: "command_failed",
        message:
          "The drawing cannot be read: The drawing window did not answer",
      },
    });
    const broken = setup({
      renderSketch: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    expect(await broken.call({ tabId: 2 })).toMatchObject({
      ok: false,
      error: { message: "The drawing does not render: boom" },
    });
    // The failure is not cached: the next ask renders again.
    await broken.call({ tabId: 2 });
    expect(broken.deps.renderSketch).toHaveBeenCalledTimes(2);
  });

  it("sends a Mermaid tab as the SVG its tab draws, sized by its viewBox", async () => {
    const { call, deps } = setup();
    const result = await call({ tabId: 3, dark: true });
    expect(result).toMatchObject({
      ok: true,
      value: {
        kind: "mermaid",
        title: "Flow",
        image: { mime: "image/svg+xml", width: 221, height: 80 },
      },
    });
    expect(deps.renderMermaid).toHaveBeenCalledWith("graph TD; a-->b", true);
    const version = (result as { value: { version: string } }).value.version;
    expect(await call({ tabId: 3, dark: true, since: version })).toMatchObject({
      ok: true,
      value: { unchanged: true },
    });
    expect(deps.renderMermaid).toHaveBeenCalledTimes(1);
  });

  it("says why a Mermaid source does not render", async () => {
    const { call } = setup({
      renderMermaid: vi.fn(async () => {
        throw new Error("Error: Parse error on line 1");
      }),
    });
    expect(await call({ tabId: 3 })).toMatchObject({
      ok: false,
      error: {
        code: "command_failed",
        message: "The diagram does not render: Parse error on line 1",
      },
    });
  });

  it("sends a GraphX tab's document, versioned by its revision", async () => {
    const { call, state } = setup();
    expect(await call({ tabId: 4 })).toEqual({
      ok: true,
      value: {
        tabId: 4,
        kind: "graphx",
        title: "Map",
        version: "g:doc:7",
        spec: '{"nodes":[]}',
      },
    });
    expect(await call({ tabId: 4, since: "g:doc:7" })).toMatchObject({
      ok: true,
      value: { unchanged: true },
    });
    state.tabs = [
      {
        ...graphTab,
        source: "x".repeat(REMOTE_VIEW_MAX_SPEC_CHARS + 1),
        revision: 8,
      } as Tab,
    ];
    expect(await call({ tabId: 4 })).toMatchObject({
      ok: false,
      error: { code: "command_failed" },
    });
    state.tabs = [{ ...graphTab, source: "bad", revision: 9 } as Tab];
    expect(await call({ tabId: 4 })).toMatchObject({
      ok: false,
      error: { message: "The diagram cannot be read: not a graph" },
    });
  });

  it("refuses terminals, missing tabs and malformed asks", async () => {
    const { call } = setup();
    for (const payload of [{ tabId: 1 }, { tabId: 99 }])
      expect(await call(payload)).toMatchObject({
        ok: false,
        error: { code: "command_failed" },
      });
    for (const payload of [
      {},
      { tabId: "2" },
      { tabId: -1 },
      { tabId: 2, since: 3 },
      { tabId: 2, dark: "yes" },
      { tabId: 2, sketchId: "s-1" },
    ])
      expect(await call(payload), JSON.stringify(payload)).toMatchObject({
        ok: false,
        error: { code: "invalid_payload" },
      });
  });
});

describe("sceneVersion", () => {
  it("ignores deleted elements and follows every edit", () => {
    const base = scene(2);
    expect(sceneVersion(base)).toBe(sceneVersion(scene(2)));
    expect(sceneVersion(base)).not.toBe(sceneVersion(scene(2, 2)));
    expect(
      sceneVersion({
        ...base,
        elements: [...base.elements, { id: "x", version: 1, isDeleted: true }],
      }),
    ).toBe(sceneVersion(base));
    expect(
      sceneVersion({ ...base, appState: { viewBackgroundColor: "#000" } }),
    ).not.toBe(sceneVersion(base));
  });
});

describe("svgSize", () => {
  it("reads the viewBox first, then width and height", () => {
    expect(svgSize('<svg viewBox="0 0 120 40" width="100%">')).toEqual({
      width: 120,
      height: 40,
    });
    expect(svgSize('<svg width="300px" height="150">')).toEqual({
      width: 300,
      height: 150,
    });
    expect(svgSize("<svg>")).toEqual({ width: 0, height: 0 });
  });
});
