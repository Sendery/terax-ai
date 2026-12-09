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
});
