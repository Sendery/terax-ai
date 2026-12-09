import {
  caretAt,
  indexText,
  offsetOf,
  ReadingPainter,
  rangeContains,
  supportsHighlights,
  type TextIndex,
} from "@/modules/reader/lib/inlineHighlight";
import {
  coverage,
  mapWords,
  readingSpans,
  type WordSpans,
  wordAtOffset,
} from "@/modules/reader/lib/inlineText";
import { moveCursorTo, playReader } from "@/modules/reader/lib/player";
import { useReaderStore } from "@/modules/reader/store/readerStore";
import { type RefObject, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

/**
 * "highlight" paints the reading over the view's own rendering. "fallback"
 * asks the view to show the Reader's own text instead: the webview cannot
 * paint ranges, or too few words were found on the page to follow them.
 */
export type InlineReadingMode = "highlight" | "fallback";

/** Below this share of words found, the view shows the Reader's text instead. */
const MIN_COVERAGE = 0.6;

/** Where the reading line settles in the scrolling view, as in the Reader. */
const READING_LINE = 0.4;

type Mapping = {
  index: TextIndex;
  spans: WordSpans;
  painter: ReadingPainter;
};

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      at.scrollHeight > at.clientHeight
    ) {
      return at;
    }
  }
  return null;
}

function reportError(err: unknown) {
  toast.error(err instanceof Error ? err.message : String(err));
}

/**
 * Reads a document over the text a view already shows. `docId` is the
 * reading to follow, or null when this view is not the one being read. The
 * text comes from the elements matching `rootSelector` inside `container`,
 * limited to `scope` when only a selection of it is read.
 *
 * As in the Reader, a click on a word plays from it and Alt+click moves the
 * reading point there without playing; a drag that selects text is a
 * selection, not a click. While it sounds, the view follows the reading
 * point until the user scrolls it themselves.
 */
