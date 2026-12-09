/**
 * Hands a recording to the Terax AI chat, in the main window: the GIF and
 * the last frame as images (as many as the chat's image limit allows) and
 * the transcript, action log and file paths as a text file. The chat opens
 * with them attached; nothing is sent until the user sends it.
 */
import { MAX_IMAGE_BYTES, MAX_TEXT_INLINE } from "@/modules/ai/lib/attachments";
import { queueChatFiles } from "@/modules/ai/lib/chatOutbox";
import { useChatStore } from "@/modules/ai/store/chatStore";
import { readRecordingFile } from "@/modules/sketch/recording/lib/files";
import {
  loadRecording,
  loadRecordingText,
} from "@/modules/sketch/recording/lib/load";
import {
  aiPrompt,
  RECORDING_FILES,
} from "@/modules/sketch/recording/lib/manifest";
import {
  aiImagePlan,
  attachmentName,
} from "@/modules/sketch/recording/lib/sendPlan";

export async function sendRecordingToAi(id: string): Promise<string[]> {
  const loaded = await loadRecording(id);
  const { entry, manifest } = loaded;
  const [gif, last, text] = await Promise.all([
    entry.files.gif ? readRecordingFile(id, RECORDING_FILES.gif) : null,
    entry.files.last ? readRecordingFile(id, RECORDING_FILES.last) : null,
    loadRecordingText(loaded),
  ]);
  const plan = aiImagePlan(
    gif?.length ?? null,
    last?.length ?? null,
    MAX_IMAGE_BYTES,
  );
  const files: File[] = [];
  if (gif && plan.gif)
    files.push(
      new File(
        [gif as Uint8Array<ArrayBuffer>],
        attachmentName(manifest.title, "gif"),
        { type: "image/gif" },
      ),
    );
  if (last && plan.png)
    files.push(
      new File(
        [last as Uint8Array<ArrayBuffer>],
        attachmentName(manifest.title, "png"),
        { type: "image/png" },
      ),
    );
  const budget = MAX_TEXT_INLINE - 1024;
  const body =
    text.length > budget ? `${text.slice(0, budget)}\n(cut short)\n` : text;
  files.push(
    new File([body], attachmentName(manifest.title, "txt"), {
      type: "text/plain",
    }),
  );
  const names = files.map((file) => file.name);
  queueChatFiles(files);
  useChatStore.getState().focusInput(aiPrompt(manifest, names));
  return names;
}
