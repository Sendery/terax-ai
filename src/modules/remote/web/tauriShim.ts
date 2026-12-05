import type { RemoteApi } from "@/modules/remote/web/api";

type TauriWindow = Window & { __TAURI_INTERNALS__?: unknown };

let current: RemoteApi | null = null;

/**
 * Agent Flow is the desktop's own component and reads transcripts through
 * Tauri's `invoke`. On the phone there is no Tauri, so this stands in for its
 * internals and carries the one call Agent Flow needs across the tunnel.
 * Everything else is refused, which the component already treats as a
 * feature that is not available.
 */
export function provideRemoteTauri(api: RemoteApi): void {
  current = api;
  const target = window as TauriWindow;
  if (target.__TAURI_INTERNALS__) return;
  target.__TAURI_INTERNALS__ = {
    invoke(command: string, args: unknown) {
      if (command === "agent_flow_trace" && current)
        return current.call("remote.flow.trace", args);
      return Promise.reject(new Error(`${command} is not available remotely`));
    },
    transformCallback: () => 0,
    unregisterCallback: () => {},
    convertFileSrc: (path: string) => path,
    metadata: {
      currentWindow: { label: "remote" },
      currentWebview: { windowLabel: "remote", label: "remote" },
    },
  };
}
