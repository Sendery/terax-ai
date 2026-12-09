import type { ReadingSpans, Span } from "./inlineText";

/**
 * The DOM half of reading over shown text: which text nodes count, how an
 * offset in their joined text becomes a DOM point, and the CSS Custom
 * Highlights that paint the reading without touching the nodes, so the
 * view's own rendering, selection and copy stay as they are.
 */

/** Shown but never read: code blocks, diagrams and their chrome. */
export const READ_SKIP_SELECTOR = [
  "pre",
  "svg",
  ".not-prose",
  "[data-markdown-diagram]",
  '[data-streamdown="code-block"]',
  '[data-streamdown="mermaid-block"]',
  "[data-read-skip]",
].join(", ");

export type TextIndex = {
  nodes: Text[];
  /** Offset of each node's first counted character in `text`. */
  starts: number[];
  /** First counted character inside each node (non-zero where a range starts mid-node). */
  bases: number[];
  /** Position of each node in `nodes`. */
  position: Map<Text, number>;
  text: string;
};

/**
 * Joins the text of `roots`, in order, leaving out what the Reader skips.
 * With `scope`, only the part of each node inside that range counts.
 */
export function indexText(
  roots: readonly Element[],
  scope: Range | null = null,
): TextIndex {
  const out: TextIndex = {
    nodes: [],
    starts: [],
    bases: [],
    position: new Map(),
    text: "",
  };
  const parts: string[] = [];
  let length = 0;
  for (const root of roots) {
    const doc = root.ownerDocument;
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ALL, {
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          return (node as Element).matches(READ_SKIP_SELECTOR)
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_SKIP;
        }
        return node.nodeType === Node.TEXT_NODE
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP;
      },
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const textNode = node as Text;
      const data = textNode.data;
      let from = 0;
      let to = data.length;
      if (scope) {
        if (!scope.intersectsNode(textNode)) continue;
        if (textNode === scope.startContainer) from = scope.startOffset;
        if (textNode === scope.endContainer) to = scope.endOffset;
        if (to <= from) continue;
      }
      out.position.set(textNode, out.nodes.length);
      out.nodes.push(textNode);
      out.starts.push(length);
      out.bases.push(from);
      parts.push(
        from === 0 && to === data.length ? data : data.slice(from, to),
      );
      length += to - from;
    }
  }
  out.text = parts.join("");
  return out;
}

