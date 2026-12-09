import type { ModelInfo, ProviderId, ProviderInfo } from "@/modules/ai/config";
import { summarizeToolInput } from "@/modules/ai/lib/toolSummary";
import type { UIMessage } from "ai";
import {
  clip,
  fail,
  invalid,
  isUploadId,
  optionalString,
  payloadObject,
  type RemoteHandlers,
} from "./commandKit";
import type {
  RemoteChatMessage,
  RemoteChatPart,
  RemoteChatState,
} from "./protocol";

export const CHAT_MAX_MESSAGES = 60;
export const CHAT_MAX_MODELS = 40;
export const CHAT_TEXT_MAX_CHARS = 12_000;
export const CHAT_REASONING_MAX_CHARS = 4_000;
export const CHAT_TITLE_MAX_CHARS = 120;
const TOOL_ERROR_MAX_CHARS = 400;
const SOURCE_URL_MAX_CHARS = 2_000;
export const CHAT_SEND_MAX_CHARS = 20_000;
export const CHAT_MAX_IMAGES = 8;
const SESSION_ID_MAX_CHARS = 128;
const AGENT_DESCRIPTION_MAX_CHARS = 200;

type ChatStatus = RemoteChatState["status"];
/** `Chat.status` of the AI SDK. */
export type SdkChatStatus = "submitted" | "streaming" | "ready" | "error";

type AnyPart = { type: string } & Record<string, unknown>;

function toolPart(part: AnyPart): RemoteChatPart | null {
  let name: string | null = null;
  if (part.type === "dynamic-tool" && typeof part.toolName === "string")
    name = part.toolName;
  else if (part.type.startsWith("tool-")) name = part.type.slice(5);
  if (!name) return null;
  const state = typeof part.state === "string" ? part.state : "unknown";
  const approval = part.approval as { id?: unknown } | undefined;
  const approvalId =
    state === "approval-requested" && typeof approval?.id === "string"
      ? approval.id
      : null;
  const error =
    state === "output-error" && typeof part.errorText === "string"
      ? clip(part.errorText, TOOL_ERROR_MAX_CHARS)
      : null;
  return {
    type: "tool",
    name,
    state,
    approvalId,
    summary: summarizeToolInput(name, part.input)?.text ?? null,
    ...(error ? { error } : {}),
  };
}

function stringField(part: AnyPart, key: string): string | null {
  const value = part[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** One part as the phone shows it; step markers and data parts are left out. */
export function projectChatPart(raw: unknown): RemoteChatPart | null {
  if (typeof raw !== "object" || raw === null) return null;
  const part = raw as AnyPart;
  if (typeof part.type !== "string") return null;
  if (part.type === "text") {
    const text = typeof part.text === "string" ? part.text : "";
    return text.trim()
      ? { type: "text", text: clip(text, CHAT_TEXT_MAX_CHARS) }
      : null;
  }
  if (part.type === "reasoning") {
    const text = stringField(part, "text");
    return text
      ? { type: "reasoning", text: clip(text, CHAT_REASONING_MAX_CHARS) }
      : null;
  }
  if (part.type === "file") {
    const mediaType = stringField(part, "mediaType") ?? "";
    if (mediaType.startsWith("image/")) return { type: "image", mediaType };
    const name = stringField(part, "filename");
    return {
      type: "file",
      mediaType: mediaType || "application/octet-stream",
      name: name ? clip(name, 120) : null,
    };
  }
  if (part.type === "source-url") {
    const url = stringField(part, "url");
    if (!url || !/^https?:\/\//i.test(url) || url.length > SOURCE_URL_MAX_CHARS)
      return null;
    const title = stringField(part, "title");
    return { type: "source", url, title: title ? clip(title, 160) : null };
  }
  return toolPart(part);
}

export function projectChatMessages(
  messages: readonly UIMessage[],
  limit = CHAT_MAX_MESSAGES,
): RemoteChatMessage[] {
  const out: RemoteChatMessage[] = [];
  for (const message of messages.slice(-limit)) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    const parts = message.parts
      .map(projectChatPart)
      .filter((part): part is RemoteChatPart => part !== null);
    if (parts.length === 0) continue;
    out.push({ id: message.id, role: message.role, parts });
  }
  return out;
}

export function pendingApprovals(messages: readonly UIMessage[]): number {
  let count = 0;
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const part of message.parts)
      if ((part as { state?: unknown }).state === "approval-requested") count++;
  }
  return count;
}

