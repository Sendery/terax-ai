import { afterEach, describe, expect, it, vi } from "vitest";
import { companion } from "./companion";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("companion bridge", () => {
  it("offers Settings only when the shell has it", () => {
    vi.stubGlobal("window", {});
    expect(companion.canOpenSettings()).toBe(false);
    companion.openSettings();

    const openSettings = vi.fn();
    vi.stubGlobal("window", { TeraxCompanion: { openSettings } });
    expect(companion.canOpenSettings()).toBe(true);
    companion.openSettings();
    expect(openSettings).toHaveBeenCalledTimes(1);
  });

  it("survives a shell method that throws", () => {
    vi.stubGlobal("window", {
      TeraxCompanion: {
        openSettings: () => {
          throw new Error("gone");
        },
      },
    });
    expect(() => companion.openSettings()).not.toThrow();
  });

  it("asks the shell to transcribe and resolves on its answer", async () => {
    const sent: string[] = [];
    const target: Record<string, unknown> = {
      TeraxCompanion: {
        transcribe: (json: string) => sent.push(json),
        speech: () =>
          JSON.stringify({ dictation: { mode: "edge", edgeReady: true } }),
      },
    };
    vi.stubGlobal("window", target);
    expect(companion.speech().dictation).toEqual({
      mode: "edge",
      edgeReady: true,
    });
    const pending = companion.transcribe(new Uint8Array([1, 2, 3]), "es");
    const request = JSON.parse(sent[0]);
    expect(request.wav).toBe("AQID");
    expect(request.language).toBe("es");
    const deliver = target.teraxSpeechEvent as (event: unknown) => void;
    deliver({ id: "someone-else", type: "text", text: "no" });
    deliver({ id: request.id, type: "text", text: "hola", audioMs: 900 });
    await expect(pending).resolves.toEqual({ text: "hola", audioMs: 900 });
  });

  it("rejects with the shell's message and without a shell", async () => {
    const sent: string[] = [];
    const target: Record<string, unknown> = {
      TeraxCompanion: { speak: (json: string) => sent.push(json) },
    };
    vi.stubGlobal("window", target);
    const pending = companion.speak("hola");
    const request = JSON.parse(sent[0]);
    expect(request.text).toBe("hola");
    (target.teraxSpeechEvent as (event: unknown) => void)({
      id: request.id,
      type: "error",
      message: "No reading voice is installed on this phone",
    });
    await expect(pending).rejects.toThrow("No reading voice");

    vi.stubGlobal("window", {});
    await expect(companion.speak("x")).rejects.toThrow();
    expect(companion.speech().listening.mode).toBe("remote");
  });
});
