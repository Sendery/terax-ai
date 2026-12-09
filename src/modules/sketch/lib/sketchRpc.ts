/**
 * Requests from the main window to a drawing that is out in its own window.
 * That window owns the drawing while it is out (the tab only shows a
 * placeholder), so agent edits, imports and fresh reads are sent there as an
 * event and answered with another, matched by request id. Only the main
 * window asks and only a drawing's own window answers.
 */
import { emitTo } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

export const SKETCH_RPC = "sketch:rpc";
export const SKETCH_RPC_RESULT = "sketch:rpc-result";
export const SKETCH_RPC_TIMEOUT_MS = 12_000;

export type SketchRpcRequest =
  | { requestId: string; sketchId: string; kind: "flush" }
  | { requestId: string; sketchId: string; kind: "edit"; ops: string }
  | { requestId: string; sketchId: string; kind: "import"; text: string }
  | { requestId: string; sketchId: string; kind: "restore"; copyId: string };

export type SketchRpcResponse = {
  requestId: string;
  ok: boolean;
  value?: unknown;
  message?: string;
};

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

const pending = new Map<string, Pending>();
let listening: Promise<unknown> | null = null;

function listenForResults(): Promise<unknown> {
  listening ??= getCurrentWebviewWindow()
    .listen<SketchRpcResponse>(SKETCH_RPC_RESULT, ({ payload }) => {
      const waiting = pending.get(payload?.requestId);
      if (!waiting) return;
      pending.delete(payload.requestId);
      clearTimeout(waiting.timer);
      if (payload.ok) waiting.resolve(payload.value);
      else
        waiting.reject(
          new Error(
            payload.message ?? "The drawing window refused the request",
          ),
        );
    })
    .catch((error: unknown) => {
      listening = null;
      throw error;
    });
  return listening;
}

type Request = SketchRpcRequest extends infer R
  ? R extends SketchRpcRequest
    ? Omit<R, "requestId">
    : never
  : never;

/** Asks the drawing's window and waits for its answer. */
export async function callSketchWindow(
  request: Request,
  timeoutMs = SKETCH_RPC_TIMEOUT_MS,
): Promise<unknown> {
  await listenForResults();
  const requestId = crypto.randomUUID();
  const answer = new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error("The drawing's window did not answer in time"));
    }, timeoutMs);
    pending.set(requestId, { resolve, reject, timer });
  });
  try {
    await emitTo(`sketch-${request.sketchId}`, SKETCH_RPC, {
      ...request,
      requestId,
    } as SketchRpcRequest);
  } catch (error) {
    const waiting = pending.get(requestId);
    if (waiting) {
      clearTimeout(waiting.timer);
      pending.delete(requestId);
    }
    throw error;
  }
  return answer;
}

/** In a drawing's own window: answers the main window's requests for that drawing. */
export function serveSketchRequests(
  sketchId: string,
  handle: (request: SketchRpcRequest) => Promise<unknown>,
): () => void {
  const stop = getCurrentWebviewWindow().listen<SketchRpcRequest>(
    SKETCH_RPC,
    ({ payload }) => {
      if (
        !payload ||
        payload.sketchId !== sketchId ||
        typeof payload.requestId !== "string"
      )
        return;
      const reply = (response: Omit<SketchRpcResponse, "requestId">) =>
        void emitTo("main", SKETCH_RPC_RESULT, {
          requestId: payload.requestId,
          ...response,
        }).catch(() => {});
      handle(payload).then(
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
    void stop.then((unlisten) => unlisten()).catch(() => {});
  };
}
