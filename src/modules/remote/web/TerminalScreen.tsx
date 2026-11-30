import type {
  RemoteTerminalScreen,
  RemoteInputPayload,
  RemoteInputResult,
  RemoteKey,
} from "@/modules/remote/lib/protocol";
import {
  type FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { RemoteApi } from "./api";
import { usePolling } from "./lib/usePolling";
import {
  fitFontSize,
  layoutOnGrid,
  type RemotePane,
  shortPath,
} from "./lib/view";

const READ_POLL_MS = 900;
const READ_LINES = 200;
const SCREEN_PADDING_PX = 16;
const UNFIT_FONT_PX = 12;
const FOLLOW_SLACK_PX = 24;

const KEY_BAR: { key: RemoteKey; label: string; name: string }[] = [
  { key: "escape", label: "Esc", name: "Escape" },
  { key: "tab", label: "Tab", name: "Tab" },
  { key: "shift-tab", label: "S-Tab", name: "Shift Tab" },
  { key: "up", label: "↑", name: "Up" },
  { key: "down", label: "↓", name: "Down" },
  { key: "left", label: "←", name: "Left" },
  { key: "right", label: "→", name: "Right" },
  { key: "enter", label: "Enter", name: "Enter" },
  { key: "ctrl-c", label: "^C", name: "Control C" },
  { key: "ctrl-d", label: "^D", name: "Control D" },
  { key: "ctrl-r", label: "^R", name: "Control R" },
  { key: "ctrl-l", label: "^L", name: "Control L" },
  { key: "ctrl-z", label: "^Z", name: "Control Z" },
  { key: "backspace", label: "Bksp", name: "Backspace" },
  { key: "home", label: "Home", name: "Home" },
  { key: "end", label: "End", name: "End" },
  { key: "page-up", label: "PgUp", name: "Page up" },
  { key: "page-down", label: "PgDn", name: "Page down" },
];

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

type Props = {
  api: RemoteApi;
  pane: RemotePane;
  canWrite: boolean;
  onBack: () => void;
};

export function TerminalScreen({ api, pane, canWrite, onBack }: Props) {
  const [text, setText] = useState("");
  const [truncated, setTruncated] = useState(false);
  const [grid, setGrid] = useState<{
    cols: number | null;
    rows: number | null;
  }>({
    cols: null,
    rows: null,
  });
  const [problem, setProblem] = useState<string | null>(null);
  const [started, setStarted] = useState(pane.started);
  const [draft, setDraft] = useState("");
  const [fit, setFit] = useState(true);
  const [width, setWidth] = useState(0);
  const [sending, setSending] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const leafId = pane.leafId;

  const read = useCallback(async () => {
    try {
      const result = await api.call<RemoteTerminalScreen>(
        "remote.terminal.read",
        {
          leafId,
          lines: READ_LINES,
        },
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

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = draft;
    setDraft("");
    void send({ text: value, submit: true });
  };

  const typeOnly = () => {
    const value = draft;
    setDraft("");
    void send({ text: value });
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

  return (
    <section className="terminal">
      <header className="bar">
        <button type="button" className="ghost" onClick={onBack}>
          Back
        </button>
        <div className="bar-title">
          <strong>{pane.title}</strong>
          <span>
            {shortPath(pane.cwd)}
            {grid.cols && grid.rows ? ` · ${grid.cols}x${grid.rows}` : ""}
          </span>
        </div>
        <button
          type="button"
          className="ghost"
          aria-pressed={fit}
          aria-label="Fit the terminal to the screen width"
          onClick={() => setFit((value) => !value)}
        >
          {fit ? "Fit" : "1:1"}
        </button>
      </header>

      <div className="screen" ref={scroller} onScroll={onScroll}>
        {truncated ? (
          <p className="hint">Showing the last {READ_LINES} lines.</p>
        ) : null}
        <pre style={{ fontSize: `${fontSize}px` }}>
          {layoutOnGrid(text, grid.cols, grid.rows)}
        </pre>
      </div>

      {problem ? (
        <p className="problem" role="alert">
          {problem}
        </p>
      ) : null}

      {!started && canWrite ? (
        <button type="button" className="wide" onClick={() => void start()}>
          Start it on the desktop
        </button>
      ) : null}

      {canWrite ? (
        <>
          <div className="keys" role="toolbar" aria-label="Terminal keys">
            {KEY_BAR.map(({ key, label, name }) => (
              <button
                key={key}
                type="button"
                aria-label={name}
                disabled={!started}
                onClick={() => void send({ key })}
              >
                {label}
              </button>
            ))}
          </div>
          <form className="composer" onSubmit={submit}>
            <input
              type="text"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Type a command or a reply"
              aria-label="Terminal input"
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="send"
              disabled={!started}
            />
            <button
              type="button"
              className="ghost"
              disabled={!started || sending || draft.length === 0}
              onClick={typeOnly}
            >
              Type
            </button>
            <button type="submit" disabled={!started || sending}>
              Send
            </button>
          </form>
        </>
      ) : (
        <p className="hint">This device is paired as read-only.</p>
      )}
    </section>
  );
}
