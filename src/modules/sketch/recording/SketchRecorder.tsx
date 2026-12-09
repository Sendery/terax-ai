import "./recording.css";

import { formatClock } from "@/modules/sketch/recording/lib/clock";
import { askMainWindow } from "@/modules/sketch/recording/lib/mainRequests";
import {
  type FinishedRecording,
  type LiveStatus,
  MAX_RECORDING_MS,
  RecordingSession,
} from "@/modules/sketch/recording/lib/session";
import { RecordingReview } from "@/modules/sketch/recording/RecordingReview";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  Mic01Icon,
  MicOff01Icon,
  PauseIcon,
  PlayIcon,
  RecordIcon,
  StopIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

type Props = {
  sketchId: string;
  title: string;
  /** The drawing's Excalidraw API, once it has mounted. */
  getApi: () => ExcalidrawImperativeAPI | null;
  onMessage?: (text: string) => void;
};

type Phase =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "recording"; session: RecordingSession }
  | { kind: "finishing" }
  | { kind: "review"; session: RecordingSession; finished: FinishedRecording };

const GAP_PX = 8;
const STATUS_MS = 200;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The Excalidraw API, polled until the canvas has mounted. */
function useExcalidrawApi(getApi: () => ExcalidrawImperativeAPI | null) {
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(() =>
    getApi(),
  );
  useEffect(() => {
    if (api) return;
    const timer = setInterval(() => {
      const next = getApi();
      if (next) setApi(next);
    }, 150);
    return () => clearInterval(timer);
  }, [api, getApi]);
  return api;
}

/**
 * Where the control sits: right above Excalidraw's help button, measured
 * whenever the canvas resizes or its panels move it.
 */
function useAboveHelp(
  anchor: React.RefObject<HTMLDivElement | null>,
  api: ExcalidrawImperativeAPI | null,
) {
  const [style, setStyle] = useState<CSSProperties>({});
  useEffect(() => {
    const host = anchor.current?.parentElement;
    if (!host) return;
    const measure = () => {
      const help = host.querySelector<HTMLElement>(".help-icon");
      const box = host.getBoundingClientRect();
      const rect = help?.getBoundingClientRect();
      if (!rect?.width) {
        setStyle({});
        return;
      }
      const next = {
        right: Math.round(box.right - rect.right),
        bottom: Math.round(box.bottom - rect.top + GAP_PX),
      };
      setStyle((current) =>
        current.right === next.right && current.bottom === next.bottom
          ? current
          : next,
      );
    };
    const frame = requestAnimationFrame(measure);
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    let layout = "";
    const stop = api?.onChange((_, appState) => {
      const next = `${appState.width}x${appState.height}:${appState.openSidebar?.name ?? ""}:${appState.zenModeEnabled}:${appState.viewModeEnabled}`;
      if (next === layout) return;
      layout = next;
      requestAnimationFrame(measure);
    });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      stop?.();
    };
  }, [anchor, api]);
  return style;
}

function useLiveStatus(session: RecordingSession | null): LiveStatus | null {
  const [status, setStatus] = useState<LiveStatus | null>(null);
  useEffect(() => {
    if (!session) {
      setStatus(null);
      return;
    }
    setStatus(session.status());
    const timer = setInterval(() => setStatus(session.status()), STATUS_MS);
    return () => clearInterval(timer);
  }, [session]);
  return status;
}

function LevelMeter({ level }: { level: number }) {
  const bars = [0.15, 0.35, 0.55, 0.75];
  return (
    <span className="sketch-rec-meter" aria-hidden="true">
      {bars.map((threshold) => (
        <span
          key={threshold}
          className={level > threshold ? "on" : undefined}
        />
      ))}
    </span>
  );
}

/**
 * The Record control of a drawing: it records what changes, what the canvas
 * shows and the microphone, then asks where the recording goes.
 */
