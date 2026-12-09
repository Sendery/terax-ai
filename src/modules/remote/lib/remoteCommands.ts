import type { AgentSession, SessionDigest } from "@/modules/agents/lib/types";
import type { CommandError, CommandResult } from "@/modules/commands";
import type { Tab } from "@/modules/tabs";
import { hasLeaf, leafIds } from "@/modules/terminal/lib/panes";
import { formatDroppedPaths } from "@/modules/terminal/lib/quoteShellPath";
import {
  isRemoteKey,
  REMOTE_PASTE_MAX_FILES,
  REMOTE_INPUT_MAX_CHARS,
  REMOTE_INPUT_PASTE_MAX_CHARS,
  REMOTE_KEYS,
  type RemoteAgent,
  type RemoteAgentsResult,
  type RemoteInputPayload,
  type RemoteInputResult,
  type RemoteKey,
  type RemotePastePayload,
  REMOTE_READ_DEFAULT_LINES,
  REMOTE_READ_MAX_CHARS,
  REMOTE_READ_MAX_LINES,
  REMOTE_SUBMIT_DELAY_MS,
  type RemoteTerminalScreen,
  remoteNotStartedMessage,
} from "./protocol";

export type RemoteCommandDeps = {
  getTabs: () => readonly Tab[];
  isMounted: (leafId: number) => boolean;
  whenReady: (leafId: number) => Promise<void>;
  write: (leafId: number, data: string) => boolean;
  /** A key as the pane's own encoder writes it, or null to send the plain
   *  bytes of REMOTE_KEYS. */
  encodeKey: (leafId: number, key: RemoteKey) => Promise<string | null>;
  /** Bracketed paste into the pane, as a file drop does. */
  paste: (leafId: number, text: string) => boolean;
  /** Whether the pane's program turned bracketed paste on. */
  takesPaste: (leafId: number) => boolean;
  /** Waits between a text and the Enter that submits it. */
  sleep: (ms: number) => Promise<void>;
  /** Absolute path of an upload or a terminal file on this desktop. */
  uploadPath: (uploadId: string) => Promise<string>;
  getSessions: () => Record<number, AgentSession>;
  getDigests: () => Record<number, SessionDigest>;
  /** Keeps the Agent Flow feed warm and returns its latest picture. */
  requestFlow: (refresh: boolean) => unknown;
  /** Whether the flow a phone sees includes this transcript. */
  traceAllowed: (provider: string, id: string) => boolean;
  readTrace: (provider: string, id: string, offset: number) => Promise<unknown>;
  /** Redacted tail of a pane, or null when it cannot be read now. */
  readBuffer: (leafId: number, lines: number) => Promise<string | null>;
  screenOf: (
    leafId: number,
  ) => { cols: number; rows: number; cursorRow: number | null } | null;
};

const TRACE_ID_MAX_CHARS = 128;

/** Shape check only; Rust validates the id again before touching a file. */
export function parseTraceRequest(payload: unknown): {
  provider: string;
  id: string;
  offset: number;
} {
  if (typeof payload !== "object" || payload === null)
    fail("invalid_payload", "Expected a trace request");
  const { provider, id, offset } = payload as Record<string, unknown>;
  if (typeof provider !== "string" || !/^[a-z]{1,16}$/.test(provider))
    fail("invalid_payload", "provider must be an agent name");
  if (
    typeof id !== "string" ||
    id.length === 0 ||
    id.length > TRACE_ID_MAX_CHARS
  )
    fail("invalid_payload", "id must be a session id");
  if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0)
    fail("invalid_payload", "offset must be a non-negative integer");
  return { provider, id, offset };
}

const TEXT_PREVIEW_CHARS = 600;
const MAX_TASKS = 8;
const MAX_PRS = 5;

function fail(code: CommandError["code"], message: string): never {
  throw { code, message } satisfies CommandError;
}

function hasControlCharacter(text: string, allowed = ""): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if ((code < 0x20 || code === 0x7f) && !allowed.includes(char)) return true;
  }
  return false;
}

