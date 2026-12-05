import { parseDocument } from "@/modules/reader/lib/document";
import type { CutPoint } from "@/modules/reader/lib/manifest";
import { describe, expect, it, vi } from "vitest";
import { runRemoteHandler } from "./commandKit";
import {
  audibleRange,
  createReaderCommands,
  parseOpenPayload,
  parsePreparePayload,
  parseProgressPayload,
  projectDocument,
  READER_OPEN_MAX_CHARS,
  READER_PREPARE_MAX,
  type ReaderDeps,
  type ReaderView,
  segmentOfWord,
  summaryOf,
} from "./readerCommands";

const DOC_ID = "0123456789ab";
const TEXT = [
  "# Chapter one",
  "",
  "The first paragraph has a sentence. It also has another one that runs on.",
  "",
  "The second paragraph closes the reading.",
].join("\n");
const doc = parseDocument(TEXT);

function bookmark(wordIndex: number, label = ""): CutPoint {
  return {
    id: `b${wordIndex}`,
    kind: "bookmark",
    wordIndex,
    label,
    pauseMs: 0,
    source: "user",
  };
}

function view(overrides: Partial<ReaderView> = {}): ReaderView {
  return {
    id: DOC_ID,
    doc,
    title: "Chapter one",
    speed: 1.25,
    lastWordIndex: 0,
    cutPoints: [],
    cached: new Set([doc.segments[0].key]),
    voiceKey: "voice1",
    ...overrides,
  };
}

function refusal(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as { code: string }).code;
  }
  throw new Error("expected a refusal");
}

describe("documents", () => {
  it("parses into several segments", () => {
    expect(doc.segments.length).toBeGreaterThan(2);
  });

  it("maps words to their segment, clamped", () => {
    const last = doc.words.length - 1;
    expect(segmentOfWord(doc, 0)).toBe(0);
    expect(segmentOfWord(doc, last)).toBe(doc.words[last].segment);
    expect(segmentOfWord(doc, last + 50)).toBe(doc.words[last].segment);
    expect(segmentOfWord(parseDocument("x"), -3)).toBe(0);
  });

  it("summarizes progress by segment", () => {
    const last = doc.words.length - 1;
    expect(summaryOf(DOC_ID, "T", 5, doc, last)).toEqual({
      docId: DOC_ID,
      title: "T",
      updatedAt: 5,
      segmentIndex: doc.words[last].segment,
      segments: doc.segments.length,
    });
  });

  it("projects segments with their cache state and bookmarks by segment", () => {
    const word = doc.segments[1].wordStart;
    const projected = projectDocument(
      view({
        cutPoints: [bookmark(word, "Here"), { ...bookmark(3), kind: "pause" }],
        lastWordIndex: word,
      }),
      "voice1",
    );
    expect(projected).toMatchObject({
      docId: DOC_ID,
      voiceKey: "voice1",
      speed: 1.25,
      segmentIndex: 1,
    });
    expect(projected.segments[0]).toEqual({
      index: 0,
      text: doc.segments[0].text,
      key: doc.segments[0].key,
      ready: true,
    });
    expect(projected.segments.slice(1).every((s) => !s.ready)).toBe(true);
    expect(projected.marks).toEqual([{ segmentIndex: 1, label: "Here" }]);
  });

  it("reports nothing ready for another voice's cache", () => {
    const projected = projectDocument(view(), "voice2");
    expect(projected.segments.some((s) => s.ready)).toBe(false);
  });

  it("leaves silent segments out of the prepared range", () => {
    expect(audibleRange(doc, 0, 2)).toEqual([0, 1]);
    expect(audibleRange(doc, doc.segments.length, 3)).toEqual([]);
  });
});

