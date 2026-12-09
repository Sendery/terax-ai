import {
  loadUsable,
  type VaultLoadReport,
  type VaultReason,
  type VaultRejected,
  vaultWrite,
} from "@/modules/session/lib/vault";
import { createDocWriter, type WriteOutcome } from "@/modules/session/lib/writer";
import {
  type AgentRestoreSnapshot,
  RESTORE_SNAPSHOT_VERSION,
  readRestoreSnapshotValue,
  type SavedAgentSession,
} from "./restore";

/**
 * Which agent sessions were live the last time Terax was running.
 *
 * A document of its own in the session vault, apart from the spaces: the
 * space state describes tabs, while this is a record the next launch consumes.
 * It is written while the agents run rather than at shutdown, which is what
 * makes it survive a crash or a kill; every exit that can wait also saves it
 * once more on the way out.
 */
const writer = createDocWriter<AgentRestoreSnapshot>((payload, reason) =>
  vaultWrite("agents", payload, reason),
);

export type ReadRestore = {
  snapshot: AgentRestoreSnapshot | null;
  report: VaultLoadReport | null;
  rejected: VaultRejected[];
  /** Saved entries dropped because they could not be reopened. */
  invalid: number;
  error: string | null;
};

export async function readRestoreSnapshot(): Promise<ReadRestore> {
  let invalid = 0;
  try {
    const { report, value, rejected } = await loadUsable<AgentRestoreSnapshot | null>(
      "agents",
      (loaded) => {
        // Older builds kept the snapshot under a `snapshot` key of their store.
        const raw =
          loaded.format === "legacy"
            ? (loaded.payload as { snapshot?: unknown } | null)?.snapshot
            : loaded.payload;
        const parsed = readRestoreSnapshotValue(raw);
        if (!parsed.ok) return parsed;
        invalid = parsed.invalid;
        return { ok: true, value: parsed.snapshot };
      },
    );
    return { snapshot: value, report, rejected, invalid, error: null };
  } catch (error) {
    return {
      snapshot: null,
      report: null,
      rejected: [],
      invalid,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export function writeRestoreSnapshot(
  snapshot: AgentRestoreSnapshot,
  reason: VaultReason = "change",
): Promise<WriteOutcome> {
  return writer.set(snapshot, reason);
}

/** Records that nothing is waiting to be reopened. The backups keep the rest. */
export function clearRestoreSnapshot(): Promise<WriteOutcome> {
  return writer.set(
    { version: RESTORE_SNAPSHOT_VERSION, savedAt: Date.now(), sessions: [] },
    "restore",
  );
}

export function flushRestoreSnapshot(reason?: VaultReason): Promise<WriteOutcome> {
  return writer.flush(reason);
}

export type { AgentRestoreSnapshot, SavedAgentSession };
