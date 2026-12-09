import { describe, expect, it, vi } from "vitest";
import { inspectMedia, type MediaNative, type MediaReport } from "./inspect";

const report: MediaReport = {
  path: "/real/clip.mp4",
  kind: "video",
  bytes: 1024,
  durationSeconds: 4,
  frames: [{ timeSeconds: 2, path: "/cache/media-frames/media-1-2-3-f01.jpg" }],
  sheet: { path: "/cache/media-frames/media-1-2-3-sheet.jpg", columns: 1, rows: 1, bytes: 900 },
  tools: { ffprobe: true, ffmpeg: true },
  notes: [],
};

function fakeNative(overrides: Partial<MediaNative> = {}): MediaNative {
  return {
    canonicalize: vi.fn(async (path: string) => path.replace("/link/", "/real/")),
    inspect: vi.fn(async () => report),
    ...overrides,
  };
}

describe("inspectMedia", () => {
  it("inspects the canonical file and offers the contact sheet inline", async () => {
    const deps = fakeNative();
    const result = await inspectMedia({ path: "/link/clip.mp4", frames: 4 }, deps);
    expect(deps.inspect).toHaveBeenCalledWith("/real/clip.mp4", 4);
    expect(result.mcpImage).toBe(report.sheet?.path);
    expect(result.frames).toHaveLength(1);
  });

  it("keeps the sheet out of the reply when inline is false", async () => {
    const result = await inspectMedia({ path: "/v/clip.mp4", inline: false }, fakeNative());
    expect(result.mcpImage).toBeUndefined();
    expect(result.sheet?.path).toBe(report.sheet?.path);
  });

  it("clamps the frame count and defaults it", async () => {
    const deps = fakeNative();
    await inspectMedia({ path: "/v/a.mov", frames: 99 }, deps);
    await inspectMedia({ path: "/v/a.mov", frames: 0 }, deps);
    await inspectMedia({ path: "/v/a.mov" }, deps);
    expect(vi.mocked(deps.inspect).mock.calls.map((call) => call[1])).toEqual([16, 1, 6]);
  });

  it("refuses relative paths, non-media files and protected paths before reading", async () => {
    const deps = fakeNative();
    await expect(inspectMedia({ path: "clip.mp4" }, deps)).rejects.toMatchObject({
      code: "command_failed",
    });
    await expect(inspectMedia({ path: "/v/notes.txt" }, deps)).rejects.toMatchObject({
      message: expect.stringContaining("tab.openFile"),
    });
    const sneaky = fakeNative({ canonicalize: async () => "/Users/me/.ssh/id_rsa.mp4" });
    await expect(inspectMedia({ path: "/v/clip.mp4" }, sneaky)).rejects.toMatchObject({
      message: expect.stringContaining("Refused"),
    });
    expect(deps.inspect).not.toHaveBeenCalled();
    expect(sneaky.inspect).not.toHaveBeenCalled();
  });

  it("turns a native failure into a command failure", async () => {
    const deps = fakeNative({ inspect: async () => Promise.reject("cannot read /v/x.mp4") });
    await expect(inspectMedia({ path: "/v/x.mp4" }, deps)).rejects.toEqual({
      code: "command_failed",
      message: "cannot read /v/x.mp4",
    });
  });
});
