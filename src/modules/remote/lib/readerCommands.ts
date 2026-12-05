import {
  isSilentSegment,
  type ReaderDocument as ParsedDocument,
} from "@/modules/reader/lib/document";
import type { CutPoint } from "@/modules/reader/lib/manifest";
import {
  clip,
  fail,
  invalid,
  optionalString,
  payloadObject,
  type RemoteHandlers,
} from "./commandKit";
import type {
  RemoteReaderDocument,
  RemoteReaderListResult,
  RemoteReaderOpenResult,
  RemoteReaderPrepareResult,
  RemoteReaderSummary,
} from "./protocol";

/** Rendering one segment takes seconds; this keeps a call inside the bridge's wait. */
export const READER_PREPARE_MAX = 6;
export const READER_LIST_MAX = 30;
/** The JSON route caps a request at 64 KiB, so this is the practical bound. */
export const READER_OPEN_MAX_CHARS = 60_000;
const TITLE_MAX_CHARS = 120;
const LABEL_MAX_CHARS = 80;
const DOC_ID = /^[0-9a-f]{12}$/;

/** What the remote handlers need of an open document. */
export type ReaderView = {
  id: string;
  doc: ParsedDocument;
  title: string;
  speed: number;
  lastWordIndex: number;
  cutPoints: readonly CutPoint[];
  /** Segment keys with audio on disk for `voiceKey`. */
  cached: ReadonlySet<string>;
  voiceKey: string | null;
};

function docIdOf(value: unknown): string {
  if (typeof value !== "string" || !DOC_ID.test(value))
    invalid("docId must be a Reader document id");
  return value;
}

function indexOf(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0)
    invalid(`${name} must be a non-negative integer`);
  return value;
}

export function parseOpenPayload(payload: unknown): {
  text: string;
  title?: string;
} {
  const body = payloadObject(payload);
  if (typeof body.text !== "string" || !body.text.trim())
    invalid("text must be the text to read");
  if (body.text.length > READER_OPEN_MAX_CHARS)
    invalid(`text is limited to ${READER_OPEN_MAX_CHARS} characters`);
  const title = optionalString(body.title, "title", TITLE_MAX_CHARS)?.trim();
  return { text: body.text, ...(title ? { title } : {}) };
}

export function parseDocPayload(payload: unknown): { docId: string } {
  return { docId: docIdOf(payloadObject(payload).docId) };
}

export function parsePreparePayload(payload: unknown): {
  docId: string;
  from: number;
  count: number;
} {
  const body = payloadObject(payload);
  const docId = docIdOf(body.docId);
  const from = indexOf(body.from, "from");
  const count = indexOf(body.count, "count");
  if (count < 1 || count > READER_PREPARE_MAX)
    invalid(`count must be between 1 and ${READER_PREPARE_MAX}`);
  return { docId, from, count };
}

export function parseProgressPayload(payload: unknown): {
  docId: string;
  segmentIndex: number;
  mark: { label?: string } | null;
} {
  const body = payloadObject(payload);
  const docId = docIdOf(body.docId);
  const segmentIndex = indexOf(body.segmentIndex, "segmentIndex");
  if (body.mark === undefined || body.mark === null)
    return { docId, segmentIndex, mark: null };
  const mark = payloadObject(body.mark);
  const label = optionalString(
    mark.label,
    "mark.label",
    LABEL_MAX_CHARS,
  )?.trim();
  return { docId, segmentIndex, mark: label ? { label } : {} };
}

/** The segment holding a word, clamped to the document. */
export function segmentOfWord(doc: ParsedDocument, wordIndex: number): number {
  if (doc.words.length === 0) return 0;
  const word =
    doc.words[Math.max(0, Math.min(wordIndex, doc.words.length - 1))];
  return word?.segment ?? 0;
}

export function summaryOf(
  id: string,
  title: string,
  updatedAt: number,
  doc: ParsedDocument,
  lastWordIndex: number,
): RemoteReaderSummary {
  return {
    docId: id,
    title: clip(title, TITLE_MAX_CHARS),
    updatedAt,
    segmentIndex: segmentOfWord(doc, lastWordIndex),
    segments: doc.segments.length,
  };
}

