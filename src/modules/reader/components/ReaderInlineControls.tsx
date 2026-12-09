import { exportWithToast } from "@/modules/reader/lib/exportToast";
import type { CutPoint } from "@/modules/reader/lib/manifest";
import { stopReader, toggleReaderCut } from "@/modules/reader/lib/player";
import { useReaderStore } from "@/modules/reader/store/readerStore";
import { Cancel01Icon, Target02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef } from "react";
import { READER_ICON_BUTTON } from "./ReaderLibraryButton";
import { ReaderText } from "./ReaderText";
import { ReaderTransport } from "./ReaderTransport";

/**
 * The Reader panel's embedded controls, for a reading shown in place inside
 * another view. While they are on screen the floating controls stay away,
 * as they do for a Reader tab or panel on screen.
 */
export function ReaderInlineControls({
  docId,
  away,
  onBack,
}: {
  docId: string;
  /** The user scrolled away from the reading point while it sounds. */
  away: boolean;
  onBack: () => void;
}) {
  const rootRef = useRef<HTMLElement>(null);
  const word = useReaderStore((s) =>
    s.playback.docId === docId
      ? s.playback.wordIndex
      : (s.docs[docId]?.state.lastWordIndex ?? 0),
  );
  const sounding = useReaderStore(
    (s) =>
      s.playback.docId === docId &&
      (s.playback.phase === "playing" ||
        s.playback.phase === "loading" ||
        s.playback.phase === "gap"),
  );

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const { setInlineDocId } = useReaderStore.getState();
    const release = () => {
      if (useReaderStore.getState().inlineDocId === docId) setInlineDocId(null);
    };
    if (typeof IntersectionObserver === "undefined") {
      setInlineDocId(docId);
      return release;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) setInlineDocId(docId);
      else release();
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      release();
    };
  }, [docId]);

  return (
    <section
      ref={rootRef}
      aria-label="Reading controls"
      className="rounded-md border border-border/60 bg-card/60 px-2 py-1.5"
    >
      <ReaderTransport
        docId={docId}
        compact
        targetWord={word}
        onCut={(kind) => {
          toggleReaderCut(docId, kind, word);
        }}
        onExport={(split) => exportWithToast(docId, split)}
        trailing={
          <>
            {away && sounding ? (
              <button
                type="button"
                className={READER_ICON_BUTTON}
                title="Back to the reading point"
                aria-label="Back to the reading point"
                onClick={onBack}
              >
                <HugeiconsIcon icon={Target02Icon} size={14} />
              </button>
            ) : null}
            <button
              type="button"
              className={READER_ICON_BUTTON}
              title="Stop reading"
              aria-label="Stop reading"
              onClick={() => stopReader()}
            >
              <HugeiconsIcon icon={Cancel01Icon} size={14} />
            </button>
          </>
        }
      />
    </section>
  );
}

const NO_CUTS: ReadonlyMap<number, readonly CutPoint[]> = new Map();

/**
 * The Reader's own text, for a view that cannot paint the reading over its
 * rendering. Words carry `data-w`, so a click plays from the word.
 */
export function ReaderInlineText({ docId }: { docId: string }) {
  const doc = useReaderStore((s) => s.docs[docId]?.doc);
  const live = useReaderStore(
    (s) =>
      s.playback.docId === docId &&
      (s.playback.phase === "playing" ||
        s.playback.phase === "loading" ||
        s.playback.phase === "gap"),
  );
  const word = useReaderStore((s) =>
    s.playback.docId === docId
      ? s.playback.wordIndex
      : (s.docs[docId]?.state.lastWordIndex ?? 0),
  );
  const segment = useReaderStore((s) =>
    s.playback.docId === docId && live
      ? s.playback.segment
      : (s.docs[docId]?.doc.words[word]?.segment ?? 0),
  );
  if (!doc) return null;
  return (
    <article className="pl-10 font-serif text-[14px] leading-[1.7] [&>*:first-child]:mt-0">
      <ReaderText
        doc={doc}
        segment={segment}
        word={word}
        live={live}
        cursor={null}
        cutsByBlock={NO_CUTS}
      />
    </article>
  );
}
