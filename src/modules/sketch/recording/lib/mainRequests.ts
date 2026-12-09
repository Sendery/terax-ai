/**
 * What a recording asks of the main window: its transcript (dictation's
 * engine, keys and idle timer live there) and a place in the AI chat. A
 * drawing in the main window calls straight in; a drawing out in its own
 * window sends an event and waits for the answer, matched by request id.
 */
import { emitTo } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

export const RECORDING_REQUEST = "sketch-recording:request";
export const RECORDING_RESULT = "sketch-recording:result";

export type RecordingRequestKind = "transcribe" | "send-ai";

type RecordingRequest = {
  requestId: string;
  kind: RecordingRequestKind;
  recordingId: string;
  /** The window to answer. */
  from: string;
};

type RecordingResult = {
  requestId: string;
  ok: boolean;
  value?: unknown;
  message?: string;
};

/** Transcribing ten minutes on a slow engine can take a while. */
const TIMEOUT_MS: Record<RecordingRequestKind, number> = {
  transcribe: 15 * 60_000,
  "send-ai": 30_000,
};

const RECORDING_ID = /^rec-\d{1,20}-\d{1,20}-\d{1,20}$/;

async function handle(
  kind: RecordingRequestKind,
  recordingId: string,
): Promise<unknown> {
  if (!RECORDING_ID.test(recordingId)) throw new Error("Unknown recording");
  if (kind === "transcribe") {
    const { transcribeRecording } = await import(
      "@/modules/sketch/recording/lib/transcribe"
    );
    return transcribeRecording(recordingId);
  }
  const { sendRecordingToAi } = await import(
    "@/modules/sketch/recording/lib/sendAi"
  );
  return sendRecordingToAi(recordingId);
}

function isMainWindow(): boolean {
  return getCurrentWebviewWindow().label === "main";
}

/** Runs the request in the main window and returns its answer. */
export async function askMainWindow(
  kind: RecordingRequestKind,
  recordingId: string,
): Promise<unknown> {
  if (isMainWindow()) return handle(kind, recordingId);
  const self = getCurrentWebviewWindow();
  const requestId = crypto.randomUUID();
  let stop: (() => void) | null = null;
  const answer = new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => {
      stop?.();
      reject(new Error("The main window did not answer in time"));
    }, TIMEOUT_MS[kind]);
    void self
      .listen<RecordingResult>(RECORDING_RESULT, ({ payload }) => {
        if (payload?.requestId !== requestId) return;
        clearTimeout(timer);
        stop?.();
        if (payload.ok) resolve(payload.value);
        else
          reject(
            new Error(payload.message ?? "The main window refused the request"),
          );
      })
      .then((unlisten) => {
        stop = unlisten;
        const request: RecordingRequest = {
          requestId,
          kind,
          recordingId,
          from: self.label,
        };
        return emitTo("main", RECORDING_REQUEST, request);
      })
      .catch((error: unknown) => {
        clearTimeout(timer);
        stop?.();
        reject(error instanceof Error ? error : new Error(String(error)));
      });
  });
  return answer;
}

/** In the main window: answers drawing windows' recording requests. */
export function serveRecordingRequests(): () => void {
  const main = getCurrentWebviewWindow();
  const subscription = main.listen<RecordingRequest>(
    RECORDING_REQUEST,
    ({ payload }) => {
      if (
        !payload ||
        typeof payload.requestId !== "string" ||
        typeof payload.recordingId !== "string" ||
        typeof payload.from !== "string" ||
        !payload.from.startsWith("sketch-") ||
        (payload.kind !== "transcribe" && payload.kind !== "send-ai")
      )
        return;
      const reply = (result: Omit<RecordingResult, "requestId">) =>
        void emitTo(payload.from, RECORDING_RESULT, {
          requestId: payload.requestId,
          ...result,
        }).catch(() => undefined);
      handle(payload.kind, payload.recordingId).then(
        (value) => reply({ ok: true, value }),
        (error: unknown) =>
          reply({
            ok: false,
            message: error instanceof Error ? error.message : String(error),
          }),
      );
    },
  );
  return () => {
    void subscription.then((unlisten) => unlisten()).catch(() => undefined);
  };
}