/** What one input request does to the pane, in order. */
export type RemoteInputPlan = {
  leafId: number;
  /** A named key, sent through the pane's encoder. */
  key: RemoteKey | null;
  /** One line typed as is, or "". */
  typed: string;
  /** Several lines, sent as one bracketed paste, or null. */
  paste: string | null;
  /** Press Enter after the text, as its own key. */
  enter: boolean;
};

const MULTILINE_REFUSAL =
  "This terminal would run each pasted line as it arrives. Send the lines one at a time";

/** Validates one input request and says what it does, or refuses it. */
export function encodeRemoteInput(payload: unknown): RemoteInputPlan {
  if (typeof payload !== "object" || payload === null)
    fail("invalid_payload", "Expected an input payload");
  const { leafId, text, key, submit } = payload as Partial<RemoteInputPayload>;
  if (typeof leafId !== "number" || !Number.isInteger(leafId) || leafId < 0)
    fail("invalid_payload", "leafId must be a pane id");
  if ((text === undefined) === (key === undefined))
    fail("invalid_payload", "Send either text or a key");
  if (key !== undefined) {
    if (!isRemoteKey(key)) fail("invalid_payload", "Unknown key");
    if (submit !== undefined)
      fail("invalid_payload", "submit only applies to text");
    return { leafId, key, typed: "", paste: null, enter: false };
  }
  if (typeof text !== "string")
    fail("invalid_payload", "text must be a string");
  if (submit !== undefined && typeof submit !== "boolean")
    fail("invalid_payload", "submit must be a boolean");
  const enter = submit === true;
  // Line breaks as any system writes them; trailing ones would submit early.
  const lines = text.replace(/\r\n?/g, "\n");
  if (lines.includes("\n")) {
    if (lines.length > REMOTE_INPUT_PASTE_MAX_CHARS)
      fail(
        "invalid_payload",
        `A paste is limited to ${REMOTE_INPUT_PASTE_MAX_CHARS} characters`,
      );
    if (hasControlCharacter(lines, "\n\t"))
      fail(
        "invalid_payload",
        "text must not contain control characters other than line breaks and tabs",
      );
    const paste = lines.replace(/\n+$/, "");
    if (paste.includes("\n")) return { leafId, key: null, typed: "", paste, enter };
    if (paste.length === 0 && !enter) fail("invalid_payload", "text is empty");
    return { leafId, key: null, typed: paste, paste: null, enter };
  }
  if (text.length > REMOTE_INPUT_MAX_CHARS)
    fail(
      "invalid_payload",
      `text is limited to ${REMOTE_INPUT_MAX_CHARS} characters`,
    );
  if (hasControlCharacter(text))
    fail(
      "invalid_payload",
      "text must be a single line without control characters",
    );
  if (text.length === 0 && !enter) fail("invalid_payload", "text is empty");
  return { leafId, key: null, typed: text, paste: null, enter };
}

const UPLOAD_ID = /^[0-9a-f]{32}$/;

export function parsePastePayload(payload: unknown): RemotePastePayload {
  if (typeof payload !== "object" || payload === null)
    fail("invalid_payload", "Expected a paste payload");
  const { leafId, uploads } = payload as Partial<RemotePastePayload>;
  if (typeof leafId !== "number" || !Number.isInteger(leafId) || leafId < 0)
    fail("invalid_payload", "leafId must be a pane id");
  if (
    !Array.isArray(uploads) ||
    uploads.length === 0 ||
    uploads.length > REMOTE_PASTE_MAX_FILES ||
    !uploads.every((id) => typeof id === "string" && UPLOAD_ID.test(id))
  )
    fail(
      "invalid_payload",
      `uploads must be 1 to ${REMOTE_PASTE_MAX_FILES} upload ids`,
    );
  return { leafId, uploads };
}

type TerminalTab = Extract<Tab, { kind: "terminal" }>;

function publicTerminalOf(tabs: readonly Tab[], leafId: number): TerminalTab {
  const tab = tabs.find(
    (t): t is TerminalTab =>
      t.kind === "terminal" && hasLeaf(t.paneTree, leafId),
  );
  if (!tab) fail("command_failed", `Terminal pane ${leafId} not found`);
  if (tab.private) fail("command_failed", `Terminal pane ${leafId} is private`);
  return tab;
}

