import type { AgentSession, SessionDigest } from "@/modules/agents/lib/types";
import type { Tab } from "@/modules/tabs";
import { describe, expect, it, vi } from "vitest";
import {
  REMOTE_INPUT_MAX_CHARS,
  REMOTE_INPUT_PASTE_MAX_CHARS,
  REMOTE_KEYS,
  REMOTE_SUBMIT_DELAY_MS,
} from "./protocol";
import {
  createRemoteCommands,
  encodeRemoteInput,
  parsePastePayload,
  projectRemoteAgents,
  type RemoteCommandDeps,
} from "./remoteCommands";

function terminal(
  id: number,
  leafId: number,
  extra: Record<string, unknown> = {},
): Tab {
  return {
    id,
    kind: "terminal",
    spaceId: "default",
    title: "shell",
    cwd: `/work/${id}`,
    paneTree: { kind: "leaf", id: leafId, cwd: `/work/${id}` },
    activeLeafId: leafId,
    ...extra,
  } as Tab;
}

function session(leafId: number, extra: Partial<AgentSession> = {}) {
  return {
    leafId,
    tabId: 1,
    agent: "claude",
    status: "working",
    startedAt: 1000,
    lastActivityAt: 2000,
    attentionSince: null,
    lastSignal: "working",
    lastReason: null,
    sessionId: null,
    ptyId: leafId,
    integration: "claude-hook",
    harness: "claude",
    ...extra,
  } as AgentSession;
}

function digest(extra: Partial<SessionDigest> = {}): SessionDigest {
  return {
    sessionId: null,
    name: null,
    recap: null,
    recapAt: null,
    lastReply: null,
    lastReplyAt: null,
    goal: null,
    pendingQuestion: null,
    prs: [],
    artifacts: [],
    tasks: [],
    ...extra,
  };
}

function setup(tabs: Tab[], overrides: Partial<RemoteCommandDeps> = {}) {
  const state = { tabs };
  const deps: RemoteCommandDeps = {
    getTabs: () => state.tabs,
    isMounted: () => true,
    whenReady: vi.fn(async () => {}),
    write: vi.fn(() => true),
    encodeKey: vi.fn(async () => null),
    paste: vi.fn(() => true),
    takesPaste: vi.fn(() => true),
    sleep: vi.fn(async () => {}),
    uploadPath: vi.fn(
      async (id: string) => `/cache/remote/files/${id}-shot.png`,
    ),
    getSessions: () => ({}),
    getDigests: () => ({}),
    requestFlow: vi.fn(() => null),
    traceAllowed: () => false,
    readTrace: vi.fn(async () => ({ events: [] })),
    readBuffer: vi.fn(async () => "one\ntwo\nthree"),
    screenOf: () => ({ cols: 120, rows: 40, cursorRow: 2 }),
    ...overrides,
  };
  return { state, deps, commands: createRemoteCommands(deps) };
}

function errorOf(payload: unknown): { code: string; message: string } {
  try {
    encodeRemoteInput(payload);
  } catch (error) {
    return error as { code: string; message: string };
  }
  throw new Error("expected a refusal");
}

