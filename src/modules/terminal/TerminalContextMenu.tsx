import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  SelectionActionItems,
  type SelectionActions,
} from "@/modules/ai/components/SelectionActionItems";
import {
  type ReadAloudOptions,
  ReadMenuItems,
} from "@/modules/reader/components/ReadMenuItems";
import { useSounding } from "@/modules/reader/lib/sounding";
import type { NativeLinkTarget } from "@/modules/terminal/gl/nativeLinks";
import {
  systemOpenLabel,
  teraxShows,
  type TerminalLinkIntent,
} from "@/modules/terminal/lib/linkRouting";
import { IS_MAC } from "@/lib/platform";
import {
  ArrowUpRight01Icon,
  ClipboardPasteIcon,
  Copy01Icon,
  File01Icon,
  FolderOpenIcon,
  LayoutTwoColumnIcon,
  Refresh01Icon,
  TextWrapIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ReactNode, useState } from "react";
import { selectionCopyChoices } from "./lib/agentCopy";
import { pasteIntoLeaf, repaintLeaf } from "./lib/leafSession";
import {
  readTerminalPaste,
  writeTerminalClipboard,
} from "./lib/terminalClipboard";

export type { ReadAloudOptions };

/**
 * On macOS xterm's `rightClickSelectsWord` can replace the selection under the
 * pointer before the menu is built, hence the captured selection.
 */
export type TerminalSelectionActions = SelectionActions;

/** What the menu can do with the link or path under the pointer. */
export type TerminalLinkActions = {
  open: (target: NativeLinkTarget, intent: Exclude<TerminalLinkIntent, "click">) => void;
  reveal: (path: string) => void;
};

type Props = {
  children: ReactNode;
  leafId?: number;
  /** Selection captured before the menu opened, since a right-click can move
   *  the xterm selection on its own. */
  readSelection: () => string | null;
  /** The link under the pointer when the menu opened, if any. */
  readLink?: () => NativeLinkTarget | null;
  linkActions?: TerminalLinkActions;
  /** What Copy writes for the selection. An agent pane rejoins the paragraphs
   *  the program wrapped; when that changes the text, "Copy as shown" offers
   *  the selection exactly as it is on screen. */
  copyText?: (selection: string) => string;
  onReadAloud?: (text: string, options: ReadAloudOptions) => void;
  onStopReading?: () => void;
  onRestoreFocus?: () => void;
  onPaste?: () => void;
  onRedraw?: () => void;
  selectionActions?: TerminalSelectionActions;
  /** Private terminals are hidden from the AI and from snapshots; reading them
   *  aloud keeps the same signal and is not offered. */
  privateTerminal?: boolean;
};

/**
 * Terminal pane context menu. The body is a child component so its store
 * subscriptions exist only while the menu is open.
 */
export function TerminalContextMenu({
  children,
  leafId,
  readSelection,
  readLink,
  linkActions,
  copyText,
  onReadAloud,
  onStopReading,
  onRestoreFocus,
  onPaste,
  onRedraw,
  selectionActions,
  privateTerminal = false,
}: Props) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent
        className="min-w-44"
        onCloseAutoFocus={(event) => {
          if (!onRestoreFocus) return;
          event.preventDefault();
          onRestoreFocus();
        }}
      >
        <MenuBody
          leafId={leafId}
          readSelection={readSelection}
          readLink={readLink}
          linkActions={linkActions}
          copyText={copyText}
          onPaste={onPaste}
          onRedraw={onRedraw}
          onReadAloud={onReadAloud}
          onStopReading={onStopReading}
          selectionActions={selectionActions}
          privateTerminal={privateTerminal}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}

