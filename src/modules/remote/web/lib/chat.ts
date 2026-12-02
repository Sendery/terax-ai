import type {
  RemoteChatMessage,
  RemoteChatPart,
  RemoteChatState,
} from "@/modules/remote/lib/protocol";

export const CHAT_BUSY_POLL_MS = 700;
export const CHAT_IDLE_POLL_MS = 4000;

export function isBusy(status: RemoteChatState["status"]): boolean {
  return status !== "idle" && status !== "error";
}

/** Fast while the agent thinks, streams or waits on a tool, slow otherwise. */
export function chatPollMs(status: RemoteChatState["status"] | null): number {
  return status && isBusy(status) ? CHAT_BUSY_POLL_MS : CHAT_IDLE_POLL_MS;
}

/** The readable text of a message: its text parts, in order. */
export function messageText(message: RemoteChatMessage): string {
  return message.parts
    .filter(
      (p): p is Extract<RemoteChatPart, { type: "text" }> => p.type === "text",
    )
    .map((p) => p.text.trim())
    .filter(Boolean)
    .join("\n\n");
}

/** Runs of a message drawn as one block each: text, images, tools. */
export type MessageBlock =
  | { kind: "text"; text: string; key: string }
  | { kind: "images"; count: number; key: string }
  | {
      kind: "tool";
      name: string;
      state: string;
      summary: string | null;
      approvalId: string | null;
      key: string;
    };

export function messageBlocks(message: RemoteChatMessage): MessageBlock[] {
  const blocks: MessageBlock[] = [];
  message.parts.forEach((part, i) => {
    const key = `${message.id}:${i}`;
    const last = blocks[blocks.length - 1];
    if (part.type === "text") {
      if (!part.text.trim()) return;
      if (last?.kind === "text") last.text = `${last.text}${part.text}`;
      else blocks.push({ kind: "text", text: part.text, key });
    } else if (part.type === "image") {
      if (last?.kind === "images") last.count += 1;
      else blocks.push({ kind: "images", count: 1, key });
    } else {
      blocks.push({
        kind: "tool",
        name: part.name,
        state: part.state,
        summary: part.summary,
        approvalId: part.approvalId,
        key,
      });
    }
  });
  return blocks;
}

/**
 * The assistant replies that finished since the page last looked, for
 * reading new replies aloud. A reply counts as finished once the chat is
 * idle again. The first look only records what is there, so opening the chat
 * never reads out old replies.
 */
export function newFinishedReplies(
  state: Pick<RemoteChatState, "messages" | "status">,
  seen: ReadonlySet<string> | null,
): { replies: RemoteChatMessage[]; seen: Set<string> } {
  const ids = new Set(seen ?? []);
  const replies: RemoteChatMessage[] = [];
  const settled = !isBusy(state.status);
  for (const message of state.messages) {
    if (message.role !== "assistant" || ids.has(message.id)) continue;
    if (!settled && message === state.messages[state.messages.length - 1])
      continue;
    ids.add(message.id);
    if (seen !== null && messageText(message)) replies.push(message);
  }
  return { replies, seen: ids };
}

/** The first letter of an agent's name, for the agents button. */
export function agentInitial(name: string | null | undefined): string {
  const letter = (name ?? "").trim().match(/\p{L}|\p{N}/u)?.[0];
  return letter ? letter.toUpperCase() : "π";
}

/**
 * A model's label squeezed into a badge: the first letter of each word and
 * any version number, "Opus 5.5" to "O5.5", "GPT-5 mini" to "G5M".
 */
export function modelBadge(label: string | null | undefined): string {
  const words = (label ?? "")
    .trim()
    .split(/[\s\-_/]+/)
    .filter(Boolean);
  let out = "";
  for (const word of words) {
    if (/^\d/.test(word)) out += word.match(/^[\d.]+/)?.[0] ?? "";
    else out += word[0].toUpperCase();
    const digits = word.match(/\d[\d.]*/);
    if (!/^\d/.test(word) && digits) out += digits[0];
  }
  return out.slice(0, 5) || "?";
}

export const STATUS_LABEL: Record<RemoteChatState["status"], string> = {
  idle: "Ready",
  thinking: "Thinking",
  streaming: "Writing",
  "awaiting-approval": "Waiting for your approval",
  error: "Error",
};
