import { Icon } from "@/modules/remote/web/components/Icon";
import { Overlay } from "@/modules/remote/web/components/Overlay";
import {
  NEW_TAB_KINDS,
  type NewTabKind,
  openNewTab,
} from "@/modules/remote/web/lib/newTab";
import { useShell } from "@/modules/remote/web/shell";
import { type ReactNode, useState } from "react";

const ICONS: Record<NewTabKind, ReactNode> = {
  terminal: <Icon name="term" size={19} />,
  drawing: <Icon name="pencil" size={19} />,
  chat: <span className="r-pi-mark">π</span>,
};

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * The desktop's New tab menu on the phone: a terminal, a drawing, or a new
 * Terax AI chat. Each opens on the desktop, as there, and the phone follows it.
 */
export function NewTabSheet({ onClose }: { onClose: () => void }) {
  const shell = useShell();
  const [busy, setBusy] = useState<NewTabKind | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const open = async (kind: NewTabKind) => {
    setBusy(kind);
    setProblem(null);
    try {
      const opened = await openNewTab(shell.api, kind);
      shell.refreshTabs();
      onClose();
      if (opened.kind === "terminal") shell.openTerminal(opened.leafId, true);
      else if (opened.kind === "drawing") shell.openView(opened.tabId);
      else shell.show("pi");
    } catch (error) {
      setProblem(messageOf(error, "Nothing was opened on the desktop"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Overlay label="New tab" placement="bottom" onClose={onClose}>
      <div className="r-convo-head">
        <div className="r-menu-text">
          <strong>New tab</strong>
          <span>Opens on {shell.desktop.name}</span>
        </div>
      </div>
      <div role="menu">
        {NEW_TAB_KINDS.map((item) => (
          <button
            key={item.kind}
            type="button"
            role="menuitem"
            className="r-menu-item"
            disabled={busy !== null}
            aria-busy={busy === item.kind}
            onClick={() => void open(item.kind)}
          >
            <span className="r-menu-icon">{ICONS[item.kind]}</span>
            <span className="r-menu-text">
              <strong>{item.label}</strong>
              <span>{busy === item.kind ? "Opening…" : item.detail}</span>
            </span>
          </button>
        ))}
      </div>
      {problem ? (
        <p className="r-problem" role="alert">
          {problem}
        </p>
      ) : null}
      <button type="button" className="r-menu-cancel" onClick={onClose}>
        Cancel
      </button>
    </Overlay>
  );
}