/** The node holding offset `at`; an end offset prefers the node it closes. */
function nodeAt(index: TextIndex, at: number, end: boolean): number {
  const { starts, nodes } = index;
  let lo = 0;
  let hi = nodes.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (end ? starts[mid] < at : starts[mid] <= at) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

export function rangeOf(index: TextIndex, span: Span): Range | null {
  if (index.nodes.length === 0 || span[1] <= span[0]) return null;
  const a = nodeAt(index, span[0], false);
  const b = nodeAt(index, span[1], true);
  const startNode = index.nodes[a];
  const endNode = index.nodes[b];
  const range = startNode.ownerDocument.createRange();
  try {
    range.setStart(startNode, index.bases[a] + span[0] - index.starts[a]);
    range.setEnd(endNode, index.bases[b] + span[1] - index.starts[b]);
  } catch {
    return null;
  }
  return range;
}

/** The offset in the joined text of a DOM caret, or null outside it. */
export function offsetOf(
  index: TextIndex,
  node: Node,
  offset: number,
): number | null {
  const i = index.position.get(node as Text);
  if (i === undefined) return null;
  const at = offset - index.bases[i];
  const next = index.starts[i + 1] ?? index.text.length;
  if (at < 0 || index.starts[i] + at > next) return null;
  return index.starts[i] + at;
}

/** The text caret under a point, from whichever API the webview has. */
export function caretAt(
  doc: Document,
  x: number,
  y: number,
): { node: Node; offset: number } | null {
  const withPosition = doc as Document & {
    caretPositionFromPoint?: (
      x: number,
      y: number,
    ) => { offsetNode: Node; offset: number } | null;
  };
  if (typeof withPosition.caretPositionFromPoint === "function") {
    const pos = withPosition.caretPositionFromPoint(x, y);
    return pos ? { node: pos.offsetNode, offset: pos.offset } : null;
  }
  const withRange = doc as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  if (typeof withRange.caretRangeFromPoint === "function") {
    const range = withRange.caretRangeFromPoint(x, y);
    return range
      ? { node: range.startContainer, offset: range.startOffset }
      : null;
  }
  return null;
}

/** The point falls on one of the range's line boxes, not just near it. */
export function rangeContains(range: Range, x: number, y: number): boolean {
  for (const rect of range.getClientRects()) {
    if (
      x >= rect.left - 1 &&
      x <= rect.right + 1 &&
      y >= rect.top - 1 &&
      y <= rect.bottom + 1
    ) {
      return true;
    }
  }
  return false;
}

type HighlightRegistry = {
  set: (name: string, highlight: unknown) => void;
  delete: (name: string) => boolean;
};
type HighlightCtor = new (
  ...ranges: Range[]
) => {
  priority: number;
  add: (range: Range) => void;
  clear: () => void;
};

function registry(): {
  highlights: HighlightRegistry;
  Ctor: HighlightCtor;
} | null {
  const css = (globalThis as { CSS?: { highlights?: HighlightRegistry } }).CSS;
  const Ctor = (globalThis as { Highlight?: HighlightCtor }).Highlight;
  return css?.highlights && Ctor ? { highlights: css.highlights, Ctor } : null;
}

/** The webview can paint ranges without changing the DOM. */
export function supportsHighlights(): boolean {
  return registry() !== null;
}

/** Highlight names, styled by HIGHLIGHT_CSS below, and their stacking order. */
export const READ_HIGHLIGHTS = {
  future: ["terax-read-future", 0],
  done: ["terax-read-done", 0],
  sentence: ["terax-read-sentence", 1],
  said: ["terax-read-said", 2],
  hover: ["terax-read-hover", 3],
  word: ["terax-read-word", 4],
  mark: ["terax-read-mark", 4],
} as const;

type Layer = keyof typeof READ_HIGHLIGHTS;

/**
 * The Reader's tones for the highlights. Added from here rather than from
 * globals.css: the CSS optimizer in the build does not know `::highlight()`
 * and warns on every rule. WebKit paints no highlight on text with
 * `user-select: none`, so the view read over must be selectable.
 */
const HIGHLIGHT_CSS = `
::highlight(terax-read-future) { color: color-mix(in oklab, var(--muted-foreground) 80%, transparent); }
::highlight(terax-read-done) { color: color-mix(in oklab, var(--foreground) 65%, transparent); }
::highlight(terax-read-sentence) { color: var(--foreground); background-color: rgb(251 191 36 / 0.1); }
::highlight(terax-read-said) { color: color-mix(in oklab, var(--foreground) 90%, transparent); }
::highlight(terax-read-hover) { background-color: color-mix(in oklab, var(--accent) 60%, transparent); }
::highlight(terax-read-word) { color: rgb(24 24 27); background-color: rgb(252 211 77); }
::highlight(terax-read-mark) { text-decoration-line: underline; text-decoration-color: rgb(251 191 36); text-decoration-thickness: 2px; }
`;
const STYLE_ID = "terax-read-highlights";

function ensureStyles(doc: Document | undefined): void {
  if (!doc?.head || doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = HIGHLIGHT_CSS;
  doc.head.appendChild(style);
}

let owner: object | null = null;

/**
 * Paints one reading. The highlight registry is global, and only one
 * reading plays at a time, so the last painter created owns the names; an
 * older one that is disposed late does not wipe the newer one's paint.
 */
export class ReadingPainter {
  private readonly index: TextIndex;
  private readonly ranges = new Map<string, Range>();
  private readonly keys = new Map<Layer, string>();
  private readonly layers = new Map<
    Layer,
    { clear: () => void; add: (r: Range) => void }
  >();

  constructor(index: TextIndex) {
    this.index = index;
    const reg = registry();
    owner = this;
    if (!reg) return;
    ensureStyles(index.nodes[0]?.ownerDocument ?? globalThis.document);
    for (const [layer, [name, priority]] of Object.entries(READ_HIGHLIGHTS)) {
      const highlight = new reg.Ctor();
      highlight.priority = priority;
      reg.highlights.set(name, highlight);
      this.layers.set(layer as Layer, highlight);
    }
  }

  /**
   * Block spans repeat for the whole reading and are kept; the word and the
   * words said so far change on every tick, and keeping each one alive would
   * leave a live range per word of the document.
   */
  private range(span: Span, keep: boolean): Range | null {
    const key = `${span[0]}:${span[1]}`;
    const kept = this.ranges.get(key);
    if (kept) return kept;
    const range = rangeOf(this.index, span);
    if (range && keep) this.ranges.set(key, range);
    return range;
  }

  private set(layer: Layer, spans: readonly (Span | null)[]): void {
    const key = spans.map((s) => (s ? `${s[0]}:${s[1]}` : "")).join(",");
    if (this.keys.get(layer) === key) return;
    this.keys.set(layer, key);
    const highlight = this.layers.get(layer);
    if (!highlight) return;
    highlight.clear();
    for (const span of spans) {
      const range = span
        ? this.range(span, layer === "done" || layer === "future")
        : null;
      if (range) highlight.add(range);
    }
  }

  paint(reading: ReadingSpans): void {
    if (owner !== this) return;
    this.set("future", reading.future);
    this.set("done", reading.done);
    this.set("sentence", [reading.sentence]);
    this.set("said", [reading.said]);
    this.set("word", [reading.live ? reading.word : null]);
    this.set("mark", [reading.live ? null : reading.word]);
  }

  hover(span: Span | null): void {
    if (owner !== this) return;
    this.set("hover", [span]);
  }

  /** The range of a span, for scrolling to it or hit-testing a click. */
  rangeFor(span: Span): Range | null {
    return this.range(span, false);
  }

  dispose(): void {
    if (owner !== this) return;
    owner = null;
    const reg = registry();
    if (!reg) return;
    for (const [name] of Object.values(READ_HIGHLIGHTS)) {
      reg.highlights.delete(name);
    }
  }
}
