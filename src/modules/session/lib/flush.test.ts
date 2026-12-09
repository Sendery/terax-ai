import { afterEach, describe, expect, it, vi } from "vitest";
import { flushAll, registerFlusher, resetFlushers } from "./flush";

afterEach(() => {
  resetFlushers();
  vi.useRealTimers();
});

describe("flushAll", () => {
  it("saves every document and reports each one", async () => {
    registerFlusher("spaces", async () => ({
      ok: true,
      report: {
        kind: "spaces",
        seq: 4,
        savedAt: 1,
        reason: "quit",
        bytes: 1,
        path: "session/spaces.json",
        verified: true,
        generation: null,
        durationMs: 1,
      },
    }));
    registerFlusher("agents", async () => ({ skipped: "restore in progress" }));
    const result = await flushAll("quit");
    expect(result.ok).toBe(true);
    expect(result.results).toEqual([
      { name: "spaces", ok: true, seq: 4, verified: true },
      {
        name: "agents",
        ok: true,
        seq: null,
        verified: false,
        skipped: "restore in progress",
      },
    ]);
  });

  it("fails when a document could not be written, without hiding the others", async () => {
    registerFlusher("spaces", async () => ({ ok: false, error: "disk full" }));
    registerFlusher("agents", async () => {
      throw new Error("ipc closed");
    });
    const result = await flushAll("update");
    expect(result.ok).toBe(false);
    expect(result.results.map((r) => r.error)).toEqual([
      "disk full",
      "ipc closed",
    ]);
  });

  it("gives up on a flusher that hangs", async () => {
    vi.useFakeTimers();
    registerFlusher("spaces", () => new Promise(() => {}));
    const pending = flushAll("quit", 2000);
    await vi.advanceTimersByTimeAsync(2000);
    const result = await pending;
    expect(result.results[0]).toMatchObject({ ok: false, error: "timed out" });
  });

  it("forgets a flusher once its owner unregisters", async () => {
    const unregister = registerFlusher("spaces", async () => ({
      ok: true,
      report: null,
    }));
    unregister();
    expect((await flushAll("quit")).results).toEqual([]);
  });
});
