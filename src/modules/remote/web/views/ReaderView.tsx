import type {
  RemoteReaderDeletePayload,
  RemoteReaderDocument,
  RemoteReaderListResult,
  RemoteReaderPreparePayload,
  RemoteReaderPrepareResult,
  RemoteReaderProgressPayload,
} from "@/modules/remote/lib/protocol";
import { type RemoteApi, RemoteApiError } from "@/modules/remote/web/api";
import { BubbleMenu } from "@/modules/remote/web/components/ChatMenus";
import { IconButton, ViewHeader } from "@/modules/remote/web/components/Header";
import { Icon } from "@/modules/remote/web/components/Icon";
import {
  companion,
  type ReaderEvent,
} from "@/modules/remote/web/lib/companion";
import { useBack } from "@/modules/remote/web/lib/hooks";
import {
  documentProgress,
  nextSpeed,
  prepareWindow,
  READ_AHEAD,
  segmentPath,
  speedLabel,
  speedMultiplier,
  wordAt,
} from "@/modules/remote/web/lib/reader";
import { planSpeech } from "@/modules/remote/web/lib/speech";
import { clock, useAudio } from "@/modules/remote/web/lib/useAudio";
import { relativeAge } from "@/modules/remote/web/lib/view";
import { useShell } from "@/modules/remote/web/shell";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const SEGMENT_RETRY_MS = 1200;
const SEGMENT_RETRIES = 25;
/** Speech rate used to guess where the voice is within a segment. */
const CHARS_PER_SECOND = 15;

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Settings chose the phone's own voice for listening and it is installed. */
const readsOnPhone = () =>
  planSpeech(companion.speech().listening).first === "edge";

type Props = { docId: string | null; onClose: () => void };

/** The Reader: the library, or one document read aloud segment by segment. */
export default function ReaderView({ docId: initial, onClose }: Props) {
  const [docId, setDocId] = useState<string | null>(initial);
  useEffect(() => setDocId(initial), [initial]);
  useBack(() => {
    if (docId && initial === null) {
      setDocId(null);
      return true;
    }
    onClose();
    return true;
  });
  return docId ? (
    <ReaderDocument
      key={docId}
      docId={docId}
      onLibrary={() => setDocId(null)}
      onDeleted={() => {
        if (initial === null) setDocId(null);
        else onClose();
      }}
      onClose={onClose}
    />
  ) : (
    <ReaderLibrary onOpen={setDocId} onClose={onClose} />
  );
}

/**
 * Deletes a reading on the desktop. The phone's own player lets go of it
 * first, so nothing keeps fetching audio that is about to disappear.
 */
async function deleteReading(api: RemoteApi, docId: string): Promise<void> {
  if (companion.hasNativeReader()) companion.readerControl(`forget:${docId}`);
  const payload: RemoteReaderDeletePayload = { docId };
  await api.call("remote.reader.delete", payload);
}