export function useInlineReading({
  container,
  docId,
  rootSelector,
  scope,
}: {
  container: RefObject<HTMLElement | null>;
  docId: string | null;
  rootSelector: string;
  scope: Range | null;
}): {
  mode: InlineReadingMode | null;
  away: boolean;
  backToReading: () => void;
} {
  const doc = useReaderStore((s) => (docId ? s.docs[docId]?.doc : undefined));
  const live = useReaderStore(
    (s) =>
      docId !== null &&
      s.playback.docId === docId &&
      (s.playback.phase === "playing" ||
        s.playback.phase === "loading" ||
        s.playback.phase === "gap"),
  );
  const segment = useReaderStore((s) =>
    docId !== null && s.playback.docId === docId ? s.playback.segment : 0,
  );
  const word = useReaderStore((s) =>
    docId !== null && s.playback.docId === docId ? s.playback.wordIndex : 0,
  );
  const [mode, setMode] = useState<InlineReadingMode | null>(null);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [generation, setGeneration] = useState(0);
  const [away, setAway] = useState(false);

  // Map the words onto the page, again whenever the page's text changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: generation re-runs it on a DOM change
  useEffect(() => {
    const root = container.current;
    if (!docId || !doc || !root) {
      setMode(null);
      setMapping(null);
      return;
    }
    if (!supportsHighlights()) {
      setMode("fallback");
      setMapping(null);
      return;
    }
    const roots = Array.from(root.querySelectorAll(rootSelector));
    const index = indexText(roots.length ? roots : [root], scope);
    const spans = mapWords(doc.words, index.text);
    if (coverage(doc, spans) < MIN_COVERAGE) {
      setMode("fallback");
      setMapping(null);
      return;
    }
    const painter = new ReadingPainter(index);
    setMode("highlight");
    setMapping({ index, spans, painter });
    return () => painter.dispose();
  }, [container, docId, doc, rootSelector, scope, generation]);

  useEffect(() => {
    const root = container.current;
    if (!root || mode !== "highlight") return;
    let frame = 0;
    const observer = new MutationObserver(() => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setGeneration((g) => g + 1);
      });
    });
    // The text roots only: the reading controls next to them change on
    // every tick and must not trigger a remap.
    const roots = Array.from(root.querySelectorAll(rootSelector));
    for (const target of roots.length ? roots : [root]) {
      observer.observe(target, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [container, mode, rootSelector]);

  useEffect(() => {
    if (!mapping || !doc) return;
    const at = live ? segment : (doc.words[word]?.segment ?? segment);
    mapping.painter.paint(readingSpans(doc, mapping.spans, at, word, live));
  }, [mapping, doc, segment, word, live]);

  const wordBox = useCallback(
    (index: number): DOMRect | null => {
      const root = container.current;
      if (!root) return null;
      if (mapping) {
        const start = mapping.spans.starts[index];
        if (start === undefined || start === -1) return null;
        const range = mapping.painter.rangeFor([
          start,
          mapping.spans.ends[index],
        ]);
        return range ? range.getBoundingClientRect() : null;
      }
      return (
        root
          .querySelector<HTMLElement>(`[data-w="${index}"]`)
          ?.getBoundingClientRect() ?? null
      );
    },
    [container, mapping],
  );

  const scrollToWord = useCallback(
    (index: number, always: boolean) => {
      const root = container.current;
      const scroller = root ? scrollParent(root) : null;
      const rect = wordBox(index);
      if (!scroller || !rect) return;
      const box = scroller.getBoundingClientRect();
      const inside = rect.top >= box.top + 8 && rect.bottom <= box.bottom - 8;
      if (inside && !always) return;
      scroller.scrollBy({
        top: rect.top - box.top - box.height * READING_LINE,
        behavior: "smooth",
      });
    },
    [container, wordBox],
  );

  // Follow the reading point while it sounds, unless the user scrolled away.
  useEffect(() => {
    if (!mode || !live || away) return;
    scrollToWord(word, false);
  }, [mode, live, away, word, scrollToWord]);

  useEffect(() => {
    const root = container.current;
    const scroller = root && mode ? scrollParent(root) : null;
    if (!scroller) return;
    const leave = () => setAway(true);
    scroller.addEventListener("wheel", leave, { passive: true });
    scroller.addEventListener("touchmove", leave, { passive: true });
    return () => {
      scroller.removeEventListener("wheel", leave);
      scroller.removeEventListener("touchmove", leave);
    };
  }, [container, mode]);

  // Clicks and hover on the words.
  useEffect(() => {
    const root = container.current;
    if (!root || !docId || !mode) return;
    const wordAtPoint = (x: number, y: number): number | null => {
      if (!mapping) return null;
      const caret = caretAt(root.ownerDocument, x, y);
      if (!caret) return null;
      const offset = offsetOf(mapping.index, caret.node, caret.offset);
      if (offset === null) return null;
      const index = wordAtOffset(mapping.spans, offset);
      if (index === null) return null;
      const range = mapping.painter.rangeFor([
        mapping.spans.starts[index],
        mapping.spans.ends[index],
      ]);
      return range && rangeContains(range, x, y) ? index : null;
    };
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.defaultPrevented) return;
      const target = event.target as Element | null;
      if (
        !target ||
        target.closest("a, button, input, textarea, select, summary")
      ) {
        return;
      }
      // A drag that selected something is not a click.
      if (root.ownerDocument.getSelection()?.toString()) return;
      const marked = target.closest<HTMLElement>("[data-w]");
      const index =
        marked && root.contains(marked)
          ? Number(marked.dataset.w)
          : wordAtPoint(event.clientX, event.clientY);
      if (index === null || !Number.isInteger(index)) return;
      if (event.altKey) {
        moveCursorTo(docId, index);
        return;
      }
      setAway(false);
      void playReader(docId, index).catch(reportError);
    };
    let frame = 0;
    let lastX = 0;
    let lastY = 0;
    const hover = () => {
      frame = 0;
      if (!mapping) return;
      const index = wordAtPoint(lastX, lastY);
      mapping.painter.hover(
        index === null
          ? null
          : [mapping.spans.starts[index], mapping.spans.ends[index]],
      );
      root.style.cursor = index === null ? "" : "pointer";
    };
    const onMove = (event: PointerEvent) => {
      if (!mapping || event.pointerType === "touch") return;
      lastX = event.clientX;
      lastY = event.clientY;
      if (!frame) frame = requestAnimationFrame(hover);
    };
    const onLeave = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      mapping?.painter.hover(null);
      root.style.cursor = "";
    };
    root.addEventListener("click", onClick);
    root.addEventListener("pointermove", onMove);
    root.addEventListener("pointerleave", onLeave);
    return () => {
      root.removeEventListener("click", onClick);
      root.removeEventListener("pointermove", onMove);
      root.removeEventListener("pointerleave", onLeave);
      onLeave();
    };
  }, [container, docId, mode, mapping]);

  // A new reading starts following again.
  useEffect(() => {
    if (docId) setAway(false);
  }, [docId]);

  const backToReading = useCallback(() => {
    setAway(false);
    scrollToWord(word, true);
  }, [scrollToWord, word]);

  return { mode, away, backToReading };
}
