import { describe, expect, it, vi } from "vitest";
import {
  isUnreachable,
  parseSpeechSettings,
  planSpeech,
  runSpeech,
  toBase64,
} from "./speech";

describe("phone speech routing", () => {
  it("reads the shell's settings and defaults to the desktop", () => {
    expect(parseSpeechSettings(null)).toEqual({
      dictation: { mode: "remote", edgeReady: false },
      listening: { mode: "remote", edgeReady: false },
    });
    expect(parseSpeechSettings("not json").dictation.mode).toBe("remote");
    expect(
      parseSpeechSettings(
        JSON.stringify({
          dictation: { mode: "edge", edgeReady: true },
          listening: { mode: "cloud", edgeReady: "yes" },
        }),
      ),
    ).toEqual({
      dictation: { mode: "edge", edgeReady: true },
      listening: { mode: "remote", edgeReady: false },
    });
  });

  it("plans like SpeechRoute in the Android app", () => {
    expect(planSpeech({ mode: "edge", edgeReady: true })).toEqual({
      first: "edge",
      fallback: "remote",
    });
    expect(planSpeech({ mode: "edge", edgeReady: false })).toEqual({
      first: "remote",
      fallback: null,
    });
    expect(planSpeech({ mode: "remote", edgeReady: true })).toEqual({
      first: "remote",
      fallback: "edge",
    });
    expect(planSpeech({ mode: "remote", edgeReady: false })).toEqual({
      first: "remote",
      fallback: null,
    });
  });

  it("falls back to the phone only when the desktop cannot do it", async () => {
    const offline = Object.assign(new Error("offline"), { status: 0 });
    const refused = Object.assign(new Error("bad"), { status: 400 });
    const run = vi.fn(async (mode: string) => {
      if (mode === "remote") throw offline;
      return "edge text";
    });
    await expect(
      runSpeech({ first: "remote", fallback: "edge" }, run),
    ).resolves.toBe("edge text");

    const strict = vi.fn(async (mode: string) => {
      if (mode === "remote") throw refused;
      return "edge text";
    });
    await expect(
      runSpeech({ first: "remote", fallback: "edge" }, strict),
    ).rejects.toBe(refused);
    expect(strict).toHaveBeenCalledTimes(1);

    await expect(
      runSpeech({ first: "remote", fallback: null }, run),
    ).rejects.toBe(offline);
  });

  it("falls back to the desktop when the phone fails, reporting the first error", async () => {
    const broken = new Error("no model");
    const run = vi.fn(async (mode: string) => {
      if (mode === "edge") throw broken;
      return "desktop text";
    });
    await expect(
      runSpeech({ first: "edge", fallback: "remote" }, run),
    ).resolves.toBe("desktop text");
    const both = vi.fn(async () => {
      throw new Error("second");
    });
    await expect(
      runSpeech({ first: "edge", fallback: "remote" }, async (mode) =>
        mode === "edge" ? Promise.reject(broken) : both(),
      ),
    ).rejects.toBe(broken);
  });

  it("knows which failures mean the desktop cannot do it", () => {
    for (const status of [0, 403, 502, 503, 504])
      expect(isUnreachable({ status })).toBe(true);
    for (const status of [200, 400, 401, 404, 500])
      expect(isUnreachable({ status })).toBe(false);
    expect(isUnreachable(new Error("x"))).toBe(false);
    expect(isUnreachable(null)).toBe(false);
  });

  it("encodes long takes to base64 without overflowing", () => {
    const bytes = new Uint8Array(200_000).map((_, i) => i % 256);
    const encoded = toBase64(bytes);
    expect(Buffer.from(encoded, "base64").equals(Buffer.from(bytes))).toBe(
      true,
    );
    expect(toBase64(new Uint8Array(0))).toBe("");
  });
});
