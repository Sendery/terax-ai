/**
 * What the editor tab can show for a file it cannot open as text. WebKit,
 * WebView2 and WebKitGTK play these natively through the asset protocol;
 * other containers (mkv, avi) fall back to the binary placeholder, and
 * media.inspect still describes them.
 */
export type MediaPreviewKind = "image" | "video" | "audio" | "pdf";

const PREVIEW_EXTENSIONS: Readonly<Record<string, MediaPreviewKind>> = {
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  svg: "image",
  ico: "image",
  mp4: "video",
  m4v: "video",
  mov: "video",
  webm: "video",
  ogv: "video",
  ogg: "video",
  mp3: "audio",
  wav: "audio",
  flac: "audio",
  aac: "audio",
  m4a: "audio",
  oga: "audio",
  opus: "audio",
  aif: "audio",
  aiff: "audio",
  caf: "audio",
  pdf: "pdf",
};

/** Extensions media.inspect accepts; mirrors the Rust `media` module. */
export const INSPECTABLE_VIDEO_EXTENSIONS = [
  "mp4", "m4v", "mov", "qt", "webm", "mkv", "avi", "ogv", "mpg", "mpeg", "wmv", "flv", "3gp", "mts", "m2ts",
] as const;
export const INSPECTABLE_AUDIO_EXTENSIONS = [
  "mp3", "wav", "wave", "m4a", "aac", "flac", "ogg", "oga", "opus", "aif", "aiff", "caf", "wma",
] as const;

export function fileExtension(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function mediaPreviewKind(path: string): MediaPreviewKind | null {
  return PREVIEW_EXTENSIONS[fileExtension(path)] ?? null;
}

export function inspectableMediaKind(path: string): "video" | "audio" | null {
  const ext = fileExtension(path);
  if ((INSPECTABLE_VIDEO_EXTENSIONS as readonly string[]).includes(ext)) return "video";
  if ((INSPECTABLE_AUDIO_EXTENSIONS as readonly string[]).includes(ext)) return "audio";
  return null;
}