/** Status of a session the desktop is not showing, the way its bridge would. */
export function statusOf(
  status: SdkChatStatus | null,
  messages: readonly UIMessage[],
): ChatStatus {
  if (pendingApprovals(messages) > 0) return "awaiting-approval";
  if (status === "submitted") return "thinking";
  if (status === "streaming") return "streaming";
  if (status === "error") return "error";
  return "idle";
}

/**
 * Models a phone (or an agent through chat.state) may pick: the given entries
 * whose provider needs no key or has one, plus the current selection, each
 * once and capped for a phone list. The caller passes the user's starred
 * models ahead of the built-in list, so catalogue models starred in the
 * desktop picker are offered too.
 */
export function offeredModels(
  models: readonly ModelInfo[],
  providers: readonly ProviderInfo[],
  usable: (provider: ProviderId) => boolean,
  selected: { id: string; label: string; provider: ProviderId } | null,
  max = CHAT_MAX_MODELS,
): RemoteChatState["models"] {
  const label = (id: ProviderId) =>
    providers.find((p) => p.id === id)?.label ?? id;
  const out: RemoteChatState["models"] = [];
  if (selected)
    out.push({
      id: selected.id,
      label: selected.label,
      provider: label(selected.provider),
    });
  const seen = new Set(out.map((m) => m.id));
  for (const model of models) {
    if (out.length >= max) break;
    if (seen.has(model.id) || !usable(model.provider)) continue;
    seen.add(model.id);
    out.push({
      id: model.id,
      label: model.label,
      provider: label(model.provider),
    });
  }
  return out;
}

const IMAGE_SIGNATURES: { mime: string; test: (b: Uint8Array) => boolean }[] = [
  {
    mime: "image/png",
    test: (b) =>
      b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  },
  {
    mime: "image/jpeg",
    test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    mime: "image/gif",
    test: (b) =>
      b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38,
  },
  {
    mime: "image/webp",
    test: (b) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP",
  },
];

function ascii(bytes: Uint8Array, from: number, to: number): string {
  return String.fromCharCode(...bytes.subarray(from, to));
}

/** The image type of an upload by its bytes, or null for anything else. */
export function sniffImage(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  return IMAGE_SIGNATURES.find((s) => s.test(bytes))?.mime ?? null;
}

export function toDataUrl(bytes: Uint8Array, mediaType: string): string {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step)
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  return `data:${mediaType};base64,${btoa(binary)}`;
}

function sessionIdOf(value: unknown): string | undefined {
  const id = optionalString(value, "sessionId", SESSION_ID_MAX_CHARS);
  if (id !== undefined && !/^[\w.:-]+$/.test(id))
    invalid("sessionId is not valid");
  return id;
}

export function parseSendPayload(payload: unknown): {
  sessionId?: string;
  text: string;
  uploads: string[];
} {
  const body = payloadObject(payload);
  const text = optionalString(body.text, "text", CHAT_SEND_MAX_CHARS) ?? "";
  const uploads = body.uploads ?? [];
  if (!Array.isArray(uploads) || !uploads.every(isUploadId))
    invalid("uploads must be upload ids");
  if (uploads.length > CHAT_MAX_IMAGES)
    invalid(`Attach up to ${CHAT_MAX_IMAGES} images per message`);
  if (!text.trim() && uploads.length === 0) invalid("The message is empty");
  return { sessionId: sessionIdOf(body.sessionId), text: text.trim(), uploads };
}

