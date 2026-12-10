import { fileExtension } from "@/modules/media/lib/mediaKind";
import { isLoopbackPreviewUrl } from "@/modules/preview/previewUrl";
import type { NativeLinkTarget } from "@/modules/terminal/gl/nativeLinks";
import type { TerminalFileLocation } from "@/modules/terminal/lib/fileLinks";

/**
 * Where a link or path clicked in a terminal opens when Terax can show it:
 * beside the terminal's tab, in a tab of its own, or always with the
 * operating system's default app.
 */
export const TERMINAL_LINK_LAYOUTS = ["beside", "tab", "system"] as const;
export type TerminalLinkLayout = (typeof TERMINAL_LINK_LAYOUTS)[number];

export function isTerminalLinkLayout(value: unknown): value is TerminalLinkLayout {
  return (
    typeof value === "string" &&
    (TERMINAL_LINK_LAYOUTS as readonly string[]).includes(value)
  );
}

/** A plain click follows the setting; the rest name where it goes. */
export type TerminalLinkIntent = "click" | "beside" | "tab" | "system";

export type TerminalLinkRequest = {
  target: NativeLinkTarget;
  intent: TerminalLinkIntent;
};

/**
 * Files Terax has no viewer for. Anything else opens in the editor tab,
 * which shows text, Markdown, HTML, Mermaid and GraphX, plays video and
 * audio, shows images and PDF, and says so when a file is binary.
 */
const SYSTEM_ONLY_EXTENSIONS: ReadonlySet<string> = new Set([
  // Archives and packages.
  "zip", "tar", "gz", "tgz", "bz2", "tbz", "xz", "txz", "zst", "7z", "rar", "jar", "war",
  "dmg", "iso", "pkg", "mpkg", "exe", "msi", "deb", "rpm", "apk", "aab", "ipa", "appimage",
  // Office and documents.
  "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "rtf", "pages",
  "numbers", "key", "epub",
  // Images, video and audio the viewer cannot decode.
  "psd", "ai", "sketch", "fig", "xd", "heic", "heif", "tif", "tiff", "bmp", "raw", "cr2",
  "nef", "dng", "mkv", "avi", "wmv", "flv", "mpg", "mpeg", "3gp", "mts", "m2ts", "wma",
  // Fonts and databases.
  "ttf", "otf", "woff", "woff2", "sqlite", "sqlite3", "db",
]);

/** Terax has its own view: the editor's viewers, or a loopback web preview. */
export function teraxShows(target: NativeLinkTarget): boolean {
  if (target.kind === "url") return isLoopbackPreviewUrl(target.url);
  return !SYSTEM_ONLY_EXTENSIONS.has(fileExtension(target.path));
}

export type TerminalLinkPlacement = "beside" | "tab";

export type TerminalLinkPlan =
  | {
      kind: "file";
      path: string;
      location?: TerminalFileLocation;
      placement: TerminalLinkPlacement;
    }
  | { kind: "preview"; url: string; placement: TerminalLinkPlacement }
  | { kind: "system-file"; path: string }
  | { kind: "system-url"; url: string };

export function planTerminalLink(
  { target, intent }: TerminalLinkRequest,
  layout: TerminalLinkLayout,
): TerminalLinkPlan {
  const wanted = intent === "click" ? layout : intent;
  if (wanted === "system" || !teraxShows(target))
    return target.kind === "url"
      ? { kind: "system-url", url: target.url }
      : { kind: "system-file", path: target.path };
  if (target.kind === "url")
    return { kind: "preview", url: target.url, placement: wanted };
  return {
    kind: "file",
    path: target.path,
    ...(target.location ? { location: target.location } : {}),
    placement: wanted,
  };
}

/** Shift-click opens in a tab of its own whatever the setting says. */
export function clickIntent(event: { shiftKey?: boolean }): TerminalLinkIntent {
  return event.shiftKey ? "tab" : "click";
}

export function linkLabel(target: NativeLinkTarget): string {
  if (target.kind === "url") return target.url;
  const { location } = target;
  if (!location) return target.path;
  return `${target.path}:${location.line}${location.column ? `:${location.column}` : ""}`;
}

/** The tooltip line under a hovered link saying what a click does. */
export function linkHint(
  target: NativeLinkTarget,
  layout: TerminalLinkLayout,
): string {
  if (layout === "system" || !teraxShows(target))
    return target.kind === "url" && /^https?:/i.test(target.url)
      ? "Click to open in the browser"
      : "Click to open with the default app";
  return layout === "beside"
    ? "Click to open beside, Shift-click in a new tab"
    : "Click to open in a new tab";
}

/** What the system action is called for this target in a menu. */
export function systemOpenLabel(target: NativeLinkTarget): string {
  return target.kind === "url" && /^https?:/i.test(target.url)
    ? "Open in browser"
    : "Open with system default";
}
