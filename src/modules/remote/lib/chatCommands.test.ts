import type { ModelInfo, ProviderInfo } from "@/modules/ai/config";
import type { UIMessage } from "ai";
import { describe, expect, it, vi } from "vitest";
import {
  CHAT_MAX_MESSAGES,
  type ChatDeps,
  createChatCommands,
  offeredModels,
  parseApprovePayload,
  parseConfigurePayload,
  parseSendPayload,
  projectChatMessages,
  projectChatPart,
  sniffImage,
  statusOf,
  toDataUrl,
} from "./chatCommands";
import { runRemoteHandler } from "./commandKit";

const UPLOAD = "0123456789abcdef0123456789abcdef";
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1,
]);

function message(
  role: "user" | "assistant",
  parts: unknown[],
  id: string = role,
): UIMessage {
  return { id, role, parts } as UIMessage;
}

function refusal(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as { code: string }).code;
  }
  throw new Error("expected a refusal");
}

describe("projectChatPart", () => {
  it("keeps text, reasoning, files and sources and drops step markers", () => {
    expect(projectChatPart({ type: "text", text: "hi" })).toEqual({
      type: "text",
      text: "hi",
    });
    expect(projectChatPart({ type: "text", text: "  " })).toBeNull();
    expect(
      projectChatPart({
        type: "file",
        mediaType: "image/png",
        url: "data:image/png;base64,AA",
      }),
    ).toEqual({ type: "image", mediaType: "image/png" });
    expect(
      projectChatPart({
        type: "file",
        mediaType: "application/pdf",
        filename: "spec.pdf",
        url: "data:application/pdf;base64,SECRET",
      }),
    ).toEqual({ type: "file", mediaType: "application/pdf", name: "spec.pdf" });
    expect(projectChatPart({ type: "reasoning", text: "hmm" })).toEqual({
      type: "reasoning",
      text: "hmm",
    });
    expect(projectChatPart({ type: "reasoning", text: " " })).toBeNull();
    expect(
      projectChatPart({
        type: "source-url",
        sourceId: "1",
        url: "https://example.com/a",
        title: "Example",
      }),
    ).toEqual({
      type: "source",
      url: "https://example.com/a",
      title: "Example",
    });
    expect(
      projectChatPart({ type: "source-url", url: "javascript:alert(1)" }),
    ).toBeNull();
    expect(projectChatPart({ type: "step-start" })).toBeNull();
    expect(projectChatPart(null)).toBeNull();
  });

  it("sends a failed tool's error", () => {
    expect(
      projectChatPart({
        type: "tool-bash",
        state: "output-error",
        input: { command: "false" },
        errorText: "exit 1",
      }),
    ).toMatchObject({ state: "output-error", error: "exit 1" });
  });

  it("describes tool calls with their approval id only while waiting", () => {
    expect(
      projectChatPart({
        type: "tool-bash",
        state: "approval-requested",
        approval: { id: "ap1" },
        input: { command: "ls -la" },
      }),
    ).toEqual({
      type: "tool",
      name: "bash",
      state: "approval-requested",
      approvalId: "ap1",
      summary: "ls -la",
    });
    expect(
      projectChatPart({
        type: "dynamic-tool",
        toolName: "mcp_x",
        state: "output-available",
        approval: { id: "ap2" },
      }),
    ).toMatchObject({ name: "mcp_x", approvalId: null });
  });

  it("never sends image bytes to the phone", () => {
    const projected = projectChatMessages([
      message("user", [
        {
          type: "file",
          mediaType: "image/png",
          url: "data:image/png;base64,SECRET",
        },
      ]),
    ]);
    expect(JSON.stringify(projected)).not.toContain("SECRET");
  });
});