export function parseConfigurePayload(payload: unknown): {
  agentId?: string;
  modelId?: string;
} {
  const body = payloadObject(payload);
  const agentId = optionalString(body.agentId, "agentId", 128);
  const modelId = optionalString(body.modelId, "modelId", 256);
  if (agentId === undefined && modelId === undefined)
    invalid("Give an agentId or a modelId");
  return { agentId, modelId };
}

export function parseApprovePayload(payload: unknown): {
  approvalId: string;
  approved: boolean;
} {
  const body = payloadObject(payload);
  const approvalId = optionalString(body.approvalId, "approvalId", 256);
  if (!approvalId) invalid("approvalId is required");
  if (typeof body.approved !== "boolean") invalid("approved must be a boolean");
  return { approvalId, approved: body.approved };
}

export function parseSessionPayload(payload: unknown): { sessionId: string } {
  const sessionId = sessionIdOf(payloadObject(payload).sessionId);
  if (!sessionId) invalid("sessionId is required");
  return { sessionId };
}

export function parseRenamePayload(payload: unknown): {
  sessionId: string;
  title: string;
} {
  const body = payloadObject(payload);
  const { sessionId } = parseSessionPayload(body);
  const title = optionalString(body.title, "title", CHAT_TITLE_MAX_CHARS)
    ?.replace(/\s+/g, " ")
    .trim();
  if (!title) invalid("title must not be empty");
  return { sessionId, title };
}

export type ChatSnapshot = {
  sessions: { id: string; title: string; updatedAt: number }[];
  activeSessionId: string | null;
  selectedModelId: string;
  /** The desktop's run status, which belongs to its active session. */
  status: ChatStatus;
  error: string | null;
};

export type ChatDeps = {
  snapshot: () => ChatSnapshot;
  /** Messages of a session with a live chat, or null when none is loaded. */
  liveMessages: (sessionId: string) => readonly UIMessage[] | null;
  liveStatus: (sessionId: string) => SdkChatStatus | null;
  loadMessages: (sessionId: string) => Promise<readonly UIMessage[] | null>;
  agents: () => { id: string; name: string; description: string }[];
  activeAgentId: () => string | null;
  models: () => RemoteChatState["models"];
  /** Makes the session the desktop's active one, resolving once it is. */
  switchSession: (sessionId: string) => Promise<void>;
  newSession: () => string;
  renameSession: (sessionId: string, title: string) => void;
  /** Stops the session if it runs and removes it with its messages. */
  deleteSession: (sessionId: string) => void;
  /** Sends as the composer does and opens the chat on the desktop. */
  send: (sessionId: string, parts: unknown[]) => Promise<void>;
  stop: () => void;
  respondToApproval: (approvalId: string, approved: boolean) => boolean;
  setAgent: (agentId: string) => void;
  /** Resolves once the desktop applied the new agent's default model. */
  settle: () => Promise<void>;
  setModel: (modelId: string) => void;
  canSendImages: (modelId: string) => boolean;
  readUpload: (uploadId: string) => Promise<ArrayBuffer>;
};

