import type { VaultReason } from "./vault";
import type { WriteOutcome } from "./writer";

export type FlushResult = {
  name: string;
  ok: boolean;
  /** Null when the document had nothing new to write. */
  seq: number | null;
  verified: boolean;
  error?: string;
  skipped?: string;
};

type Flusher = (
  reason: VaultReason,
) => Promise<WriteOutcome | { skipped: string }>;

const flushers = new Map<string, Flusher>();

/**
 * Registers what saves one document right now. Each persistence hook owns its
 * flusher, so a quit, an update or `session.save` saves the state as it is on
 * screen rather than the last debounced copy.
 */
export function registerFlusher(name: string, flusher: Flusher): () => void {
  flushers.set(name, flusher);
  return () => {
    if (flushers.get(name) === flusher) flushers.delete(name);
  };
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  fallback: T,
): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

/** Saves every registered document and reports each one. */
export async function flushAll(
  reason: VaultReason,
  timeoutMs = 2000,
): Promise<{ ok: boolean; results: FlushResult[] }> {
  const results = await Promise.all(
    [...flushers].map(async ([name, flusher]): Promise<FlushResult> => {
      const timedOut = { ok: false as const, error: "timed out" };
      const outcome = await withTimeout(
        flusher(reason).catch((error: unknown) => ({
          ok: false as const,
          error: error instanceof Error ? error.message : String(error),
        })),
        timeoutMs,
        timedOut,
      );
      if ("skipped" in outcome) {
        return {
          name,
          ok: true,
          seq: null,
          verified: false,
          skipped: outcome.skipped,
        };
      }
      if (!outcome.ok) {
        return {
          name,
          ok: false,
          seq: null,
          verified: false,
          error: outcome.error,
        };
      }
      return {
        name,
        ok: true,
        seq: outcome.report?.seq ?? null,
        verified: outcome.report?.verified ?? true,
      };
    }),
  );
  return { ok: results.every((result) => result.ok), results };
}

/** Test hook: forget every registered flusher. */
export function resetFlushers(): void {
  flushers.clear();
}