describe("projectChatMessages", () => {
  it("keeps the newest messages and skips empty ones", () => {
    const many = Array.from({ length: CHAT_MAX_MESSAGES + 5 }, (_, i) =>
      message("user", [{ type: "text", text: `m${i}` }], `id${i}`),
    );
    const out = projectChatMessages([
      ...many,
      message("assistant", [{ type: "step-start" }]),
    ]);
    expect(out).toHaveLength(CHAT_MAX_MESSAGES - 1);
    expect(out[out.length - 1]?.id).toBe(`id${CHAT_MAX_MESSAGES + 4}`);
  });
});

describe("statusOf", () => {
  it("maps the SDK status and puts waiting approvals first", () => {
    expect(statusOf("submitted", [])).toBe("thinking");
    expect(statusOf("streaming", [])).toBe("streaming");
    expect(statusOf("error", [])).toBe("error");
    expect(statusOf("ready", [])).toBe("idle");
    expect(statusOf(null, [])).toBe("idle");
    const waiting = [
      message("assistant", [{ type: "tool-x", state: "approval-requested" }]),
    ];
    expect(statusOf("ready", waiting)).toBe("awaiting-approval");
  });
});

describe("offeredModels", () => {
  const models = [
    { id: "a", provider: "openai", label: "A" },
    { id: "b", provider: "anthropic", label: "B" },
    { id: "c", provider: "cli-claude", label: "C" },
  ] as ModelInfo[];
  const providers = [
    { id: "openai", label: "OpenAI" },
    { id: "cli-claude", label: "Claude Code" },
  ] as ProviderInfo[];

  it("offers usable models with the selection first", () => {
    const usable = (p: string) => p !== "anthropic";
    expect(
      offeredModels(models, providers, usable, {
        id: "c",
        label: "C",
        provider: "cli-claude",
      }),
    ).toEqual([
      { id: "c", label: "C", provider: "Claude Code" },
      { id: "a", label: "A", provider: "OpenAI" },
    ]);
  });

  it("offers each model once, starred catalogue models included", () => {
    const starred = [
      { id: "cli-codex::gpt-6.1-sol", provider: "cli-claude", label: "GPT-6.1-Sol" },
      { id: "a", provider: "openai", label: "A" },
    ] as ModelInfo[];
    expect(
      offeredModels([...starred, ...models], providers, (p) => p !== "anthropic", {
        id: "a",
        label: "A",
        provider: "openai",
      }).map((m) => m.id),
    ).toEqual(["a", "cli-codex::gpt-6.1-sol", "c"]);
  });

  it("caps the list", () => {
    expect(offeredModels(models, providers, () => true, null, 2)).toHaveLength(
      2,
    );
  });
});

describe("images", () => {
  it("recognises images by their bytes only", () => {
    expect(sniffImage(PNG)).toBe("image/png");
    expect(
      sniffImage(
        new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]),
      ),
    ).toBe("image/jpeg");
    expect(sniffImage(new TextEncoder().encode("GIF89a......"))).toBe(
      "image/gif",
    );
    expect(sniffImage(new TextEncoder().encode("RIFF....WEBPVP8 "))).toBe(
      "image/webp",
    );
    expect(sniffImage(new TextEncoder().encode("RIFF....WAVEfmt "))).toBeNull();
    expect(sniffImage(new TextEncoder().encode("<svg></svg>  "))).toBeNull();
  });

  it("encodes a data URL", () => {
    expect(toDataUrl(new Uint8Array([104, 105]), "image/png")).toBe(
      "data:image/png;base64,aGk=",
    );
  });
});

describe("payloads", () => {
  it("validates a send", () => {
    expect(parseSendPayload({ text: " hi ", uploads: [UPLOAD] })).toEqual({
      sessionId: undefined,
      text: "hi",
      uploads: [UPLOAD],
    });
    expect(refusal(() => parseSendPayload({ text: " " }))).toBe(
      "invalid_payload",
    );
    expect(
      refusal(() => parseSendPayload({ text: "x", uploads: ["../x"] })),
    ).toBe("invalid_payload");
    expect(
      refusal(() => parseSendPayload({ text: "x", sessionId: "a b" })),
    ).toBe("invalid_payload");
    expect(refusal(() => parseSendPayload("nope"))).toBe("invalid_payload");
  });

  it("validates configure and approve", () => {
    expect(parseConfigurePayload({ modelId: "m" })).toEqual({
      agentId: undefined,
      modelId: "m",
    });
    expect(refusal(() => parseConfigurePayload({}))).toBe("invalid_payload");
    expect(parseApprovePayload({ approvalId: "a", approved: false })).toEqual({
      approvalId: "a",
      approved: false,
    });
    expect(
      refusal(() => parseApprovePayload({ approvalId: "a", approved: "yes" })),
    ).toBe("invalid_payload");
  });
});