describe("payloads", () => {
  it("validates ids, ranges and marks", () => {
    expect(parsePreparePayload({ docId: DOC_ID, from: 2, count: 3 })).toEqual({
      docId: DOC_ID,
      from: 2,
      count: 3,
    });
    for (const bad of [
      { docId: "../etc", from: 0, count: 1 },
      { docId: DOC_ID, from: -1, count: 1 },
      { docId: DOC_ID, from: 0, count: 0 },
      { docId: DOC_ID, from: 0, count: READER_PREPARE_MAX + 1 },
      { docId: DOC_ID, from: 0.5, count: 1 },
    ])
      expect(refusal(() => parsePreparePayload(bad))).toBe("invalid_payload");
    expect(parseProgressPayload({ docId: DOC_ID, segmentIndex: 1 })).toEqual({
      docId: DOC_ID,
      segmentIndex: 1,
      mark: null,
    });
    expect(
      parseProgressPayload({
        docId: DOC_ID,
        segmentIndex: 1,
        mark: { label: " Hi " },
      }).mark,
    ).toEqual({
      label: "Hi",
    });
    expect(
      parseProgressPayload({ docId: DOC_ID, segmentIndex: 1, mark: {} }).mark,
    ).toEqual({});
  });

  it("bounds the text a phone opens", () => {
    expect(parseOpenPayload({ text: "Read me", title: " T " })).toEqual({
      text: "Read me",
      title: "T",
    });
    expect(parseOpenPayload({ text: "Read me" })).toEqual({ text: "Read me" });
    expect(refusal(() => parseOpenPayload({ text: " " }))).toBe(
      "invalid_payload",
    );
    expect(
      refusal(() =>
        parseOpenPayload({ text: "x".repeat(READER_OPEN_MAX_CHARS + 1) }),
      ),
    ).toBe("invalid_payload");
  });
});

function deps(overrides: Partial<ReaderDeps> = {}): ReaderDeps {
  return {
    list: vi.fn(async () => []),
    open: vi.fn(async () => DOC_ID),
    load: vi.fn(async () => view()),
    voiceKey: vi.fn(async () => "voice1"),
    prepare: vi.fn(async (_id: string, indexes: number[]) => indexes),
    moveCursor: vi.fn(async () => {}),
    addBookmark: vi.fn(async () => {}),
    save: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    ...overrides,
  };
}

describe("createReaderCommands", () => {
  it("prepares only the audible segments asked for", async () => {
    const d = deps();
    const result = await runRemoteHandler(
      createReaderCommands(d),
      "remote.reader.prepare",
      {
        docId: DOC_ID,
        from: 1,
        count: 2,
      },
    );
    expect(result).toEqual({ ok: true, value: { ready: [1, 2] } });
  });

  it("moves to the segment's first word and adds a bookmark once", async () => {
    const word = doc.segments[2].wordStart;
    const d = deps();
    await runRemoteHandler(createReaderCommands(d), "remote.reader.progress", {
      docId: DOC_ID,
      segmentIndex: 2,
      mark: { label: "Later" },
    });
    expect(d.moveCursor).toHaveBeenCalledWith(DOC_ID, word);
    expect(d.addBookmark).toHaveBeenCalledWith(DOC_ID, word, "Later");
    expect(d.save).toHaveBeenCalledWith(DOC_ID);

    const marked = deps({
      load: async () => view({ cutPoints: [bookmark(word)] }),
    });
    await runRemoteHandler(
      createReaderCommands(marked),
      "remote.reader.progress",
      {
        docId: DOC_ID,
        segmentIndex: 2,
        mark: {},
      },
    );
    expect(marked.addBookmark).not.toHaveBeenCalled();
  });

  it("refuses a segment outside the document", async () => {
    const result = await runRemoteHandler(
      createReaderCommands(deps()),
      "remote.reader.progress",
      {
        docId: DOC_ID,
        segmentIndex: 999,
      },
    );
    expect(result).toMatchObject({
      ok: false,
      error: { code: "command_failed" },
    });
  });

  it("opens, lists and describes documents", async () => {
    const handlers = createReaderCommands(deps());
    expect(
      await runRemoteHandler(handlers, "remote.reader.open", {
        text: "Hi there",
      }),
    ).toEqual({
      ok: true,
      value: { docId: DOC_ID },
    });
    expect(
      await runRemoteHandler(handlers, "remote.reader.list", undefined),
    ).toEqual({
      ok: true,
      value: { documents: [] },
    });
    expect(
      await runRemoteHandler(handlers, "remote.reader.document", {
        docId: DOC_ID,
      }),
    ).toMatchObject({
      ok: true,
      value: { docId: DOC_ID, voiceKey: "voice1" },
    });
  });

  it("deletes a reading by a valid id only", async () => {
    const d = deps();
    const handlers = createReaderCommands(d);
    expect(
      await runRemoteHandler(handlers, "remote.reader.delete", {
        docId: DOC_ID,
      }),
    ).toEqual({ ok: true, value: {} });
    expect(d.remove).toHaveBeenCalledWith(DOC_ID);
    expect(
      await runRemoteHandler(handlers, "remote.reader.delete", {
        docId: "../etc",
      }),
    ).toMatchObject({ ok: false, error: { code: "invalid_payload" } });
    expect(d.remove).toHaveBeenCalledTimes(1);
  });
});
