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

/**
 * Reasons that always write the newest document, even unchanged, so the
 * generation they leave is the final state: a damaged primary then falls back
 * to exactly what was on screen when the app went away.
 */
const CHECKPOINT_REASONS: ReadonlySet<VaultReason> = new Set([
  "quit",
  "update",
  "close",
]);

export function createDocWriter<T>(
  write: (payload: T, reason: VaultReason) => Promise<VaultWriteReport>,
): DocWriter<T> {
  type Job = { payload: T; reason: VaultReason };
  let pending: Job | null = null;
  let failed: Job | null = null;
  let latest: { payload: T } | null = null;
  let inFlight: Job | null = null;
  let written: Job | null = null;
  let running: Promise<void> | null = null;
  let outcome: WriteOutcome | null = null;

  const drain = async () => {
    while (pending) {
      const job = pending;
      pending = null;
      inFlight = job;
      try {
        const report = await write(job.payload, job.reason);
        outcome = { ok: true, report };
        failed = null;
        written = job;
      } catch (error) {
        outcome = {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        };
        failed = pending ? null : job;
      }
      inFlight = null;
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
      latest = { payload };
      failed = null;
      return start();
    },
    flush(reason) {
      // The job whose document lands last; a checkpoint it already is needs
      // no second write.
      const last = pending ?? inFlight ?? (failed ? null : written);
      if (
        reason &&
        CHECKPOINT_REASONS.has(reason) &&
        latest &&
        !(last && last.payload === latest.payload && last.reason === reason)
      ) {
        pending = { payload: latest.payload, reason };
        failed = null;
      } else if (!pending && failed) {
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