function deps(overrides: Partial<ChatDeps> = {}): ChatDeps {
  return {
    snapshot: () => ({
      sessions: [
        { id: "s1", title: "One", updatedAt: 1, createdAt: 0 } as never,
        { id: "s2", title: "Two", updatedAt: 2 },
      ],
      activeSessionId: "s1",
      selectedModelId: "m1",
      status: "idle",
      error: null,
    }),
    liveMessages: (id) =>
      id === "s1" ? [message("user", [{ type: "text", text: "live" }])] : null,
    liveStatus: () => null,
    loadMessages: vi.fn(async () => [
      message("assistant", [{ type: "text", text: "stored" }]),
    ]),
    agents: () => [{ id: "terax", name: "Terax", description: "Default" }],
    activeAgentId: () => "terax",
    models: () => [{ id: "m1", label: "M1", provider: "P" }],
    switchSession: vi.fn(async () => {}),
    newSession: () => "s3",
    renameSession: vi.fn(),
    deleteSession: vi.fn(),
    send: vi.fn(async () => {}),
    stop: vi.fn(),
    respondToApproval: vi.fn(() => true),
    setAgent: vi.fn(),
    settle: vi.fn(async () => {}),
    setModel: vi.fn(),
    canSendImages: () => true,
    readUpload: vi.fn(async () => PNG.buffer.slice(0)),
    ...overrides,
  };
}

