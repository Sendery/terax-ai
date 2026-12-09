import { invoke } from "@tauri-apps/api/core";
import { checkReadableCanonical } from "@/modules/ai/lib/security";
import {
  INSPECTABLE_AUDIO_EXTENSIONS,
  INSPECTABLE_VIDEO_EXTENSIONS,
  inspectableMediaKind,
} from "./mediaKind";

export const MEDIA_INSPECT_DEFAULT_FRAMES = 6;
export const MEDIA_INSPECT_MAX_FRAMES = 16;

export type MediaInspectRequest = {
  path: string;
  frames?: number;
  inline?: boolean;
};

/** What the Rust `media_inspect` command answers. */
export type MediaReport = {
  path: string;
  kind: "video" | "audio";
  bytes: number;
  container?: string;
  durationSeconds?: number;
  bitRate?: number;
  video?: {
    codec?: string;
    width?: number;
    height?: number;
    fps?: number;
    frameCount?: number;
    rotation?: number;
  };
  audio?: { codec?: string; sampleRate?: number; channels?: number };
  frames: { timeSeconds: number; path: string }[];
  sheet?: { path: string; columns: number; rows: number; bytes: number };
  tools: { ffprobe: boolean; ffmpeg: boolean };
  notes: string[];
};

export type MediaInspectResult = MediaReport & { mcpImage?: string };

export type MediaNative = {
  canonicalize: (path: string) => Promise<string>;
  inspect: (path: string, frames: number) => Promise<MediaReport>;
};

const native: MediaNative = {
  canonicalize: (path) => invoke<string>("fs_canonicalize", { path }),
  inspect: (path, frames) => invoke<MediaReport>("media_inspect", { path, frames }),
};

function failed(message: string): { code: "command_failed"; message: string } {
  return { code: "command_failed", message };
}

function isAbsolute(path: string): boolean {
  return path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path);
}

/**
 * Metadata, evenly spaced frames and one contact sheet of a video, so an
 * agent can see a file it cannot read as text. The secret-path deny-list
 * applies before anything is read; the contact sheet is offered to an MCP
 * client inline unless `inline` is false.
 */
export async function inspectMedia(
  request: MediaInspectRequest,
  deps: MediaNative = native,
): Promise<MediaInspectResult> {
  const { path } = request;
  if (!isAbsolute(path)) throw failed("media.inspect needs an absolute path.");
  if (!inspectableMediaKind(path)) {
    throw failed(
      `Not a video or audio file media.inspect reads (expected one of: ${[
        ...INSPECTABLE_VIDEO_EXTENSIONS,
        ...INSPECTABLE_AUDIO_EXTENSIONS,
      ].join(", ")}). Open other files with tab.openFile.`,
    );
  }
  const safety = await checkReadableCanonical(path, deps.canonicalize);
  if (!safety.ok) throw failed(safety.reason);
  const frames = Math.min(
    Math.max(Math.trunc(request.frames ?? MEDIA_INSPECT_DEFAULT_FRAMES), 1),
    MEDIA_INSPECT_MAX_FRAMES,
  );
  let report: MediaReport;
  try {
    report = await deps.inspect(safety.canonical, frames);
  } catch (error) {
    throw failed(
      typeof error === "string" && error
        ? error
        : error instanceof Error
          ? error.message
          : "Terax could not inspect the file.",
    );
  }
  if (request.inline === false || !report.sheet) return report;
  return { ...report, mcpImage: report.sheet.path };
}
