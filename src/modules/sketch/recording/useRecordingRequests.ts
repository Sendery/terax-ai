import { serveRecordingRequests } from "@/modules/sketch/recording/lib/mainRequests";
import { isTauri } from "@tauri-apps/api/core";
import { useEffect } from "react";

/** In the main window: transcribes and sends recordings made in drawing windows. */
export function useRecordingRequests(): void {
  useEffect(() => (isTauri() ? serveRecordingRequests() : undefined), []);
}
