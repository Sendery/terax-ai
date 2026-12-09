import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { flushAll } from "./flush";
import { type VaultReason, vaultFlushAck } from "./vault";

const FLUSH_EVENT = "terax://session-flush";
const REASONS: readonly VaultReason[] = ["quit", "update", "manual", "close"];

/**
 * Answers Rust's request for a last save before a quit or an update: every
 * document is written and verified, then Rust is told so and lets the exit go
 * through. Mounted once, in the main window.
 */
export function useSessionFlushBridge(): void {
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void listen<{ id: number; reason: string }>(FLUSH_EVENT, (event) => {
      const { id, reason } = event.payload;
      const why = REASONS.find((value) => value === reason) ?? "quit";
      void flushAll(why)
        .then(
          (result) => vaultFlushAck(id, result.ok, result.results),
          (error: unknown) => vaultFlushAck(id, false, String(error)),
        )
        .catch(() => {});
    }).then((un) => {
      if (disposed) un();
      else unlisten = un;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}
