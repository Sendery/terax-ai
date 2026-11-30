import { describe, expect, it } from "vitest";
import type { FlowRun } from "@/modules/agent-flow/model";
import type { FlowData } from "@/modules/agent-flow/useFlowData";
import {
  FLOW_FEED_IDLE_MS,
  flowFeedActive,
  flowTraceAllowed,
  publishFlowFeed,
  remoteFlowSnapshot,
  requestFlowFeed,
} from "./flowFeed";

function run(key: string, extra: Partial<FlowRun> = {}): FlowRun {
  return {
    key,
    group: "tab:1",
    tabTitle: "shell",
    startedAt: 1,
    harness: "claude",
    agent: "claude",
    events: [],
    ...extra,
  };
}

function data(extra: Partial<FlowData> = {}): FlowData {
  return {
    runs: [],
    children: [],
    digests: {},
    panes: [],
    hidden: new Set<string>(),
    deliveries: [],
    notifications: [],
    loading: false,
    failed: false,
    ...extra,
  } as unknown as FlowData;
}

describe("remote flow feed", () => {
  it("wakes on a request and goes idle after the idle window", () => {
    const now = 1_000_000;
    publishFlowFeed(null);
    expect(requestFlowFeed(false, now)).toBeNull();
    expect(flowFeedActive(now + FLOW_FEED_IDLE_MS - 1)).toBe(true);
    expect(flowFeedActive(now + FLOW_FEED_IDLE_MS)).toBe(false);
  });

  it("drops runs of private shells and the subagents under them", () => {
    const snapshot = remoteFlowSnapshot(
      data({
        runs: [
          run("public", { shellKey: "shell:1:10", sessionId: "s-public" }),
          run("secret", { shellKey: "shell:2:20", sessionId: "s-secret" }),
          run("history", { sessionId: "s-history" }),
        ],
        children: [
          run("child-public", { parentId: "s-public", sessionId: "c1" }),
          run("child-secret", { parentId: "s-secret", sessionId: "c2" }),
        ],
        hidden: new Set(["shell:2:20"]),
      }),
    );

    expect(snapshot.data.runs.map((r) => r.key)).toEqual(["public", "history"]);
    expect(snapshot.data.children.map((r) => r.key)).toEqual(["child-public"]);
    expect("hidden" in snapshot.data).toBe(false);
  });

  it("allows a trace only for a session the shared flow shows", () => {
    const snapshot = remoteFlowSnapshot(
      data({
        runs: [
          run("a", { sessionId: "abc" }),
          run("b", { harness: "generic", sessionId: "gen" }),
        ],
        children: [
          run("c", { harness: "pi", sessionId: "sub", parentId: "abc" }),
        ],
      }),
    );

    expect(flowTraceAllowed(snapshot, "claude", "abc")).toBe(true);
    expect(flowTraceAllowed(snapshot, "pi", "sub")).toBe(true);
    expect(flowTraceAllowed(snapshot, "pi", "abc")).toBe(false);
    expect(flowTraceAllowed(snapshot, "generic", "gen")).toBe(false);
    expect(flowTraceAllowed(null, "claude", "abc")).toBe(false);
  });
});
