import type { RemoteCommand, RemoteHello } from "@/modules/remote/lib/protocol";

const REQUEST_TIMEOUT_MS = 20_000;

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
  call: <T>(command: RemoteCommand, payload?: unknown) => Promise<T>;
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

async function request(
  fetchImpl: typeof fetch,
  token: string,
  path: string,
  init: { method: string; headers?: Record<string, string>; body?: string },
): Promise<Envelope> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetchImpl(path, {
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
    async call<T>(command: RemoteCommand, payload?: unknown) {
      const body = await request(fetchImpl, token, "/api/command", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command, payload: payload ?? null }),
      });
      if (body.ok !== true) throw failure(body, 200);
      return body.value as T;
    },
  };
}
