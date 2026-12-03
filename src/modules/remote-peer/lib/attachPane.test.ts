import { remoteNotStartedMessage } from "@/modules/remote/lib/protocol";
import { QuietOpenError } from "@/modules/terminal/lib/openErrors";
import { describe, expect, it, vi } from "vitest";
import { AttachCancelled, attachWhenStarted } from "./attachPane";

const notStarted = {
  code: "command_failed",
  message: remoteNotStartedMessage(7),
};
const sleep = vi.fn(async () => {});

describe("attaching to a host pane that has not started", () => {
  it("starts it once and attaches as soon as its shell is up", async () => {
    const attach = vi
      .fn()
      .mockRejectedValueOnce(notStarted)
      .mockRejectedValueOnce(notStarted)
      .mockResolvedValueOnce({ session: 3 });
    const start = vi.fn(async () => ({ started: true }));
    const onWaiting = vi.fn();
    const result = await attachWhenStarted({
      attach,
      start,
      isCancelled: () => false,
      onWaiting,
      sleep,
    });
    expect(result).toEqual({ session: 3 });
    expect(start).toHaveBeenCalledTimes(1);
    expect(attach).toHaveBeenCalledTimes(3);
    expect(onWaiting).toHaveBeenLastCalledWith(true);
  });

  it("keeps waiting, without starting it, when the device may not", async () => {
    const attach = vi
      .fn()
      .mockRejectedValueOnce(notStarted)
      .mockResolvedValueOnce("ok");
    const start = vi.fn(async () => {
      throw { code: "read_only", message: "read only" };
    });
    const onWaiting = vi.fn();
    await expect(
      attachWhenStarted({
        attach,
        start,
        isCancelled: () => false,
        onWaiting,
        sleep,
      }),
    ).resolves.toBe("ok");
    expect(onWaiting).toHaveBeenCalledWith(false);
  });

  it("throws any other refusal as it came", async () => {
    const refusal = {
      code: "command_failed",
      message: "Terminal pane 7 is private",
    };
    const start = vi.fn();
    await expect(
      attachWhenStarted({
        attach: vi.fn().mockRejectedValue(refusal),
        start,
        isCancelled: () => false,
        onWaiting: vi.fn(),
        sleep,
      }),
    ).rejects.toBe(refusal);
    expect(start).not.toHaveBeenCalled();
  });

  it("stops quietly once the pane closed", async () => {
    let closed = false;
    const attach = vi.fn(async () => {
      closed = true;
      throw notStarted;
    });
    const error = await attachWhenStarted({
      attach,
      start: vi.fn(async () => ({})),
      isCancelled: () => closed,
      onWaiting: vi.fn(),
      sleep,
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AttachCancelled);
    expect(error).toBeInstanceOf(QuietOpenError);
  });
});