function preview(text: string | null): string | null {
  if (!text) return null;
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return null;
  return flat.length > TEXT_PREVIEW_CHARS
    ? `${flat.slice(0, TEXT_PREVIEW_CHARS - 1)}…`
    : flat;
}

/**
 * The agents a phone may see: one row per session in a pane that is not
 * private, waiting ones first, then the most recently active.
 */
export function projectRemoteAgents(
  tabs: readonly Tab[],
  sessions: Record<number, AgentSession>,
  digests: Record<number, SessionDigest>,
): RemoteAgent[] {
  const rows: RemoteAgent[] = [];
  for (const tab of tabs) {
    if (tab.kind !== "terminal" || tab.private) continue;
    for (const leafId of leafIds(tab.paneTree)) {
      const session = sessions[leafId];
      if (!session) continue;
      const digest = digests[leafId];
      rows.push({
        leafId,
        tabId: tab.id,
        agent: session.agent,
        harness: session.harness,
        status: session.status,
        reason: session.lastReason,
        startedAt: session.startedAt,
        lastActivityAt: session.lastActivityAt,
        attentionSince: session.attentionSince,
        name: preview(digest?.name ?? null),
        recap: preview(digest?.recap ?? null),
        pendingQuestion: preview(digest?.pendingQuestion ?? null),
        lastReply: preview(digest?.lastReply ?? null),
        tasks: (digest?.tasks ?? [])
          .slice(0, MAX_TASKS)
          .map(({ kind, label }) => ({ kind, label })),
        prs: (digest?.prs ?? [])
          .slice(0, MAX_PRS)
          .map(({ number, url }) => ({ number, url })),
      });
    }
  }
  return rows.sort((a, b) => {
    if (a.status !== b.status) return a.status === "waiting" ? -1 : 1;
    return b.lastActivityAt - a.lastActivityAt;
  });
}

function normalize(error: unknown): CommandError {
  if (
    typeof error === "object" &&
    error !== null &&
    typeof (error as CommandError).code === "string" &&
    typeof (error as CommandError).message === "string"
  )
    return error as CommandError;
  return {
    code: "internal_error",
    message: error instanceof Error ? error.message : "Remote command failed",
  };
}

/**
 * Handlers for the commands only the remote bridge has. Typing goes straight
 * to the pane, as a keyboard would, so it carries keys the registry's
 * `terminal.send` refuses; the pane must still exist, be public and be started.
 */
