import type { ReaderDocument } from "./document";

/**
 * Reading over text that is already on screen, such as a rendered Markdown
 * reply: the Reader's words are found in the text the page shows, so the
 * page keeps its own layout and the reading is painted over it.
 *
 * Offsets here count characters of the shown text, every text node of the
 * view joined in document order with nothing in between.
 */

/** Where each word of a document sits in the shown text; -1 when not found. */
export type WordSpans = {
  starts: Int32Array;
  ends: Int32Array;
  /** Indexes of the words that were found, ascending. */
  found: Int32Array;
};

/** Start and end (exclusive) in the shown text. */
export type Span = readonly [number, number];

/**
 * How far ahead a word is looked for when it is not where the previous one
 * ended. Rendered Markdown drops markers and decodes entities, so the gap is
 * small; a word missing from the page must not pull every word after it.
 */
const LOOKAHEAD = 200;

const EDGE_PUNCTUATION = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
const WORD_CHAR = /[\p{L}\p{N}]/u;

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR.test(ch);
}

function skipSpace(text: string, from: number): number {
  let at = from;
  while (at < text.length && /\s/u.test(text[at])) at++;
  return at;
}

/** First match of `needle` in [from, limit) that does not start mid-word. */
function findNear(
  text: string,
  needle: string,
  from: number,
  limit: number,
): number {
  let at = text.indexOf(needle, from);
  while (at !== -1 && at < limit) {
    const leadsWithWordChar = isWordChar(needle[0]);
    if (!leadsWithWordChar || !isWordChar(text[at - 1])) return at;
    at = text.indexOf(needle, at + 1);
  }
  return -1;
}

/**
 * Finds the words in the shown text, in order. A word is taken where the
 * previous one ended when it is there, else looked for a little further on,
 * whole and then without the punctuation at its edges (an escaped `\*` or
 * an entity the page decoded). A word that is not found keeps -1 and does
 * not move the search.
 */
export function mapWords(
  words: readonly { text: string }[],
  shown: string,
): WordSpans {
  const starts = new Int32Array(words.length).fill(-1);
  const ends = new Int32Array(words.length).fill(-1);
  const found: number[] = [];
  let cursor = 0;
  for (let i = 0; i < words.length; i++) {
    const text = words[i].text;
    if (!text) continue;
    const at = skipSpace(shown, cursor);
    let start = -1;
    let length = text.length;
    if (shown.startsWith(text, at)) {
      start = at;
    } else {
      const limit = at + LOOKAHEAD;
      start = findNear(shown, text, at, limit);
      if (start === -1) {
        const core = text.replace(EDGE_PUNCTUATION, "");
        if (core && core !== text) {
          start = findNear(shown, core, at, limit);
          length = core.length;
        }
      }
    }
    if (start === -1) continue;
    starts[i] = start;
    ends[i] = start + length;
    found.push(i);
    cursor = start + length;
  }
  return { starts, ends, found: Int32Array.from(found) };
}

/** Share of the spoken words that were found, 1 when nothing is spoken. */
export function coverage(doc: ReaderDocument, spans: WordSpans): number {
  let spoken = 0;
  let hit = 0;
  for (const word of doc.words) {
    if (!word.spoken) continue;
    spoken++;
    if (spans.starts[word.index] !== -1) hit++;
  }
  return spoken === 0 ? 1 : hit / spoken;
}

/** The word whose characters include `offset` (its end counts), or null. */
export function wordAtOffset(spans: WordSpans, offset: number): number | null {
  const { found, starts, ends } = spans;
  let lo = 0;
  let hi = found.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[found[mid]] <= offset) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (best === -1) return null;
  const word = found[best];
  return offset <= ends[word] ? word : null;
}

/** From the first found word to the last found word of [from, to), or null. */
export function spanOfWords(
  spans: WordSpans,
  from: number,
  to: number,
): Span | null {
  // Spans made for an older parse of the text may be shorter than the words.
  const end = Math.min(to, spans.starts.length);
  let first = -1;
  for (let i = Math.max(0, from); i < end; i++) {
    if (spans.starts[i] !== -1) {
      first = i;
      break;
    }
  }
  if (first === -1) return null;
  let last = first;
  for (let i = end - 1; i > first; i--) {
    if (spans.starts[i] !== -1) {
      last = i;
      break;
    }
  }
  return [spans.starts[first], spans.ends[last]];
}

/**
 * What to paint for a reading point, with the Reader's tones: what was read
 * steps back, what is ahead is dimmed, the sentence being read is lit, the
 * words of it already said are nearly full, and the word at the reading
 * point is marked (filled while it sounds, underlined while it waits).
 *
 * Spans never cross from one block to the next, so a code block between two
 * paragraphs, which the Reader skips, is never painted.
 */
export type ReadingSpans = {
  done: Span[];
  future: Span[];
  sentence: Span | null;
  said: Span | null;
  word: Span | null;
  live: boolean;
};

export function readingSpans(
  doc: ReaderDocument,
  spans: WordSpans,
  segment: number,
  word: number,
  live: boolean,
): ReadingSpans {
  const out: ReadingSpans = {
    done: [],
    future: [],
    sentence: null,
    said: null,
    word: null,
    live,
  };
  const active = doc.segments[segment];
  const activeBlock = active?.block ?? doc.words[word]?.block ?? 0;
  const push = (list: Span[], span: Span | null) => {
    if (span) list.push(span);
  };
  for (const block of doc.blocks) {
    if (block.wordEnd <= block.wordStart) continue;
    if (block.index < activeBlock) {
      push(out.done, spanOfWords(spans, block.wordStart, block.wordEnd));
    } else if (block.index > activeBlock) {
      push(out.future, spanOfWords(spans, block.wordStart, block.wordEnd));
    } else if (!active || active.block !== block.index) {
      push(out.future, spanOfWords(spans, block.wordStart, block.wordEnd));
    } else {
      push(out.done, spanOfWords(spans, block.wordStart, active.wordStart));
      push(out.future, spanOfWords(spans, active.wordEnd, block.wordEnd));
    }
  }
  if (active) {
    out.sentence = spanOfWords(spans, active.wordStart, active.wordEnd);
    if (word > active.wordStart && word <= active.wordEnd) {
      out.said = spanOfWords(spans, active.wordStart, word);
    }
  }
  if (spans.starts[word] !== undefined && spans.starts[word] !== -1) {
    out.word = [spans.starts[word], spans.ends[word]];
  }
  return out;
}

/**
 * The text the Reader stores for a source: the id of a reading is a hash of
 * this form, so a reply matches the reading made from it.
 */
export function readerSourceForm(text: string): string {
  return text.replace(/^﻿/, "").replace(/\r\n?/g, "\n").trimEnd();
}