describe("encodeRemoteInput", () => {
  const typed = (leafId: number, text: string, enter = false) => ({
    leafId,
    key: null,
    typed: text,
    paste: null,
    enter,
  });

  it("types one line as is and presses Enter after it on submit", () => {
    expect(encodeRemoteInput({ leafId: 3, text: "ls -la" })).toEqual(
      typed(3, "ls -la"),
    );
    expect(
      encodeRemoteInput({ leafId: 3, text: "ls -la", submit: true }),
    ).toEqual(typed(3, "ls -la", true));
  });

  it("lets an empty submit stand for a bare Enter", () => {
    expect(encodeRemoteInput({ leafId: 3, text: "", submit: true })).toEqual(
      typed(3, "", true),
    );
    expect(errorOf({ leafId: 3, text: "" }).code).toBe("invalid_payload");
  });

  it("names every key the bridge knows", () => {
    for (const key of Object.keys(REMOTE_KEYS)) {
      expect(encodeRemoteInput({ leafId: 1, key })).toEqual({
        leafId: 1,
        key,
        typed: "",
        paste: null,
        enter: false,
      });
    }
    expect(REMOTE_KEYS.escape).toBe("\x1b");
    expect(REMOTE_KEYS["ctrl-c"]).toBe("\x03");
    expect(REMOTE_KEYS.up).toBe("\x1b[A");
  });

  it("makes several lines one paste, whatever their line breaks", () => {
    expect(
      encodeRemoteInput({
        leafId: 1,
        text: "for f in *; do\r\n\techo $f\rdone\n\n",
        submit: true,
      }),
    ).toEqual({
      leafId: 1,
      key: null,
      typed: "",
      paste: "for f in *; do\n\techo $f\ndone",
      enter: true,
    });
    // A single line with a trailing break is just that line.
    expect(encodeRemoteInput({ leafId: 1, text: "pwd\n" })).toEqual(
      typed(1, "pwd"),
    );
    expect(errorOf({ leafId: 1, text: "\n\n" }).code).toBe("invalid_payload");
  });

  it("refuses control characters smuggled in as text", () => {
    for (const text of ["\x1b[2J", "a\tb", "a\x7f", "\x00", "a\nb\x1b[201~"]) {
      expect(errorOf({ leafId: 1, text }).code, JSON.stringify(text)).toBe(
        "invalid_payload",
      );
    }
  });

  it("refuses anything that is not exactly one of text or key", () => {
    for (const payload of [
      null,
      "ls",
      {},
      { leafId: 1 },
      { leafId: 1, text: "a", key: "enter" },
      { leafId: 1, key: "f13" },
      { leafId: 1, key: "toString" },
      { leafId: 1, key: "enter", submit: true },
      { leafId: 1, text: 7 },
      { leafId: 1, text: "a", submit: "yes" },
      { leafId: "1", text: "a" },
      { leafId: 1.5, text: "a" },
      { leafId: -1, text: "a" },
    ]) {
      expect(errorOf(payload).code, JSON.stringify(payload)).toBe(
        "invalid_payload",
      );
    }
  });

  it("caps the text length", () => {
    const atCap = "a".repeat(REMOTE_INPUT_MAX_CHARS);
    expect(encodeRemoteInput({ leafId: 1, text: atCap }).typed).toBe(atCap);
    expect(errorOf({ leafId: 1, text: `${atCap}a` }).code).toBe(
      "invalid_payload",
    );
    const paste = `a\n${"b".repeat(REMOTE_INPUT_PASTE_MAX_CHARS - 2)}`;
    expect(encodeRemoteInput({ leafId: 1, text: paste }).paste).toBe(paste);
    expect(errorOf({ leafId: 1, text: `${paste}c` }).code).toBe(
      "invalid_payload",
    );
  });
});

