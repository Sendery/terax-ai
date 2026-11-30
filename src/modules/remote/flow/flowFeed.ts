import type { FlowWindowSnapshot } from "@/modules/agent-flow/flowWindow";
import { windowSnapshot } from "@/modules/agent-flow/flowWindow";
import type { FlowBranch } from "@/modules/agent-flow/scene";
import { traceTarget } from "@/modules/agent-flow/traceReader";
import type { FlowData } from "@/modules/agent-flow/useFlowData";

/**
 * The Agent Flow a paired phone watches. Nothing is computed until a phone
 * asks, and the feed goes quiet again once it stops asking, so the desktop
 * pays for the flow only while someone looks at it remotely.
 */
export const FLOW_FEED_IDLE_MS = 20_000;

let latest: FlowWindowSnapshot | null = null;
let requestedAt = Number.NEGATIVE_INFINITY;
let refreshTick = 0;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

export type FlowFeedState = { active: boolean; refresh: number };

/** Held in the store, never derived in render, so memoised components see it change. */
let state: FlowFeedState = { active: false, refresh: 0 };

function setState(next: FlowFeedState) {
  state = next;
  for (const listener of listeners) listener();
}

export function subscribeFlowFeed(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function flowFeedState(): FlowFeedState {
  return state;
}

export function flowFeedActive(now = Date.now()): boolean {
  return now - requestedAt < FLOW_FEED_IDLE_MS;
}

/** A phone asked: keep the feed warm and hand back what it has so far. */
export function requestFlowFeed(
  refresh: boolean,
  now = Date.now(),
): FlowWindowSnapshot | null {
  requestedAt = now;
  if (refresh) refreshTick += 1;
  if (!state.active || refresh)
    setState({ active: true, refresh: refreshTick });
  clearTimeout(idleTimer);
  idleTimer = setTimeout(expireFlowFeed, FLOW_FEED_IDLE_MS);
  return latest;
}

export function publishFlowFeed(snapshot: FlowWindowSnapshot | null): void {
  latest = snapshot;
}

/** Once phones stop asking, so a stale picture is never served. */
export function expireFlowFeed(): void {
  clearTimeout(idleTimer);
  latest = null;
  setState({ active: false, refresh: refreshTick });
}

/**
 * The detached window's snapshot, minus every run that belongs to a private
 * shell and the subagents under it. The detached window lives inside the
 * app; this one crosses the network.
 */
export function remoteFlowSnapshot(
  data: FlowData,
  background?: FlowBranch,
): FlowWindowSnapshot {
  const snapshot = windowSnapshot(data, background);
  const runs = snapshot.data.runs.filter(
    (run) => !run.shellKey || !data.hidden.has(run.shellKey),
  );
  const kept = new Set(runs.map((run) => run.sessionId).filter(Boolean));
  const children = snapshot.data.children.filter(
    (child) => !child.parentId || kept.has(child.parentId),
  );
  return { ...snapshot, data: { ...snapshot.data, runs, children } };
}

/** A phone may read the transcript of a session the flow already shows it. */
export function flowTraceAllowed(
  snapshot: FlowWindowSnapshot | null,
  provider: string,
  id: string,
): boolean {
  if (!snapshot) return false;
  const runs = [...snapshot.data.runs, ...snapshot.data.children];
  if (snapshot.background) runs.push(snapshot.background.run);
  return runs.some((run) => {
    const target = traceTarget(run, false);
    return target?.provider === provider && target.id === id;
  });
}

export function currentFlowFeed(): FlowWindowSnapshot | null {
  return latest;
}
