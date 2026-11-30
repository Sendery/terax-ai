import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Runs a task, waits, and runs it again, one call at a time. It stops while
 * the page is hidden, because a phone in a pocket should not keep a desktop
 * busy, and runs at once when the page comes back. The returned function asks
 * for an immediate run.
 */
export function usePolling(
  task: () => Promise<unknown>,
  intervalMs: number,
  enabled: boolean,
): () => void {
  const latest = useRef(task);
  const [kick, setKick] = useState(0);

  useEffect(() => {
    latest.current = task;
  }, [task]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `kick` restarts the loop on demand.
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      if (stopped || running) return;
      running = true;
      if (!document.hidden) {
        try {
          await latest.current();
        } catch {
          // The task reports its own failures.
        }
      }
      running = false;
      if (!stopped) timer = setTimeout(tick, intervalMs);
    };
    const onVisible = () => {
      if (document.hidden) return;
      clearTimeout(timer);
      void tick();
    };

    void tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, intervalMs, kick]);

  return useCallback(() => setKick((count) => count + 1), []);
}