/**
 * A document as the phone's player needs it. Silent segments (nothing to
 * say) are left out: their index is skipped and no audio exists for them.
 */
export function projectDocument(
  view: ReaderView,
  voiceKey: string,
): RemoteReaderDocument {
  const cached = view.voiceKey === voiceKey ? view.cached : new Set<string>();
  return {
    docId: view.id,
    title: clip(view.title, TITLE_MAX_CHARS),
    voiceKey,
    speed: view.speed,
    segmentIndex: segmentOfWord(view.doc, view.lastWordIndex),
    segments: view.doc.segments
      .filter((segment) => !isSilentSegment(segment))
      .map((segment) => ({
        index: segment.index,
        text: segment.text,
        key: segment.key,
        ready: cached.has(segment.key),
      })),
    marks: view.cutPoints
      .filter((cut) => cut.kind === "bookmark")
      .map((cut) => ({
        segmentIndex: segmentOfWord(view.doc, cut.wordIndex),
        label: cut.label.trim() || null,
      })),
  };
}

/** Indexes of `[from, from + count)` that exist and have something to say. */
export function audibleRange(
  doc: ParsedDocument,
  from: number,
  count: number,
): number[] {
  const out: number[] = [];
  for (let i = from; i < Math.min(doc.segments.length, from + count); i++)
    if (!isSilentSegment(doc.segments[i])) out.push(i);
  return out;
}

export type ReaderDeps = {
  /** The library's newest documents, summarized. */
  list: (limit: number) => Promise<RemoteReaderSummary[]>;
  open: (text: string, title?: string) => Promise<string>;
  load: (docId: string) => Promise<ReaderView>;
  /** Binds the document's voice and answers its cache key. */
  voiceKey: (docId: string) => Promise<string>;
  prepare: (docId: string, indexes: number[]) => Promise<number[]>;
  moveCursor: (docId: string, wordIndex: number) => Promise<void>;
  addBookmark: (
    docId: string,
    wordIndex: number,
    label?: string,
  ) => Promise<void>;
  save: (docId: string) => Promise<void>;
  /** Deletes the document and its audio; stops it first if it plays. */
  remove: (docId: string) => Promise<void>;
};

export function createReaderCommands(deps: ReaderDeps): RemoteHandlers {
  async function document(payload: unknown): Promise<RemoteReaderDocument> {
    const { docId } = parseDocPayload(payload);
    await deps.load(docId);
    const voiceKey = await deps.voiceKey(docId);
    return projectDocument(await deps.load(docId), voiceKey);
  }

  async function prepare(payload: unknown): Promise<RemoteReaderPrepareResult> {
    const { docId, from, count } = parsePreparePayload(payload);
    const view = await deps.load(docId);
    const indexes = audibleRange(view.doc, from, count);
    if (indexes.length === 0) return { ready: [] };
    return { ready: await deps.prepare(docId, indexes) };
  }

  async function progress(payload: unknown) {
    const { docId, segmentIndex, mark } = parseProgressPayload(payload);
    const view = await deps.load(docId);
    const segment = view.doc.segments[segmentIndex];
    if (!segment) fail("command_failed", "That segment is not in the document");
    await deps.moveCursor(docId, segment.wordStart);
    if (mark) {
      const exists = view.cutPoints.some(
        (cut) => cut.kind === "bookmark" && cut.wordIndex === segment.wordStart,
      );
      if (!exists) await deps.addBookmark(docId, segment.wordStart, mark.label);
    }
    await deps.save(docId);
    return {};
  }

  return {
    "remote.reader.list": async (): Promise<RemoteReaderListResult> => ({
      documents: await deps.list(READER_LIST_MAX),
    }),
    "remote.reader.open": async (payload): Promise<RemoteReaderOpenResult> => {
      const { text, title } = parseOpenPayload(payload);
      return { docId: await deps.open(text, title) };
    },
    "remote.reader.document": document,
    "remote.reader.prepare": prepare,
    "remote.reader.progress": progress,
    "remote.reader.delete": async (payload) => {
      const { docId } = parseDocPayload(payload);
      await deps.remove(docId);
      return {};
    },
  };
}