describe("remote.terminal.input", () => {
  it("writes to a started public pane", async () => {
    const { commands, deps } = setup([terminal(1, 10)]);
    const result = await commands.call("remote.terminal.input", {
      leafId: 10,
      key: "ctrl-c",
    });

    expect(result).toEqual({ ok: true, value: { leafId: 10, tabId: 1 } });
    expect(deps.write).toHaveBeenCalledWith(10, "\x03");
  });

  it("sends a key as the pane's encoder writes it for the current modes", async () => {
    const { commands, deps } = setup([terminal(1, 10)], {
      encodeKey: vi.fn(async () => "\x1b[9;2u"),
    });
    await commands.call("remote.terminal.input", {
      leafId: 10,
      key: "shift-tab",
    });

    expect(deps.encodeKey).toHaveBeenCalledWith(10, "shift-tab");
    expect(deps.write).toHaveBeenCalledWith(10, "\x1b[9;2u");
  });

  it("falls back to the plain bytes when the pane cannot encode keys", async () => {
    const { commands, deps } = setup([terminal(1, 10)]);
    await commands.call("remote.terminal.input", {
      leafId: 10,
      key: "shift-tab",
    });

    expect(deps.write).toHaveBeenCalledWith(10, "\x1b[Z");
  });

  it("types the text, waits, then presses Enter as its own key", async () => {
    const order: string[] = [];
    const { commands, deps } = setup([terminal(1, 10)], {
      write: vi.fn((_leaf: number, data: string) => {
        order.push(`write ${JSON.stringify(data)}`);
        return true;
      }),
      sleep: vi.fn(async (ms: number) => {
        order.push(`sleep ${ms}`);
      }),
      encodeKey: vi.fn(async () => "\x1b[13u"),
    });
    const result = await commands.call("remote.terminal.input", {
      leafId: 10,
      text: "ls",
      submit: true,
    });

    expect(result).toEqual({ ok: true, value: { leafId: 10, tabId: 1 } });
    expect(order).toEqual([
      'write "ls"',
      `sleep ${REMOTE_SUBMIT_DELAY_MS}`,
      'write "\\u001b[13u"',
    ]);
    expect(deps.encodeKey).toHaveBeenCalledWith(10, "enter");
    expect(deps.encodeKey).not.toHaveBeenCalledWith(10, "l");
  });

  it("presses a bare Enter at once", async () => {
    const { commands, deps } = setup([terminal(1, 10)]);
    await commands.call("remote.terminal.input", {
      leafId: 10,
      text: "",
      submit: true,
    });

    expect(deps.sleep).not.toHaveBeenCalled();
    expect(deps.write).toHaveBeenCalledTimes(1);
    expect(deps.write).toHaveBeenCalledWith(10, "\r");
  });

  it("pastes several lines as one, then presses Enter", async () => {
    const { commands, deps } = setup([terminal(1, 10)]);
    await commands.call("remote.terminal.input", {
      leafId: 10,
      text: "echo one\necho two",
      submit: true,
    });

    expect(deps.paste).toHaveBeenCalledWith(10, "echo one\necho two");
    expect(deps.sleep).toHaveBeenCalledWith(REMOTE_SUBMIT_DELAY_MS);
    expect(deps.write).toHaveBeenCalledTimes(1);
    expect(deps.write).toHaveBeenCalledWith(10, "\r");
  });

  it("never pastes several lines into a program that would run each one", async () => {
    const { commands, deps } = setup([terminal(1, 10)], {
      takesPaste: vi.fn(() => false),
    });
    const result = await commands.call("remote.terminal.input", {
      leafId: 10,
      text: "rm -i a\nrm -i b",
      submit: true,
    });

    expect(result).toMatchObject({
      ok: false,
      error: { code: "command_failed" },
    });
    expect(deps.paste).not.toHaveBeenCalled();
    expect(deps.write).not.toHaveBeenCalled();
  });

  it("does not press Enter in a pane that turned private meanwhile", async () => {
    const { commands, deps, state } = setup([terminal(1, 10)], {
      sleep: vi.fn(async () => {
        state.tabs = [terminal(1, 10, { private: true })];
      }),
    });
    const result = await commands.call("remote.terminal.input", {
      leafId: 10,
      text: "ls",
      submit: true,
    });

    expect(result.ok).toBe(false);
    expect(deps.write).toHaveBeenCalledTimes(1);
    expect(deps.write).toHaveBeenCalledWith(10, "ls");
  });

  it("never writes to a private pane", async () => {
    const { commands, deps } = setup([terminal(1, 10, { private: true })]);
    const result = await commands.call("remote.terminal.input", {
      leafId: 10,
      text: "whoami",
      submit: true,
    });

    expect(result.ok).toBe(false);
    expect(deps.write).not.toHaveBeenCalled();
  });

  it("does not write to a pane that turned private while it got ready", async () => {
    const { commands, deps, state } = setup([terminal(1, 10)], {
      whenReady: vi.fn(async () => {
        state.tabs = [terminal(1, 10, { private: true })];
      }),
    });
    const result = await commands.call("remote.terminal.input", {
      leafId: 10,
      text: "whoami",
    });

    expect(result.ok).toBe(false);
    expect(deps.write).not.toHaveBeenCalled();
  });

  it("refuses a pane that is missing, cold or not mounted", async () => {
    const missing = setup([terminal(1, 10)]);
    expect(
      (
        await missing.commands.call("remote.terminal.input", {
          leafId: 99,
          text: "a",
        })
      ).ok,
    ).toBe(false);

    const cold = setup([terminal(1, 10, { cold: true })]);
    expect(
      (
        await cold.commands.call("remote.terminal.input", {
          leafId: 10,
          text: "a",
        })
      ).ok,
    ).toBe(false);
    expect(cold.deps.write).not.toHaveBeenCalled();

    const unmounted = setup([terminal(1, 10)], { isMounted: () => false });
    expect(
      (
        await unmounted.commands.call("remote.terminal.input", {
          leafId: 10,
          text: "a",
        })
      ).ok,
    ).toBe(false);
    expect(unmounted.deps.write).not.toHaveBeenCalled();
  });

  it("reports a pane that does not accept the write", async () => {
    const { commands } = setup([terminal(1, 10)], {
      write: vi.fn(() => false),
    });
    const result = await commands.call("remote.terminal.input", {
      leafId: 10,
      text: "a",
    });

    expect(result).toMatchObject({
      ok: false,
      error: { code: "command_failed" },
    });
  });

  it("answers an unknown remote command without throwing", async () => {
    const { commands } = setup([terminal(1, 10)]);
    expect(await commands.call("remote.shell", {})).toMatchObject({
      ok: false,
      error: { code: "unknown_command" },
    });
  });
});