export default function SketchRecorder({
  sketchId,
  title,
  getApi,
  onMessage,
}: Props) {
  const anchor = useRef<HTMLDivElement>(null);
  const api = useExcalidrawApi(getApi);
  const style = useAboveHelp(anchor, api);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [announcement, setAnnouncement] = useState("");
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  // The ref moves with the state at once, so a stop or an unmount right
  // after never acts on the phase before.
  const move = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);
  const titleRef = useRef(title);
  titleRef.current = title;
  const messageRef = useRef(onMessage);
  messageRef.current = onMessage;
  const mounted = useRef(true);
  const session = phase.kind === "recording" ? phase.session : null;
  const status = useLiveStatus(session);

  const say = useCallback((text: string) => messageRef.current?.(text), []);

  const start = useCallback(async () => {
    if (!api || phaseRef.current.kind !== "idle") return;
    const container =
      anchor.current?.parentElement?.querySelector<HTMLElement>(".excalidraw");
    if (!container) return;
    move({ kind: "starting" });
    try {
      const next = await RecordingSession.begin({
        api,
        container,
        sketchId,
        title: titleRef.current,
      });
      if (!mounted.current) {
        await next.discard();
        return;
      }
      move({ kind: "recording", session: next });
      setAnnouncement(
        "Recording started. The microphone turns on if Terax may use it.",
      );
    } catch (error) {
      move({ kind: "idle" });
      say(`The recording could not start: ${errorText(error)}`);
    }
  }, [api, sketchId, say, move]);

  const stop = useCallback(async () => {
    const current = phaseRef.current;
    if (current.kind !== "recording") return;
    move({ kind: "finishing" });
    setAnnouncement("Recording stopped. The microphone is off.");
    try {
      const finished = await current.session.finish();
      if (mounted.current)
        move({ kind: "review", session: current.session, finished });
    } catch (error) {
      await current.session.discard().catch(() => undefined);
      if (mounted.current) move({ kind: "idle" });
      say(`The recording could not be saved: ${errorText(error)}`);
    }
  }, [say, move]);

  // The ten-minute cap stops it the way the Stop button does.
  useEffect(() => {
    if (status && status.elapsedMs >= MAX_RECORDING_MS) void stop();
  }, [status, stop]);

  // The drawing going away (another tab, its window closing) keeps what was recorded.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const current = phaseRef.current;
      if (current.kind !== "recording") return;
      current.session.finish().then(
        (finished) => {
          // No dialog will ask for the transcript, so ask for it here.
          if (finished.manifest.transcript.state === "pending")
            void askMainWindow("transcribe", finished.manifest.id).catch(
              () => undefined,
            );
          say(
            "The recording stopped when the drawing closed; it is kept on this computer.",
          );
        },
        () => void current.session.discard().catch(() => undefined),
      );
    };
  }, [say]);

  const togglePause = useCallback(() => {
    const current = phaseRef.current;
    if (current.kind !== "recording") return;
    if (current.session.status().paused) {
      current.session.resume();
      setAnnouncement("Recording resumed.");
    } else {
      current.session.pause();
      setAnnouncement(
        "Recording paused. The microphone is not recorded while paused.",
      );
    }
  }, []);

  const recording = phase.kind === "recording" && status;
  const micNote =
    status?.audio === "on"
      ? "The microphone is recording"
      : status?.audio === "starting"
        ? "Opening the microphone"
        : (status?.audioNote ?? "No sound is recorded");

  return (
    <>
      <div ref={anchor} className="sketch-rec" style={style}>
        <span className="sr-only" aria-live="polite">
          {announcement}
        </span>
        {recording ? (
          <div
            className="sketch-rec-bar"
            role="toolbar"
            aria-label="Recording controls"
          >
            <span
              className={
                status.paused ? "sketch-rec-dot paused" : "sketch-rec-dot"
              }
              aria-hidden="true"
            />
            <span className="sketch-rec-time">
              <span className="sr-only">Recorded </span>
              {formatClock(status.elapsedMs)}
            </span>
            <span
              className="sketch-rec-mic"
              title={micNote}
              role="img"
              aria-label={micNote}
            >
              <HugeiconsIcon
                icon={status.audio === "off" ? MicOff01Icon : Mic01Icon}
                size={14}
                strokeWidth={2}
              />
              {status.audio === "on" ? (
                <LevelMeter level={status.level} />
              ) : null}
            </span>
            <button
              type="button"
              className="sketch-rec-button"
              onClick={togglePause}
              aria-label={
                status.paused ? "Resume recording" : "Pause recording"
              }
              title={status.paused ? "Resume" : "Pause"}
            >
              <HugeiconsIcon
                icon={status.paused ? PlayIcon : PauseIcon}
                size={14}
                strokeWidth={2}
              />
            </button>
            <button
              type="button"
              className="sketch-rec-button stop"
              onClick={() => void stop()}
              aria-label="Stop recording and choose where it goes"
              title="Stop"
            >
              <HugeiconsIcon icon={StopIcon} size={14} strokeWidth={2} />
              <span>Stop</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="sketch-rec-button idle"
            onClick={() => void start()}
            disabled={!api || phase.kind !== "idle"}
            aria-label="Record an explanation of this drawing: what you change, what the canvas shows and your voice"
            title="Record an explanation: actions, frames and your voice"
          >
            <HugeiconsIcon
              icon={RecordIcon}
              size={14}
              strokeWidth={2}
              className="sketch-rec-icon"
            />
            <span>
              {phase.kind === "starting"
                ? "Starting…"
                : phase.kind === "finishing"
                  ? "Saving…"
                  : "Record"}
            </span>
          </button>
        )}
      </div>
      {phase.kind === "review" && api ? (
        <RecordingReview
          finished={phase.finished}
          api={api}
          discard={() => phase.session.discard()}
          onClose={(message) => {
            move({ kind: "idle" });
            say(message);
          }}
        />
      ) : null}
    </>
  );
}
