import { flushAll } from "@/modules/session/lib/flush";
import { useRestoreReport } from "@/modules/session/lib/report";
import { vaultQuit, vaultStatus } from "@/modules/session/lib/vault";
import type { SessionCommandHandlers } from "./sessionCommands";

/** Leaves time for the reply to reach the caller before the app goes away. */
const QUIT_DELAY_MS = 300;

export function createSessionCommands(
  quit: (relaunch: boolean) => Promise<void> = vaultQuit,
): SessionCommandHandlers {
  return {
    "session.status": async () => {
      const { spaces, agents } = useRestoreReport.getState();
      return {
        storage: await vaultStatus(),
        restored: { spaces, agents },
      };
    },
    "session.save": async () => flushAll("manual"),
    "app.quit": ({ relaunch } = {}) => {
      setTimeout(() => {
        void quit(relaunch === true).catch(() => undefined);
      }, QUIT_DELAY_MS);
      return { quitting: true, relaunch: relaunch === true };
    },
  };
}