describe("projectRemoteAgents", () => {
  it("lists waiting agents first, then the most recently active", () => {
    const tabs = [terminal(1, 10), terminal(2, 20), terminal(3, 30)];
    const rows = projectRemoteAgents(
      tabs,
      {
        10: session(10, { lastActivityAt: 5000 }),
        20: session(20, {
          status: "waiting",
          lastReason: "question",
          lastActivityAt: 1000,
        }),
        30: session(30, { lastActivityAt: 9000 }),
      },
      {},
    );

    expect(rows.map((row) => row.leafId)).toEqual([20, 30, 10]);
    expect(rows[0]).toMatchObject({
      tabId: 2,
      status: "waiting",
      reason: "question",
    });
  });

  it("leaves out agents in private terminals and panes without a session", () => {
    const tabs = [
      terminal(1, 10, { private: true }),
      terminal(2, 20),
      terminal(3, 30),
    ];
    const rows = projectRemoteAgents(
      tabs,
      { 10: session(10), 20: session(20) },
      { 10: digest({ recap: "secret work" }) },
    );

    expect(rows.map((row) => row.leafId)).toEqual([20]);
    expect(JSON.stringify(rows)).not.toContain("secret work");
  });

  it("carries the digest, flattened and bounded", () => {
    const rows = projectRemoteAgents(
      [terminal(1, 10)],
      { 10: session(10) },
      {
        10: digest({
          name: "Companion app",
          recap: `line one\n\n  line two ${"x".repeat(2000)}`,
          pendingQuestion: "Deploy now?",
          tasks: Array.from({ length: 20 }, (_, i) => ({
            kind: "subagent" as const,
            label: `task ${i}`,
            startedAt: i,
          })),
          prs: [{ number: 7, url: "https://example.test/pr/7", repo: "a/b" }],
        }),
      },
    );
    const [row] = rows;

    expect(row.name).toBe("Companion app");
    expect(row.pendingQuestion).toBe("Deploy now?");
    expect(row.recap?.startsWith("line one line two ")).toBe(true);
    expect(row.recap?.length).toBe(600);
    expect(row.tasks).toHaveLength(8);
    expect(row.tasks[0]).toEqual({ kind: "subagent", label: "task 0" });
    expect(row.prs).toEqual([{ number: 7, url: "https://example.test/pr/7" }]);
  });

  it("serves the projection through remote.agents", async () => {
    const { commands } = setup([terminal(1, 10)], {
      getSessions: () => ({ 10: session(10) }),
    });
    const result = await commands.call("remote.agents", undefined);

    expect(result).toMatchObject({
      ok: true,
      value: { agents: [{ leafId: 10 }] },
    });
  });
});

describe("remote Agent Flow commands", () => {
  it("reports a feed that is still warming up", async () => {
    const { commands, deps } = setup([terminal(1, 10)]);
    const result = await commands.call("remote.flow.snapshot", {
      refresh: true,
    });

    expect(result).toEqual({
      ok: true,
      value: { snapshot: null, warming: true },
    });
    expect(deps.requestFlow).toHaveBeenCalledWith(true);
  });

  it("asks for a refresh only when the phone says so", async () => {
    const { commands, deps } = setup([terminal(1, 10)], {
      requestFlow: vi.fn(() => ({ data: { runs: [] } })),
    });
    const result = await commands.call("remote.flow.snapshot", {
      refresh: "yes",
    });

    expect(deps.requestFlow).toHaveBeenCalledWith(false);
    expect(result).toMatchObject({ ok: true, value: { warming: false } });
  });

  it("reads a trace only for a session in the shared flow", async () => {
    const readTrace = vi.fn(async () => ({ events: [1] }));
    const allowed = setup([terminal(1, 10)], {
      traceAllowed: (provider, id) => provider === "claude" && id === "abc",
      readTrace,
    });
    expect(
      await allowed.commands.call("remote.flow.trace", {
        provider: "claude",
        id: "abc",
        offset: 0,
      }),
    ).toEqual({ ok: true, value: { events: [1] } });

    const refused = await allowed.commands.call("remote.flow.trace", {
      provider: "claude",
      id: "other",
      offset: 0,
    });
    expect(refused).toMatchObject({
      ok: false,
      error: { code: "command_failed" },
    });
    expect(readTrace).toHaveBeenCalledTimes(1);
  });

  it("refuses malformed trace requests before checking access", async () => {
    const traceAllowed = vi.fn(() => true);
    const { commands } = setup([terminal(1, 10)], { traceAllowed });
    for (const payload of [
      null,
      { provider: "Claude", id: "a", offset: 0 },
      { provider: "claude", id: "", offset: 0 },
      { provider: "claude", id: "a".repeat(129), offset: 0 },
      { provider: "claude", id: "a", offset: -1 },
      { provider: "claude", id: "a", offset: 1.5 },
      { provider: "claude", id: "a" },
    ]) {
      expect(
        await commands.call("remote.flow.trace", payload),
        JSON.stringify(payload),
      ).toMatchObject({ ok: false, error: { code: "invalid_payload" } });
    }
    expect(traceAllowed).not.toHaveBeenCalled();
  });
});

