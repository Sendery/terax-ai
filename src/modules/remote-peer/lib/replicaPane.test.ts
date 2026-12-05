import type { ReplicaStatus } from "@/modules/terminal/gl/engineSession";
import { describe, expect, it } from "vitest";
import {
  ENDED_MESSAGE,
  INITIAL_REPLICA_STATE,
  MAX_REATTACH,
  remoteLeafId,
  replicaStep,
} from "./replicaPane";

const status = (
  kind: ReplicaStatus["kind"],
  message: string | null = null,
  code: string | null = null,
): ReplicaStatus => ({ kind, code, message });

describe("replicaStep", () => {
  it("goes live and forgets earlier refusals", () => {
    const { state, effect } = replicaStep(
      { phase: "retrying", message: "x", reattachments: 2 },
      status("live"),
    );
    expect(state).toEqual({ phase: "live", message: null, reattachments: 0 });
    expect(effect).toEqual({ kind: "none" });
  });

  it("attaches again with a growing pause, then gives up", () => {
    let state = INITIAL_REPLICA_STATE;
    const delays: number[] = [];
    for (let i = 0; i < MAX_REATTACH; i++) {
      const step = replicaStep(state, status("denied", "Attach first"));
      state = step.state;
      expect(step.effect.kind).toBe("reattach");
      if (step.effect.kind === "reattach") delays.push(step.effect.delayMs);
    }
    expect(delays).toEqual([1000, 2000, 3000]);
    const last = replicaStep(state, status("denied", null));
    expect(last.effect).toEqual({ kind: "none" });
    expect(last.state.phase).toBe("unavailable");
    expect(last.state.message).toMatch(/no longer shares/);
  });

  it("reports an ended session, a lost peer and refused input", () => {
    expect(replicaStep(INITIAL_REPLICA_STATE, status("ended")).state).toEqual({
      ...INITIAL_REPLICA_STATE,
      phase: "ended",
      message: ENDED_MESSAGE,
    });
    for (const kind of ["revoked", "offline"] as const) {
      const step = replicaStep(INITIAL_REPLICA_STATE, status(kind, "gone"));
      expect(step.state).toBe(INITIAL_REPLICA_STATE);
      expect(step.effect).toEqual({
        kind: "peerLost",
        status: status(kind, "gone"),
      });
    }
    expect(
      replicaStep(
        INITIAL_REPLICA_STATE,
        status("input", "This device is paired as read-only", "read_only"),
      ).effect,
    ).toEqual({
      kind: "inputError",
      error: {
        code: "read_only",
        message: "This device is paired as read-only",
      },
    });
  });

  it("keeps a retry message while reconnecting", () => {
    const { state } = replicaStep(
      INITIAL_REPLICA_STATE,
      status("retrying", "The tunnel is restarting"),
    );
    expect(state.phase).toBe("retrying");
    expect(state.message).toBe("The tunnel is restarting");
  });
});

describe("remoteLeafId", () => {
  it("gives each host pane of each peer its own stable negative id", () => {
    const a = remoteLeafId("peer-a", 3);
    expect(a).toBeLessThan(0);
    expect(remoteLeafId("peer-a", 3)).toBe(a);
    const others = [remoteLeafId("peer-a", 4), remoteLeafId("peer-b", 3)];
    expect(new Set([a, ...others]).size).toBe(3);
    for (const id of others) expect(id).toBeLessThan(0);
  });
});
