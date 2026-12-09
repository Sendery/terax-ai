import { audioFileName } from "@/modules/ai/lib/stt";
import { describe, expect, it } from "vitest";

describe("audioFileName", () => {
  it("names the upload after what the bytes are", () => {
    expect(audioFileName("audio/wav")).toBe("audio.wav");
    expect(audioFileName("audio/webm;codecs=opus")).toBe("audio.webm");
    expect(audioFileName("audio/ogg; codecs=opus")).toBe("audio.ogg");
    expect(audioFileName("audio/mp4")).toBe("audio.m4a");
  });

  it("keeps the old name when the type is unknown or missing", () => {
    expect(audioFileName("")).toBe("audio.webm");
    expect(audioFileName("application/octet-stream")).toBe("audio.webm");
  });
});
