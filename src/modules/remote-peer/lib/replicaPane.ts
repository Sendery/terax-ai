import type { ReplicaStatus } from "@/modules/terminal/gl/engineSession";
import type { PeerError } from "./native";

export type ReplicaPhase =
  | "attaching"
  /** The host pane has not started yet; attached as soon as it has. */
  | "waiting"
  | "live"
  | "retrying"
  | "ended"
  | "unavailable";

export type ReplicaPaneState = {
  phase: ReplicaPhase;
  message: string | null;
  /** Attaches in a row the host refused; reset once the stream is live. */
  reattachments: number;
};

export type ReplicaEffect =
  | { kind: "none" }
  /** Attach again and open a new replica after `delayMs`. */
  | { kind: "reattach"; delayMs: number }
  /** The peer is gone for every pane: revoked or disconnected. */
  | { kind: "peerLost"; status: ReplicaStatus }
  | { kind: "inputError"; error: PeerError };

export const MAX_REATTACH = 3;
export const ENDED_MESSAGE = "This terminal has ended on the remote Terax.";
export const STARTING_MESSAGE = "Starting the terminal on the remote Terax…";
export const NOT_STARTED_MESSAGE =
  "This terminal has not started on the remote Terax yet. It shows here once it starts there.";
const UNSHARED_MESSAGE = "The remote Terax no longer shares this terminal.";

export const INITIAL_REPLICA_STATE: ReplicaPaneState = {
  phase: "attaching",
  message: null,
  reattachments: 0,
};

const none: ReplicaEffect = { kind: "none" };

/** What a pane does with one status of its replica's stream. */
export function replicaStep(
  state: ReplicaPaneState,
  status: ReplicaStatus,
): { state: ReplicaPaneState; effect: ReplicaEffect } {
  switch (status.kind) {
    case "live":
      return {
        state: { phase: "live", message: null, reattachments: 0 },
        effect: none,
      };
    case "retrying":
      return {
        state: { ...state, phase: "retrying", message: status.message },
        effect: none,
      };
    case "ended":
      return {
        state: { ...state, phase: "ended", message: ENDED_MESSAGE },
        effect: none,
      };
    case "denied": {
      if (state.reattachments >= MAX_REATTACH)
        return {
          state: {
            ...state,
            phase: "unavailable",
            message: status.message ?? UNSHARED_MESSAGE,
          },
          effect: none,
        };
      const reattachments = state.reattachments + 1;
      return {
        state: { phase: "retrying", message: status.message, reattachments },
        effect: { kind: "reattach", delayMs: 1000 * reattachments },
      };
    }
    case "revoked":
    case "offline":
      return { state, effect: { kind: "peerLost", status } };
    case "input":
      return {
        state,
        effect: {
          kind: "inputError",
          error: {
            code: status.code ?? "error",
            message: status.message ?? "The remote Terax refused the input.",
          },
        },
      };
  }
}

const leafIds = new Map<string, number>();
let nextLeafId = -1;

/**
 * The local leaf id of a host pane. Host leaf ids are the host's own and can
 * equal a local leaf's, so remote panes take negative ids, stable for each
 * peer and host pane while the app runs.
 */
export function remoteLeafId(peerId: string, hostLeafId: number): number {
  const key = `${peerId}\u0000${hostLeafId}`;
  let id = leafIds.get(key);
  if (id === undefined) {
    id = nextLeafId--;
    leafIds.set(key, id);
  }
  return id;
}
