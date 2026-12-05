import { isSilentSegment, parseDocument } from "@/modules/reader/lib/document";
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

/** Runs of a message drawn as one block each. */
export type MessageBlock =
  | { kind: "text"; text: string; key: string }
  | { kind: "reasoning"; text: string; key: string }
  | { kind: "images"; count: number; key: string }
  | { kind: "file"; name: string | null; mediaType: string; key: string }
  | {
      kind: "sources";
      sources: { url: string; title: string | null }[];
      key: string;
    }
  | {
      kind: "tool";
      name: string;
      state: string;
      summary: string | null;
      approvalId: string | null;
      error: string | null;
      key: string;
    };

export function messageBlocks(message: RemoteChatMessage): MessageBlock[] {
  const blocks: MessageBlock[] = [];
  const sources: { url: string; title: string | null }[] = [];
  message.parts.forEach((part, i) => {
    const key = `${message.id}:${i}`;
    const last = blocks[blocks.length - 1];
    switch (part.type) {
      case "text":
        if (!part.text.trim()) return;
        // Separate parts are separate paragraphs, as the desktop draws them.
        if (last?.kind === "text") last.text = `${last.text}\n\n${part.text}`;
        else blocks.push({ kind: "text", text: part.text, key });
        return;
      case "reasoning":
        if (last?.kind === "reasoning")
          last.text = `${last.text}\n\n${part.text}`;
        else blocks.push({ kind: "reasoning", text: part.text, key });
        return;
      case "image":
        if (last?.kind === "images") last.count += 1;
        else blocks.push({ kind: "images", count: 1, key });
        return;
      case "file":
        blocks.push({
          kind: "file",
          name: part.name,
          mediaType: part.mediaType,
          key,
        });
        return;
      case "source":
        if (!sources.some((s) => s.url === part.url))
          sources.push({ url: part.url, title: part.title });
        return;
      case "tool":
        blocks.push({
          kind: "tool",
          name: part.name,
          state: part.state,
          summary: part.summary,
          approvalId: part.approvalId,
          error: part.error ?? null,
          key,
        });
        return;
    }
  });
  // Cited sources read best together, after the reply.
  if (sources.length)
    blocks.push({ kind: "sources", sources, key: `${message.id}:sources` });
  return blocks;
}

export type ToolTone = "run" | "ok" | "wait" | "err";

/** A tool call's state as a short label and the colour of its bar. */
export function toolStatus(state: string): { label: string; tone: ToolTone } {
  switch (state) {
    case "input-streaming":
      return { label: "Preparing", tone: "run" };
    case "input-available":
      return { label: "Running", tone: "run" };
    case "approval-requested":
      return { label: "Needs your approval", tone: "wait" };
    case "approval-responded":
      return { label: "Answered", tone: "run" };
    case "output-available":
      return { label: "Done", tone: "ok" };
    case "output-error":
      return { label: "Failed", tone: "err" };
    case "output-denied":
      return { label: "Denied", tone: "err" };
    default:
      return { label: state, tone: "run" };
  }
}

/** The host of a URL, for a source chip: "docs.rs" for https://docs.rs/x. */
export function sourceHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * What a reply sounds like read aloud: the Reader's own reading of the
 * Markdown, so marks, link targets and code blocks are not spoken.
 */
export function speechText(markdown: string): string {
  const doc = parseDocument(markdown);
  return doc.segments
    .filter((segment) => !isSilentSegment(segment))
    .map((segment) => segment.text.trim())
    .filter(Boolean)
    .join("\n");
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
