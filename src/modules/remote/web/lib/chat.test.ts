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
  sourceHost,
  speechText,
  toolStatus,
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
      { kind: "text", text: "Look \n\nhere", key: "m:2" },
      {
        kind: "tool",
        name: "bash",
        state: "waiting",
        summary: "rm -rf build",
        approvalId: "a1",
        error: null,
        key: "m:5",
      },
    ]);
  });

  it("keeps reasoning, files and failed tools, and cites sources once at the end", () => {
    const message: RemoteChatMessage = {
      id: "m",
      role: "assistant",
      parts: [
        { type: "reasoning", text: "Check the docs." },
        { type: "source", url: "https://docs.rs/a", title: "a" },
        { type: "text", text: "Done." },
        { type: "source", url: "https://docs.rs/a", title: "a" },
        { type: "file", mediaType: "application/pdf", name: "x.pdf" },
        {
          type: "tool",
          name: "bash",
          state: "output-error",
          approvalId: null,
          summary: "false",
          error: "exit 1",
        },
      ],
    };
    expect(messageBlocks(message).map((b) => b.kind)).toEqual([
      "reasoning",
      "text",
      "file",
      "tool",
      "sources",
    ]);
    const blocks = messageBlocks(message);
    const sources = blocks[blocks.length - 1];
    expect(sources).toMatchObject({ sources: [{ url: "https://docs.rs/a" }] });
    expect(toolStatus("output-error")).toEqual({
      label: "Failed",
      tone: "err",
    });
    expect(sourceHost("https://www.example.com/x")).toBe("example.com");
  });

  it("reads Markdown aloud without its marks or code", () => {
    const spoken = speechText(
      [
        "## Plan",
        "",
        "1. Run **the build** with `pnpm build`.",
        "2. See [the docs](https://example.com).",
        "",
        "```bash",
        "rm -rf node_modules",
        "```",
        "",
        "| Name | Value |",
        "| --- | --- |",
        "| a | 1 |",
      ].join("\n"),
    );
    expect(spoken).toContain("Plan");
    expect(spoken).toContain("the build");
    expect(spoken).toContain("the docs");
    expect(spoken).not.toMatch(/\*\*|##|\]\(|```|rm -rf|---/);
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
