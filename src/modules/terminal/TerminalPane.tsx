import type { OpenNative } from "@/modules/terminal/gl/nativeLeafSession";
import type { TerminalLinkRequest } from "@/modules/terminal/lib/linkRouting";
import type { TerminalSearch } from "@/modules/terminal/lib/terminalSearch";
import { NativeTerminalPane } from "@/modules/terminal/NativeTerminalPane";
import { memo } from "react";
import type {
  ReadAloudOptions,
  TerminalSelectionActions,
} from "./TerminalContextMenu";

export type TerminalLinkOpener = (
  leafId: number,
  request: TerminalLinkRequest,
) => boolean | Promise<boolean> | void;

export type TerminalPaneHandle = {
  write: (data: string) => void;
  focus: () => void;
  /** Newline encoding the foreground program negotiated, for synthesized
   *  multiline input that must not submit early. */
  shiftEnter: () => string | Promise<string>;
  getBuffer: (maxLines?: number) => string | null | Promise<string | null>;
  getSelection: () => string | null;
};

export type TerminalPaneProps = {
  /** Stable identifier for this leaf (passed back through callbacks). */
  leafId: number;
  /** Tab containing this pane is on screen. */
  visible: boolean;
  /** This leaf is the active pane within its tab — receives auto-focus. */
  focused?: boolean;
  initialCwd?: string;
  homePath?: string | null;
  /** Enable command-block decorations (OSC 133) for this terminal. */
  blocks?: boolean;
  onSearchReady?: (leafId: number, addon: TerminalSearch) => void;
  onExit?: (leafId: number, code: number) => void;
  onCwd?: (leafId: number, cwd: string) => void;
  /** A link or path in the pane was activated. Resolves true when it opened
   *  outside the app, so the pane takes keyboard focus back. */
  onOpenLink?: TerminalLinkOpener;
  onReadAloud?: (text: string, options: ReadAloudOptions) => void;
  onStopReading?: () => void;
  /** Ask Terax / Add to Note / Open Mermaid in the right-click menu. */
  selectionActions?: TerminalSelectionActions;
  /** Hides Read aloud, the same way a private terminal is hidden from AI. */
  privateTerminal?: boolean;
  /**
   * The engine session behind the leaf when it is not a local shell: a
   * remote pane passes one that opens a replica of the host's terminal.
   */
  openSession?: OpenNative;
};

export const TerminalPane = memo(NativeTerminalPane);
