import type { RemoteTerminalInput } from "@/modules/remote/lib/protocol";
import { describe, expect, it, vi } from "vitest";
import { InputBatcher, REMOTE_PASTE_MAX_CHARS } from "./inputBatcher";

function key(text: string): RemoteTerminalInput {
  return { kind: "key", event: { code: "Unidentified", text } };
}

function manual() {
  const pending: (() => void)[] = [];
  return {
    schedule: (flush: () => void) => pending.push(flush),
    run: () => {
      for (const flush of pending.splice(0)) flush();
    },
  };
}

describe("InputBatcher", () => {
  it("sends one burst of keystrokes as one request, in order", async () => {
    const send = vi.fn(async (_: RemoteTerminalInput[]) => {});
    const clock = manual();
    const batcher = new InputBatcher(send, { schedule: clock.schedule });
    batcher.push(key("l"));
    batcher.push(key("s"));
    batcher.push({ kind: "paste", text: "a\nb" });
    expect(send).not.toHaveBeenCalled();
    clock.run();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][0]).toEqual([
      key("l"),
      key("s"),
      { kind: "paste", text: "a\nb" },
    ]);
  });

  it("keeps one request in flight and sends what arrived meanwhile next", async () => {
    let release: () => void = () => {};
    const send = vi.fn(
      (_: RemoteTerminalInput[]) =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const clock = manual();
    const batcher = new InputBatcher(send, { schedule: clock.schedule });
    batcher.push(key("a"));
    clock.run();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    batcher.push(key("b"));
    batcher.push(key("c"));
    clock.run();
    expect(send).toHaveBeenCalledTimes(1);
    release();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1][0]).toEqual([key("b"), key("c")]);
    release();
  });

  it("merges consecutive scrolls and drops ones that cancel out", async () => {
    const send = vi.fn(async (_: RemoteTerminalInput[]) => {});
    const clock = manual();
    const batcher = new InputBatcher(send, { schedule: clock.schedule });
    batcher.push({ kind: "scroll", delta: -3 });
    batcher.push({ kind: "scroll", delta: -2 });
    batcher.push(key("x"));
    batcher.push({ kind: "scroll", delta: 4 });
    batcher.push({ kind: "scroll", delta: -4 });
    batcher.push({ kind: "scroll", delta: 0 });
    clock.run();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][0]).toEqual([
      { kind: "scroll", delta: -5 },
      key("x"),
    ]);
  });

  it("splits a large burst into requests under the size cap", async () => {
    const send = vi.fn(async (_: RemoteTerminalInput[]) => {});
    const clock = manual();
    const batcher = new InputBatcher(send, {
      schedule: clock.schedule,
      maxEvents: 3,
    });
    for (const c of "abcdefg") batcher.push(key(c));
    clock.run();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(send.mock.calls.map((call) => call[0].length)).toEqual([3, 3, 1]);
  });

  it("reports a refused batch and keeps sending later input", async () => {
    const onError = vi.fn();
    const send = vi
      .fn(async (_: RemoteTerminalInput[]) => {})
      .mockRejectedValueOnce({ code: "read_only", message: "no" });
    const clock = manual();
    const batcher = new InputBatcher(send, { schedule: clock.schedule, onError });
    batcher.push(key("a"));
    clock.run();
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith({ code: "read_only", message: "no" }));
    batcher.push(key("b"));
    clock.run();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1][0]).toEqual([key("b")]);
  });

  it("refuses a paste the bridge could not carry and stops after dispose", async () => {
    const onError = vi.fn();
    const send = vi.fn(async (_: RemoteTerminalInput[]) => {});
    const clock = manual();
    const batcher = new InputBatcher(send, { schedule: clock.schedule, onError });
    batcher.push({ kind: "paste", text: "x".repeat(REMOTE_PASTE_MAX_CHARS + 1) });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: "too_large" }));
    expect(batcher.pending).toBe(0);
    batcher.dispose();
    batcher.push(key("z"));
    clock.run();
    expect(send).not.toHaveBeenCalled();
  });
});
