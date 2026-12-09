import type { VaultReason, VaultWriteReport } from "./vault";

export type WriteOutcome =
  | { ok: true; report: VaultWriteReport | null }
  | { ok: false; error: string };

/**
 * Serializes writes of one document: at most one in flight, and while it runs
 * only the newest payload waits behind it, so a burst of changes costs two
 * writes and the last one always lands. A failed write is retried by the next
 * `flush`, unless a newer payload replaced it.
 */
export type DocWriter<T> = {
  set: (payload: T, reason?: VaultReason) => Promise<WriteOutcome>;
  /** Resolves once nothing is pending or in flight, with the last outcome. */
  flush: (reason?: VaultReason) => Promise<WriteOutcome>;
  last: () => WriteOutcome | null;
};

export function createDocWriter<T>(
  write: (payload: T, reason: VaultReason) => Promise<VaultWriteReport>,
): DocWriter<T> {
  type Job = { payload: T; reason: VaultReason };
  let pending: Job | null = null;
  let failed: Job | null = null;
  let running: Promise<void> | null = null;
  let outcome: WriteOutcome | null = null;

  const drain = async () => {
    while (pending) {
      const job = pending;
      pending = null;
      try {
        const report = await write(job.payload, job.reason);
        outcome = { ok: true, report };
        failed = null;
      } catch (error) {
        outcome = {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        };
        failed = pending ? null : job;
      }
    }
    running = null;
  };

  const start = (): Promise<WriteOutcome> => {
    running ??= drain();
    return running.then(() => outcome ?? { ok: true, report: null });
  };

  return {
    set(payload, reason = "change") {
      pending = { payload, reason };
      failed = null;
      return start();
    },
    flush(reason) {
      if (!pending && failed) {
        pending = { ...failed, ...(reason && { reason }) };
        failed = null;
      } else if (pending && reason) {
        pending = { ...pending, reason };
      }
      if (!pending && !running) {
        return Promise.resolve(outcome ?? { ok: true, report: null });
      }
      return start();
    },
    last: () => outcome,
  };
}
