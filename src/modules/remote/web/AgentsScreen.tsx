import { lazy, Suspense, useState } from "react";
import type { RemoteAgent } from "@/modules/remote/lib/protocol";
import type { RemoteApi } from "./api";
import { agentStateLabel, type RemotePane, relativeAge } from "./lib/view";

// The canvas is the desktop's whole Agent Flow module; load it only when asked.
const FlowScreen = lazy(() => import("./FlowScreen"));

type Props = {
  api: RemoteApi;
  agents: RemoteAgent[];
  panes: RemotePane[];
  now: number;
  onOpen: (leafId: number) => void;
};

export function AgentsScreen(props: Props) {
  const [mode, setMode] = useState<"flow" | "list">("flow");
  return (
    <div className="agents">
      <fieldset className="segmented" aria-label="Agents view">
        <button
          type="button"
          aria-pressed={mode === "flow"}
          onClick={() => setMode("flow")}
        >
          Flow
        </button>
        <button
          type="button"
          aria-pressed={mode === "list"}
          onClick={() => setMode("list")}
        >
          List
        </button>
      </fieldset>
      {mode === "flow" ? (
        <Suspense
          fallback={
            <div className="list">
              <p className="hint">Loading Agent Flow…</p>
            </div>
          }
        >
          <FlowScreen api={props.api} onOpen={props.onOpen} />
        </Suspense>
      ) : (
        <AgentList {...props} />
      )}
    </div>
  );
}

function AgentList({ agents, panes, now, onOpen }: Props) {
  if (agents.length === 0)
    return (
      <div className="list">
        <p className="hint">No agent is running in a public terminal.</p>
      </div>
    );
  return (
    <div className="list">
      {agents.map((agent) => {
        const pane = panes.find((p) => p.leafId === agent.leafId);
        const said = agent.pendingQuestion ?? agent.recap ?? agent.lastReply;
        return (
          <button
            key={agent.leafId}
            type="button"
            className="card agent"
            onClick={() => onOpen(agent.leafId)}
          >
            <span className="agent-head">
              <span
                className={agent.status === "waiting" ? "dot wait" : "dot up"}
                aria-hidden="true"
              />
              <strong>{agent.name ?? pane?.title ?? agent.agent}</strong>
              <span className="age">
                {relativeAge(agent.lastActivityAt, now)}
              </span>
            </span>
            <span className="agent-meta">
              {agentStateLabel(agent.status, agent.reason)} · {agent.agent}
              {pane ? ` · ${pane.title}` : ""}
            </span>
            {said ? (
              <span
                className={agent.pendingQuestion ? "said question" : "said"}
              >
                {said}
              </span>
            ) : null}
            {agent.tasks.length > 0 || agent.prs.length > 0 ? (
              <span className="chips">
                {agent.tasks.map((task) => (
                  <span key={`${task.kind}:${task.label}`} className="chip">
                    {task.label}
                  </span>
                ))}
                {agent.prs.map((pr) => (
                  <span key={pr.url} className="chip">
                    #{pr.number}
                  </span>
                ))}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