describe("remote.terminal.read", () => {
  it("returns the text with the grid the desktop draws it in", async () => {
    const { commands, deps } = setup([terminal(1, 10)]);
    const result = await commands.call("remote.terminal.read", {
      leafId: 10,
      lines: 2,
    });

    expect(result).toEqual({
      ok: true,
      value: {
        leafId: 10,
        tabId: 1,
        text: "two\nthree",
        truncated: true,
        cols: 120,
        rows: 40,
        cursorRow: 2,
      },
    });
    expect(deps.readBuffer).toHaveBeenCalledWith(10, 2);
  });

  it("reports an unknown grid as null rather than guessing", async () => {
    const { commands } = setup([terminal(1, 10)], { screenOf: () => null });
    const result = await commands.call("remote.terminal.read", { leafId: 10 });

    expect(result).toMatchObject({
      ok: true,
      value: { cols: null, rows: null, cursorRow: null, truncated: false },
    });
  });

  it("never reads a private, cold or unmounted pane", async () => {
    for (const [tabs, overrides] of [
      [[terminal(1, 10, { private: true })], {}],
      [[terminal(1, 10, { cold: true })], {}],
      [[terminal(1, 10)], { isMounted: () => false }],
    ] as const) {
      const readBuffer = vi.fn(async () => "secret");
      const { commands } = setup([...tabs], { ...overrides, readBuffer });
      const result = await commands.call("remote.terminal.read", {
        leafId: 10,
      });
      expect(result.ok).toBe(false);
      expect(readBuffer).not.toHaveBeenCalled();
    }
  });

  it("does not return text from a pane that turned private while it was read", async () => {
    const { commands, state } = setup([terminal(1, 10)], {
      readBuffer: vi.fn(async () => {
        state.tabs = [terminal(1, 10, { private: true })];
        return "secret";
      }),
    });
    const result = await commands.call("remote.terminal.read", { leafId: 10 });

    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it("refuses malformed requests", async () => {
    const { commands } = setup([terminal(1, 10)]);
    for (const payload of [
      null,
      {},
      { leafId: "10" },
      { leafId: 10, lines: 0 },
      { leafId: 10, lines: 2001 },
      { leafId: 10, lines: 1.5 },
    ]) {
      expect(
        await commands.call("remote.terminal.read", payload),
        JSON.stringify(payload),
      ).toMatchObject({ ok: false, error: { code: "invalid_payload" } });
    }
  });
});

describe("remote.terminal.paste", () => {
  const id = "0123456789abcdef0123456789abcdef";

  it("pastes the files' paths the way a drop on the desktop does", async () => {
    const { commands, deps } = setup([terminal(1, 10)]);
    const result = await commands.call("remote.terminal.paste", {
      leafId: 10,
      uploads: [id],
    });

    expect(result).toEqual({ ok: true, value: { leafId: 10, tabId: 1 } });
    expect(deps.uploadPath).toHaveBeenCalledWith(id);
    expect(deps.paste).toHaveBeenCalledWith(
      10,
      `/cache/remote/files/${id}-shot.png `,
    );
  });

  it("never pastes into a private pane", async () => {
    const { commands, deps } = setup([terminal(1, 10, { private: true })]);
    const result = await commands.call("remote.terminal.paste", {
      leafId: 10,
      uploads: [id],
    });

    expect(result.ok).toBe(false);
    expect(deps.paste).not.toHaveBeenCalled();
  });

  it("says so when a file is gone", async () => {
    const { commands, deps } = setup([terminal(1, 10)], {
      uploadPath: vi.fn(async () => {
        throw new Error("expired");
      }),
    });
    const result = await commands.call("remote.terminal.paste", {
      leafId: 10,
      uploads: [id],
    });

    expect(result).toMatchObject({
      ok: false,
      error: { code: "command_failed" },
    });
    expect(deps.paste).not.toHaveBeenCalled();
  });

  it("takes only upload ids", () => {
    for (const uploads of [
      [],
      ["../etc"],
      [id.toUpperCase()],
      Array(11).fill(id),
      "x",
    ])
      expect(() => parsePastePayload({ leafId: 10, uploads })).toThrow();
    expect(parsePastePayload({ leafId: 10, uploads: [id] })).toEqual({
      leafId: 10,
      uploads: [id],
    });
  });
});
