import { useEffect, useRef, useState } from "react";
import { native } from "@/modules/ai/lib/native";
import { isSerializableTab } from "@/modules/spaces/lib/serialize";
import type { Tab } from "@/modules/tabs";
import { findLeafCwd, leafIds } from "@/modules/terminal";
import { useAgentStore } from "../store/agentStore";
import type { AgentHarness, AgentSession } from "./types";
import {
  buildRestoreSnapshot,
  claimSessionId,
  type RestorableAgent,
  type SavedAgentSession,
} from "./restore";
import { registerFlusher } from "@/modules/session/lib/flush";
import { createSaveScheduler } from "@/modules/session/lib/schedule";
import type { VaultReason } from "@/modules/session/lib/vault";
import type { WriteOutcome } from "@/modules/session/lib/writer";
import { forgetResumed, pendingResumed, resumedHint } from "./restoreHints";
import { flushRestoreSnapshot, writeRestoreSnapshot } from "./restoreStore";

/** Agents whose sessions can be reopened, mapped from the detected harness. */
function restorableAgent(harness: AgentHarness): RestorableAgent | null {
  return harness === "pi" || harness === "claude" || harness === "codex"
    ? harness
    : null;
}

const PERSIST_DEBOUNCE_MS = 1000;
/** Longest a change waits while agent state keeps changing. */
const PERSIST_MAX_WAIT_MS = 4000;
/** Floor between two transcript listings for one leaf, so signals cannot storm IPC. */
const RESOLVE_INTERVAL_MS = 5000;
/** Transcripts read per directory: enough to skip the ones other leaves hold. */
const LIST_LIMIT = 16;

type Tracked = {
  agent: RestorableAgent;
  cwd: string;
  /** Ids that already existed when this agent started. */
  before: Set<string>;
  sessionId?: string;
  lastAttemptAt: number;
};

type Live = {
  leafId: number;
  agent: RestorableAgent;
  cwd: string;
  spaceId: string;
  tabIndex: number;
  leafIndex: number;
  tabTitle: string;
  tabColor?: SavedAgentSession["tabColor"];
  startedAt: number;
};

type Position = {
  spaceId: string;
  tabIndex: number;
  leafIndex: number;
  cwd: string | undefined;
  tabTitle: string;
  tabColor?: SavedAgentSession["tabColor"];
};

/** Where a pane sits, counted the way the restore matcher counts. */
function panePosition(tabs: Tab[], leafId: number): Position | null {
  const counters = new Map<string, number>();
  for (const tab of tabs) {
    if (!isSerializableTab(tab)) continue;
    const tabIndex = counters.get(tab.spaceId) ?? 0;
    counters.set(tab.spaceId, tabIndex + 1);
    if (tab.kind !== "terminal") continue;
    const leafIndex = leafIds(tab.paneTree).indexOf(leafId);
    if (leafIndex < 0) continue;
    return {
      spaceId: tab.spaceId,
      tabIndex,
      leafIndex,
      cwd: findLeafCwd(tab.paneTree, leafId) ?? tab.cwd,
      tabTitle: tab.customTitle ?? tab.title,
      ...(tab.color !== undefined && { tabColor: tab.color }),
    };
  }
  return null;
}

/**
 * Sessions a restore resumed whose agent has not shown up live yet, at the
 * pane they were typed into, so a crash in that window does not lose them.
 */
function carriedResumes(live: readonly Live[], tabs: Tab[]): SavedAgentSession[] {
  const liveLeaves = new Set(live.map((entry) => entry.leafId));
  const out: SavedAgentSession[] = [];
  for (const [leafId, session] of pendingResumed()) {
    if (liveLeaves.has(leafId)) {
      forgetResumed(leafId);
      continue;
    }
    const position = panePosition(tabs, leafId);
    if (!position || position.cwd !== session.cwd) {
      forgetResumed(leafId);
      continue;
    }
    out.push({
      ...session,
      spaceId: position.spaceId,
      tabIndex: position.tabIndex,
      leafIndex: position.leafIndex,
      tabTitle: position.tabTitle,
      ...(position.tabColor !== undefined && { tabColor: position.tabColor }),
    });
  }
  return out;
}

