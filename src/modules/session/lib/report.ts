import { create } from "zustand";
import type { VaultLoadReport, VaultRejected, VaultSource } from "./vault";

export type SkippedTab = {
  spaceId: string;
  spaceName: string;
  index: number;
  kind: string;
  reason: string;
};

export type SpacesRestore = {
  source: VaultSource;
  file: string | null;
  savedAt: number;
  rejected: VaultRejected[];
  quarantined: string | null;
  legacyBackup: string | null;
  spaces: number;
  tabs: number;
  skippedTabs: SkippedTab[];
  /** Saved tab lists whose space no longer exists; kept in the backups. */
  orphanStates: string[];
  /** Set when nothing could be read, so this launch writes nothing over it. */
  loadError: string | null;
};

export type AgentOutcome = {
  agent: string;
  cwd: string;
  tabTitle: string;
  reason: string;
};

export type AgentsRestore = {
  source: VaultSource;
  file: string | null;
  savedAt: number;
  rejected: VaultRejected[];
  quarantined: string | null;
  offered: number;
  queued: number;
  inFlight: number;
  restored: number;
  failed: AgentOutcome[];
  /** Sessions whose space was gone, reopened in another one instead. */
  reassigned: AgentOutcome[];
  dismissed: number;
  done: boolean;
};

type ReportState = {
  spaces: SpacesRestore | null;
  agents: AgentsRestore | null;
  setSpaces: (spaces: SpacesRestore) => void;
  setAgents: (agents: AgentsRestore | null) => void;
  patchAgents: (patch: Partial<AgentsRestore>) => void;
};

/** What this launch restored and from where, for the notice and `session.status`. */
export const useRestoreReport = create<ReportState>((set) => ({
  spaces: null,
  agents: null,
  setSpaces: (spaces) => set({ spaces }),
  setAgents: (agents) => set({ agents }),
  patchAgents: (patch) =>
    set((state) =>
      state.agents ? { agents: { ...state.agents, ...patch } } : {},
    ),
}));

export function loadFields(report: VaultLoadReport) {
  return {
    source: report.source,
    file: report.file,
    savedAt: report.savedAt,
    quarantined: report.quarantined,
  };
}

export type Notice = {
  tone: "info" | "warning";
  title: string;
  lines: string[];
};

const MAX_LINES = 6;

function clock(at: number): string {
  if (!at) return "an unknown time";
  const date = new Date(at);
  const sameDay = new Date().toDateString() === date.toDateString();
  return sameDay
    ? date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
}

function capped(lines: string[]): string[] {
  if (lines.length <= MAX_LINES) return lines;
  return [
    ...lines.slice(0, MAX_LINES - 1),
    `and ${lines.length - MAX_LINES + 1} more (run session.status for the full list)`,
  ];
}

/**
 * The notice a launch shows about its tabs, or null when the newest snapshot
 * was read whole and every tab came back.
 */
export function spacesNotice(report: SpacesRestore): Notice | null {
  if (report.loadError) {
    return {
      tone: "warning",
      title: "Your saved tabs could not be read",
      lines: [
        report.loadError,
        "This window will not overwrite them. Quit and reopen Terax to try again.",
      ],
    };
  }
  const lines: string[] = [];
  for (const rejected of report.rejected) {
    lines.push(`${rejected.file}: ${rejected.reason}.`);
  }
  if (report.quarantined)
    lines.push(`The damaged file is kept as ${report.quarantined}.`);
  for (const tab of report.skippedTabs) {
    lines.push(
      `A ${tab.kind} tab in ${tab.spaceName} (position ${tab.index + 1}) could not be reopened: ${tab.reason}.`,
    );
  }
  if (report.orphanStates.length) {
    lines.push(
      `${report.orphanStates.length} saved tab list${report.orphanStates.length === 1 ? " has" : "s have"} no space any more and ${report.orphanStates.length === 1 ? "is" : "are"} kept in the backups.`,
    );
  }
  const counts = `${report.tabs} tab${report.tabs === 1 ? "" : "s"} in ${report.spaces} space${report.spaces === 1 ? "" : "s"}`;
  if (report.source === "generation") {
    return {
      tone: "warning",
      title: `Restored ${counts} from the backup of ${clock(report.savedAt)}`,
      lines: capped(lines),
    };
  }
  if (report.source === "legacy") {
    return {
      tone: lines.length ? "warning" : "info",
      title: `Restored ${counts} saved by an earlier version of Terax`,
      lines: capped(lines),
    };
  }
  if (report.source === "none" && report.rejected.length) {
    return {
      tone: "warning",
      title: "No saved session could be read",
      lines: capped([
        ...lines,
        "The unreadable files are kept in the session backups.",
      ]),
    };
  }
  if (!lines.length) return null;
  return {
    tone: "warning",
    title: `Restored ${counts}, with problems`,
    lines: capped(lines),
  };
}

/** The notice an agent restore ends with, or null when every session reopened. */
export function agentsNotice(report: AgentsRestore): Notice | null {
  const lines: string[] = [];
  for (const rejected of report.rejected)
    lines.push(`${rejected.file}: ${rejected.reason}.`);
  for (const moved of report.reassigned) {
    lines.push(`${moved.tabTitle || moved.cwd}: ${moved.reason}.`);
  }
  for (const failed of report.failed) {
    lines.push(
      `${failed.tabTitle || failed.cwd} (${failed.agent}) was not reopened: ${failed.reason}.`,
    );
  }
  const from =
    report.source === "generation"
      ? ` from the backup of ${clock(report.savedAt)}`
      : report.source === "legacy"
        ? " saved by an earlier version of Terax"
        : "";
  if (!lines.length && !from) return null;
  const title = `Reopened ${report.restored} of ${report.offered} agent session${report.offered === 1 ? "" : "s"}${from}`;
  return {
    tone: report.failed.length || report.rejected.length ? "warning" : "info",
    title,
    lines: capped(lines),
  };
}
