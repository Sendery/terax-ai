import { useCallback, useEffect, useRef, useState } from "react";
import { isSerializableTab } from "@/modules/spaces/lib/serialize";
import type { ShellFlavor } from "@/modules/tasks/lib/dispatch";
import type { Tab } from "@/modules/tabs";
import {
  captureLeafSubmission,
  findLeafCwd,
  hasLeaf,
  leafIds,
} from "@/modules/terminal";
import { toast } from "sonner";
import { showNotice } from "@/modules/session/lib/notice";
import {
  type AgentOutcome,
  agentsNotice,
  useRestoreReport,
} from "@/modules/session/lib/report";
import { agentLabel } from "@/modules/tasks/lib/agents";
import {
  buildRestoreSnapshot,
  matchRestoreTargets,
  RESTORE_CONCURRENCY,
  type RestoreCandidateTab,
  type RestoreTarget,
  reconcileSessions,
  resumeCommandLine,
  runPool,
  type SavedAgentSession,
  sessionKey,
} from "./restore";
import { noteResumed } from "./restoreHints";
import { clearRestoreSnapshot, readRestoreSnapshot } from "./restoreStore";

export type AgentRestorePolicy = "ask" | "always" | "never";

type Params = {
  /** True once the space boot finished, so restored tabs exist to match against. */
  ready: boolean;
  policy: AgentRestorePolicy;
  shellFlavor: ShellFlavor;
  getTabs: () => Tab[];
  knownSpaceIds: () => string[];
  /** Space on screen, so a restore never focuses a tab the user cannot see. */
  activeSpaceId: () => string | null;
  newTabInSpace: (spaceId: string, cwd?: string) => number;
  warmTab: (tabId: number) => void;
  setActiveId: (tabId: number) => void;
};

export type AgentRestoreApi = {
  /** Sessions offered to the user, empty while there is nothing to ask about. */
  pending: SavedAgentSession[];
  restore: (sessions: readonly SavedAgentSession[]) => void;
  dismiss: () => void;
  /** True after restore submissions and snapshot cleanup, so capture may write. */
  settled: boolean;
};

/** How long a restored tab is given to reach a prompt before typing into it. */
const READY_TIMEOUT_MS = 15_000;
const PROGRESS_TOAST = "agent-restore-progress";
/** Poll budget for a freshly created tab to appear in the tab list. */
const TAB_APPEAR_TIMEOUT_MS = 3000;
const TAB_POLL_MS = 40;

function outcome(session: SavedAgentSession, reason: string): AgentOutcome {
  return {
    agent: agentLabel(session.agent),
    cwd: session.cwd,
    tabTitle: session.tabTitle,
    reason,
  };
}

/** Progress is a courtesy: a notice that cannot show never stops a restore. */
function quietly(show: () => unknown): void {
  try {
    show();
  } catch {
    /* ignore */
  }
}

type Resumed = {
  failed: SavedAgentSession[];
  failures: AgentOutcome[];
  moved: AgentOutcome[];
};

function leafOf(tabs: Tab[], tabId: number): number | null {
  const tab = tabs.find((candidate) => candidate.id === tabId);
  return tab?.kind === "terminal" ? tab.activeLeafId : null;
}

/**
 * Tabs as the matcher sees them: the same serializable set the capture side
 * indexes against, each carrying its panes in tree order. Both sides must
 * count the same tabs or a private or transient tab would shift every
 * recorded index.
 */
function candidateTabs(tabs: Tab[]): RestoreCandidateTab[] {
  const out: RestoreCandidateTab[] = [];
  for (const tab of tabs) {
    if (!isSerializableTab(tab)) continue;
    out.push({
      id: tab.id,
      kind: tab.kind,
      spaceId: tab.spaceId,
      leaves:
        tab.kind === "terminal"
          ? leafIds(tab.paneTree).map((id) => ({
              id,
              cwd: findLeafCwd(tab.paneTree, id),
            }))
          : [],
    });
  }
  return out;
}

/**
 * Offers to reopen the agent sessions that were live when Terax last ran.
 *
 * Restoring means resuming the conversation, not replaying it: each session is
 * handed back to its own CLI (`claude --resume`, `pi --session`, `codex resume
 * --last`), which is the only thing that can reconstruct an agent's context.
 * Sessions land back in the tab the space serializer already restored, so a
 * restore does not double every agent tab.
 */
