import type { RemoteApi } from "@/modules/remote/web/api";

export type NewTabKind = "terminal" | "drawing" | "chat";

/**
 * What the phone's New tab offers, in the desktop menu's order. Private
 * terminals would vanish from the phone as they open, and editors, previews
 * and git views have nothing to show here, so they stay on the desktop.
 */
export const NEW_TAB_KINDS: readonly {
  kind: NewTabKind;
  label: string;
  detail: string;
}[] = [
  {
    kind: "terminal",
    label: "Terminal",
    detail: "A shell in the desktop's working folder",
  },
  {
    kind: "drawing",
    label: "Drawing",
    detail: "An empty Excalidraw drawing, shown here read-only",
  },
  { kind: "chat", label: "Terax AI chat", detail: "A new conversation" },
];

export type OpenedTab =
  | { kind: "terminal"; tabId: number; leafId: number }
  | { kind: "drawing"; tabId: number }
  | { kind: "chat"; sessionId: string | null };

function idOf(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new Error(`The desktop did not say which ${name} it opened`);
  return value;
}

/** Opens one on the desktop and says what to show for it on the phone. */
export async function openNewTab(
  api: Pick<RemoteApi, "call">,
  kind: NewTabKind,
): Promise<OpenedTab> {
  if (kind === "terminal") {
    const opened = await api.call<{ tabId?: unknown; leafId?: unknown }>(
      "terminal.open",
      {},
    );
    return {
      kind,
      tabId: idOf(opened?.tabId, "tab"),
      leafId: idOf(opened?.leafId, "terminal"),
    };
  }
  if (kind === "drawing") {
    const opened = await api.call<{ tabId?: unknown }>("sketch.open", {});
    return { kind, tabId: idOf(opened?.tabId, "tab") };
  }
  const opened = await api.call<{ sessionId?: unknown }>("remote.chat.new", {});
  return {
    kind,
    sessionId: typeof opened?.sessionId === "string" ? opened.sessionId : null,
  };
}
