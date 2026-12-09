import { describe, expect, it, vi } from "vitest";
import type { VaultReason, VaultWriteReport } from "./vault";
import { createDocWriter } from "./writer";

function report(seq: number, reason: VaultReason = "change"): VaultWriteReport {
  return {
    kind: "spaces",
    seq,
    savedAt: seq,
    reason,
    bytes: 10,
    path: "session/spaces.json",
    verified: true,
    generation: null,
    durationMs: 1,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe("createDocWriter", () => {
  it("keeps one write in flight and only the newest payload behind it", async () => {
    const calls: number[] = [];
    const gates: Array<ReturnType<typeof deferred<VaultWriteReport>>> = [];
    const writer = createDocWriter<number>((payload) => {
      calls.push(payload);
      const gate = deferred<VaultWriteReport>();
      gates.push(gate);
      return gate.promise;
    });
    const first = writer.set(1);
    void writer.set(2);
    void writer.set(3);
    const last = writer.set(4);
    expect(calls).toEqual([1]);
    gates[0].resolve(report(1));
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toEqual([1, 4]);
    gates[1].resolve(report(2));
    expect(await last).toEqual({ ok: true, report: report(2) });
    expect(await first).toEqual({ ok: true, report: report(2) });
  });

  it("retries a failed write on flush and reports the outcome", async () => {
    const write = vi
      .fn<(payload: string, reason: VaultReason) => Promise<VaultWriteReport>>()
      .mockRejectedValueOnce(new Error("disk full"))
      .mockResolvedValueOnce(report(5, "quit"));
    const writer = createDocWriter(write);
    expect(await writer.set("a")).toEqual({ ok: false, error: "disk full" });
    expect(await writer.flush("quit")).toEqual({
      ok: true,
      report: report(5, "quit"),
    });
    expect(write).toHaveBeenLastCalledWith("a", "quit");
  });

  it("never retries a failed payload a newer one replaced", async () => {
    const write = vi
      .fn<(payload: string, reason: VaultReason) => Promise<VaultWriteReport>>()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue(report(2));
    const writer = createDocWriter(write);
    await writer.set("old");
    await writer.set("new");
    await writer.flush();
    expect(write.mock.calls.map(([payload]) => payload)).toEqual([
      "old",
      "new",
    ]);
  });

  it("flushes to the last outcome when nothing is pending", async () => {
    const writer = createDocWriter<string>(async () => report(1));
    expect(await writer.flush()).toEqual({ ok: true, report: null });
    await writer.set("x");
    expect(await writer.flush()).toEqual({ ok: true, report: report(1) });
  });

  it("carries the flush reason onto a pending write", async () => {
    const gate = deferred<VaultWriteReport>();
    const reasons: VaultReason[] = [];
    const writer = createDocWriter<string>((_payload, reason) => {
      reasons.push(reason);
      return reasons.length === 1 ? gate.promise : Promise.resolve(report(2));
    });
    void writer.set("a");
    void writer.set("b");
    const flushed = writer.flush("update");
    gate.resolve(report(1));
    await flushed;
    expect(reasons).toEqual(["change", "update"]);
  });

  it("checkpoints the newest document on quit, update and close even when unchanged", async () => {
    const write = vi
      .fn<(payload: string, reason: VaultReason) => Promise<VaultWriteReport>>()
      .mockResolvedValue(report(1));
    const writer = createDocWriter(write);
    await writer.flush("quit");
    expect(write).not.toHaveBeenCalled();
    await writer.set("final");
    await writer.flush("manual");
    expect(write).toHaveBeenCalledTimes(1);
    await writer.flush("quit");
    await writer.flush("update");
    expect(write.mock.calls).toEqual([
      ["final", "change"],
      ["final", "quit"],
      ["final", "update"],
    ]);
  });

  it("does not write the same checkpoint twice", async () => {
    const write = vi
      .fn<(payload: string, reason: VaultReason) => Promise<VaultWriteReport>>()
      .mockResolvedValue(report(1));
    const writer = createDocWriter(write);
    void writer.set("final", "update");
    await writer.flush("update");
    await writer.flush("update");
    expect(write.mock.calls).toEqual([["final", "update"]]);
    await writer.flush("quit");
    expect(write.mock.calls).toEqual([
      ["final", "update"],
      ["final", "quit"],
    ]);
  });
});
