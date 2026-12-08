// WebKitGTK can't read external copies, so the native plugin is Linux-only and
// lazy-loaded to keep it out of the mac/win bundle.
const IS_LINUX =
  typeof navigator !== "undefined" &&
  /Linux/.test(navigator.userAgent) &&
  !/Android/.test(navigator.userAgent);

function webClipboard(): Clipboard | null {
  if (typeof navigator === "undefined") return null;
  return navigator.clipboard ?? null;
}

export async function readTerminalClipboard(): Promise<string> {
  if (IS_LINUX) {
    try {
      const { readText } = await import("@tauri-apps/plugin-clipboard-manager");
      return await readText();
    } catch {}
  }
  try {
    return (await webClipboard()?.readText()) ?? "";
  } catch {
    return "";
  }
}

const PASTE_IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
];

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result ?? "");
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Quote a path the way a shell and the agent CLIs read it back. */
export function quotePastedPath(path: string): string {
  return /[\s"'&()^;]/.test(path) ? `"${path}"` : path;
}

/**
 * Save an image blob to a temp file and return its path, ready to paste: a
 * terminal only carries text, and Claude Code, Codex and friends attach an
 * image path pasted into their prompt.
 */
export async function stageTerminalImage(blob: Blob): Promise<string | null> {
  const type = blob.type.toLowerCase();
  if (!PASTE_IMAGE_TYPES.includes(type)) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  const path = await invoke<string>("terminal_stage_clipboard_image", {
    mediaType: type,
    data: await blobToBase64(blob),
  });
  return quotePastedPath(path);
}

async function readClipboardImagePath(): Promise<string> {
  const clipboard = webClipboard();
  if (typeof clipboard?.read !== "function") return "";
  try {
    for (const item of await clipboard.read()) {
      const type = PASTE_IMAGE_TYPES.find((t) => item.types.includes(t));
      if (!type) continue;
      return (await stageTerminalImage(await item.getType(type))) ?? "";
    }
  } catch {}
  return "";
}

/** Text from the clipboard, or the path of a saved copy of its image. */
export async function readTerminalPaste(): Promise<string> {
  const text = await readTerminalClipboard();
  if (text) return text;
  return readClipboardImagePath();
}

export async function writeTerminalClipboard(
  text: string,
  current: () => boolean = () => true,
): Promise<void> {
  if (!current()) return;
  if (IS_LINUX) {
    try {
      const { writeText } = await import(
        "@tauri-apps/plugin-clipboard-manager"
      );
      if (!current()) return;
      await writeText(text);
      return;
    } catch {}
  }
  try {
    if (!current()) return;
    await webClipboard()?.writeText(text);
  } catch {}
}

/** Called directly by a copy gesture; the payload may arrive from native IPC. */
export function writeDeferredTerminalClipboard(
  read: () => Promise<string>,
  current: () => boolean,
): Promise<void> {
  const text = Promise.resolve()
    .then(read)
    .then((value) => {
      if (!current()) throw new Error("Block output is no longer available.");
      return value;
    });
  // A synchronous clipboard rejection must not orphan a later payload failure.
  void text.catch(() => {});
  if (IS_LINUX) {
    return text.then(async (value) => {
      const { writeText } = await import(
        "@tauri-apps/plugin-clipboard-manager"
      );
      if (!current()) throw new Error("Block output is no longer available.");
      await writeText(value);
    });
  }
  const clipboard = webClipboard();
  if (!clipboard) return Promise.reject(new Error("Clipboard is unavailable."));
  if (
    typeof ClipboardItem !== "undefined" &&
    typeof clipboard.write === "function"
  ) {
    const payload = text.then(
      (value) => new Blob([value], { type: "text/plain" }),
    );
    void payload.catch(() => {});
    try {
      return clipboard.write([new ClipboardItem({ "text/plain": payload })]);
    } catch (error) {
      return Promise.reject(error);
    }
  }
  return text.then((value) => clipboard.writeText(value));
}
