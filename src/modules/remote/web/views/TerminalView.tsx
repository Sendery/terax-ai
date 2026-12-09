import {
  isRemoteNotStarted,
  REMOTE_PASTE_MAX_FILES,
  type RemoteInputPayload,
  type RemoteInputResult,
  type RemoteKey,
  type RemoteTerminalScreen,
} from "@/modules/remote/lib/protocol";
import { AskSheet } from "@/modules/remote/web/components/AskSheet";
import { AttachSheet } from "@/modules/remote/web/components/Attachments";
import { IconButton, ViewHeader } from "@/modules/remote/web/components/Header";
import { Icon } from "@/modules/remote/web/components/Icon";
import { KeyBar } from "@/modules/remote/web/components/KeyBar";
import { PaneGlyph } from "@/modules/remote/web/components/PaneGlyph";
import {
  RecorderControls,
  RecordingStrip,
} from "@/modules/remote/web/components/RecorderBar";
import { SendButton } from "@/modules/remote/web/components/SendButton";
import { TabSheet } from "@/modules/remote/web/components/TabSheet";
import {
  type AskOption,
  parsePicker,
} from "@/modules/remote/web/lib/askOptions";
import {
  ctrlKeyFor,
  draftInput,
  draftLines,
  insertsLineBreak,
  submitsField,
  typedChar,
} from "@/modules/remote/web/lib/keys";
import { findPane, paneLabel } from "@/modules/remote/web/lib/tabs";
import { uploadForTerminal } from "@/modules/remote/web/lib/terminalFiles";
import { usePolling } from "@/modules/remote/web/lib/usePolling";
import { useVoice } from "@/modules/remote/web/lib/useVoice";
import {
  fitFontSize,
  layoutOnGrid,
  shortPath,
} from "@/modules/remote/web/lib/view";
import { useShell } from "@/modules/remote/web/shell";
import {
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

const READ_POLL_MS = 900;
const READ_LINES = 200;
const SCREEN_PADDING_PX = 16;
const UNFIT_FONT_PX = 12;
const FOLLOW_SLACK_PX = 24;
const ASKING = new Set(["permission", "question"]);

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** One desktop pane on the phone: its screen, keys and a field to type. */
export default function TerminalView({ leafId }: { leafId: number }) {
  const shell = useShell();
  const { api, canWrite } = shell;
  const ref = findPane(shell.tabs, leafId);
  const [text, setText] = useState("");
  const [truncated, setTruncated] = useState(false);
  const [grid, setGrid] = useState<{
    cols: number | null;
    rows: number | null;
  }>({ cols: null, rows: null });
  const [problem, setProblem] = useState<string | null>(null);
  const [started, setStarted] = useState(ref?.pane.started ?? true);
  const [draft, setDraft] = useState("");
  const [fit, setFit] = useState(true);
  const [width, setWidth] = useState(0);
  const [sending, setSending] = useState(false);
  const [ctrl, setCtrl] = useState(false);
  const [hiddenAsk, setHiddenAsk] = useState<string | null>(null);
  const [tabSheet, setTabSheet] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [attaching, setAttaching] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const following = useRef(true);

  const voice = useVoice(api, (said) =>
    setDraft((current) => (current ? `${current} ${said}` : said)),
  );

  const read = useCallback(async () => {
    try {
      const result = await api.call<RemoteTerminalScreen>(
        "remote.terminal.read",
        { leafId, lines: READ_LINES },
      );
      setText(result.text);
      setTruncated(result.truncated);
      setGrid((previous) =>
        previous.cols === result.cols && previous.rows === result.rows
          ? previous
          : { cols: result.cols, rows: result.rows },
      );
      setStarted(true);
      setProblem(null);
    } catch (error) {
      const message = messageOf(error, "The terminal could not be read");
      if (isRemoteNotStarted(error)) setStarted(false);
      setProblem(message);
    }
  }, [api, leafId]);
  const refresh = usePolling(read, READ_POLL_MS, true);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const fontSize = fit
    ? fitFontSize(text, width - SCREEN_PADDING_PX, undefined, grid.cols)
    : UNFIT_FONT_PX;

  // biome-ignore lint/correctness/useExhaustiveDependencies: new text or a new size is what moves the bottom.
  useEffect(() => {
    const element = scroller.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [text, fontSize]);

  const onScroll = () => {
    const element = scroller.current;
    if (!element) return;
    following.current =
      element.scrollHeight - element.scrollTop - element.clientHeight <
      FOLLOW_SLACK_PX;
  };

  const send = async (
    input: Omit<RemoteInputPayload, "leafId">,
  ): Promise<boolean> => {
    setSending(true);
    try {
      await api.call<RemoteInputResult>("remote.terminal.input", {
        leafId,
        ...input,
      });
      setProblem(null);
      following.current = true;
      setTimeout(refresh, 150);
      return true;
    } catch (error) {
      setProblem(messageOf(error, "The input was not delivered"));
      return false;
    } finally {
      setSending(false);
    }
  };

  const sendKey = (key: RemoteKey) => {
    setCtrl(false);
    void send({ key });
  };

  // The Send button, the keyboard's Enter (its action key reads "send") and a
  // hardware Enter all land here: the text, then Enter as its own key on the
  // desktop. Several pasted lines go as one paste.
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (sending) return;
    const value = draft;
    setDraft("");
    void send(draftInput(value)).then((sent) => {
      // A refused text comes back to the field instead of being lost.
      if (!sent && value) setDraft((current) => current || value);
    });
  };

  const onFieldKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!submitsField(event.nativeEvent)) return;
    event.preventDefault();
    submit();
  };

  // Some keyboards send their Enter only as an input of a line break.
  const submitRef = useRef(submit);
  submitRef.current = submit;
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    const onBeforeInput = (event: InputEvent) => {
      if (!insertsLineBreak(event.inputType)) return;
      event.preventDefault();
      submitRef.current();
    };
    element.addEventListener("beforeinput", onBeforeInput);
    return () => element.removeEventListener("beforeinput", onBeforeInput);
  });
  const lines = draftLines(draft);

  const onDraft = (next: string) => {
    // A keyboard that commits its Enter as text: submit what was there.
    if (typedChar(draft, next) === "\n" && next.endsWith("\n")) {
      submit();
      return;
    }
    if (ctrl) {
      setCtrl(false);
      const char = typedChar(draft, next);
      const key = char ? ctrlKeyFor(char) : null;
      if (key) {
        void send({ key });
        return;
      }
    }
    setDraft(next);
  };

  // Like dropping files on the desktop terminal: each one is copied to the
  // desktop and its path is pasted where the cursor is.
  const attach = async (files: FileList | null) => {
    const picked = Array.from(files ?? []);
    if (picked.length === 0) return;
    const list = picked.slice(0, REMOTE_PASTE_MAX_FILES);
    setAttaching(
      list.length === 1
        ? `Sending ${list[0].name || "the file"}…`
        : `Sending ${list.length} files…`,
    );
    try {
      const uploads: string[] = [];
      for (const file of list)
        uploads.push((await uploadForTerminal(api, file)).uploadId);
      await api.call<RemoteInputResult>("remote.terminal.paste", {
        leafId,
        uploads,
      });
      setProblem(
        picked.length > list.length
          ? `Only the first ${REMOTE_PASTE_MAX_FILES} files were sent`
          : null,
      );
      following.current = true;
      setTimeout(refresh, 150);
    } catch (error) {
      setProblem(messageOf(error, "The file was not sent"));
    } finally {
      setAttaching(null);
    }
  };

  const start = async () => {
    try {
      // Starts the shell where the tab sits, without switching the desktop.
      await api.call("remote.terminal.start", { leafId });
      setProblem(null);
      refresh();
    } catch (error) {
      setProblem(messageOf(error, "The terminal could not be started"));
    }
  };

  // An agent waiting on a choice: the question, and the picker on screen.
  const agent = ref?.pane.agent ?? null;
  const asking =
    agent?.status === "waiting" &&
    agent.reason !== null &&
    ASKING.has(agent.reason);
  const picker = useMemo(
    () => (asking ? parsePicker(text) : null),
    [asking, text],
  );
  const question = agent?.pendingQuestion ?? picker?.question ?? null;
  const askKey =
    asking && (picker || question)
      ? `${question ?? ""}|${picker?.options.map((o) => o.label).join("|") ?? ""}`
      : null;
  const showAsk = canWrite && askKey !== null && hiddenAsk !== askKey;

  const pick = (option: AskOption) => {
    // Claude Code and Codex pickers take the digit as a single key.
    void send({ text: String(option.number) });
  };

  const title = ref ? paneLabel(ref) : `Terminal ${leafId}`;
  const sub = [
    agent?.agent ?? (ref ? "shell" : null),
    shortPath(ref?.pane.cwd ?? undefined),
    grid.cols && grid.rows ? `${grid.cols}x${grid.rows}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div
      className="r-view"
      style={
        ref?.tab.color
          ? ({ "--r-tint": ref.tab.color } as CSSProperties)
          : undefined
      }
    >
      <ViewHeader
        title={title}
        subtitle={
          <span className="r-ellipsis">{sub || shell.desktop.name}</span>
        }
        tile={<PaneGlyph agent={agent} color={ref?.tab.color} />}
        onHold={
          ref
            ? {
                label: `${title}. Hold for the tab's settings: name, colour, close`,
                run: () => setTabSheet(true),
              }
            : null
        }
        back={{ label: "Back to Flow", run: () => shell.show("flow") }}
        actions={
          <>
            <button
              type="button"
              className="r-icon-btn r-text-btn"
              aria-pressed={fit}
              aria-label="Fit the terminal to the screen width"
              onClick={() => setFit((value) => !value)}
            >
              {fit ? "Fit" : "1:1"}
            </button>
            <IconButton
              icon="target"
              label="Show in the Flow"
              onClick={() => shell.show("flow")}
            />
            <IconButton
              icon="close"
              label="Close this terminal on the phone"
              onClick={() => shell.closeTerminal(leafId)}
            />
          </>
        }
      />

      <div
        className="r-screen"
        ref={scroller}
        onScroll={onScroll}
        data-noswipe={fit ? undefined : true}
        data-dimmed={showAsk ? "true" : undefined}
      >
        {truncated ? (
          <p className="r-hint">Showing the last {READ_LINES} lines.</p>
        ) : null}
        <pre style={{ fontSize: `${fontSize}px` }}>
          {layoutOnGrid(text, grid.cols, grid.rows)}
        </pre>
      </div>

      {problem ? (
        <p className="r-problem" role="alert">
          {problem}
        </p>
      ) : null}
      {attaching ? (
        <p className="r-hint" role="status">
          {attaching}
        </p>
      ) : null}
      {voice.error ? (
        <p className="r-problem" role="alert">
          {voice.error}
        </p>
      ) : null}

      {!started && canWrite ? (
        <button type="button" className="r-wide" onClick={() => void start()}>
          Start it on the desktop
        </button>
      ) : null}

      {!canWrite ? (
        <p className="r-hint r-center">This device is paired as read-only.</p>
      ) : showAsk ? (
        <AskSheet
          who={agent?.agent ?? title}
          question={question ?? "The agent is waiting for an answer"}
          options={picker?.options ?? []}
          disabled={sending}
          onPick={pick}
          onOther={(answer) => void send({ text: answer, submit: true })}
          onHide={() => setHiddenAsk(askKey)}
        />
      ) : (
        <div className="r-term-bottom">
          {askKey !== null ? (
            <button
              type="button"
              className="r-ask-reopen"
              onClick={() => setHiddenAsk(null)}
            >
              {agent?.agent ?? "The agent"} is waiting: answer
            </button>
          ) : null}
          {voice.recording || voice.phase === "transcribing" ? (
            <RecordingStrip voice={voice} />
          ) : (
            <KeyBar
              disabled={!started}
              ctrl={ctrl}
              onCtrl={setCtrl}
              onKey={sendKey}
            />
          )}
          {lines > 1 && voice.phase !== "locked" ? (
            <p className="r-hint r-paste-note" id={`paste-note-${leafId}`}>
              {lines} lines: sent as one paste, then Enter.
            </p>
          ) : null}
          {voice.phase === "locked" ? (
            <RecorderControls voice={voice} />
          ) : (
            <form className="r-term-composer" onSubmit={submit}>
              <button
                type="button"
                className="r-icon-btn r-term-attach"
                aria-label="Attach files: their paths are pasted in the terminal"
                aria-expanded={attachOpen}
                disabled={!started || attaching !== null}
                onClick={() => setAttachOpen(true)}
              >
                <Icon name="plus" size={20} />
              </button>
              <textarea
                ref={field}
                rows={1}
                value={draft}
                onChange={(event) => onDraft(event.target.value)}
                onKeyDown={onFieldKey}
                placeholder={
                  ctrl ? "Type a letter for Ctrl" : "Type in the terminal…"
                }
                aria-label="Terminal input"
                aria-describedby={lines > 1 ? `paste-note-${leafId}` : undefined}
                autoCapitalize="off"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                enterKeyHint="send"
                disabled={!started}
              />
              <SendButton
                voice={voice}
                disabled={!started || sending}
                onSend={() => submit()}
                label="Send to the terminal. Hold to dictate"
              />
            </form>
          )}
        </div>
      )}

      {attachOpen ? (
        <AttachSheet
          anyFile
          note="Each file is copied to the desktop and its path pasted at the cursor, as when you drop it on the terminal."
          onFiles={(files) => void attach(files)}
          onClose={() => setAttachOpen(false)}
        />
      ) : null}
      {tabSheet && ref ? (
        <TabSheet
          tab={ref.tab}
          pane={ref.pane}
          onClose={() => setTabSheet(false)}
          onClosedTab={() => shell.closeTerminal(leafId)}
        />
      ) : null}
    </div>
  );
}
