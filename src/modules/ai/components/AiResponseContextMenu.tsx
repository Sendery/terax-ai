import { IS_MAC } from "@/lib/platform";
import type { SelectionActions } from "@/modules/ai/components/SelectionActionItems";
import type { ReadAloudOptions } from "@/modules/reader/components/ReadMenuItems";
import {
  ReaderInlineControls,
  ReaderInlineText,
} from "@/modules/reader/components/ReaderInlineControls";
import { useInlineReading } from "@/modules/reader/components/useInlineReading";
import { readerSourceForm } from "@/modules/reader/lib/inlineText";
import { isSecondaryClick } from "@/modules/terminal/lib/pointer";
import { TerminalContextMenu } from "@/modules/terminal/TerminalContextMenu";
import { createContext, type ReactNode, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { playResponseAudio } from "@/modules/ai/lib/responseAudio";
import { useReaderStore } from "@/modules/reader/store/readerStore";
import { AudioWave01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

export type AiResponseActions = {
  selectionActions: SelectionActions;
  onReadAloud: (text: string, options: ReadAloudOptions) => void;
  onStopReading: () => void;
};

export const AiResponseActionsContext = createContext<AiResponseActions | null>(null);

/** The rendered text parts of a reply (AiChat marks them): what a reading follows. */
const RESPONSE_TEXT = "[data-response-text]";

type CapturedSelection = { text: string; range: Range };

function selectionInside(response: HTMLElement): CapturedSelection | null {
  const selection = response.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0 ||
    !response.contains(selection.anchorNode) || !response.contains(selection.focusNode)) return null;
  return { text: selection.toString(), range: selection.getRangeAt(0).cloneRange() };
}

/** A reading started from a selection of this reply, and the text it covers. */
type SelectionReading = { docId: string; range: Range };

export function AiResponseContextMenu({ actions, onPaste, text, streaming, children }: {
  actions: AiResponseActions;
  onPaste: () => Promise<void>;
  text: string;
  streaming: boolean;
  children: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const beforeClick = useRef<CapturedSelection | null>(null);
  const captured = useRef<CapturedSelection | null>(null);
  const [selectionReading, setSelectionReading] = useState<SelectionReading | null>(null);
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);

  // The reply is being read when the reading's text is this reply's text,
  // however it started: this button, an agent, or before a remount.
  const source = useMemo(() => (streaming ? "" : readerSourceForm(text)), [streaming, text]);
  const playingDocId = useReaderStore((state) => state.playback.docId);
  const wholeReading = useReaderStore((state) => {
    const id = state.playback.docId;
    return source !== "" && id !== null && state.docs[id]?.source === source;
  });
  const reading = useMemo(() => {
    if (streaming || !playingDocId) return null;
    if (wholeReading) return { docId: playingDocId, range: null };
    return selectionReading?.docId === playingDocId ? selectionReading : null;
  }, [streaming, playingDocId, wholeReading, selectionReading]);

  const { mode, away, backToReading } = useInlineReading({
    container: containerRef,
    docId: reading?.docId ?? null,
    rootSelector: RESPONSE_TEXT,
    scope: reading?.range ?? null,
  });

  async function readHere(source: string, voiceId?: string, range?: Range) {
    if (!source.trim() || startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    try {
      const docId = await playResponseAudio(source, voiceId, true);
      setSelectionReading(range ? { docId, range } : null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not read the response aloud.");
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }

  // Without a way to paint over the reply, the whole reply is shown as the
  // Reader shows it; a selection keeps the reply and gets the controls only.
  const readerText = reading !== null && reading.range === null && mode === "fallback";

  return (
    <TerminalContextMenu {...actions} readSelection={() => captured.current?.text ?? null}
      onPaste={() => void onPaste()}
      onReadAloud={(selection, options) => {
        if (options.here) {
          const range = captured.current?.text.trim() === selection.trim()
            ? captured.current.range
            : undefined;
          void readHere(selection, options.voiceId, range);
        } else actions.onReadAloud(selection, options);
      }}>
      <div ref={containerRef} className="flex flex-col gap-3"
        data-reading={reading ? "" : undefined}
        onMouseDownCapture={(event) => {
          beforeClick.current = isSecondaryClick(event, IS_MAC)
            ? selectionInside(event.currentTarget)
            : null;
        }}
        onContextMenuCapture={(event) => {
          captured.current = beforeClick.current ?? selectionInside(event.currentTarget);
          beforeClick.current = null;
        }}>
        {readerText ? <ReaderInlineText docId={reading.docId} /> : children}
        {reading ? (
          <ReaderInlineControls docId={reading.docId} away={away} onBack={backToReading} />
        ) : !streaming && text ? (
          <button type="button" disabled={starting}
            onClick={() => void readHere(text)}
            className="flex w-fit items-center gap-1.5 rounded px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-60">
            <HugeiconsIcon icon={AudioWave01Icon} size={13} />
            Read here
          </button>
        ) : null}
      </div>
    </TerminalContextMenu>
  );
}