/** The live agents worth remembering: not private, still in a tab, with a cwd. */
function liveAgents(
  sessions: Record<number, AgentSession>,
  tabs: Tab[],
): Live[] {
  const indexInSpace = new Map<number, number>();
  const counters = new Map<string, number>();
  for (const tab of tabs) {
    if (!isSerializableTab(tab)) continue;
    const next = counters.get(tab.spaceId) ?? 0;
    counters.set(tab.spaceId, next + 1);
    indexInSpace.set(tab.id, next);
  }

  const out: Live[] = [];
  for (const session of Object.values(sessions)) {
    const agent = restorableAgent(session.harness);
    if (!agent) continue;
    const tab = tabs.find((candidate) => candidate.id === session.tabId);
    if (tab?.kind !== "terminal" || tab.private) continue;
    const tabIndex = indexInSpace.get(tab.id);
    if (tabIndex === undefined) continue;
    const cwd = findLeafCwd(tab.paneTree, session.leafId) ?? tab.cwd;
    if (!cwd) continue;
    // Pane position, so a split with two agents reopens both in their own
    // shell rather than stacking them on the tab's active one.
    const leafIndex = leafIds(tab.paneTree).indexOf(session.leafId);
    if (leafIndex < 0) continue;
    out.push({
      leafId: session.leafId,
      agent,
      cwd,
      spaceId: tab.spaceId,
      tabIndex,
      leafIndex,
      tabTitle: tab.customTitle ?? tab.title,
      ...(tab.color !== undefined && { tabColor: tab.color }),
      startedAt: session.startedAt,
    });
  }
  return out.sort((a, b) => a.startedAt - b.startedAt);
}

async function listSessionIds(
  agent: RestorableAgent,
  cwd: string,
): Promise<string[]> {
  // Codex mints its own ids and stores them outside the shape this reader
  // understands, so there is nothing to resolve: it resumes by directory.
  if (agent === "codex") return [];
  try {
    const found = await native.agentSessionsList(agent, cwd, LIST_LIMIT);
    return found.map((info) => info.id);
  } catch {
    return [];
  }
}

/**
 * Remembers which agent sessions are live, so the next launch can offer to
 * reopen them.
 *
 * The snapshot is written while the agents are running rather than on the way
 * out: an update, a reinstall, a kill and a crash all end the process without
 * running any close handler, and those are exactly the cases the user is asked
 * to recover from. Writes are debounced and skipped when nothing changed, so an
 * idle window with one agent open costs one store write per agent transition.
 *
 * Session ids are read from each agent's own transcript directory, which is the
 * only place they exist: nothing here parses terminal output.
 */
