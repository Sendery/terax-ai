import type {
  RemoteHello,
  RemoteTabsResult,
} from "@/modules/remote/lib/protocol";
import type { RemoteApi } from "@/modules/remote/web/api";
import type { CompanionDesktop } from "@/modules/remote/web/lib/companion";
import type { ViewId } from "@/modules/remote/web/lib/dock";
import { createContext, useContext } from "react";

export type Connection = { online: boolean; message: string | null };

/** What every view of one desktop shares. */
export type Shell = {
  api: RemoteApi;
  hello: RemoteHello | null;
  desktop: CompanionDesktop;
  /** Storage key of this desktop's phone-side state. */
  storeKey: string;
  connection: Connection;
  canWrite: boolean;
  tabs: RemoteTabsResult | null;
  refreshTabs: () => void;
  show: (view: ViewId) => void;
  openTerminal: (leafId: number, fresh?: boolean) => void;
  closeTerminal: (leafId: number) => void;
  openReader: (docId?: string) => void;
  /** Shows a drawing or diagram tab read-only, over the current view. */
  openView: (tabId: number) => void;
  goHome: (() => void) | null;
  /** The companion app's Settings, when the page runs inside it. */
  openSettings: (() => void) | null;
};

export const ShellContext = createContext<Shell | null>(null);

export function useShell(): Shell {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error("useShell outside the desktop shell");
  return shell;
}
