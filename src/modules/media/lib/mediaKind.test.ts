import { describe, expect, it } from "vitest";
import { fileExtension, inspectableMediaKind, mediaPreviewKind } from "./mediaKind";

describe("media kinds", () => {
  it("reads the extension of the file name, not of a folder", () => {
    expect(fileExtension("/a.b/clip.MOV")).toBe("mov");
    expect(fileExtension("C:\\v.d\\clip")).toBe("");
    expect(fileExtension("/home/.bashrc")).toBe("");
  });

  it("previews what the webview can play and nothing else", () => {
    expect(mediaPreviewKind("/v/clip.mp4")).toBe("video");
    expect(mediaPreviewKind("/v/clip.M4V")).toBe("video");
    expect(mediaPreviewKind("/v/take.opus")).toBe("audio");
    expect(mediaPreviewKind("/v/shot.webp")).toBe("image");
    expect(mediaPreviewKind("/v/spec.pdf")).toBe("pdf");
    expect(mediaPreviewKind("/v/clip.mkv")).toBeNull();
    expect(mediaPreviewKind("/v/app.ts")).toBeNull();
  });

  it("inspects video and audio, never TypeScript or text", () => {
    expect(inspectableMediaKind("/v/clip.mkv")).toBe("video");
    expect(inspectableMediaKind("/v/clip.m2ts")).toBe("video");
    expect(inspectableMediaKind("/v/voice.WAV")).toBe("audio");
    expect(inspectableMediaKind("/v/app.ts")).toBeNull();
    expect(inspectableMediaKind("/v/notes.txt")).toBeNull();
    expect(inspectableMediaKind("/v/shot.png")).toBeNull();
  });
});
