import { useEffect, useSyncExternalStore } from "react";
import { useFlowBackground } from "@/modules/agent-flow/background";
import { useFlowData } from "@/modules/agent-flow/useFlowData";
import type { Tab } from "@/modules/tabs";
import {
  expireFlowFeed,
  FLOW_FEED_IDLE_MS,
  flowFeedActive,
  flowFeedRefresh,
  flowFeedVersion,
  publishFlowFeed,
  remoteFlowSnapshot,
  subscribeFlowFeed,
} from "./flowFeed";

function ActiveFlowFeed({
  tabs,
  refresh,
}: {
  tabs: readonly Tab[];
  refresh: number;
}) {
  const data = useFlowData(tabs, true, refresh);
  const background = useFlowBackground(true);
  useEffect(() => {
    publishFlowFeed(remoteFlowSnapshot(data, background));
  }, [data, background]);
  return null;
}

/**
 * Computes Agent Flow for a paired phone, the way the detached window's
 * bridge does for that window. Renders nothing and runs no hook while no phone
 * has asked in the last few seconds.
 */
export function RemoteFlowSource({ tabs }: { tabs: readonly Tab[] }) {
  const version = useSyncExternalStore(subscribeFlowFeed, flowFeedVersion);
  const active = flowFeedActive();

  // biome-ignore lint/correctness/useExhaustiveDependencies: each request bumps `version`, which restarts the idle timer.
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => {
      if (!flowFeedActive()) expireFlowFeed();
    }, FLOW_FEED_IDLE_MS + 500);
    return () => clearTimeout(timer);
  }, [active, version]);

  return active ? (
    <ActiveFlowFeed tabs={tabs} refresh={flowFeedRefresh()} />
  ) : null;
}
