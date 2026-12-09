import { useAgentStore } from "@/modules/agents";
import { callAppCommand } from "@/modules/commands";
import type { Tab } from "@/modules/tabs";
import { readTerminalContext } from "@/modules/ai/lib/terminalContext";
import {
  encodeLeafKey,
  hasLeaf,
  leafEngine,
  leafScreen,
  leafTakesBracketedPaste,
  pasteIntoLeaf,
  type TerminalPaneHandle,
  whenSessionReady,
  writeToSession,
} from "@/modules/terminal";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { type RefObject, useEffect } from "react";
import {
  currentFlowFeed,
  flowTraceAllowed,
  requestFlowFeed,
} from "./flow/flowFeed";
import { runRemoteHandler } from "./lib/commandKit";
import { createCompanionHandlers } from "./lib/companionHandlers";
import { createPeerHandlers } from "./lib/peerCommands";
import { REMOTE_COMMAND_EVENT } from "./lib/protocol";
import { REMOTE_KEY_EVENTS } from "./lib/remoteKeys";
import { createRemoteCommands } from "./lib/remoteCommands";

type RemoteCommandEvent = {
  requestId: string;
  command: string;
  payload?: unknown;
};

type Params = {
  tabsRef: RefObject<Tab[]>;
  activeIdRef: RefObject<number | null>;
  terminalRefs: RefObject<Map<number, TerminalPaneHandle>>;
  /** Spawns a restored tab's shells without focusing it. */
  warmTab: (tabId: number) => void;
};

/**
 * Answers the commands only a paired phone sends. Rust has already checked the
 * device and the command; this side checks the pane. The answer travels back
 * through the same command the Pi bridge uses.
 */
export function useRemoteCommandBridge({
  tabsRef,
  activeIdRef,
  terminalRefs,
  warmTab,
}: Params): void {
  useEffect(() => {
    const commands = createRemoteCommands({
      getTabs: () => tabsRef.current,
      isMounted: (leafId) => terminalRefs.current.has(leafId),
      whenReady: (leafId) => whenSessionReady(leafId),
      write: writeToSession,
      encodeKey: (leafId, key) => encodeLeafKey(leafId, REMOTE_KEY_EVENTS[key]),
      paste: pasteIntoLeaf,
      takesPaste: leafTakesBracketedPaste,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      uploadPath: (uploadId) =>
        invoke<string>("remote_upload_path", { uploadId }),
      getSessions: () => useAgentStore.getState().sessions,
      getDigests: () => useAgentStore.getState().digests,
      requestFlow: (refresh) => requestFlowFeed(refresh),
      traceAllowed: (provider, id) =>
        flowTraceAllowed(currentFlowFeed(), provider, id),
      screenOf: leafScreen,
      readBuffer: (leafId, lines) =>
        readTerminalContext(() => {
          const tab = tabsRef.current.find(
            (t) => t.kind === "terminal" && hasLeaf(t.paneTree, leafId),
          );
          const handle = terminalRefs.current.get(leafId);
          return tab?.kind === "terminal" && handle
            ? { tabId: tab.id, leafId, private: tab.private === true, handle }
            : null;
        }, lines),
      readTrace: (provider, id, offset) =>
        invoke("agent_flow_trace", { provider, id, offset }),
    });
    const companion = createCompanionHandlers({
      getTabs: () => tabsRef.current,
      activeTabId: () => activeIdRef.current,
      isMounted: (leafId) => terminalRefs.current.has(leafId),
    });
    const peer = createPeerHandlers({
      getTabs: () => tabsRef.current,
      isMounted: (leafId) => terminalRefs.current.has(leafId),
      engineOf: leafEngine,
      callRegistry: callAppCommand,
      warmTab,
    });
    let disposed = false;
    const unsub = listen<RemoteCommandEvent>(REMOTE_COMMAND_EVENT, (event) => {
      if (disposed) return;
      const { requestId, command, payload } = event.payload;
      void runRemoteHandler(companion, command, payload)
        .then((result) => result ?? runRemoteHandler(peer, command, payload))
        .then((result) => result ?? commands.call(command, payload))
        .then((result) =>
          invoke("external_command_respond", { requestId, result }),
        )
        .catch(() => {});
    });
    return () => {
      disposed = true;
      void unsub.then((stop) => stop());
    };
  }, [tabsRef, activeIdRef, terminalRefs, warmTab]);
}
