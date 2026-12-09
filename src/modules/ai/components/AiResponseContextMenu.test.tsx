import type {
  DocEntry,
  ReaderPlayback,
} from "@/modules/reader/store/readerStore";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// A server render reads a zustand store's initial state, so the component
// reads this state through the store's selector API instead.
const reader = vi.hoisted(() => ({
  state: {
    docs: {} as Record<string, DocEntry>,
    playback: null as ReaderPlayback | null,
  },
}));
vi.mock("@/modules/reader/store/readerStore", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/modules/reader/store/readerStore")>();
  const read = () => ({
    ...reader.state,
    playback: reader.state.playback ?? actual.IDLE_PLAYBACK,
  });
  const useReaderStore = Object.assign(
    (selector: (state: ReturnType<typeof read>) => unknown) => selector(read()),
    { getState: read },
  );
  return { ...actual, useReaderStore };
});

vi.mock("@/modules/reader/components/ReaderTransport", () => ({
  ReaderTransport: ({
    docId,
    targetWord,
  }: {
    docId: string;
    targetWord: number;
  }) => <div data-test="transport" data-doc={docId} data-word={targetWord} />,
}));

import { AiResponseContextMenu } from "@/modules/ai/components/AiResponseContextMenu";
import { parseDocument } from "@/modules/reader/lib/document";
import { parseManifest } from "@/modules/reader/lib/manifest";
import { buildTimeline } from "@/modules/reader/lib/timing";
import { IDLE_PLAYBACK } from "@/modules/reader/store/readerStore";

const REPLY = "Here is the **answer**.\n\nIt has two paragraphs.";

const actions = {
  selectionActions: {} as never,
  onReadAloud: () => {},
  onStopReading: () => {},
};

function putReading(source: string, phase: "playing" | "paused" | "idle") {
  const doc = parseDocument(source);
  reader.state.docs["doc-1"] = {
    id: "doc-1",
    source,
    doc,
    state: parseManifest(null, doc.words.length, "Reply", null),
    language: null,
    voiceKey: null,
    durations: new Map(),
    cached: new Set(),
    timeline: buildTimeline(doc, new Map()),
  };
  reader.state.playback =
    phase === "idle"
      ? IDLE_PLAYBACK
      : { ...IDLE_PLAYBACK, docId: "doc-1", phase, segment: 0, wordIndex: 2 };
}

function render(text = REPLY, streaming = false) {
  return renderToStaticMarkup(
    <AiResponseContextMenu
      actions={actions}
      onPaste={async () => {}}
      text={text}
      streaming={streaming}
    >
      <div data-response-text="">rendered reply</div>
    </AiResponseContextMenu>,
  );
}

afterEach(() => {
  reader.state = { docs: {}, playback: null };
});

describe("AiResponseContextMenu", () => {
  it("offers Read here on a finished reply that is not being read", () => {
    const html = render();
    expect(html).toContain("Read here");
    expect(html).not.toContain('data-test="transport"');
    expect(html).not.toContain("data-reading");
  });

  it("offers nothing while the reply streams", () => {
    expect(render(REPLY, true)).not.toContain("Read here");
  });

  it("shows the Reader's controls in place while the reply is read", () => {
    putReading(REPLY, "playing");
    const html = render();
    expect(html).toContain('data-test="transport"');
    expect(html).toContain('data-doc="doc-1"');
    expect(html).toContain('data-word="2"');
    expect(html).toContain("data-reading");
    expect(html).toContain("rendered reply");
    expect(html).not.toContain("Read here");
  });

  it("keeps the controls while the reading is paused, as the Reader does", () => {
    putReading(REPLY, "paused");
    expect(render()).toContain('data-test="transport"');
  });

  it("matches the reading by its stored text, line endings and trailing space aside", () => {
    putReading(REPLY, "playing");
    expect(render(`${REPLY.replace(/\n/g, "\r\n")}\n\n`)).toContain(
      'data-test="transport"',
    );
  });

  it("goes back to normal when the reading stops or another text is read", () => {
    putReading(REPLY, "idle");
    expect(render()).toContain("Read here");
    putReading("Some other reply entirely.", "playing");
    const html = render();
    expect(html).toContain("Read here");
    expect(html).not.toContain('data-test="transport"');
  });
});