function ReaderLibrary({
  onOpen,
  onClose,
}: {
  onOpen: (docId: string) => void;
  onClose: () => void;
}) {
  const { api, canWrite } = useShell();
  const [docs, setDocs] = useState<RemoteReaderListResult["documents"] | null>(
    null,
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  useEffect(() => {
    let stale = false;
    api
      .call<RemoteReaderListResult>("remote.reader.list", {})
      .then((result) => {
        if (!stale) setDocs(result.documents);
      })
      .catch((error) => {
        if (!stale) setProblem(messageOf(error, "The Reader is not reachable"));
      });
    return () => {
      stale = true;
    };
  }, [api]);
  const remove = async (docId: string) => {
    setDeleting(true);
    try {
      await deleteReading(api, docId);
      setDocs((current) => current?.filter((d) => d.docId !== docId) ?? null);
      setConfirming(null);
      setProblem(null);
    } catch (error) {
      setProblem(messageOf(error, "The reading was not deleted"));
    } finally {
      setDeleting(false);
    }
  };
  const now = Date.now();
  return (
    <div className="r-view r-reader">
      <ViewHeader
        title="Reader"
        subtitle="Readings kept on the desktop"
        tile={
          <span className="r-tile r-tile-pi" aria-hidden="true">
            <Icon name="book" size={18} />
          </span>
        }
        back={{ label: "Back to Pi-Terax", run: onClose }}
      />
      <div className="r-scroll">
        {problem ? <p className="r-problem">{problem}</p> : null}
        {docs === null && !problem ? <p className="r-hint">Loading…</p> : null}
        {docs?.length === 0 ? (
          <p className="r-hint">
            Nothing to read yet. Hold a Pi-Terax reply and choose Open in the
            Reader.
          </p>
        ) : null}
        {docs?.map((doc) =>
          confirming === doc.docId ? (
            <div key={doc.docId} className="r-doc-item">
              <div className="r-doc-confirm">
                <span className="r-menu-text">
                  <strong>Delete “{doc.title}”?</strong>
                  <span>The reading and its audio leave the desktop.</span>
                </span>
                <button
                  type="button"
                  className="r-pill"
                  onClick={() => setConfirming(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="r-pill r-pill-danger"
                  disabled={deleting}
                  onClick={() => void remove(doc.docId)}
                >
                  Delete
                </button>
              </div>
            </div>
          ) : (
            <div key={doc.docId} className="r-doc-item">
              <button
                type="button"
                className="r-doc-row"
                onClick={() => onOpen(doc.docId)}
              >
                <span className="r-menu-icon">
                  <Icon name="book" size={18} />
                </span>
                <span className="r-menu-text">
                  <strong>{doc.title}</strong>
                  <span>
                    {relativeAge(doc.updatedAt, now)} ·{" "}
                    {Math.round(
                      documentProgress(doc.segmentIndex, doc.segments) * 100,
                    )}
                    % read
                  </span>
                </span>
                <span
                  className="r-progress r-progress-small"
                  aria-hidden="true"
                >
                  <span
                    style={{
                      width: `${documentProgress(doc.segmentIndex, doc.segments) * 100}%`,
                    }}
                  />
                </span>
              </button>
              {canWrite ? (
                <button
                  type="button"
                  className="r-icon-btn r-plain"
                  aria-label={`Delete “${doc.title}”`}
                  onClick={() => setConfirming(doc.docId)}
                >
                  <Icon name="trash" size={17} />
                </button>
              ) : null}
            </div>
          ),
        )}
      </div>
    </div>
  );
}

function ReaderDocument({
  docId,
  onLibrary,
  onDeleted,
  onClose,
}: {
  docId: string;
  onLibrary: () => void;
  onDeleted: () => void;
  onClose: () => void;
}) {
  const { api, desktop, canWrite } = useShell();
  const [doc, setDoc] = useState<RemoteReaderDocument | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [current, setCurrent] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [native, setNative] = useState<{
    playing: boolean;
    positionMs: number;
  }>({ playing: false, positionMs: 0 });
  const useNative = companion.hasNativeReader();
  const audio = useAudio(speed);
  const ready = useRef(new Set<number>());
  const preparing = useRef(false);
  const playToken = useRef(0);
  const started = useRef(false);
  const article = useRef<HTMLElement>(null);

  const load = useCallback(async () => {
    try {
      const next = await api.call<RemoteReaderDocument>(
        "remote.reader.document",
        { docId },
      );
      setDoc(next);
      for (const s of next.segments) if (s.ready) ready.current.add(s.index);
      return next;
    } catch (error) {
      setProblem(messageOf(error, "The reading could not be opened"));
      return null;
    }
  }, [api, docId]);

  useEffect(() => {
    void load().then((next) => {
      if (!next) return;
      setCurrent(
        Math.min(next.segmentIndex, Math.max(0, next.segments.length - 1)),
      );
      setSpeed(speedMultiplier(next.speed));
    });
  }, [load]);

  const prepare = useCallback(
    async (from: number) => {
      if (!doc || preparing.current || !canWrite) return;
      // The phone's own voice reads it: the desktop has nothing to render.
      if (useNative && readsOnPhone()) return;
      const range = prepareWindow(
        doc.segments,
        from,
        ready.current,
        READ_AHEAD,
      );
      if (!range) return;
      preparing.current = true;
      try {
        const payload: RemoteReaderPreparePayload = { docId, ...range };
        const result = await api.call<RemoteReaderPrepareResult>(
          "remote.reader.prepare",
          payload,
        );
        for (const index of result.ready) ready.current.add(index);
      } catch {
        // Playback retries the segment; the next prepare tries again.
      } finally {
        preparing.current = false;
      }
    },
    [api, doc, docId, canWrite, useNative],
  );

  const remember = useCallback(
    (segmentIndex: number, mark?: { label?: string }) => {
      if (!canWrite) return Promise.resolve();
      const payload: RemoteReaderProgressPayload = {
        docId,
        segmentIndex,
        mark,
      };
      return api.call("remote.reader.progress", payload).catch(() => {});
    },
    [api, docId, canWrite],
  );

  // Page playback: fetch each segment's WAV, waiting while it renders.
  const playInPage = useCallback(
    async (index: number) => {
      if (!doc) return;
      const segment = doc.segments[index];
      if (!segment) {
        audio.stop();
        return;
      }
      const token = ++playToken.current;
      setCurrent(index);
      void remember(index);
      void prepare(index);
      await audio.play(
        `seg:${index}`,
        async () => {
          for (let attempt = 0; ; attempt++) {
            try {
              return await api.blob(
                segmentPath(docId, doc.voiceKey, segment.key),
              );
            } catch (error) {
              const notYet =
                error instanceof RemoteApiError && error.status === 404;
              if (
                !notYet ||
                attempt >= SEGMENT_RETRIES ||
                token !== playToken.current
              )
                throw error;
              await prepare(index);
              await wait(SEGMENT_RETRY_MS);
            }
          }
        },
        () => {
          if (token === playToken.current) void playInPage(index + 1);
        },
      );
    },
    [api, audio, doc, docId, prepare, remember],
  );

  // Native playback: the shell plays and reports back.
  useEffect(() => {
    if (!useNative) return;
    return companion.onReaderEvent((event: ReaderEvent) => {
      if (event.docId && event.docId !== docId) return;
      setCurrent(event.segmentIndex);
      setNative({ playing: event.playing, positionMs: event.positionMs });
      if (event.stopped) started.current = false;
      if (typeof event.speed === "number" && event.speed > 0)
        setSpeed(speedMultiplier(event.speed));
      if (event.mark) {
        const label =
          typeof event.mark === "object" ? event.mark.label : undefined;
        void remember(event.segmentIndex, { label }).then(() => load());
      }
    });
  }, [useNative, remember, load, docId]);

  // Keep the window ahead rendered and the position remembered as it moves.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs per segment.
  useEffect(() => {
    if (!doc) return;
    void prepare(current);
    if (useNative) void remember(current);
    article.current
      ?.querySelector('[data-current="true"]')
      ?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [current, doc?.docId]);

  useEffect(
    () => () => {
      if (useNative) companion.readerControl("stop");
    },
    [useNative],
  );

  const playing = useNative
    ? native.playing
    : audio.state.playing || audio.state.loading;
  const playPause = () => {
    if (!doc) return;
    if (useNative) {
      if (!started.current) {
        started.current = true;
        companion.readerPlay({
          docId,
          title: doc.title,
          voiceKey: doc.voiceKey,
          speed,
          start: current,
          segments: doc.segments.map(({ index, key, text }) => ({
            index,
            key,
            text,
          })),
          engine: readsOnPhone() ? "edge" : "remote",
        });
        setNative((n) => ({ ...n, playing: true }));
        return;
      }
      companion.readerControl(native.playing ? "pause" : "resume");
      return;
    }
    if (audio.state.key === `seg:${current}` && !audio.state.error)
      audio.toggle();
    else void playInPage(current);
  };

  const step = (delta: -1 | 1) => {
    if (!doc) return;
    const target = Math.min(
      doc.segments.length - 1,
      Math.max(0, current + delta),
    );
    if (useNative) {
      if (started.current)
        companion.readerControl(delta > 0 ? "next" : "previous");
      else setCurrent(target);
      return;
    }
    if (playing) void playInPage(target);
    else setCurrent(target);
  };

  const changeSpeed = () => {
    const next = nextSpeed(speed);
    setSpeed(next);
    if (useNative) companion.readerControl(`speed:${Math.round(next * 100)}`);
  };

  const mark = async () => {
    await remember(current, {});
    await load();
  };

  const segment = doc?.segments[current] ?? null;
  const positionMs = useNative ? native.positionMs : audio.state.positionMs;
  const durationMs = useNative
    ? ((segment?.text.length ?? 0) / CHARS_PER_SECOND / speed) * 1000
    : audio.state.durationMs;
  const within = durationMs > 0 ? positionMs / durationMs : 0;
  const word = segment && playing ? wordAt(segment.text, within) : null;
  const progress = doc
    ? documentProgress(current, doc.segments.length, within)
    : 0;
  const marks = useMemo(() => doc?.marks ?? [], [doc]);

  return (
    <div className="r-view r-reader">
      <ViewHeader
        title={doc?.title ?? "Reader"}
        subtitle={`From ${desktop.name}${doc ? ` · ${doc.segments.length} sentences` : ""}`}
        tile={
          <IconButton icon="book" label="Reader library" onClick={onLibrary} />
        }
        back={{ label: "Back to Pi-Terax", run: onClose }}
        actions={
          canWrite ? (
            <IconButton
              icon="trash"
              label="Delete this reading"
              disabled={!doc}
              onClick={() => setConfirmDelete(true)}
            />
          ) : null
        }
      />
      {confirmDelete && doc ? (
        <BubbleMenu
          author="Delete this reading?"
          excerpt={doc.title}
          onClose={() => setConfirmDelete(false)}
          actions={[
            {
              icon: "trash",
              label: "Delete",
              detail: `Removes it and its audio from ${desktop.name}`,
              run: () => {
                audio.stop();
                started.current = false;
                void deleteReading(api, docId)
                  .then(onDeleted)
                  .catch((error) =>
                    setProblem(messageOf(error, "The reading was not deleted")),
                  );
              },
            },
          ]}
        />
      ) : null}
      <div className="r-progress r-progress-top" aria-hidden="true">
        <span style={{ width: `${progress * 100}%` }} />
      </div>
      <article className="r-scroll r-reader-text" ref={article}>
        {problem ? <p className="r-problem">{problem}</p> : null}
        {doc === null && !problem ? <p className="r-hint">Loading…</p> : null}
        {doc?.segments.map((s) => {
          const isCurrent = s.index === current;
          const marked = marks.some((m) => m.segmentIndex === s.index);
          return (
            // biome-ignore lint/a11y/useKeyWithClickEvents: sentences are also reachable with previous and next.
            // biome-ignore lint/a11y/noStaticElementInteractions: a tap on a sentence is a shortcut, not the only way there.
            <span
              key={s.index}
              className="r-seg"
              data-current={isCurrent ? "true" : undefined}
              data-marked={marked ? "true" : undefined}
              onClick={() => {
                if (useNative) setCurrent(s.index);
                else if (playing) void playInPage(s.index);
                else setCurrent(s.index);
              }}
            >
              {isCurrent && word ? (
                <>
                  {s.text.slice(0, word.start)}
                  <mark>{s.text.slice(word.start, word.end)}</mark>
                  {s.text.slice(word.end)}
                </>
              ) : (
                s.text
              )}{" "}
            </span>
          );
        })}
      </article>
      <div className="r-marks" data-noswipe>
        {marks.slice(-3).map((m) => (
          <button
            key={`${m.segmentIndex}:${m.label ?? ""}`}
            type="button"
            className="r-pill r-mark"
            onClick={() => setCurrent(m.segmentIndex)}
          >
            <span className="r-dot r-violet" aria-hidden="true" />
            {m.label ? `Mark: ${m.label}` : `Mark at ${m.segmentIndex + 1}`}
          </button>
        ))}
        <button
          type="button"
          className="r-pill"
          disabled={!doc || !canWrite}
          onClick={() => void mark()}
        >
          + Mark here
        </button>
      </div>
      <section className="r-player-panel" aria-label="Playback">
        <div className="r-player-times r-mono">
          <span>{clock(positionMs)}</span>
          <span className="r-progress">
            <span style={{ width: `${Math.min(1, within) * 100}%` }} />
          </span>
          <span>
            {current + 1} / {doc?.segments.length ?? 0}
          </span>
        </div>
        <div className="r-player-controls">
          <button
            type="button"
            className="r-pill r-mono"
            aria-label={`Speed ${speedLabel(speed)}`}
            onClick={changeSpeed}
          >
            {speedLabel(speed)}
          </button>
          <button
            type="button"
            className="r-round"
            aria-label="Previous sentence"
            disabled={!doc}
            onClick={() => step(-1)}
          >
            <Icon name="prev" size={22} />
          </button>
          <button
            type="button"
            className="r-round r-big r-primary"
            aria-label={playing ? "Pause" : "Play"}
            disabled={!doc}
            onClick={playPause}
          >
            <Icon name={playing ? "pause" : "play"} size={22} />
          </button>
          <button
            type="button"
            className="r-round"
            aria-label="Next sentence"
            disabled={!doc}
            onClick={() => step(1)}
          >
            <Icon name="next" size={22} />
          </button>
          <fieldset
            className="r-segmented r-output"
            aria-label="Where it plays"
          >
            <button type="button" aria-pressed="true">
              <Icon name="phone" size={14} />
              Phone
            </button>
            <button
              type="button"
              aria-pressed="false"
              disabled
              title="Playing on the desktop is not available from the phone yet"
            >
              <Icon name="monitor" size={14} />
              Desktop
            </button>
          </fieldset>
        </div>
        <div className="r-meta r-center">
          {audio.state.error && !useNative
            ? audio.state.error
            : useNative
              ? "Desktop voice · keeps playing with the screen locked"
              : "Desktop voice · played by this page"}
        </div>
      </section>
    </div>
  );
}
