/**
 * The choices the Stop dialog offers, and what each one sends.
 */
import type {
  ChangesChoice,
  SendTarget,
} from "@/modules/sketch/recording/lib/manifest";

export type ReviewChoice = {
  targets: SendTarget[];
  changes: ChangesChoice;
};

export const DEFAULT_CHOICE: ReviewChoice = {
  targets: ["ai"],
  changes: "permanent",
};

export function toggleTarget(
  choice: ReviewChoice,
  target: SendTarget,
  on: boolean,
): ReviewChoice {
  const rest = choice.targets.filter((value) => value !== target);
  const targets = on ? [...rest, target] : rest;
  // A stable order, so the button label does not depend on the clicks.
  return {
    ...choice,
    targets: (["ai", "clipboard"] as const).filter((t) => targets.includes(t)),
  };
}

export function confirmLabel(choice: ReviewChoice): string {
  const ai = choice.targets.includes("ai");
  const clipboard = choice.targets.includes("clipboard");
  if (ai && clipboard) return "Send and copy";
  if (ai) return "Send to Terax AI";
  if (clipboard) return "Copy";
  return "Keep recording";
}

/** What the chat gets, within its limit on image bytes per message. */
export function aiImagePlan(
  gifBytes: number | null,
  lastPngBytes: number | null,
  maxImageBytes: number,
): { gif: boolean; png: boolean } {
  const gif = gifBytes !== null && gifBytes > 0 && gifBytes <= maxImageBytes;
  const png =
    lastPngBytes !== null && lastPngBytes > 0 && lastPngBytes <= maxImageBytes;
  if (gif && png && gifBytes + lastPngBytes > maxImageBytes)
    return { gif: true, png: false };
  return { gif, png };
}

/** What the clipboard got, in words for the confirmation. */
export function clipboardSummary(image: boolean): string {
  return image
    ? "Copied the last frame as an image, with the transcript, the action log and the paths of the GIF and the audio as text."
    : "Copied the transcript, the action log and the paths of the GIF and the audio as text. The image could not be copied.";
}

/** A file name for an attachment made from the drawing's title. */
export function attachmentName(title: string, extension: string): string {
  const stem =
    title
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "drawing";
  return `${stem}-recording.${extension}`;
}
