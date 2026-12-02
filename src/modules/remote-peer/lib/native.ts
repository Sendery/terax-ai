import { invoke } from "@tauri-apps/api/core";

export const REMOTE_PEERS_CHANGED_EVENT = "terax:remote-peers-changed";

export type PeerStatus = "offline" | "connecting" | "connected" | "revoked";

/** A paired remote Terax as Rust reports it; never its address or token. */
export type RemotePeer = {
  id: string;
  name: string;
  desktopName: string;
  /** `#rrggbb`, or null for the theme accent. */
  color: string | null;
  createdAtMs: number;
  lastSeenAtMs: number;
  status: PeerStatus;
  /** Whether the host gave this Terax "Can type", once it said so. */
  write: boolean | null;
  error: string | null;
  /** The host's version and bridge protocol from its last hello. */
  hostVersion: string | null;
  hostProtocol: number | null;
  /** This Terax's bridge protocol. */
  protocol: number;
};

/** How a peer command fails: a stable code and a sentence for the UI. */
export type PeerError = { code: string; message: string };

export function isPeerError(value: unknown): value is PeerError {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as PeerError).code === "string" &&
    typeof (value as PeerError).message === "string"
  );
}

export function peerErrorMessage(error: unknown): string {
  if (isPeerError(error)) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

/** The host's registry reply, as `/api/command` answers it. */
export type PeerCommandReply =
  | { ok: true; value: unknown }
  | { ok: false; error: { code?: string; message?: string } | string };

export const peerNative = {
  list: () => invoke<RemotePeer[]>("remote_peer_list"),
  pair: (text: string, name: string) =>
    invoke<RemotePeer>("remote_peer_pair", { text, name }),
  update: (id: string, patch: { name?: string; color?: string | null }) =>
    invoke<RemotePeer>("remote_peer_update", {
      id,
      name: patch.name ?? null,
      color: patch.color === undefined ? null : (patch.color ?? ""),
    }),
  remove: (id: string) => invoke<void>("remote_peer_remove", { id }),
  connect: (id: string) => invoke<RemotePeer>("remote_peer_connect", { id }),
  disconnect: (id: string) =>
    invoke<RemotePeer>("remote_peer_disconnect", { id }),
  command: (id: string, command: string, payload?: unknown) =>
    invoke<PeerCommandReply>("remote_peer_command", {
      id,
      command,
      payload: payload ?? {},
    }),
};

/** Error text of a `{ok:false}` registry reply. */
export function replyError(reply: PeerCommandReply): string | null {
  if (reply.ok) return null;
  const error = reply.error;
  if (typeof error === "string") return error || "The remote Terax refused the command.";
  return error?.message || "The remote Terax refused the command.";
}

/**
 * Runs a registry command on a peer and answers its value; throws a
 * `PeerError` when the host refuses it, so callers handle one failure shape.
 */
export async function peerCommand<T>(
  id: string,
  command: string,
  payload?: unknown,
): Promise<T> {
  const reply = await peerNative.command(id, command, payload);
  const error = replyError(reply);
  if (error !== null) {
    const code =
      !reply.ok && typeof reply.error === "object" && reply.error?.code
        ? reply.error.code
        : "refused";
    throw { code, message: error } satisfies PeerError;
  }
  return (reply as { ok: true; value: T }).value;
}