export function useAgentSessionRestore({
  ready,
  policy,
  shellFlavor,
  getTabs,
  knownSpaceIds,
  activeSpaceId,
  newTabInSpace,
  warmTab,
  setActiveId,
}: Params): AgentRestoreApi {
  const [pending, setPending] = useState<SavedAgentSession[]>([]);
  const [settled, setSettled] = useState(false);
  const started = useRef(false);
  const active = useRef(true);
  const run = useRef(0);
  const restoring = useRef(false);
  const deps = useRef({
    getTabs,
    knownSpaceIds,
    activeSpaceId,
    newTabInSpace,
    warmTab,
    setActiveId,
    shellFlavor,
  });
  deps.current = {
    getTabs,
    knownSpaceIds,
    activeSpaceId,
    newTabInSpace,
    warmTab,
    setActiveId,
    shellFlavor,
  };

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      run.current++;
      started.current = false;
      restoring.current = false;
    };
  }, []);

  const resume = useCallback(
    async (
      sessions: readonly SavedAgentSession[],
      current: () => boolean,
    ): Promise<Resumed> => {
      const d = deps.current;
      const spaces = d.knownSpaceIds();
      const reconciled = reconcileSessions(
        buildRestoreSnapshot(sessions, Date.now()).sessions,
        spaces,
        d.activeSpaceId() ?? spaces[0] ?? null,
      );
      const moved: AgentOutcome[] = reconciled.reassigned.map(({ session }) =>
        outcome(session, "its space was not restored, so it reopened in the current space"),
      );
      const targets: RestoreTarget[] = matchRestoreTargets(
        reconciled.sessions,
        candidateTabs(d.getTabs()),
        new Set(reconciled.reassigned.map(({ session }) => sessionKey(session))),
      );
      for (const target of targets) {
        if (
          target.match === "new-tab" &&
          !reconciled.reassigned.some(({ session }) => session === target.session)
        ) {
          moved.push(
            outcome(target.session, "its saved pane was not found, so it reopened in a new tab"),
          );
        }
      }
      const failed: SavedAgentSession[] = [...reconciled.orphaned];
      const failures: AgentOutcome[] = reconciled.orphaned.map((session) =>
        outcome(session, "no space is open to reopen it in"),
      );
      const report = useRestoreReport.getState();
      // A retry from the dialog adds to what the first pass reopened.
      const before = report.agents?.restored ?? 0;
      report.patchAgents({
        queued: targets.length,
        inFlight: 0,
        failed: failures,
        reassigned: moved,
        done: false,
      });
      const onScreen = d.activeSpaceId();
      let focused = false;
      let restored = 0;
      let inFlight = 0;
      let showedProgress = false;
      const progress = () => {
        const settledCount = restored + failures.length - reconciled.orphaned.length;
        report.patchAgents({
          queued: targets.length - settledCount - inFlight,
          inFlight,
          restored: before + restored,
          failed: [...failures],
        });
        if (targets.length > RESTORE_CONCURRENCY) {
          showedProgress = true;
          quietly(() =>
            toast.loading(
              `Reopening agent sessions: ${settledCount} of ${targets.length}`,
              { id: PROGRESS_TOAST },
            ),
          );
        }
      };
      progress();

      const resumeOne = async (target: RestoreTarget): Promise<string | null> => {
        if (
          !current() ||
          !deps.current.knownSpaceIds().includes(target.session.spaceId)
        )
          return "the restore was cancelled or its space was removed";
        const tabId =
          target.tabId ??
          d.newTabInSpace(target.session.spaceId, target.session.cwd);
        d.warmTab(tabId);
        const deadline = Date.now() + TAB_APPEAR_TIMEOUT_MS;
        let leafId = target.leafId ?? leafOf(deps.current.getTabs(), tabId);
        let submission = leafId === null ? null : captureLeafSubmission(leafId);
        while (
          (leafId === null || submission === null) &&
          Date.now() < deadline
        ) {
          if (!current()) return "the restore was cancelled";
          const tab = deps.current
            .getTabs()
            .find((value) => value.id === tabId);
          if (
            (tab &&
              (tab.kind !== "terminal" ||
                tab.private ||
                tab.spaceId !== target.session.spaceId)) ||
            (!tab && target.tabId !== null)
          )
            return "its tab changed while it was reopening";
          await new Promise((resolve) => setTimeout(resolve, TAB_POLL_MS));
          leafId = target.leafId ?? leafOf(deps.current.getTabs(), tabId);
          submission = leafId === null ? null : captureLeafSubmission(leafId);
        }
        if (leafId === null || submission === null)
          return "its terminal did not open in time";
        const leaf = leafId;
        const targetCurrent = () => {
          if (
            !current() ||
            !deps.current.knownSpaceIds().includes(target.session.spaceId)
          )
            return false;
          const tab = deps.current
            .getTabs()
            .find((value) => value.id === tabId);
          return (
            tab?.kind === "terminal" &&
            !tab.private &&
            tab.spaceId === target.session.spaceId &&
            hasLeaf(tab.paneTree, leaf) &&
            (findLeafCwd(tab.paneTree, leaf) ?? tab.cwd) ===
              target.session.cwd
          );
        };
        if (!targetCurrent()) return "its pane changed while it was reopening";
        if (
          !focused &&
          target.session.spaceId === onScreen &&
          deps.current.activeSpaceId() === onScreen
        ) {
          focused = true;
          deps.current.setActiveId(tabId);
        }
        const sent = await submission.submitWhenReady(
          resumeCommandLine(target.session, d.shellFlavor),
          READY_TIMEOUT_MS,
          targetCurrent,
        );
        if (!sent) return "its shell did not reach a prompt in time";
        noteResumed(leaf, target.session);
        return null;
      };

      await runPool(targets, RESTORE_CONCURRENCY, async (target) => {
        inFlight++;
        progress();
        let reason: string | null;
        try {
          reason = await resumeOne(target);
        } catch (error) {
          reason = error instanceof Error ? error.message : String(error);
        }
        inFlight--;
        if (reason === null) restored++;
        else {
          failed.push(target.session);
          failures.push(outcome(target.session, reason));
        }
        progress();
      });
      if (showedProgress) quietly(() => toast.dismiss(PROGRESS_TOAST));
      return { failed, failures, moved };
    },
    [],
  );

  /**
   * Ends the offer. With capture on, the snapshot is left as it is: capture
   * replaces it with what is live (resumed sessions included) as soon as it
   * starts, and writing an empty one first would leave an empty generation
   * newer than every good one, which a damaged primary would then fall back
   * to. Only `never`, which turns capture off, clears it.
   */
  const finish = useCallback((clear = false) => {
    const ticket = ++run.current;
    restoring.current = true;
    setPending([]);
    setSettled(false);
    const complete = () => {
      if (!active.current || run.current !== ticket) return;
      restoring.current = false;
      setSettled(true);
    };
    if (clear) void clearRestoreSnapshot().then(complete, complete);
    else void Promise.resolve().then(complete);
  }, []);

  const restore = useCallback(
    (sessions: readonly SavedAgentSession[]) => {
      if (!active.current || restoring.current) return;
      restoring.current = true;
      const ticket = ++run.current;
      const current = () => active.current && run.current === ticket;
      setPending([]);
      setSettled(false);
      void resume(sessions, current).then(
        ({ failed }) => {
          if (!current()) return;
          const report = useRestoreReport.getState();
          report.patchAgents({ done: failed.length === 0 });
          const agents = useRestoreReport.getState().agents;
          if (agents) {
            quietly(() =>
              showNotice(agentsNotice(agents), "session-restore-agents"),
            );
          }
          if (failed.length) {
            restoring.current = false;
            setPending(failed);
          } else finish();
        },
        () => {
          if (!current()) return;
          restoring.current = false;
          setPending([...sessions]);
        },
      );
    },
    [resume, finish],
  );

  useEffect(() => {
    if (!ready || started.current) return;
    started.current = true;
    const ticket = run.current;
    if (policy === "never") {
      finish(true);
      return;
    }
    void (async () => {
      const read = await readRestoreSnapshot();
      if (!active.current || run.current !== ticket) return;
      // Every saved session is offered: one whose space did not come back is
      // reopened in another space instead of being dropped (see `resume`).
      const usable = read.snapshot?.sessions ?? [];
      const rejected = [...read.rejected];
      if (read.invalid > 0) {
        rejected.push({
          file: read.report?.file ?? "",
          reason: `${read.invalid} saved session${read.invalid === 1 ? " was" : "s were"} incomplete and could not be reopened`,
        });
      }
      if (read.error) rejected.push({ file: "", reason: read.error });
      useRestoreReport.getState().setAgents({
        source: read.report?.source ?? "none",
        file: read.report?.file ?? null,
        savedAt: read.report?.savedAt ?? 0,
        rejected,
        quarantined: read.report?.quarantined ?? null,
        offered: usable.length,
        queued: usable.length,
        inFlight: 0,
        restored: 0,
        failed: [],
        reassigned: [],
        dismissed: 0,
        done: usable.length === 0,
      });
      if (usable.length === 0) {
        const agents = useRestoreReport.getState().agents;
        if (agents && rejected.length) {
          quietly(() =>
            showNotice(agentsNotice(agents), "session-restore-agents"),
          );
        }
        finish();
        return;
      }
      if (policy === "always") {
        restore(usable);
        return;
      }
      setPending(usable);
    })();
  }, [ready, policy, restore, finish]);

  const dismiss = useCallback(() => {
    // Kept in the session backups, and counted so session.status can say so.
    useRestoreReport
      .getState()
      .patchAgents({ dismissed: pending.length, queued: 0, done: true });
    finish();
  }, [pending.length, finish]);

  return { pending, restore, dismiss, settled };
}
