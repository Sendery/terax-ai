import type { CommandResult } from "@/modules/commands";
import type { Tab } from "@/modules/tabs";
import { describe, expect, it, vi } from "vitest";
import { runRemoteHandler } from "./commandKit";
import { createPeerHandlers, type PeerCommandDeps } from "./peerCommands";
import { isRemoteNotStarted, remoteNotStartedMessage } from "./protocol";

function terminal(id: number, extra: Record<string, unknown> = {}): Tab {
  return {
    id,
    kind: "terminal",
    spaceId: "work",
    title: "zsh",
    cwd: "/work",
    paneTree: {
      kind: "split",
      id: id * 100,
      dir: "row",
      children: [
        { kind: "leaf", id: id * 10, cwd: "/work" },
        { kind: "leaf", id: id * 10 + 1, cwd: "/work" },
      ],
    },
    activeLeafId: id * 10,
    ...extra,
  } as Tab;
}

const editor = { id: 9, kind: "editor", title: "notes.md" } as unknown as Tab;

function setup(overrides: Partial<PeerCommandDeps> = {}) {
  const callRegistry = vi.fn(
    async (_id: string, payload: unknown): Promise<CommandResult> => ({
      ok: true,
      value: { forwarded: payload },
    }),
  );
  const deps: PeerCommandDeps = {
    getTabs: () => [
      terminal(1),
      terminal(2, { private: true }),
      terminal(3, { cold: true }),
      editor,
    ],
    isMounted: () => true,
    engineOf: (leafId) => ({ session: 500 + leafId, cols: 120, rows: 40 }),
    callRegistry,
    warmTab: vi.fn(),
    ...overrides,
  };
  const handlers = createPeerHandlers(deps);
  const call = (command: string, payload: unknown) =>
    runRemoteHandler(handlers, command, payload);
  return { call, callRegistry, warmTab: deps.warmTab };
}

describe("remote.terminal.start", () => {
  it("starts a restored tab's shells where it sits", async () => {
    const { call, warmTab } = setup();
    expect(await call("remote.terminal.start", { leafId: 30 })).toEqual({
      ok: true,
      value: { leafId: 30, tabId: 3, started: true },
    });
    expect(warmTab).toHaveBeenCalledWith(3);
  });

  it("leaves a running pane alone and refuses a private one", async () => {
    const { call, warmTab } = setup();
    expect(await call("remote.terminal.start", { leafId: 10 })).toEqual({
      ok: true,
      value: { leafId: 10, tabId: 1, started: false },
    });
    expect(await call("remote.terminal.start", { leafId: 20 })).toMatchObject({
      ok: false,
    });
    expect(
      await call("remote.terminal.start", { leafId: 30, extra: 1 }),
    ).toMatchObject({ ok: false });
    expect(warmTab).not.toHaveBeenCalled();
  });
});

describe("remote.terminal.attach", () => {
  it("answers the engine session and grid of a started public pane", async () => {
    const { call } = setup();
    expect(await call("remote.terminal.attach", { leafId: 11 })).toEqual({
      ok: true,
      value: { leafId: 11, tabId: 1, session: 511, cols: 120, rows: 40 },
    });
  });

  it("refuses a private pane without naming its session", async () => {
    const { call } = setup();
    const result = await call("remote.terminal.attach", { leafId: 20 });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "command_failed" },
    });
    expect(JSON.stringify(result)).not.toContain("520");
  });

  it("refuses a pane that has not started or has no engine", async () => {
    const cold = await setup().call("remote.terminal.attach", { leafId: 30 });
    expect(cold).toMatchObject({ ok: false });
    expect(isRemoteNotStarted((cold as { error: unknown }).error)).toBe(true);
    expect(
      await setup({ isMounted: () => false }).call("remote.terminal.attach", {
        leafId: 10,
      }),
    ).toMatchObject({ ok: false });
    expect(
      await setup({ engineOf: () => null }).call("remote.terminal.attach", {
        leafId: 10,
      }),
    ).toMatchObject({
      ok: false,
      error: { code: "command_failed", message: remoteNotStartedMessage(10) },
    });
  });

  it("refuses a missing pane and malformed payloads", async () => {
    const { call } = setup();
    for (const payload of [
      { leafId: 99 },
      { leafId: -1 },
      { leafId: "10" },
      { leafId: 1.5 },
      {},
      null,
      [10],
      { leafId: 10, extra: true },
    ])
      expect(await call("remote.terminal.attach", payload)).toMatchObject({
        ok: false,
      });
  });
});

