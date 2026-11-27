import { useCallback, useMemo } from "react";
import { AgentIcon } from "@/modules/agents/lib/agentIcon";
import { displayAgent } from "@/modules/agents/lib/format";
import { relationDescription, relationLabel, type FlowRelation } from "@/modules/agent-flow/coordination";
import type { FlowRun, FlowTask, TraceEvent } from "@/modules/agent-flow/model";
import { describeActor, eventLabel, signalTone, type FlowBranch } from "@/modules/agent-flow/scene";
import { traceKey, type FlowTrace } from "@/modules/agent-flow/traceReader";
import { TAB_COLOR_CSS } from "@/modules/tabs/lib/tabColors";
import {
  accentStyle, FlowCanvas as GraphXFlowCanvas,
  type CanvasProps, type FlowActor, type FlowRelation as GraphXFlowRelation,
} from "../../../vendor/graphx-agent-flow/index.mjs";
import "../../../vendor/graphx-agent-flow/agent-flow.css";

export function accent(run: FlowRun) {
  return accentStyle(run.color && TAB_COLOR_CSS[run.color]);
}

export function runName(run: FlowRun, resolvedName?: string | null): string {
  return resolvedName || run.name || (run.sessionId ? `Session ${run.sessionId.slice(0, 8)}` : displayAgent(run.agent));
}

function colorForBranch(branch: FlowBranch) {
  return branch.run.color && TAB_COLOR_CSS[branch.run.color];
}

function displayEvent(event: TraceEvent) {
  return { id: event.id, at: event.at, label: eventLabel(event), text: event.text, file: event.file };
}

function displayRelation(relation: FlowRelation): GraphXFlowRelation {
  return {
    key: relation.key, from: relation.from, to: relation.to, kind: relation.kind,
    label: relationLabel(relation), description: relationDescription(relation),
    coordinator: relation.kind === "relay" && !relation.deliveries[0]?.from,
  };
}

type Props = Omit<CanvasProps<FlowBranch>, "getActor" | "getColor" | "relations" | "activeRelation" | "empty"> & {
  traces: ReadonlyMap<string, FlowTrace>;
  relations: readonly FlowRelation[];
  activeRelation?: FlowRelation;
  loading: boolean;
};

export function FlowCanvas({ traces, relations, activeRelation, loading, ...canvas }: Props) {
  const getActor = useCallback((branch: FlowBranch, task: FlowTask | undefined, time: number | null): FlowActor => {
    const trace = task ? traces.get(traceKey(task.run) ?? "") : branch.trace;
    const actor = describeActor(branch, task, trace, time);
    const { run } = branch;
    const processEvents = task?.process ? actor.signals.filter((event) => event.kind === "task-activity") : [];
    return {
      name: task?.label ?? runName(run, branch.trace?.name),
      label: actor.label,
      tone: actor.tone,
      agentLabel: displayAgent(run.agent),
      markerLabel: run.marker === "background" ? "Terax tasks" : undefined,
      glyph: <AgentIcon agent={run.agent} harness={run.harness} size={23} />,
      activity: actor.activity && displayEvent(actor.activity),
      speech: actor.speech && {
        ...displayEvent(actor.speech),
        label: actor.speech.kind === "user" ? "Prompt" : eventLabel(actor.speech),
      },
      tools: actor.tools.map(displayEvent),
      signals: actor.signals.map((event) => ({ id: event.id, tone: signalTone(event.kind) })),
      usage: actor.usage,
      processActivityAt: processEvents[processEvents.length - 1]?.at,
    };
  }, [traces]);
  const mapped = useMemo(() => relations.map(displayRelation), [relations]);
  const selected = useMemo(() => activeRelation && displayRelation(activeRelation), [activeRelation]);

  return <GraphXFlowCanvas {...canvas} getActor={getActor} getColor={colorForBranch}
    relations={mapped} activeRelation={selected} empty={loading
      ? { title: "Discovering sessions", description: "Looking for terminal activity and project history." }
      : { title: "No sessions in view", description: "Choose another source or start an agent in a Terax terminal." }} />;
}
