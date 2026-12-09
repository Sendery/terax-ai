import { toast } from "sonner";
import type { Notice } from "./report";

/**
 * Shows a restore notice. Warnings stay until dismissed: they describe state
 * the user may want back, and the full list is in `session.status`.
 */
export function showNotice(notice: Notice | null, id: string): void {
  if (!notice) return;
  const options = {
    id,
    description: notice.lines.length ? notice.lines.join("\n") : undefined,
    duration: notice.tone === "warning" ? Number.POSITIVE_INFINITY : 8000,
    closeButton: true,
  };
  try {
    if (notice.tone === "warning") toast.warning(notice.title, options);
    else toast(notice.title, options);
  } catch {
    // A notice that cannot show must never fail the restore it describes.
  }
}
