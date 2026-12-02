import type {
  RemoteInputPayload,
  RemoteInputResult,
  RemoteKey,
  RemoteTerminalScreen,
} from "@/modules/remote/lib/protocol";
import { AskSheet } from "@/modules/remote/web/components/AskSheet";
import { IconButton, ViewHeader } from "@/modules/remote/web/components/Header";
import { KeyBar } from "@/modules/remote/web/components/KeyBar";
import {
  RecorderControls,
  RecordingStrip,
} from "@/modules/remote/web/components/RecorderBar";
import { SendButton } from "@/modules/remote/web/components/SendButton";
import {
  type AskOption,
  parsePicker,
} from "@/modules/remote/web/lib/askOptions";
import { ctrlKeyFor, typedChar } from "@/modules/remote/web/lib/keys";
import { findPane, paneLabel } from "@/modules/remote/web/lib/tabs";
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
  const scroller = useRef<HTMLDivElement>(null);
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
      if (message.includes("has not started")) setStarted(false);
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

  const send = async (input: Omit<RemoteInputPayload, "leafId">) => {
    setSending(true);
    try {
      await api.call<RemoteInputResult>("remote.terminal.input", {
        leafId,
        ...input,
      });
      setProblem(null);
      following.current = true;
      setTimeout(refresh, 150);
    } catch (error) {
      setProblem(messageOf(error, "The input was not delivered"));
    } finally {
      setSending(false);
    }
  };

  const sendKey = (key: RemoteKey) => {
    setCtrl(false);
    void send({ key });
  };

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const value = draft;
    setDraft("");
    void send(value ? { text: value, submit: true } : { key: "enter" });
  };

  const onDraft = (next: string) => {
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

  const start = async () => {
    try {
      await api.call("terminal.focus", { leafId });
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
        tile={<span className="r-tab-bar r-tab-bar-tall" aria-hidden="true" />}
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
          {voice.phase === "locked" ? (
            <RecorderControls voice={voice} />
          ) : (
            <form className="r-term-composer" onSubmit={submit}>
              <input
                type="text"
                value={draft}
                onChange={(event) => onDraft(event.target.value)}
                placeholder={
                  ctrl ? "Type a letter for Ctrl" : "Type in the terminal…"
                }
                aria-label="Terminal input"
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
    </div>
  );
}
