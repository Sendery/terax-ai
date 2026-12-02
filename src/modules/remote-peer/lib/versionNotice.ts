import { checkVersions } from "@/modules/remote/lib/versions";
import type { RemotePeer } from "./native";

/**
 * What the remote space says about the two versions. `blocked` keeps the
 * host's terminals off screen: the protocols differ, so the stream and the
 * commands may not mean the same thing on both ends. `updateTo` is the
 * version "Update" installs on this Terax, when this one is the older side.
 */
export type VersionNotice = {
  tone: "info" | "warn" | "error";
  message: string;
  blocked: boolean;
  updateTo: string | null;
};

type PeerVersions = Pick<
  RemotePeer,
  "name" | "hostVersion" | "hostProtocol" | "protocol"
>;

export function versionNotice(
  peer: PeerVersions,
  localVersion: string | null,
): VersionNotice | null {
  const check = checkVersions(
    { version: localVersion, protocol: peer.protocol },
    { version: peer.hostVersion, protocol: peer.hostProtocol },
  );
  const host = peer.name;
  const version = peer.hostVersion ? ` (${peer.hostVersion})` : "";
  switch (check.kind) {
    case "local-older":
      return check.required
        ? {
            tone: "error",
            message: `${host} runs a newer Pi-Terax${version} that this one cannot talk to. Update this one to open it.`,
            blocked: true,
            updateTo: peer.hostVersion,
          }
        : {
            tone: "info",
            message: `${host} runs a newer Pi-Terax${version}. Update this one.`,
            blocked: false,
            updateTo: peer.hostVersion,
          };
    case "remote-older":
      return check.required
        ? {
            tone: "error",
            message: `${host} runs an older Pi-Terax${version} that this one cannot talk to. Update Pi-Terax on ${host} to open it.`,
            blocked: true,
            updateTo: null,
          }
        : {
            tone: "warn",
            message: `${host} runs an older Pi-Terax${version}; some features may be missing.`,
            blocked: false,
            updateTo: null,
          };
    default:
      return null;
  }
}
