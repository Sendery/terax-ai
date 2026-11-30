import { useAgentStore } from "@/modules/agents";
import type { Tab } from "@/modules/tabs";
import {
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
import { REMOTE_COMMAND_EVENT } from "./lib/protocol";
import { createRemoteCommands } from "./lib/remoteCommands";

type RemoteCommandEvent = {
  requestId: string;
  command: string;
  payload?: unknown;
};

type Params = {
  tabsRef: RefObject<Tab[]>;
  terminalRefs: RefObject<Map<number, TerminalPaneHandle>>;
};

/**
 * Answers the commands only a paired phone sends. Rust has already checked the
 * device and the command; this side checks the pane. The answer travels back
 * through the same command the Pi bridge uses.
 */
export function useRemoteCommandBridge({
  tabsRef,
  terminalRefs,
}: Params): void {
  useEffect(() => {
    const commands = createRemoteCommands({
      getTabs: () => tabsRef.current,
      isMounted: (leafId) => terminalRefs.current.has(leafId),
      whenReady: (leafId) => whenSessionReady(leafId),
      write: writeToSession,
      getSessions: () => useAgentStore.getState().sessions,
      getDigests: () => useAgentStore.getState().digests,
      requestFlow: (refresh) => requestFlowFeed(refresh),
      traceAllowed: (provider, id) =>
        flowTraceAllowed(currentFlowFeed(), provider, id),
      readTrace: (provider, id, offset) =>
        invoke("agent_flow_trace", { provider, id, offset }),
    });
    let disposed = false;
    const unsub = listen<RemoteCommandEvent>(REMOTE_COMMAND_EVENT, (event) => {
      if (disposed) return;
      const { requestId, command, payload } = event.payload;
      void commands
        .call(command, payload)
        .then((result) =>
          invoke("external_command_respond", { requestId, result }),
        )
        .catch(() => {});
    });
    return () => {
      disposed = true;
      void unsub.then((stop) => stop());
    };
  }, [tabsRef, terminalRefs]);
}