describe("createChatCommands", () => {
  it("answers the state of the active or the asked session", async () => {
    const d = deps();
    const handlers = createChatCommands(d);
    const active = await runRemoteHandler(handlers, "remote.chat.state", {});
    expect(active).toMatchObject({
      ok: true,
      value: { sessionId: "s1", modelId: "m1" },
    });
    const other = await runRemoteHandler(handlers, "remote.chat.state", {
      sessionId: "s2",
    });
    expect(other).toMatchObject({
      ok: true,
      value: {
        sessionId: "s2",
        messages: [{ parts: [{ text: "stored" }] }],
        status: "idle",
      },
    });
  });

  it("sends text and uploaded images to the session, switching to it first", async () => {
    const d = deps();
    const result = await runRemoteHandler(
      createChatCommands(d),
      "remote.chat.send",
      {
        sessionId: "s2",
        text: "look",
        uploads: [UPLOAD],
      },
    );
    expect(result).toEqual({ ok: true, value: { sessionId: "s2" } });
    expect(d.switchSession).toHaveBeenCalledWith("s2");
    const [, parts] = vi.mocked(d.send).mock.calls[0];
    expect(parts[0]).toEqual({ type: "text", text: "look" });
    expect(parts[1]).toMatchObject({ type: "file", mediaType: "image/png" });
    expect(
      (parts[1] as { url: string }).url.startsWith("data:image/png;base64,"),
    ).toBe(true);
  });

  it("refuses a non-image upload, an unknown session and a busy chat", async () => {
    const wav = new TextEncoder().encode("RIFF....WAVEfmt ").buffer;
    const notImage = await runRemoteHandler(
      createChatCommands(deps({ readUpload: async () => wav })),
      "remote.chat.send",
      { text: "x", uploads: [UPLOAD] },
    );
    expect(notImage).toMatchObject({
      ok: false,
      error: { code: "command_failed" },
    });
    const unknown = await runRemoteHandler(
      createChatCommands(deps()),
      "remote.chat.send",
      {
        sessionId: "gone",
        text: "x",
      },
    );
    expect(unknown).toMatchObject({ ok: false });
    const busy = deps({
      snapshot: () => ({
        sessions: [{ id: "s1", title: "One", updatedAt: 1 }],
        activeSessionId: "s1",
        selectedModelId: "m1",
        status: "streaming",
        error: null,
      }),
    });
    expect(
      await runRemoteHandler(createChatCommands(busy), "remote.chat.send", {
        text: "x",
      }),
    ).toMatchObject({
      ok: false,
    });
    expect(busy.send).not.toHaveBeenCalled();
  });

  it("configures only known agents and offered models, the model after the agent", async () => {
    const d = deps();
    const handlers = createChatCommands(d);
    expect(
      await runRemoteHandler(handlers, "remote.chat.configure", {
        agentId: "terax",
        modelId: "m1",
      }),
    ).toMatchObject({ ok: true });
    expect(vi.mocked(d.settle).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(d.setModel).mock.invocationCallOrder[0],
    );
    expect(
      await runRemoteHandler(handlers, "remote.chat.configure", {
        modelId: "evil",
      }),
    ).toMatchObject({
      ok: false,
    });
    expect(
      await runRemoteHandler(handlers, "remote.chat.configure", {
        agentId: "nope",
      }),
    ).toMatchObject({
      ok: false,
    });
  });

  it("approves only what is waiting, and creates sessions", async () => {
    const d = deps({ respondToApproval: () => false });
    const handlers = createChatCommands(d);
    expect(
      await runRemoteHandler(handlers, "remote.chat.approve", {
        approvalId: "x",
        approved: true,
      }),
    ).toMatchObject({ ok: false });
    expect(
      await runRemoteHandler(handlers, "remote.chat.new", undefined),
    ).toEqual({
      ok: true,
      value: { sessionId: "s3" },
    });
    expect(
      await runRemoteHandler(handlers, "remote.chat.stop", undefined),
    ).toEqual({ ok: true, value: {} });
    expect(
      await runRemoteHandler(handlers, "remote.unknown", undefined),
    ).toBeNull();
  });

  it("switches, renames and deletes only known conversations", async () => {
    let active = "s1";
    const d = deps({
      snapshot: () => ({
        sessions: [
          { id: "s1", title: "One", updatedAt: 1 },
          { id: "s2", title: "Two", updatedAt: 2 },
        ],
        activeSessionId: active,
        selectedModelId: "m1",
        status: "idle",
        error: null,
      }),
      switchSession: vi.fn(async (id: string) => {
        active = id;
      }),
      deleteSession: vi.fn(() => {
        active = "s2";
      }),
    });
    const handlers = createChatCommands(d);
    expect(
      await runRemoteHandler(handlers, "remote.chat.switch", {
        sessionId: "s2",
      }),
    ).toEqual({ ok: true, value: { sessionId: "s2" } });
    expect(
      await runRemoteHandler(handlers, "remote.chat.switch", {
        sessionId: "gone",
      }),
    ).toMatchObject({ ok: false });

    expect(
      await runRemoteHandler(handlers, "remote.chat.rename", {
        sessionId: "s1",
        title: "  Release notes  ",
      }),
    ).toEqual({ ok: true, value: {} });
    expect(d.renameSession).toHaveBeenCalledWith("s1", "Release notes");
    expect(
      await runRemoteHandler(handlers, "remote.chat.rename", {
        sessionId: "s1",
        title: "   ",
      }),
    ).toMatchObject({ ok: false, error: { code: "invalid_payload" } });

    expect(
      await runRemoteHandler(handlers, "remote.chat.delete", {
        sessionId: "s1",
      }),
    ).toEqual({ ok: true, value: { sessionId: "s2" } });
    expect(d.deleteSession).toHaveBeenCalledWith("s1");
    expect(
      await runRemoteHandler(handlers, "remote.chat.delete", {
        sessionId: "../x",
      }),
    ).toMatchObject({ ok: false, error: { code: "invalid_payload" } });
  });
});
