/**
 * Copies a recording from the window its drawing is in. The browser
 * clipboard cannot carry files, so the GIF and the audio go as their paths
 * in the text, beside the last frame as an image.
 */
import { readRecordingFile } from "@/modules/sketch/recording/lib/files";
import {
  loadRecording,
  loadRecordingText,
} from "@/modules/sketch/recording/lib/load";
import { RECORDING_FILES } from "@/modules/sketch/recording/lib/manifest";

/**
 * Must be called from the click that asks for it: the clipboard item is
 * made before any await, with promises for its contents, so WebKit still
 * counts the click as the gesture behind the write.
 */
export async function copyRecording(id: string): Promise<{ image: boolean }> {
  const loaded = loadRecording(id);
  const text = loaded.then(loadRecordingText);
  const png = loaded.then(({ entry }) =>
    entry.files.last
      ? readRecordingFile(id, RECORDING_FILES.last)
      : Promise.reject(new Error("No frame")),
  );
  // Settled here so a refusal surfaces from the write below, not as unhandled.
  png.catch(() => undefined);
  text.catch(() => undefined);
  try {
    if (typeof ClipboardItem === "undefined")
      throw new Error("No ClipboardItem");
    await navigator.clipboard.write([
      new ClipboardItem({
        "image/png": png.then(
          (bytes) =>
            new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/png" }),
        ),
        "text/plain": text.then(
          (value) => new Blob([value], { type: "text/plain" }),
        ),
      }),
    ]);
    return { image: true };
  } catch {
    await navigator.clipboard.writeText(await text);
    return { image: false };
  }
}