export function useAgentSessionCapture({
  tabs,
  enabled,
}: {
  tabs: Tab[];
  /** Gate writes until boot restore settled, so it never clobbers the snapshot. */
  enabled: boolean;
}): void {
  const sessions = useAgentStore((s) => s.sessions);
  // A quiet agent emits no signals, so resolution cannot be driven by them
  // alone: an unresolved leaf schedules the next look itself.
  const [retry, setRetry] = useState(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tracked = useRef<Map<number, Tracked>>(new Map());
  const lastJson = useRef<string | null>(null);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const persist = useRef(
    (_reason?: VaultReason): Promise<WriteOutcome> | null => null,
  );
  persist.current = (reason: VaultReason = "change") => {
    if (!enabledRef.current) return null;
    const live = liveAgents(sessionsRef.current, tabsRef.current);
    const candidates: SavedAgentSession[] = [];
    for (const entry of live) {
      // The id the agent's own hook reported beats the one inferred from the
      // transcript directory, which can only guess between panes sharing a cwd.
      // A pane a restore just resumed knows its id before either does.
      const hint = resumedHint(entry.leafId);
      const id =
        sessionsRef.current[entry.leafId]?.sessionId ??
        (hint && hint.agent === entry.agent && hint.cwd === entry.cwd
          ? hint.sessionId
          : undefined) ??
        tracked.current.get(entry.leafId)?.sessionId;
      candidates.push({
        agent: entry.agent,
        cwd: entry.cwd,
        spaceId: entry.spaceId,
        ...(id !== undefined && { sessionId: id }),
        tabIndex: entry.tabIndex,
        leafIndex: entry.leafIndex,
        tabTitle: entry.tabTitle,
        ...(entry.tabColor !== undefined && { tabColor: entry.tabColor }),
        startedAt: entry.startedAt,
      });
    }
    candidates.push(...carriedResumes(live, tabsRef.current));
    const snapshot = buildRestoreSnapshot(candidates, Date.now());
    const json = JSON.stringify(snapshot.sessions);
    if (json === lastJson.current) return null;
    lastJson.current = json;
    return writeRestoreSnapshot(snapshot, reason);
  };

  const scheduler = useRef<ReturnType<typeof createSaveScheduler> | null>(
    null,
  );
  scheduler.current ??= createSaveScheduler(
    () => void persist.current(),
    PERSIST_DEBOUNCE_MS,
    PERSIST_MAX_WAIT_MS,
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: retry is the manual re-resolve trigger
  useEffect(() => {
    if (!enabled) return;
    const live = liveAgents(sessions, tabs);
    const alive = new Set(live.map((entry) => entry.leafId));
    for (const leafId of tracked.current.keys()) {
      if (!alive.has(leafId)) tracked.current.delete(leafId);
    }

    const now = Date.now();
    const pending: Live[] = [];
    for (const entry of live) {
      const existing = tracked.current.get(entry.leafId);
      if (!existing || existing.cwd !== entry.cwd) {
        // A new agent, or one whose directory moved: its transcript is a
        // different file, so the previous resolution no longer applies.
        tracked.current.set(entry.leafId, {
          agent: entry.agent,
          cwd: entry.cwd,
          before: new Set(),
          lastAttemptAt: 0,
        });
      }
      const state = tracked.current.get(entry.leafId);
      if (!state || state.sessionId !== undefined) continue;
      if (entry.agent === "codex") continue;
      // Bound by its hook: there is nothing left to infer.
      if (sessions[entry.leafId]?.sessionId) continue;
      if (now - state.lastAttemptAt < RESOLVE_INTERVAL_MS) continue;
      state.lastAttemptAt = now;
      pending.push(entry);
    }

    let cancelled = false;
    void (async () => {
      for (const entry of pending) {
        const listed = await listSessionIds(entry.agent, entry.cwd);
        if (cancelled) return;
        const state = tracked.current.get(entry.leafId);
        if (!state || state.sessionId !== undefined) continue;
        if (state.before.size === 0 && listed.length) {
          // First look at this directory. Everything already there predates the
          // agent unless it turns out to be the file the agent is writing, so
          // the next pass is the one that can tell them apart.
          state.before = new Set(listed);
          continue;
        }
        const claimed = new Set<string>();
        for (const other of tracked.current.values()) {
          if (other.sessionId) claimed.add(other.sessionId);
        }
        const id = claimSessionId({ listed, before: state.before, claimed });
        if (id) {
          state.sessionId = id;
          void persist.current();
          // Agent Flow needs the id too (transcript, tools, messages, name):
          // without hooks nothing else ever binds it.
          const live = useAgentStore.getState().sessions[entry.leafId];
          if (live && !live.sessionId)
            useAgentStore.getState().bindSession(entry.leafId, id);
        }
      }
      if (cancelled) return;
      const unresolved = [...tracked.current.values()].some(
        (state) => state.agent !== "codex" && state.sessionId === undefined,
      );
      if (unresolved && retryTimer.current === null) {
        retryTimer.current = setTimeout(() => {
          retryTimer.current = null;
          setRetry((value) => value + 1);
        }, RESOLVE_INTERVAL_MS);
      }
    })();

    scheduler.current?.touch();

    return () => {
      cancelled = true;
    };
  }, [sessions, tabs, enabled, retry]);

  useEffect(
    () => () => {
      if (retryTimer.current) clearTimeout(retryTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!enabled) return;
    const flush = () => {
      scheduler.current?.cancel();
      void persist.current();
    };
    const onHidden = () => {
      if (document.visibilityState === "hidden") flush();
    };
    // The snapshot the restore consumed is replaced at once with what is live.
    flush();
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    const unregister = registerFlusher("agents", async (reason) => {
      scheduler.current?.cancel();
      await persist.current(reason);
      return flushRestoreSnapshot(reason);
    });
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
      unregister();
      flush();
    };
  }, [enabled]);
}
