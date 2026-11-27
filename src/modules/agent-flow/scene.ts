import { liveTasks } from "@/modules/agents/lib/describeEvent";
import type { SessionDigest } from "@/modules/agents/lib/types";
import {
  beforeTime, FLOW_LABELS, flowTasks, sessionFamily, taskStartKind,
  type FlowKind, type FlowRun, type FlowTask, type TraceEvent,
} from "@/modules/agent-flow/model";
import { traceKey, type FlowTrace } from "@/modules/agent-flow/traceReader";

export {
  COMPACT_SCALE, contextPercent, edgeGeometry, fitCamera, fitFlowCamera, laneCamera, makeScene,
  nodeGeometry, overlaps, zoomCamera, zoomFlowCamera, type FlowArrangement,
} from "../../../vendor/graphx-agent-flow/index.mjs";
import type { FlowSelection } from "../../../vendor/graphx-agent-flow/index.mjs";
export type { FlowSelection };

const FINISHED_LINGER_MS = 30_000;
const UNCONFIRMED_IDLE_MS = 300_000;

export type FlowBranch = {
  run: FlowRun;
  events: readonly TraceEvent[];
  trace: FlowTrace | undefined;
  digest: SessionDigest | undefined;
  tasks: FlowTask[];
  start: number;
};

export type Actor = {
  label: string;
  tone: "active" | "waiting" | "complete" | "error" | "idle";
  speech: TraceEvent | undefined;
  activity: TraceEvent | undefined;
  tools: TraceEvent[];
  signals: TraceEvent[];
  usage: { tokens: number; cost: number | undefined; context?: { input: number; window: number } } | undefined;
};

export type SignalTone = "message" | "tool" | "branch" | "return" | "attention" | "state";

export function signalTone(kind: FlowKind): SignalTone {
  if (kind === "reply" || kind === "user") return "message";
  if (kind === "tool" || kind === "task-activity") return "tool";
  if (kind === "delegated" || kind === "subagent" || kind === "delivery") return "branch";
  if (kind === "monitor-started" || kind === "background-started" || kind === "loop-started") return "branch";
  if (kind === "returned" || kind === "finished" || kind === "turn-ended") return "return";
  if (kind === "attention" || kind === "notification" || kind === "error") return "attention";
  return "state";
}

export function signalEvents(events: readonly TraceEvent[], limit = 12): TraceEvent[] {
  const result: TraceEvent[] = [];
  for (let index = events.length - 1; index >= 0 && result.length < limit; index--) {
    const event = events[index];
    if (event.kind !== "usage" && event.kind !== "working") result.push(event);
  }
  return result.reverse();
}

export function eventStream(run: FlowRun, trace: FlowTrace | undefined): TraceEvent[] {
  return [...run.events, ...trace?.events ?? []].sort((a, b) => a.at - b.at);
}

export function branchFor(
  run: FlowRun,
  children: readonly FlowRun[],
  digests: Record<number, SessionDigest> | null,
  traces: ReadonlyMap<string, FlowTrace>,
): FlowBranch {
  const trace = traces.get(traceKey(run) ?? "");
  const events = eventStream(run, trace);
  const latestDigest = run.active && run.leafId !== undefined ? digests?.[run.leafId] : undefined;
  const digest = run.sessionId && latestDigest?.sessionId === run.sessionId ? latestDigest : undefined;
  const recorded = flowTasks(events);
  const family = sessionFamily(run, children);
  const tasks = family.length ? [...family, ...recorded.filter((task) => task.process)] : recorded;
  liveTasks(digest?.tasks ?? [], run.startedAt).forEach((task, index) => {
    const known = tasks.find((entry) => (task.id && entry.id === task.id)
      || ((entry.process?.kind ?? "subagent") === task.kind && entry.label === task.label
        && Math.abs(entry.at - task.startedAt) < 2000));
    if (task.kind === "subagent") {
      if (known) known.running = known.returnedAt === undefined;
      else if (!family.length) tasks.push({
        id: task.id ?? `digest:${task.startedAt}:${index}`, label: task.label, at: task.startedAt, running: true,
      });
      return;
    }
    const minuteStep = task.cron?.match(/^\*\/([1-9][0-9]?) \* \* \* \*$/)?.[1];
    const process: FlowTask["process"] = {
      kind: task.kind,
      state: task.kind === "monitor" ? "listening" : task.kind === "loop" ? "scheduled" : "running",
      cadence: minuteStep ? `Every ${minuteStep} min` : task.cron ? `Cron · ${task.cron}` : undefined,
      lastActivityAt: Math.max(known?.process?.lastActivityAt ?? 0, task.lastActivityAt ?? 0) || undefined,
    };
    if (known) known.process = process;
    else tasks.push({ id: task.id ?? `digest:${task.startedAt}:${index}`, label: task.label, at: task.startedAt, process });
  });
  return { run, trace, events, digest, tasks, start: run.createdAt ?? events[0]?.at ?? run.startedAt };
}

