import type { RemoteTerminalScreen } from "@/modules/remote/lib/protocol";
import type { RemoteApi } from "@/modules/remote/web/api";
import { tailLines } from "@/modules/remote/web/lib/tabs";
import { usePolling } from "@/modules/remote/web/lib/usePolling";
import { useCallback, useEffect, useRef, useState } from "react";

const TAIL_LINES = 6;
const TAIL_POLL_MS = 8000;

/**
 * The last lines of the panes whose cards are on screen, read lazily and
 * slowly: a card thumbnail does not need a live terminal.
 */
export function useTails(api: RemoteApi, enabled: boolean) {
  const [tails, setTails] = useState<ReadonlyMap<number, string>>(new Map());
  const visible = useRef(new Set<number>());
  const [kick, setKick] = useState(0);

  const read = useCallback(async () => {
    const ids = [...visible.current];
    for (const leafId of ids) {
      try {
        const screen = await api.call<RemoteTerminalScreen>(
          "remote.terminal.read",
          { leafId, lines: TAIL_LINES * 3 },
        );
        const text = tailLines(screen.text, TAIL_LINES);
        setTails((map) => {
          if (map.get(leafId) === text) return map;
          const next = new Map(map);
          next.set(leafId, text);
          return next;
        });
      } catch {
        // A pane that is not started or went private just shows no lines.
      }
    }
  }, [api]);
  const poll = usePolling(read, TAIL_POLL_MS, enabled);

  // biome-ignore lint/correctness/useExhaustiveDependencies: kick asks for a read.
  useEffect(() => {
    if (kick > 0) poll();
  }, [kick]);

  /** Cards call this as they enter or leave the screen. */
  const watch = useCallback((leafIds: readonly number[], onScreen: boolean) => {
    let added = false;
    for (const id of leafIds) {
      if (onScreen && !visible.current.has(id)) {
        visible.current.add(id);
        added = true;
      } else if (!onScreen) visible.current.delete(id);
    }
    if (added) setKick((k) => k + 1);
  }, []);

  return { tails, watch };
}