function MenuBody({
  leafId,
  readSelection,
  readLink,
  linkActions,
  copyText,
  onPaste,
  onRedraw,
  onReadAloud,
  onStopReading,
  selectionActions,
  privateTerminal,
}: Omit<Props, "children" | "onRestoreFocus">) {
  // Read once at mount: the menu only mounts on open, and the selection must
  // not change under the open menu.
  const [{ shown: selection, copied }] = useState(() =>
    selectionCopyChoices(readSelection(), copyText),
  );
  const [link] = useState(() => (linkActions ? (readLink?.() ?? null) : null));
  const sounding = useSounding();
  const offersSpeech = Boolean(onReadAloud) && !privateTerminal;

  return (
    <>
      {link && linkActions ? (
        <>
          <LinkItems link={link} actions={linkActions} />
          <ContextMenuSeparator />
        </>
      ) : null}
      <ContextMenuItem
        disabled={selection.length === 0}
        onSelect={() => void writeTerminalClipboard(copied)}
      >
        <HugeiconsIcon icon={Copy01Icon} size={14} strokeWidth={1.75} />
        <span className="flex-1">Copy</span>
      </ContextMenuItem>
      {copied !== selection ? (
        <ContextMenuItem
          onSelect={() => void writeTerminalClipboard(selection)}
        >
          <HugeiconsIcon icon={TextWrapIcon} size={14} strokeWidth={1.75} />
          <span className="flex-1">Copy as shown</span>
        </ContextMenuItem>
      ) : null}
      <ContextMenuItem
        onSelect={() => {
          if (onPaste) {
            onPaste();
            return;
          }
          void readTerminalPaste().then((text) => {
            if (text && leafId !== undefined) pasteIntoLeaf(leafId, text);
          });
        }}
      >
        <HugeiconsIcon icon={ClipboardPasteIcon} size={14} strokeWidth={1.75} />
        <span className="flex-1">Paste</span>
      </ContextMenuItem>
      {onRedraw || leafId !== undefined ? (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem
            onSelect={() => {
              if (onRedraw) onRedraw();
              else if (leafId !== undefined) repaintLeaf(leafId);
            }}
          >
            <HugeiconsIcon icon={Refresh01Icon} size={14} strokeWidth={1.75} />
            <span className="flex-1">Redraw</span>
          </ContextMenuItem>
        </>
      ) : null}
      {selectionActions ? (
        <>
          <ContextMenuSeparator />
          <SelectionActionItems
            selection={selection}
            actions={selectionActions}
          />
        </>
      ) : null}
      {offersSpeech && onReadAloud ? (
        <>
          <ContextMenuSeparator />
          <ReadMenuItems
            selection={selection}
            onRead={onReadAloud}
            onStop={onStopReading}
            canStop={sounding}
          />
        </>
      ) : null}
    </>
  );
}

function LinkItems({
  link,
  actions,
}: {
  link: NativeLinkTarget;
  actions: TerminalLinkActions;
}) {
  const shows = teraxShows(link);
  const text = link.kind === "url" ? link.url : link.path;
  return (
    <>
      {shows ? (
        <>
          <ContextMenuItem onSelect={() => actions.open(link, "beside")}>
            <HugeiconsIcon icon={LayoutTwoColumnIcon} size={14} strokeWidth={1.75} />
            <span className="flex-1">Open beside</span>
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => actions.open(link, "tab")}>
            <HugeiconsIcon icon={File01Icon} size={14} strokeWidth={1.75} />
            <span className="flex-1">Open in new tab</span>
          </ContextMenuItem>
        </>
      ) : null}
      <ContextMenuItem onSelect={() => actions.open(link, "system")}>
        <HugeiconsIcon icon={ArrowUpRight01Icon} size={14} strokeWidth={1.75} />
        <span className="flex-1">{systemOpenLabel(link)}</span>
      </ContextMenuItem>
      {link.kind === "file" ? (
        <ContextMenuItem onSelect={() => actions.reveal(link.path)}>
          <HugeiconsIcon icon={FolderOpenIcon} size={14} strokeWidth={1.75} />
          <span className="flex-1">
            {IS_MAC ? "Reveal in Finder" : "Show in folder"}
          </span>
        </ContextMenuItem>
      ) : null}
      <ContextMenuItem onSelect={() => void writeTerminalClipboard(text)}>
        <HugeiconsIcon icon={Copy01Icon} size={14} strokeWidth={1.75} />
        <span className="flex-1">
          {link.kind === "url" ? "Copy link" : "Copy path"}
        </span>
      </ContextMenuItem>
    </>
  );
}
