import type { AgentSession, SessionDigest } from "@/modules/agents/lib/types";
import type { CommandError, CommandResult } from "@/modules/commands";
import type { Tab } from "@/modules/tabs";
import { hasLeaf, leafIds } from "@/modules/terminal/lib/panes";
import {
  isRemoteKey,
  REMOTE_INPUT_MAX_CHARS,
  REMOTE_KEYS,
  type RemoteAgent,
  type RemoteAgentsResult,
  type RemoteInputPayload,
  type RemoteInputResult,
} from "./protocol";

export type RemoteCommandDeps = {
  getTabs: () => readonly Tab[];
  isMounted: (leafId: number) => boolean;
  whenReady: (leafId: number) => Promise<void>;
  write: (leafId: number, data: string) => boolean;
  getSessions: () => Record<number, AgentSession>;
  getDigests: () => Record<number, SessionDigest>;
};

const TEXT_PREVIEW_CHARS = 600;
const MAX_TASKS = 8;
const MAX_PRS = 5;

function fail(code: CommandError["code"], message: string): never {
  throw { code, message } satisfies CommandError;
}

function hasControlCharacter(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** The bytes one input request writes, or a refusal that says why. */
export function encodeRemoteInput(payload: unknown): {
  leafId: number;
  data: string;
} {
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
    return { leafId, data: REMOTE_KEYS[key] };
  }
  if (typeof text !== "string")
    fail("invalid_payload", "text must be a string");
  if (submit !== undefined && typeof submit !== "boolean")
    fail("invalid_payload", "submit must be a boolean");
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
  if (text.length === 0 && submit !== true)
    fail("invalid_payload", "text is empty");
  return { leafId, data: submit === true ? `${text}\r` : text };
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
  async function input(payload: unknown): Promise<RemoteInputResult> {
    const { leafId, data } = encodeRemoteInput(payload);
    const tab = publicTerminalOf(deps.getTabs(), leafId);
    if (tab.cold || !deps.isMounted(leafId))
      fail("command_failed", `Terminal pane ${leafId} has not started yet`);
    await deps.whenReady(leafId);
    // The pane can turn private or close while the session gets ready.
    const current = publicTerminalOf(deps.getTabs(), leafId);
    if (!deps.write(leafId, data))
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
        if (command === "remote.agents") return { ok: true, value: agents() };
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
