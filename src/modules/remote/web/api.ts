import {
  REMOTE_FILE_NAME_HEADER,
  REMOTE_UPLOAD_MAX_BYTES,
  type RemoteCommand,
  type RemoteHello,
  type RemoteUpload,
} from "@/modules/remote/lib/protocol";

const REQUEST_TIMEOUT_MS = 20_000;
const TRANSFER_TIMEOUT_MS = 120_000;

export class RemoteApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "RemoteApiError";
    this.code = code;
    this.status = status;
  }
}

export type RemoteApi = {
  hello: () => Promise<RemoteHello>;
  call: <T>(
    command: RemoteCommand,
    payload?: unknown,
    options?: { timeoutMs?: number },
  ) => Promise<T>;
  /** Sends an image or a WAV to the desktop's upload store; with a name, any
   *  file, kept under that name for a terminal. */
  upload: (body: Blob, mime: string, name?: string) => Promise<RemoteUpload>;
  /** Fetches a binary route (media, Reader audio) with the device token. */
  blob: (path: string) => Promise<Blob>;
};

type Envelope = {
  ok?: boolean;
  value?: unknown;
  error?: { code?: string; message?: string } | null;
};

function failure(body: Envelope | null, status: number): RemoteApiError {
  return new RemoteApiError(
    body?.error?.code ?? (status === 401 ? "unauthorized" : "request_failed"),
    body?.error?.message ?? `The desktop answered ${status}`,
    status,
  );
}

async function send(
  fetchImpl: typeof fetch,
  token: string,
  path: string,
  init: {
    method: string;
    headers?: Record<string, string>;
    body?: BodyInit;
  },
  timeoutMs: number,
): Promise<Response> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    return await fetchImpl(path, {
      ...init,
      signal: abort.signal,
      cache: "no-store",
      headers: { ...init.headers, Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new RemoteApiError("offline", "The desktop is not reachable", 0);
  } finally {
    clearTimeout(timer);
  }
}

async function request(
  fetchImpl: typeof fetch,
  token: string,
  path: string,
  init: { method: string; headers?: Record<string, string>; body?: BodyInit },
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<Envelope> {
  const response = await send(fetchImpl, token, path, init, timeoutMs);
  let body: Envelope | null = null;
  try {
    body = (await response.json()) as Envelope;
  } catch {
    body = null;
  }
  if (!response.ok || !body) throw failure(body, response.status);
  return body;
}

/**
 * The page's one way to the desktop. Every call carries the device token; a
 * 401 means the device was removed there, and anything else that fails is
 * reported with the desktop's own words.
 */
export function createRemoteApi(
  token: string,
  fetchImpl: typeof fetch = fetch,
): RemoteApi {
  return {
    async hello() {
      const body = await request(fetchImpl, token, "/api/hello", {
        method: "GET",
      });
      return body as unknown as RemoteHello;
    },
    async call<T>(
      command: RemoteCommand,
      payload?: unknown,
      options?: { timeoutMs?: number },
    ) {
      const body = await request(
        fetchImpl,
        token,
        "/api/command",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ command, payload: payload ?? null }),
        },
        options?.timeoutMs,
      );
      if (body.ok !== true) throw failure(body, 200);
      return body.value as T;
    },
    async upload(data: Blob, mime: string, name?: string) {
      if (data.size > REMOTE_UPLOAD_MAX_BYTES)
        throw new RemoteApiError(
          "too_large",
          "The file is larger than the desktop accepts",
          413,
        );
      const body = await request(
        fetchImpl,
        token,
        "/api/upload",
        {
          method: "POST",
          headers: {
            "Content-Type": mime,
            ...(name !== undefined
              ? { [REMOTE_FILE_NAME_HEADER]: encodeURIComponent(name) }
              : {}),
          },
          body: data,
        },
        TRANSFER_TIMEOUT_MS,
      );
      // The route answers RemoteUpload, possibly inside the command envelope.
      if (body.ok === false) throw failure(body, 200);
      const value = (
        body.ok === true && body.value ? body.value : body
      ) as Partial<RemoteUpload>;
      if (typeof value.uploadId !== "string")
        throw new RemoteApiError(
          "request_failed",
          "The desktop did not accept the upload",
          200,
        );
      return value as RemoteUpload;
    },
    async blob(path: string) {
      const response = await send(
        fetchImpl,
        token,
        path,
        { method: "GET" },
        TRANSFER_TIMEOUT_MS,
      );
      if (!response.ok) {
        let body: Envelope | null = null;
        try {
          body = (await response.json()) as Envelope;
        } catch {
          body = null;
        }
        throw failure(body, response.status);
      }
      return response.blob();
    },
  };
}