export function createRemoteCommands(deps: RemoteCommandDeps) {
  async function readScreen(payload: unknown): Promise<RemoteTerminalScreen> {
    if (typeof payload !== "object" || payload === null)
      fail("invalid_payload", "Expected a read request");
    const { leafId, lines } = payload as { leafId?: unknown; lines?: unknown };
    if (typeof leafId !== "number" || !Number.isInteger(leafId) || leafId < 0)
      fail("invalid_payload", "leafId must be a pane id");
    if (
      lines !== undefined &&
      (typeof lines !== "number" ||
        !Number.isInteger(lines) ||
        lines < 1 ||
        lines > REMOTE_READ_MAX_LINES)
    )
      fail(
        "invalid_payload",
        `lines must be between 1 and ${REMOTE_READ_MAX_LINES}`,
      );
    const tab = publicTerminalOf(deps.getTabs(), leafId);
    if (tab.cold || !deps.isMounted(leafId))
      fail("command_failed", remoteNotStartedMessage(leafId));
    const want = (lines as number | undefined) ?? REMOTE_READ_DEFAULT_LINES;
    const buffer = await deps.readBuffer(leafId, want);
    // The pane can turn private or close while the buffer is read.
    const current = publicTerminalOf(deps.getTabs(), leafId);
    if (buffer === null)
      fail("command_failed", `Terminal pane ${leafId} cannot be read`);
    const all = buffer.split("\n");
    let text = all.slice(-want).join("\n");
    let truncated = all.length > want;
    if (text.length > REMOTE_READ_MAX_CHARS) {
      text = text.slice(text.length - REMOTE_READ_MAX_CHARS);
      truncated = true;
    }
    const screen = deps.screenOf(leafId);
    return {
      leafId,
      tabId: current.id,
      text,
      truncated,
      cols: screen?.cols ?? null,
      rows: screen?.rows ?? null,
      cursorRow: screen?.cursorRow ?? null,
    };
  }

  async function input(payload: unknown): Promise<RemoteInputResult> {
    const plan = encodeRemoteInput(payload);
    const { leafId } = plan;
    const tab = publicTerminalOf(deps.getTabs(), leafId);
    if (tab.cold || !deps.isMounted(leafId))
      fail("command_failed", remoteNotStartedMessage(leafId));
    await deps.whenReady(leafId);
    const refused = () =>
      fail("command_failed", `Terminal pane ${leafId} is not accepting input`);
    // The pane can turn private or close while the session gets ready.
    let current = publicTerminalOf(deps.getTabs(), leafId);
    if (plan.key) {
      const data =
        (await deps.encodeKey(leafId, plan.key)) || REMOTE_KEYS[plan.key];
      if (!deps.write(leafId, data)) refused();
      return { leafId, tabId: current.id };
    }
    if (plan.paste !== null) {
      if (!deps.takesPaste(leafId)) fail("command_failed", MULTILINE_REFUSAL);
      if (!deps.paste(leafId, plan.paste)) refused();
    } else if (plan.typed && !deps.write(leafId, plan.typed)) refused();
    if (plan.enter) {
      // Its own key, a moment later: in the same burst as the text an agent
      // CLI reads the carriage return as a pasted new line.
      if (plan.typed || plan.paste !== null) {
        await deps.sleep(REMOTE_SUBMIT_DELAY_MS);
        current = publicTerminalOf(deps.getTabs(), leafId);
      }
      const enter = (await deps.encodeKey(leafId, "enter")) || REMOTE_KEYS.enter;
      if (!deps.write(leafId, enter)) refused();
    }
    return { leafId, tabId: current.id };
  }

  async function paste(payload: unknown): Promise<RemoteInputResult> {
    const { leafId, uploads } = parsePastePayload(payload);
    const tab = publicTerminalOf(deps.getTabs(), leafId);
    if (tab.cold || !deps.isMounted(leafId))
      fail("command_failed", remoteNotStartedMessage(leafId));
    await deps.whenReady(leafId);
    let paths: string[];
    try {
      paths = await Promise.all(uploads.map((id) => deps.uploadPath(id)));
    } catch {
      fail("command_failed", "That file is no longer on the desktop");
    }
    const current = publicTerminalOf(deps.getTabs(), leafId);
    if (!deps.paste(leafId, formatDroppedPaths(paths)))
      fail("command_failed", `Terminal pane ${leafId} is not accepting input`);
    return { leafId, tabId: current.id };
  }

  function agents(): RemoteAgentsResult {
    return {
      agents: projectRemoteAgents(
        deps.getTabs(),
        deps.getSessions(),
        deps.getDigests(),
      ),
    };
  }

  return {
    async call(command: string, payload: unknown): Promise<CommandResult> {
      try {
        if (command === "remote.terminal.input")
          return { ok: true, value: await input(payload) };
        if (command === "remote.terminal.paste")
          return { ok: true, value: await paste(payload) };
        if (command === "remote.agents") return { ok: true, value: agents() };
        if (command === "remote.terminal.read")
          return { ok: true, value: await readScreen(payload) };
        if (command === "remote.flow.snapshot") {
          const refresh =
            typeof payload === "object" &&
            payload !== null &&
            (payload as { refresh?: unknown }).refresh === true;
          const snapshot = deps.requestFlow(refresh) ?? null;
          return { ok: true, value: { snapshot, warming: snapshot === null } };
        }
        if (command === "remote.flow.trace") {
          const { provider, id, offset } = parseTraceRequest(payload);
          if (!deps.traceAllowed(provider, id))
            fail("command_failed", "That session is not in the shared flow");
          return {
            ok: true,
            value: await deps.readTrace(provider, id, offset),
          };
        }
        return {
          ok: false,
          error: {
            code: "unknown_command",
            message: "Not a remote bridge command",
          },
        };
      } catch (error) {
        return { ok: false, error: normalize(error) };
      }
    },
  };
}
