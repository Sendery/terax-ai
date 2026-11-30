import { useCallback, useRef, useState } from "react";
import { AgentFlowView } from "@/modules/agent-flow/AgentFlow";
import type { FlowWindowSnapshot } from "@/modules/agent-flow/flowWindow";
import type { RemoteApi } from "./api";
import { usePolling } from "./lib/usePolling";
import { provideRemoteTauri } from "./tauriShim";

const FLOW_POLL_MS = 2500;
const NO_HIDDEN: ReadonlySet<string> = new Set();

type SnapshotResult = {
  snapshot: FlowWindowSnapshot | null;
  warming: boolean;
};

type Props = {
  api: RemoteApi;
  onOpen: (leafId: number) => void;
};

/** The desktop's Agent Flow canvas, fed by the remote bridge. */
export default function FlowScreen({ api, onOpen }: Props) {
  // Before the first render of the canvas, whose effects read transcripts.
  provideRemoteTauri(api);
  const [snapshot, setSnapshot] = useState<FlowWindowSnapshot | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const wantsRefresh = useRef(false);

  const load = useCallback(async () => {
    try {
      const result = await api.call<SnapshotResult>("remote.flow.snapshot", {
        refresh: wantsRefresh.current,
      });
      wantsRefresh.current = false;
      if (result.snapshot) setSnapshot(result.snapshot);
      setProblem(null);
    } catch (error) {
      setProblem(
        error instanceof Error ? error.message : "Agent Flow is not reachable",
      );
    }
  }, [api]);
  const poll = usePolling(load, FLOW_POLL_MS, true);

  if (!snapshot)
    return (
      <div className="list">
        <p className="hint">{problem ?? "Loading Agent Flow…"}</p>
      </div>
    );

  return (
    <div className="flow-host dark">
      <AgentFlowView
        open
        data={{ ...snapshot.data, hidden: NO_HIDDEN as Set<string> }}
        background={snapshot.background}
        refresh={refresh}
        onRefresh={() => {
          wantsRefresh.current = true;
          setRefresh((value) => value + 1);
          poll();
        }}
        onActivate={(_tabId, leafId) => onOpen(leafId)}
        windowMessage={problem ?? undefined}
      />
    </div>
  );
}
