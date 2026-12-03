import type { RemoteUpload } from "@/modules/remote/lib/protocol";
import type { RemoteApi } from "@/modules/remote/web/api";
import { prepareImage } from "@/modules/remote/web/lib/images";

const IMAGE_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

/** The picked file's name with the extension of what is actually sent. */
export function sentImageName(name: string, mime: string): string {
  const ext = IMAGE_EXT[mime];
  const base = name.trim() || "image";
  if (!ext) return base;
  const stem = base.replace(/\.[A-Za-z0-9]{1,5}$/, "");
  return `${stem || "image"}.${ext}`;
}

/** Image types the phone can scale before sending; anything else goes as is. */
function scalable(type: string): boolean {
  return type in IMAGE_EXT && type !== "image/gif";
}

/**
 * A picked file, sent to the desktop for a terminal under its own name.
 * Photos are scaled to the size chat images get, since an agent reads them
 * the same way.
 */
export async function uploadForTerminal(
  api: RemoteApi,
  file: File,
): Promise<RemoteUpload> {
  if (scalable(file.type)) {
    const ready = await prepareImage(file);
    return api.upload(
      ready.blob,
      ready.mime,
      sentImageName(file.name, ready.mime),
    );
  }
  return api.upload(
    file,
    file.type || "application/octet-stream",
    file.name.trim() || "file",
  );
}
