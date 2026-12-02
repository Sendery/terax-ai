/** Images picked on the phone, made ready for the desktop's upload route. */

export const MAX_IMAGE_SIDE = 2000;
const SENDABLE = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

/** The size an image is drawn at so its longer side fits `max`. */
export function fitWithin(
  width: number,
  height: number,
  max: number = MAX_IMAGE_SIDE,
): { width: number; height: number; scaled: boolean } {
  const longest = Math.max(width, height);
  if (longest <= max || longest <= 0) return { width, height, scaled: false };
  const ratio = max / longest;
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
    scaled: true,
  };
}

export function isSendableImage(mime: string): boolean {
  return SENDABLE.has(mime);
}

/**
 * A photo straight from the camera is far larger than an agent needs: scale
 * it to 2000 px on its longer side and re-encode as JPEG. Small images in a
 * format the desktop takes go as they are; a GIF keeps its frames.
 */
export async function prepareImage(
  file: Blob,
): Promise<{ blob: Blob; mime: string }> {
  if (!file.type.startsWith("image/"))
    throw new Error("Only images can be attached");
  if (file.type === "image/gif") return { blob: file, mime: file.type };
  const bitmap = await createImageBitmap(file);
  try {
    const size = fitWithin(bitmap.width, bitmap.height);
    if (!size.scaled && isSendableImage(file.type))
      return { blob: file, mime: file.type };
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The image could not be prepared");
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.88),
    );
    if (!blob) throw new Error("The image could not be prepared");
    return { blob, mime: "image/jpeg" };
  } finally {
    bitmap.close();
  }
}
