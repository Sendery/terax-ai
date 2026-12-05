import type {
  RemoteCommand,
  RemoteTab,
  RemoteTabPane,
} from "@/modules/remote/lib/protocol";
import { Icon } from "@/modules/remote/web/components/Icon";
import { Overlay } from "@/modules/remote/web/components/Overlay";
import { PaneGlyph } from "@/modules/remote/web/components/PaneGlyph";
import { useShell } from "@/modules/remote/web/shell";
import {
  TAB_COLOR_CSS,
  TAB_COLOR_LABEL,
  TAB_COLORS,
  type TabColor,
} from "@/modules/tabs/lib/tabColors";
import { type CSSProperties, type FormEvent, useState } from "react";

const TITLE_MAX_CHARS = 80;

/** The palette name of a tab's hex colour, as the desktop sends it. */
export function tabColorName(hex: string | null): TabColor | null {
  if (!hex) return null;
  const value = hex.toLowerCase();
  return TAB_COLORS.find((color) => TAB_COLOR_CSS[color] === value) ?? null;
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * The desktop's tab menu on the phone: rename, colour and close. Each change
 * goes to Pi-Terax through its own commands, so the tab changes there too,
 * and a change made on the desktop shows here on the next refresh.
 */
export function TabSheet({
  tab,
  pane,
  onClose,
  onClosedTab,
}: {
  tab: RemoteTab;
  pane: RemoteTabPane | null;
  onClose: () => void;
  onClosedTab: () => void;
}) {
  const shell = useShell();
  const [title, setTitle] = useState(tab.title);
  const [color, setColor] = useState(tabColorName(tab.color));
  const [busy, setBusy] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const run = async (
    command: RemoteCommand,
    payload: unknown,
    fallback: string,
  ) => {
    setBusy(true);
    setProblem(null);
    try {
      await shell.api.call(command, payload);
      shell.refreshTabs();
      return true;
    } catch (error) {
      setProblem(messageOf(error, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const rename = async (event: FormEvent) => {
    event.preventDefault();
    const next = title.replace(/\s+/g, " ").trim();
    if (!next || next === tab.title) return;
    if (
      await run(
        "tab.rename",
        { tabId: tab.tabId, title: next },
        "The tab was not renamed",
      )
    )
      onClose();
  };

  const paint = async (next: TabColor | null) => {
    const previous = color;
    setColor(next);
    if (
      !(await run(
        "tab.setColor",
        { tabId: tab.tabId, color: next },
        "The colour was not changed",
      ))
    )
      setColor(previous);
  };

  const close = async () => {
    if (
      await run("tab.close", { tabId: tab.tabId }, "The tab was not closed")
    ) {
      onClose();
      onClosedTab();
    }
  };

  const tint = color ? TAB_COLOR_CSS[color] : null;
  return (
    <Overlay
      label="Tab settings"
      placement="bottom"
      onClose={onClose}
      className="r-tab-sheet"
    >
      <div className="r-convo-head">
        <PaneGlyph agent={pane?.agent} color={tint} />
        <div className="r-menu-text">
          <strong>{tab.title}</strong>
          <span>Tab on {shell.desktop.name}</span>
        </div>
      </div>

      <form className="r-convo-rename" onSubmit={rename}>
        <input
          className="r-input"
          value={title}
          maxLength={TITLE_MAX_CHARS}
          aria-label="Tab name"
          enterKeyHint="done"
          disabled={!shell.canWrite}
          onChange={(event) => setTitle(event.target.value)}
        />
        <button
          type="submit"
          className="r-pill r-pill-primary"
          disabled={
            !shell.canWrite ||
            busy ||
            !title.trim() ||
            title.trim() === tab.title
          }
        >
          Rename
        </button>
      </form>

      <div className="r-meta">Colour</div>
      <fieldset className="r-swatches" aria-label="Tab colour">
        <button
          type="button"
          className="r-swatch r-swatch-none"
          aria-pressed={color === null}
          aria-label="No colour"
          disabled={!shell.canWrite || busy}
          onClick={() => void paint(null)}
        >
          <Icon name="close" size={14} />
        </button>
        {TAB_COLORS.map((name) => (
          <button
            key={name}
            type="button"
            className="r-swatch"
            aria-pressed={color === name}
            aria-label={TAB_COLOR_LABEL[name]}
            disabled={!shell.canWrite || busy}
            style={{ "--r-swatch": TAB_COLOR_CSS[name] } as CSSProperties}
            onClick={() => void paint(name)}
          />
        ))}
      </fieldset>

      {problem ? (
        <p className="r-problem" role="alert">
          {problem}
        </p>
      ) : null}

      {shell.canWrite ? (
        confirmClose ? (
          <div className="r-convo-row r-convo-editing">
            <span className="r-menu-text">
              <strong>Close “{tab.title}”?</strong>
              <span>Its terminals end on {shell.desktop.name}.</span>
            </span>
            <span className="r-convo-actions">
              <button
                type="button"
                className="r-pill"
                onClick={() => setConfirmClose(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="r-pill r-pill-danger"
                disabled={busy}
                onClick={() => void close()}
              >
                Close tab
              </button>
            </span>
          </div>
        ) : (
          <button
            type="button"
            className="r-wide r-danger-text"
            onClick={() => setConfirmClose(true)}
          >
            Close tab on the desktop
          </button>
        )
      ) : (
        <p className="r-hint r-center">This device is paired as read-only.</p>
      )}
    </Overlay>
  );
}
