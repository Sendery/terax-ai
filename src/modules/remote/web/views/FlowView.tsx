import { AgentFlowView } from "@/modules/agent-flow/AgentFlow";
import type { FlowWindowSnapshot } from "@/modules/agent-flow/flowWindow";
import {
  DesktopHeader,
  IconButton,
} from "@/modules/remote/web/components/Header";
import { Icon } from "@/modules/remote/web/components/Icon";
import { useBack } from "@/modules/remote/web/lib/hooks";
import { readJson, writeJson } from "@/modules/remote/web/lib/storage";
import { usePolling } from "@/modules/remote/web/lib/usePolling";
import { useShell } from "@/modules/remote/web/shell";
import { provideRemoteTauri } from "@/modules/remote/web/tauriShim";
import { useCallback, useRef, useState } from "react";

const FLOW_POLL_MS = 2500;
const NO_HIDDEN: ReadonlySet<string> = new Set();

type SnapshotResult = {
  snapshot: FlowWindowSnapshot | null;
  warming: boolean;
};

/**
 * The desktop's Agent Flow canvas, fed by the remote bridge. It stays mounted
 * while other views show, so the canvas keeps its place, but it only asks
 * the desktop for snapshots while it is on screen.
 */
export default function FlowView({ active }: { active: boolean }) {
  const shell = useShell();
  const { api } = shell;
  // Before the first render of the canvas, whose effects read transcripts.
  provideRemoteTauri(api);
  const [snapshot, setSnapshot] = useState<FlowWindowSnapshot | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const timelineKey = `${shell.storeKey}:timeline`;
  const [timeline, setTimeline] = useState(
    () => readJson<boolean>(timelineKey) ?? true,
  );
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
  const poll = usePolling(load, FLOW_POLL_MS, active);

  // Back closes the canvas's open panel (inspector, details) first.
  useBack(() => {
    const panels = document.querySelectorAll<HTMLButtonElement>(
      '.flow-host button[aria-label^="Close"]',
    );
    const top = panels[panels.length - 1];
    if (!top) return false;
    top.click();
    return true;
  }, active);

  const toggleTimeline = () => {
    setTimeline((open) => {
      writeJson(timelineKey, !open);
      return !open;
    });
  };

  const dark = document.documentElement.classList.contains("dark");
  return (
    <div className="r-view">
      <DesktopHeader
        actions={
          <IconButton
            icon="refresh"
            label="Refresh Agent Flow"
            onClick={() => {
              wantsRefresh.current = true;
              setRefresh((value) => value + 1);
              poll();
            }}
          />
        }
      />
      {snapshot ? (
        <div
          className={`flow-host r-flow${dark ? " dark" : ""}`}
          data-timeline={timeline ? "open" : "closed"}
        >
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
            onActivate={(_tabId, leafId) => shell.openTerminal(leafId, true)}
            windowMessage={problem ?? undefined}
          />
        </div>
      ) : (
        <div className="r-scroll">
          <p className="r-hint">{problem ?? "Loading Agent Flow…"}</p>
        </div>
      )}
      {snapshot ? (
        <button
          type="button"
          className="r-timeline-toggle"
          aria-expanded={timeline}
          onClick={toggleTimeline}
        >
          <Icon name="chev" size={14} className={timeline ? "" : "r-flip"} />
          <span>{timeline ? "Hide timeline" : "Show timeline"}</span>
        </button>
      ) : null}
    </div>
  );
}
