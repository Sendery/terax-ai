import type { RemoteChatMessage } from "@/modules/remote/lib/protocol";
import {
  agentInitial,
  CHAT_BUSY_POLL_MS,
  CHAT_IDLE_POLL_MS,
  chatPollMs,
  messageBlocks,
  messageText,
  modelBadge,
  newFinishedReplies,
} from "@/modules/remote/web/lib/chat";
import { describe, expect, it } from "vitest";

const reply = (id: string, text: string): RemoteChatMessage => ({
  id,
  role: "assistant",
  parts: [{ type: "text", text }],
});

describe("chat projection", () => {
  it("polls fast only while the agent is busy", () => {
    expect(chatPollMs("streaming")).toBe(CHAT_BUSY_POLL_MS);
    expect(chatPollMs("thinking")).toBe(CHAT_BUSY_POLL_MS);
    expect(chatPollMs("awaiting-approval")).toBe(CHAT_BUSY_POLL_MS);
    expect(chatPollMs("idle")).toBe(CHAT_IDLE_POLL_MS);
    expect(chatPollMs("error")).toBe(CHAT_IDLE_POLL_MS);
    expect(chatPollMs(null)).toBe(CHAT_IDLE_POLL_MS);
  });

  it("joins a message's text parts", () => {
    const message: RemoteChatMessage = {
      id: "m",
      role: "assistant",
      parts: [
        { type: "text", text: "First." },
        {
          type: "tool",
          name: "read",
          state: "done",
          approvalId: null,
          summary: null,
        },
        { type: "text", text: " Second. " },
      ],
    };
    expect(messageText(message)).toBe("First.\n\nSecond.");
  });

  it("groups parts into blocks", () => {
    const message: RemoteChatMessage = {
      id: "m",
      role: "user",
      parts: [
        { type: "image", mediaType: "image/png" },
        { type: "image", mediaType: "image/jpeg" },
        { type: "text", text: "Look " },
        { type: "text", text: "here" },
        { type: "text", text: "  " },
        {
          type: "tool",
          name: "bash",
          state: "waiting",
          approvalId: "a1",
          summary: "rm -rf build",
        },
      ],
    };
    expect(messageBlocks(message)).toEqual([
      { kind: "images", count: 2, key: "m:0" },
      { kind: "text", text: "Look here", key: "m:2" },
      {
        kind: "tool",
        name: "bash",
        state: "waiting",
        summary: "rm -rf build",
        approvalId: "a1",
        key: "m:5",
      },
    ]);
  });

  it("finds replies that finished since the last look", () => {
    const first = newFinishedReplies(
      { messages: [reply("a", "old")], status: "idle" },
      null,
    );
    expect(first.replies).toEqual([]);

    const streaming = newFinishedReplies(
      {
        messages: [reply("a", "old"), reply("b", "partial")],
        status: "streaming",
      },
      first.seen,
    );
    expect(streaming.replies).toEqual([]);

    const done = newFinishedReplies(
      { messages: [reply("a", "old"), reply("b", "complete")], status: "idle" },
      streaming.seen,
    );
    expect(done.replies.map((m) => m.id)).toEqual(["b"]);

    const again = newFinishedReplies(
      { messages: [reply("a", "old"), reply("b", "complete")], status: "idle" },
      done.seen,
    );
    expect(again.replies).toEqual([]);
  });

  it("shortens agents and models for the agents button", () => {
    expect(agentInitial("Revisor")).toBe("R");
    expect(agentInitial("  pi")).toBe("P");
    expect(agentInitial(null)).toBe("π");
    expect(modelBadge("Opus 5.5")).toBe("O5.5");
    expect(modelBadge("GPT-5 mini")).toBe("G5M");
    expect(modelBadge("claude-sonnet-4")).toBe("CS4");
    expect(modelBadge("")).toBe("?");
  });
});
