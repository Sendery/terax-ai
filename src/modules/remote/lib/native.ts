import { invoke } from "@tauri-apps/api/core";
import type { RemoteDeviceKind } from "./protocol";

export const REMOTE_CHANGED_EVENT = "terax:remote-changed";

export type RemoteDevice = {
  id: string;
  name: string;
  createdAtMs: number;
  lastSeenAtMs: number;
  /** May type into terminals and move focus, not only read. */
  write: boolean;
  /** The Android companion or another Terax (docs/remote-peers.md). */
  kind: RemoteDeviceKind;
  /** The app version it last reported; null for clients older than that. */
  appVersion: string | null;
};

export type RemoteStatus = {
  supported: boolean;
  enabled: boolean;
  running: boolean;
  starting: boolean;
  tailcatPath: string | null;
  error: string | null;
  pairing: { payload: string; expiresAtMs: number } | null;
  devices: RemoteDevice[];
};

export const remoteNative = {
  status: () => invoke<RemoteStatus>("remote_status"),
  setEnabled: (enabled: boolean) =>
    invoke<RemoteStatus>("remote_set_enabled", { enabled }),
  pairStart: (desktopName: string) =>
    invoke<RemoteStatus>("remote_pair_start", { desktopName }),
  pairCancel: () => invoke<RemoteStatus>("remote_pair_cancel"),
  revoke: (id: string) => invoke<RemoteStatus>("remote_device_revoke", { id }),
  setWrite: (id: string, write: boolean) =>
    invoke<RemoteStatus>("remote_device_set_write", { id, write }),
};