function retirementAt(task: FlowTask, traces: ReadonlyMap<string, FlowTrace>): number {
  if (task.returnedAt !== undefined) return task.returnedAt + FINISHED_LINGER_MS;
  if (task.process?.state === "paused") return 0;
  if (task.running || task.process?.state) return Infinity;
  const events = traces.get(traceKey(task.run) ?? "")?.events ?? [];
  let lastActivity = Math.max(task.at, task.run?.startedAt ?? 0, task.process?.lastActivityAt ?? 0);
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event.kind === "usage" || event.taskId) continue;
    lastActivity = Math.max(lastActivity, event.at);
    if (event.kind === "exited" || event.kind === "finished" || event.kind === "turn-ended" || event.kind === "error") {
      return event.at + FINISHED_LINGER_MS;
    }
    if (event.kind === "attention") return Infinity;
    break;
  }
  return lastActivity + UNCONFIRMED_IDLE_MS;
}

export function liveBranches(branches: readonly FlowBranch[], traces: ReadonlyMap<string, FlowTrace>, now: number, selection: FlowSelection | null) {
  let nextExpiry = Infinity;
  const visible = branches.flatMap((branch) => {
    if (!branch.tasks.length) return [branch];
    const kept = new Set<string>();
    const byId = new Map(branch.tasks.map((task) => [task.id, task]));
    for (const task of branch.tasks) {
      const inspecting = selection?.run === branch.run.key && selection.task === task.id;
      const expiry = inspecting ? Infinity : retirementAt(task, traces);
      if (expiry <= now) continue;
      nextExpiry = Math.min(nextExpiry, expiry);
      let ancestor: FlowTask | undefined = task;
      while (ancestor && !kept.has(ancestor.id)) {
        kept.add(ancestor.id);
        ancestor = ancestor.parentId ? byId.get(ancestor.parentId) : undefined;
      }
    }
    if (kept.size === branch.tasks.length) return [branch];
    if (!kept.size && branch.run.marker === "background") return [];
    return [{ ...branch, tasks: branch.tasks.filter((task) => kept.has(task.id)) }];
  });
  return { branches: visible, nextExpiry };
}

function combinedUsage(events: readonly TraceEvent[]): Actor["usage"] {
  let tokens = 0;
  let cost: number | undefined;
  let context: NonNullable<Actor["usage"]>["context"];
  let found = false;
  const records = new Map<string, NonNullable<TraceEvent["usage"]>>();
  for (const event of events) {
    const usage = event.usage;
    if (!usage) continue;
    found = true;
    if (usage.context && usage.context.window > 0) context = usage.context;
    if (usage.cumulative) {
      tokens = usage.tokens;
      if (usage.cost !== undefined && usage.cost !== null) cost = usage.cost;
    } else {
      records.set(usage.key ?? event.id, usage);
    }
  }
  for (const usage of records.values()) {
    tokens += usage.tokens;
    if (usage.cost !== undefined && usage.cost !== null) cost = (cost ?? 0) + usage.cost;
  }
  return found ? { tokens, cost, context } : undefined;
}

