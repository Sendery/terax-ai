import { describe, expect, it, vi } from "vitest";
import { createRemoteApi, RemoteApiError } from "./api";

const TOKEN = "ab".repeat(32);

function respond(status: number, body: unknown): typeof fetch {
  return vi.fn(
    async () =>
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
      }),
  ) as unknown as typeof fetch;
}

async function failureOf(run: Promise<unknown>): Promise<RemoteApiError> {
  try {
    await run;
  } catch (error) {
    expect(error).toBeInstanceOf(RemoteApiError);
    return error as RemoteApiError;
  }
  throw new Error("expected a failure");
}

describe("remote api client", () => {
  it("sends the device token and the command as JSON", async () => {
    const fetchImpl = respond(200, { ok: true, value: { panes: [] } });
    const api = createRemoteApi(TOKEN, fetchImpl);

    await expect(api.call("terminal.list")).resolves.toEqual({ panes: [] });
    const [path, init] = vi.mocked(fetchImpl).mock.calls[0];
    expect(path).toBe("/api/command");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchObject({
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      command: "terminal.list",
      payload: null,
    });
  });

  it("reports a removed device as unauthorized", async () => {
    const api = createRemoteApi(
      TOKEN,
      respond(401, {
        ok: false,
        error: { code: "unauthorized", message: "This device is not paired" },
      }),
    );
    const error = await failureOf(api.hello());

    expect(error.status).toBe(401);
    expect(error.code).toBe("unauthorized");
  });

  it("surfaces the desktop's own words for a refused command", async () => {
    const api = createRemoteApi(
      TOKEN,
      respond(200, {
        ok: false,
        error: {
          code: "command_failed",
          message: "Terminal pane 3 is private",
        },
      }),
    );
    const error = await failureOf(api.call("terminal.read", { leafId: 3 }));

    expect(error.code).toBe("command_failed");
    expect(error.message).toBe("Terminal pane 3 is private");
  });

  it("keeps the bridge's code for a read-only device", async () => {
    const api = createRemoteApi(
      TOKEN,
      respond(403, {
        ok: false,
        error: {
          code: "read_only",
          message: "This device is paired as read-only",
        },
      }),
    );
    const error = await failureOf(
      api.call("remote.terminal.input", { leafId: 1, key: "enter" }),
    );

    expect(error.status).toBe(403);
    expect(error.code).toBe("read_only");
  });

  it("treats a network failure as offline", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    const error = await failureOf(createRemoteApi(TOKEN, fetchImpl).hello());

    expect(error.code).toBe("offline");
    expect(error.status).toBe(0);
  });

  it("does not trust a body that is not JSON", async () => {
    const error = await failureOf(
      createRemoteApi(TOKEN, respond(200, "<html>")).call("space.list"),
    );

    expect(error.code).toBe("request_failed");
  });
});
