export { ConnectPeerDialog } from "./components/ConnectPeerDialog";
export { RemotePeerSection } from "./components/RemotePeerSection";
export { RemoteTabStrip } from "./components/RemoteTabStrip";
export { RemoteWorkspace } from "./components/RemoteWorkspace";
export type { RemotePeer } from "./lib/native";
export {
  activePeer,
  useRemotePeers,
  useRemotePeersBoot,
} from "./lib/peerStore";
export { remoteOwnsShortcut } from "./lib/remoteTabs";