export function describeActor(
  branch: FlowBranch, task: FlowTask | undefined, trace: FlowTrace | undefined, time: number | null,
): Actor {
  const events = beforeTime(task ? trace?.events ?? [] : branch.events, time);
  const taskReturned = task?.returnedAt !== undefined && (time === null || task.returnedAt <= time);
  const status = [...events].reverse().find((event) => (
    (event.kind === "error" && !event.taskId) || event.kind === "exited" ||
    event.kind === "attention" || event.kind === "finished" || event.kind === "turn-ended" ||
    event.kind === "started" || event.kind === "working" || event.kind === "tool" || event.kind === "delegated"
  ));
  let tone: Actor["tone"] = "idle";
  let label = task ? "Delegated" : branch.run.projectHistory ? "History" : "Recorded";
  if (taskReturned) {
    tone = task?.failed ? "error" : "complete";
    label = task?.failed ? "Failed" : task?.process ? "Ended" : "Returned";
  } else if (task?.process) {
    if (time !== null) label = "Recorded";
    else if (task.process.state === "running") { tone = "active"; label = "Running"; }
    else if (task.process.state === "listening") label = "Listening";
    else if (task.process.state === "scheduled") label = "Scheduled";
    else if (task.process.state === "paused") label = "Paused";
    else label = "Recorded";
  } else if (time === null && task?.running) {
    tone = "active";
    label = "Working";
  } else if (status) {
    if (status.kind === "error") {
      tone = "error";
      label = "Error";
    } else if (status.kind === "attention") {
      tone = "waiting";
      label = status.text || "Needs input";
    } else if (status.kind === "finished" || status.kind === "turn-ended") {
      tone = "complete";
      label = "Turn complete";
    } else if (status.kind === "exited") {
      label = "Exited";
    } else if (branch.run.active || time !== null) {
      tone = "active";
      label = "Working";
    }
  }
  const relevant = [...events].reverse();
  const activity = relevant.find((event) => event.kind !== "usage" && (event.kind !== "returned" || task));
  const speech = relevant.find((event) => (event.kind === "reply" || event.kind === "user" || event.kind === "attention") && !!event.text);
  const digest = time === null && !task ? branch.digest : undefined;
  const summary = digest?.pendingQuestion ?? digest?.lastReply ?? digest?.recap;
  const recentTurn = relevant.find((event) => event.kind === "user");
  const recordedSignals = task && !trace
    ? branch.events.filter((event) => (time === null || event.at <= time)
      && (event.taskId === task.id || event.id === task.id))
    : events;
  const signals = signalEvents(task?.process ? processEvents(task, recordedSignals, time) : recordedSignals);
  return {
    label, tone, activity: activity ?? signals[signals.length - 1],
    speech: speech ?? (summary ? { id: `summary:${summary}`, kind: "reply", at: digest?.lastReplyAt ?? branch.start, text: summary } : undefined),
    tools: relevant.filter((event) => event.kind === "tool" && (!recentTurn || event.at >= recentTurn.at)).slice(0, 2),
    signals,
    usage: combinedUsage(events),
  };
}

export function processEvents(task: FlowTask, events: readonly TraceEvent[], time: number | null): TraceEvent[] {
  const kind = taskStartKind(task);
  const activity = task.process?.lastActivityAt;
  const result = [...events];
  if (!result.some((event) => event.kind === kind) && (time === null || task.at <= time)) {
    result.push({ id: `${task.id}:started`, at: task.at, kind, taskId: task.id });
  }
  if (activity !== undefined && activity > task.at && (time === null || activity <= time)
      && !result.some((event) => event.at === activity && event.kind === "task-activity")) {
    result.push({ id: `${task.id}:activity:${activity}`, at: activity, kind: "task-activity", taskId: task.id });
  }
  return result.sort((a, b) => a.at - b.at);
}

export function eventLabel(event: TraceEvent): string {
  return event.kind === "tool" && event.text ? event.text : FLOW_LABELS[event.kind];
}