export function createChatCommands(deps: ChatDeps): RemoteHandlers {
  const known = (sessionId: string) =>
    deps.snapshot().sessions.some((s) => s.id === sessionId);

  async function messagesOf(sessionId: string): Promise<readonly UIMessage[]> {
    return (
      deps.liveMessages(sessionId) ?? (await deps.loadMessages(sessionId)) ?? []
    );
  }

  async function state(payload: unknown): Promise<RemoteChatState> {
    const snap = deps.snapshot();
    const wanted = sessionIdOf(payloadObject(payload).sessionId);
    const sessionId = wanted && known(wanted) ? wanted : snap.activeSessionId;
    const messages = sessionId ? await messagesOf(sessionId) : [];
    const active = sessionId !== null && sessionId === snap.activeSessionId;
    return {
      sessions: snap.sessions.map(({ id, title, updatedAt }) => ({
        id,
        title: clip(title, 120),
        updatedAt,
      })),
      sessionId,
      messages: projectChatMessages(messages),
      status: active
        ? snap.status
        : statusOf(sessionId ? deps.liveStatus(sessionId) : null, messages),
      error: active ? snap.error : null,
      agents: deps.agents().map((a) => ({
        id: a.id,
        name: a.name,
        description: clip(a.description, AGENT_DESCRIPTION_MAX_CHARS),
      })),
      agentId: deps.activeAgentId(),
      models: deps.models(),
      modelId: snap.selectedModelId,
    };
  }

  async function imageParts(uploads: string[]): Promise<unknown[]> {
    const parts: unknown[] = [];
    for (const [index, id] of uploads.entries()) {
      const bytes = new Uint8Array(await deps.readUpload(id));
      const mediaType = sniffImage(bytes);
      if (!mediaType)
        fail("command_failed", "Only images can be attached to a message");
      parts.push({
        type: "file",
        mediaType,
        url: toDataUrl(bytes, mediaType),
        filename: `phone-${index + 1}.${mediaType.slice("image/".length)}`,
      });
    }
    return parts;
  }

  async function send(payload: unknown): Promise<{ sessionId: string }> {
    const request = parseSendPayload(payload);
    const snap = deps.snapshot();
    const sessionId = request.sessionId ?? snap.activeSessionId;
    if (!sessionId || !known(sessionId))
      fail("command_failed", "That chat no longer exists");
    if (request.uploads.length > 0 && !deps.canSendImages(snap.selectedModelId))
      fail("command_failed", "The selected model cannot receive images");
    if (sessionId === snap.activeSessionId) {
      if (snap.status === "thinking" || snap.status === "streaming")
        fail("command_failed", "Terax is still answering; stop it or wait");
    } else {
      await deps.switchSession(sessionId);
    }
    const parts: unknown[] = [];
    if (request.text) parts.push({ type: "text", text: request.text });
    parts.push(...(await imageParts(request.uploads)));
    await deps.send(sessionId, parts);
    return { sessionId };
  }

  async function configure(payload: unknown) {
    const { agentId, modelId } = parseConfigurePayload(payload);
    if (agentId !== undefined) {
      if (!deps.agents().some((a) => a.id === agentId))
        fail("command_failed", "Unknown agent");
      deps.setAgent(agentId);
      // The agent brings its own default model; an explicit one wins after it.
      await deps.settle();
    }
    if (modelId !== undefined) {
      if (!deps.models().some((m) => m.id === modelId))
        fail("command_failed", "That model is not available");
      deps.setModel(modelId);
    }
    return {
      agentId: deps.activeAgentId(),
      modelId: deps.snapshot().selectedModelId,
    };
  }

  return {
    "remote.chat.state": state,
    "remote.chat.send": send,
    "remote.chat.configure": configure,
    "remote.chat.approve": (payload) => {
      const { approvalId, approved } = parseApprovePayload(payload);
      if (!deps.respondToApproval(approvalId, approved))
        fail("command_failed", "No approval is waiting on the desktop");
      return {};
    },
    "remote.chat.stop": () => {
      deps.stop();
      return {};
    },
    "remote.chat.new": () => ({ sessionId: deps.newSession() }),
    "remote.chat.switch": async (payload) => {
      const { sessionId } = parseSessionPayload(payload);
      if (!known(sessionId))
        fail("command_failed", "That chat no longer exists");
      await deps.switchSession(sessionId);
      return { sessionId: deps.snapshot().activeSessionId };
    },
    "remote.chat.rename": (payload) => {
      const { sessionId, title } = parseRenamePayload(payload);
      if (!known(sessionId))
        fail("command_failed", "That chat no longer exists");
      deps.renameSession(sessionId, title);
      return {};
    },
    "remote.chat.delete": (payload) => {
      const { sessionId } = parseSessionPayload(payload);
      if (!known(sessionId))
        fail("command_failed", "That chat no longer exists");
      deps.deleteSession(sessionId);
      return { sessionId: deps.snapshot().activeSessionId };
    },
  };
}
