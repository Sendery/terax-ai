import type { SavedAgentSession } from "./restore";

/**
 * Sessions a restore just resumed, by the pane they were typed into. Between
 * the resume command and the agent reporting itself live, the capture would
 * otherwise not know the session is there (a crash in that window lost it),
 * nor which transcript it is (two panes in one directory).
 */
type Hint = { session: SavedAgentSession; at: number };

/** How long a resumed session is carried before its agent shows up live. */
export const HINT_TTL_MS = 120_000;

const hints = new Map<number, Hint>();

export function noteResumed(
  leafId: number,
  session: SavedAgentSession,
  at = Date.now(),
): void {
  hints.set(leafId, { session, at });
}

export function resumedHint(leafId: number): SavedAgentSession | null {
  return hints.get(leafId)?.session ?? null;
}

export function forgetResumed(leafId: number): void {
  hints.delete(leafId);
}

/** Hints still waiting for their agent, dropping the expired ones. */
export function pendingResumed(
  now = Date.now(),
): Array<[number, SavedAgentSession]> {
  const out: Array<[number, SavedAgentSession]> = [];
  for (const [leafId, hint] of hints) {
    if (now - hint.at > HINT_TTL_MS) hints.delete(leafId);
    else out.push([leafId, hint.session]);
  }
  return out;
}

/** Test hook. */
export function resetResumed(): void {
  hints.clear();
}
