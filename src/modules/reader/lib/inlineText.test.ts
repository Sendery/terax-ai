import { describe, expect, it } from "vitest";
import { parseDocument } from "./document";
import {
  coverage,
  mapWords,
  readerSourceForm,
  readingSpans,
  spanOfWords,
  wordAtOffset,
} from "./inlineText";

const words = (...texts: string[]) => texts.map((text) => ({ text }));

function shownOf(spans: ReturnType<typeof mapWords>, shown: string) {
  return Array.from(spans.starts, (start, i) =>
    start === -1 ? null : shown.slice(start, spans.ends[i]),
  );
}

describe("mapWords", () => {
  it("finds words in order where the previous one ended", () => {
    const shown = "Hello, world. Again";
    const spans = mapWords(words("Hello,", "world.", "Again"), shown);
    expect(shownOf(spans, shown)).toEqual(["Hello,", "world.", "Again"]);
    expect(Array.from(spans.found)).toEqual([0, 1, 2]);
  });

  it("follows text joined across elements with nothing in between", () => {
    // A heading followed by a paragraph: their text nodes meet directly.
    const shown = "TitleFirst line";
    const spans = mapWords(words("Title", "First", "line"), shown);
    expect(shownOf(spans, shown)).toEqual(["Title", "First", "line"]);
  });

  it("maps a Markdown reply onto its rendered text", () => {
    const source = [
      "# Release notes",
      "",
      "Some **bold** and `code` with [a link](https://x.com) done.",
      "",
      "- one item",
      "- two *items*",
      "",
      "```ts",
      "const skipped = 1;",
      "```",
      "",
      "| A | B |",
      "|---|---|",
      "| x y | z |",
      "",
      "> quoted text",
      "",
      "Foo &amp; bar baz\\* end.",
    ].join("\n");
    // What Streamdown renders, text nodes joined, code block left out.
    const shown =
      "Release notes" +
      "Some bold and code with a link done." +
      "one itemtwo items" +
      "ABx yz" +
      "quoted text" +
      "Foo & bar baz* end.";
    const doc = parseDocument(source);
    const spans = mapWords(doc.words, shown);
    const found = shownOf(spans, shown);
    expect(found).toEqual([
      "Release",
      "notes",
      "Some",
      "bold",
      "and",
      "code",
      "with",
      "a",
      "link",
      "done.",
      "one",
      "item",
      "two",
      "items",
      "A",
      "B",
      "x",
      "y",
      "z",
      "quoted",
      "text",
      "Foo",
      // "&amp;" is shown decoded: not found, and it does not move the search.
      null,
      "bar",
      // "baz\" (the escape kept, the star dropped) is found by its letters.
      "baz",
      "end.",
    ]);
    expect(coverage(doc, spans)).toBeGreaterThan(0.95);
  });

  it("does not let a missing word pull the rest away", () => {
    const shown = "alpha beta gamma";
    const spans = mapWords(words("alpha", "missing", "beta", "gamma"), shown);
    expect(shownOf(spans, shown)).toEqual(["alpha", null, "beta", "gamma"]);
  });

  it("does not match a short word inside another one", () => {
    const shown = "cat sat";
    const spans = mapWords(words("cat", "a", "sat"), shown);
    expect(shownOf(spans, shown)).toEqual(["cat", null, "sat"]);
  });

  it("gives up on a word far ahead instead of skipping the page", () => {
    const shown = `start ${"x ".repeat(400)}far`;
    const spans = mapWords(words("start", "far"), shown);
    expect(shownOf(spans, shown)).toEqual(["start", null]);
  });
});

describe("wordAtOffset", () => {
  const shown = "one two  three";
  const spans = mapWords(words("one", "lost", "two", "three"), shown);

  it("finds the word under an offset, its end included", () => {
    expect(wordAtOffset(spans, 0)).toBe(0);
    expect(wordAtOffset(spans, 3)).toBe(0);
    expect(wordAtOffset(spans, 5)).toBe(2);
    expect(wordAtOffset(spans, 13)).toBe(3);
  });

  it("finds nothing between words or before the first", () => {
    expect(wordAtOffset(spans, 8)).toBeNull();
    expect(wordAtOffset(mapWords(words("x"), "  x"), 0)).toBeNull();
  });
});

describe("readingSpans", () => {
  const source = [
    "First sentence one. Second sentence two.",
    "",
    "```",
    "code();",
    "```",
    "",
    "Third sentence three. Fourth sentence four.",
  ].join("\n");
  const doc = parseDocument(source);
  const shown =
    "First sentence one. Second sentence two." +
    "Third sentence three. Fourth sentence four.";
  const spans = mapWords(doc.words, shown);
  const text = (span: readonly [number, number] | null) =>
    span ? shown.slice(span[0], span[1]) : null;
  const wordOf = (needle: string) =>
    doc.words.findIndex((w) => w.text === needle);

  it("splits the page into read, sentence, said, word and ahead", () => {
    const at = wordOf("four.");
    const out = readingSpans(doc, spans, doc.words[at].segment, at, true);
    expect(out.done.map(text)).toEqual([
      "First sentence one. Second sentence two.",
      "Third sentence three.",
    ]);
    expect(text(out.sentence)).toBe("Fourth sentence four.");
    expect(text(out.said)).toBe("Fourth sentence");
    expect(text(out.word)).toBe("four.");
    expect(out.future).toEqual([]);
    expect(out.live).toBe(true);
  });

  it("keeps the blocks around a skipped code block apart", () => {
    const out = readingSpans(doc, spans, 0, 0, false);
    expect(text(out.sentence)).toBe("First sentence one.");
    expect(out.said).toBeNull();
    expect(text(out.word)).toBe("First");
    expect(out.future.map(text)).toEqual([
      "Second sentence two.",
      "Third sentence three. Fourth sentence four.",
    ]);
    expect(out.done).toEqual([]);
  });

  it("paints nothing for a word that was not found", () => {
    const partialShown = "First sentence one.";
    const partial = mapWords(doc.words, partialShown);
    const last = doc.words.length - 1;
    const out = readingSpans(doc, partial, doc.words[last].segment, last, true);
    expect(out.word).toBeNull();
    expect(out.sentence).toBeNull();
    expect(out.done.map((s) => partialShown.slice(s[0], s[1]))).toEqual([
      "First sentence one.",
    ]);
  });
});

describe("spanOfWords", () => {
  it("spans the found words of a range", () => {
    const spans = mapWords(words("a", "lost", "b"), "a b");
    expect(spanOfWords(spans, 0, 3)).toEqual([0, 3]);
    expect(spanOfWords(spans, 1, 2)).toBeNull();
  });

  it("ignores words past the spans of an older parse", () => {
    const spans = mapWords(words("a", "b"), "a b");
    expect(spanOfWords(spans, 0, 5)).toEqual([0, 3]);
    expect(spanOfWords(spans, 3, 5)).toBeNull();
  });
});

describe("readerSourceForm", () => {
  it("matches the text the Reader stores and hashes", () => {
    expect(readerSourceForm("﻿a\r\nb\rc  \n\n")).toBe("a\nb\nc");
  });
});
