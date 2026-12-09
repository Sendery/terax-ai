import { getCurrentWindow } from "@tauri-apps/api/window";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { flushAll } from "@/modules/session/lib/flush";
import type { Tab } from "@/modules/tabs";
import { leafHasForegroundProcess, leafIds } from "@/modules/terminal";

async function anyTerminalBusy(tabs: Tab[]): Promise<boolean> {
  const leaves = tabs.flatMap((t) =>
    t.kind === "terminal" ? leafIds(t.paneTree) : [],
  );
  if (leaves.length === 0) return false;
  const checks = await Promise.all(leaves.map(leafHasForegroundProcess));
  return checks.some(Boolean);
}

/**
 * Closing the main window ends the app, and by the time Rust hears of it the
 * webview is gone; so the session is saved and verified here first. Bounded:
 * a save that cannot finish never keeps the window open.
 */
async function saveAndClose(): Promise<void> {
  await flushAll("close", 2000).catch(() => undefined);
  await getCurrentWindow().close();
}

export function useAppCloseGuard(tabsRef: RefObject<Tab[]>) {
  const [pendingAppClose, setPendingAppClose] = useState(false);
  const forceClose = useRef(false);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        if (forceClose.current) return;
        event.preventDefault();
        if (await anyTerminalBusy(tabsRef.current)) {
          setPendingAppClose(true);
        } else {
          forceClose.current = true;
          void saveAndClose();
        }
      })
      .then((un) => {
        if (disposed) un();
        else unlisten = un;
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [tabsRef]);

  const confirmAppClose = useCallback(() => {
    setPendingAppClose(false);
    forceClose.current = true;
    void saveAndClose();
  }, []);

  const cancelAppClose = useCallback(() => setPendingAppClose(false), []);

  return { pendingAppClose, confirmAppClose, cancelAppClose };
}
