import { afterEach, describe, expect, it, vi } from "vitest";
import { useFlowControl } from "@/modules/agent-flow/flowControl";
import { native } from "@/modules/ai/lib/native";
import { useSpaces } from "@/modules/spaces";
import type { Tab } from "@/modules/tabs";
import { createWorkspaceCommands } from "./workspaceControl";

const responseFixture = vi.hoisted(() => ({
  chat: { status: "streaming", messages: [
    { id: "done", role: "assistant", parts: [{ type: "text", text: "Completed response" }] },
    { id: "pending", role: "assistant", parts: [{ type: "text", text: "Still streaming" }] },
  ] },
  playResponse: vi.fn(async () => "reader-id"),
}));

vi.mock("@/modules/ai/store/chatStore", () => ({
  useChatStore: { getState: () => ({ activeSessionId: "chat" }) },
}));
vi.mock("@/modules/ai/store/chatRuntime", () => ({
  getOrCreateChat: () => responseFixture.chat,
}));
vi.mock("@/modules/ai/lib/responseAudio", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/modules/ai/lib/responseAudio")>(),
  playResponseAudio: responseFixture.playResponse,
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/modules/editor/lib/diffCache", () => ({ invalidateRepoDiffs: vi.fn() }));
vi.mock("@/modules/spaces", () => ({
  useSpaces: { getState: () => ({ activeId: "space", setActive: vi.fn(), spaces: [{ id: "space" }, { id: "other" }] }) },
}));
vi.mock("@/modules/ai/lib/native", () => ({
  native: {
    canonicalize: vi.fn(async (path: string) => path),
    gitResolveRepo: vi.fn(async () => ({ repoRoot: "/repo" })),
    gitStage: vi.fn(async () => ({})),
  },
}));

const terminal: Tab = {
  id: 1, title: "Terminal", spaceId: "space", kind: "terminal",
  activeLeafId: 3, paneTree: { kind: "leaf", id: 3 },
};

function fixture(tabs: Tab[] = [terminal]) {
  const host = {
    tabs: () => tabs,
    linkTabs: vi.fn(() => true),
    unlinkTabs: vi.fn(),
    resizeTabs: vi.fn(),
    showFlow: vi.fn(),
    closeFlowTab: vi.fn(),
    createSpace: vi.fn(() => "new"),
    deleteSpace: vi.fn(),
    attachFile: vi.fn(async () => ({ id: "file", name: "test.png", kind: "image" })),
    refreshGit: vi.fn(),
  };
  return { host, commands: createWorkspaceCommands(host) };
}

afterEach(() => {
  vi.clearAllMocks();
  useFlowControl.setState({}, true);
});

describe("workspace controls", () => {
  it("uses the same saved split for agent resizing", () => {
    const { host, commands } = fixture([
      { ...terminal, linkedView: { key: "pair", side: "left", percent: 45 } },
      { ...terminal, id: 2, linkedView: { key: "pair", side: "right" } },
    ]);
    expect(commands["tab.resizeLinked"]({ tabId: 2, percent: 60 }))
      .toEqual({ leftId: 1, rightId: 2, percent: 60 });
    expect(host.resizeTabs).toHaveBeenCalledWith("pair", 60);
  });

  it("refuses private flow sources and prevents agent removal of their space", () => {
    const { host, commands } = fixture([{ ...terminal, private: true }]);
    expect(() => commands["agent-flow.filter"]({ scope: "all", leafId: 3 })).toThrow();
    expect(() => commands["space.remove"]({ spaceId: useSpaces.getState().activeId! })).toThrow();
    expect(host.deleteSpace).not.toHaveBeenCalled();
    expect(useFlowControl.getState().filter).toBeUndefined();
  });

  it("shows completed response IDs and reads the selected response through Reader", async () => {
    const { commands } = fixture();
    await expect(commands["chat.responses"](undefined)).resolves.toEqual({
      responses: [{ id: "done", characters: 18 }],
    });
    await expect(commands["chat.readResponse"]({ messageId: "pending" }))
      .rejects.toMatchObject({ code: "command_failed" });
    await expect(commands["chat.readResponse"]({ voiceId: "test-voice" })).resolves.toEqual({
      docId: "reader-id", messageId: "done",
    });
    expect(responseFixture.playResponse).toHaveBeenCalledWith("Completed response", "test-voice");
  });

  it("rejects escaping paths and stages a safe explicit file through the native API", async () => {
    const { host, commands } = fixture();
    await expect(commands["git.stage"]({ repoRoot: "/repo", path: "../outside" }))
      .rejects.toMatchObject({ code: "command_failed" });
    expect(native.gitStage).not.toHaveBeenCalled();
    await commands["git.stage"]({ repoRoot: "/repo", path: "src/a.ts" });
    expect(native.gitStage).toHaveBeenCalledWith("/repo", ["src/a.ts"]);
    expect(host.refreshGit).toHaveBeenCalledWith("/repo");
  });
});
