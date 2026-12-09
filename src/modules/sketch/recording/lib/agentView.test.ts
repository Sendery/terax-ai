import {
  AGENT_TEXT_MAX_CHARS,
  isRecordingId,
  recordingDetail,
  recordingSummary,
} from "@/modules/sketch/recording/lib/agentView";
import type { RecordingEntry } from "@/modules/sketch/recording/lib/files";
import type { RecordingManifest } from "@/modules/sketch/recording/lib/manifest";
import { describe, expect, it } from "vitest";

const manifest: RecordingManifest = {
  version: 1,
  status: "ready",
  id: "rec-1-2-3",
  sketchId: "4f1c0e6e-0000-4000-8000-000000000000",
  title: "Checkout",
  startedAt: "2026-12-09T10:00:00.000Z",
  durationMs: 42_000,
  gif: { frames: 12, width: 960, height: 540, bytes: 300_000 },
  frameTimes: [0, 800],
  audio: { durationMs: 41_000, startMs: 600, sampleRate: 16_000 },
  segments: [{ startMs: 1000, endMs: 4000 }],
  transcript: { state: "done", engine: "Rumble 2 Flash" },
  actions: { count: 7, dropped: 0 },
  changes: null,
  sentTo: ["ai"],
};

const entry: RecordingEntry = {
  id: "rec-1-2-3",
  dir: "/cache/sketch-recordings/rec-1-2-3",
  manifest,
  files: { gif: "/cache/sketch-recordings/rec-1-2-3/recording.gif" },
  bytes: 512_000,
};

describe("recordings for agents", () => {
  it("accepts only recording ids", () => {
    expect(isRecordingId("rec-1765280000-123456789-4242")).toBe(true);
    expect(isRecordingId("rec-1-2-3/../x")).toBe(false);
    expect(isRecordingId("../rec-1-2-3")).toBe(false);
  });

  it("summarises a recording, and an unfinished one as such", () => {
    expect(recordingSummary(entry)).toMatchObject({
      recordingId: "rec-1-2-3",
      state: "ready",
      title: "Checkout",
      frames: 12,
      sound: true,
      transcript: "done",
      changes: "permanent",
    });
    expect(recordingSummary({ ...entry, manifest: null })).toEqual({
      recordingId: "rec-1-2-3",
      state: "unfinished",
      bytes: 512_000,
    });
  });

  it("returns the paths the listing found and cuts long texts", () => {
    const long = "x".repeat(AGENT_TEXT_MAX_CHARS + 10);
    const detail = recordingDetail(entry, {
      transcript: "[0:01] Hello\n",
      actions: long,
    });
    expect(detail.paths).toEqual(entry.files);
    expect(detail.transcriptText).toBe("[0:01] Hello\n");
    expect(detail.transcriptTruncated).toBe(false);
    expect(detail.actionLog).toHaveLength(AGENT_TEXT_MAX_CHARS);
    expect(detail.actionLogTruncated).toBe(true);
    expect(detail.frameTimesMs).toEqual([0, 800]);
  });
});