describe("registry writes from a desktop peer", () => {
  it("forwards only the fields it checked", async () => {
    const { call, callRegistry } = setup();
    await call("terminal.open", { cwd: "/tmp", title: "build" });
    await call("terminal.split", { leafId: 10, direction: "right" });
    await call("terminal.close", { leafId: 11 });
    await call("tab.focus", { tabId: 1 });
    await call("tab.rename", { tabId: 1, title: "api" });
    await call("tab.setColor", { tabId: 1, color: null });
    await call("tab.close", { tabId: 1 });
    await call("sketch.open", { title: "  plan " });
    await call("sketch.open", {});
    expect(callRegistry.mock.calls).toEqual([
      ["terminal.open", { cwd: "/tmp", title: "build" }],
      ["terminal.split", { leafId: 10, direction: "right" }],
      ["terminal.close", { leafId: 11 }],
      ["tab.focus", { tabId: 1 }],
      ["tab.rename", { tabId: 1, title: "api" }],
      ["tab.setColor", { tabId: 1, color: null }],
      ["tab.close", { tabId: 1 }],
      ["sketch.open", { title: "plan", open: "tab" }],
      ["sketch.open", { open: "tab" }],
    ]);
  });

  it("opens only an empty drawing", async () => {
    const { call, callRegistry } = setup();
    for (const payload of [
      { source: "graph TD; a-->b" },
      { title: "" },
      { title: "x".repeat(81) },
      { title: 3 },
      { open: "beside" },
    ])
      expect(await call("sketch.open", payload)).toMatchObject({
        ok: false,
        error: { code: "invalid_payload" },
      });
    expect(callRegistry).not.toHaveBeenCalled();
  });

  it("never carries a shell command", async () => {
    const { call, callRegistry } = setup();
    for (const [command, payload] of [
      ["terminal.open", { command: "rm -rf ~" }],
      ["terminal.split", { leafId: 10, direction: "right", command: "ls" }],
    ] as const)
      expect(await call(command, payload)).toMatchObject({
        ok: false,
        error: { code: "invalid_payload" },
      });
    expect(callRegistry).not.toHaveBeenCalled();
  });

  it("refuses private tabs, their panes and tabs a device cannot see", async () => {
    const { call, callRegistry } = setup();
    for (const [command, payload] of [
      ["terminal.split", { leafId: 20, direction: "down" }],
      ["terminal.close", { leafId: 21 }],
      ["tab.close", { tabId: 2 }],
      ["tab.focus", { tabId: 2 }],
      ["tab.rename", { tabId: 2, title: "x" }],
      ["tab.setColor", { tabId: 2, color: "red" }],
      ["tab.focus", { tabId: 9 }],
      ["tab.close", { tabId: 404 }],
    ] as const)
      expect(await call(command, payload)).toMatchObject({
        ok: false,
        error: { code: "command_failed" },
      });
    expect(callRegistry).not.toHaveBeenCalled();
  });

  it("needs an explicit tab to close", async () => {
    const { call, callRegistry } = setup();
    expect(await call("tab.close", {})).toMatchObject({
      ok: false,
      error: { code: "invalid_payload" },
    });
    expect(callRegistry).not.toHaveBeenCalled();
  });

  it("passes the registry's own refusal back", async () => {
    const { call } = setup({
      callRegistry: async () => ({
        ok: false,
        error: {
          code: "command_failed",
          message: "A tab holds at most 4 panes",
        },
      }),
    });
    expect(
      await call("terminal.split", { leafId: 10, direction: "right" }),
    ).toEqual({
      ok: false,
      error: { code: "command_failed", message: "A tab holds at most 4 panes" },
    });
  });
});
