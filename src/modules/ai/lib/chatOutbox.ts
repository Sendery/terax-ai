/**
 * Files another part of the app hands the AI chat's composer, such as a
 * drawing's recording. They wait here until a composer is mounted to take
 * them, then join its attachments like files the user picked.
 */
type Receiver = (files: File[]) => void;

const waiting: File[][] = [];
let receiver: Receiver | null = null;

export function queueChatFiles(files: File[]): void {
  if (!files.length) return;
  if (receiver) receiver(files);
  else waiting.push(files);
}

/** The composer takes queued files; returns the function that stops it. */
export function receiveChatFiles(next: Receiver): () => void {
  receiver = next;
  for (const files of waiting.splice(0)) next(files);
  return () => {
    if (receiver === next) receiver = null;
  };
}
