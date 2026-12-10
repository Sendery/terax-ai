import { openExternalUrl } from "@/lib/external-link";
import { samePreviewUrl } from "@/modules/preview/previewUrl";
import { usePreferencesStore } from "@/modules/settings/preferences";
import type { Tab } from "@/modules/tabs";
import type { OpenPlacement } from "@/modules/tabs/lib/openBeside";
import { leafIds } from "@/modules/terminal/lib/panes";
import type { TerminalFileLocation } from "@/modules/terminal/lib/fileLinks";
import {
  planTerminalLink,
  type TerminalLinkLayout,
  type TerminalLinkPlacement,
  type TerminalLinkRequest,
} from "@/modules/terminal/lib/linkRouting";
import { errorText } from "@/modules/terminal/lib/openErrors";
import {
  isSystemOpenRefusal,
  openPathWithSystem,
} from "@/modules/terminal/lib/systemOpen";
import { type RefObject, useCallback } from "react";
import { toast } from "sonner";

export type TerminalLinkDeps = {
  tabsRef: RefObject<Tab[]>;
  /** Opens (or focuses) the file's tab, hands its id to `place`, then jumps
   *  to `location` once the editor is on screen. */
  openFileAt: (
    path: string,
    location: TerminalFileLocation | undefined,
    place: (tabId: number) => void,
  ) => void;
  openPreviewTab: (url: string) => number;
  placeUserView: (
    anchorTabId: number | null,
    viewId: number,
    label: string,
    placement: TerminalLinkPlacement,
  ) => OpenPlacement;
};

const CONFIRM_DURATION_MS = 12_000;

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

async function openWithSystem(path: string): Promise<boolean> {
  const fail = (cause: unknown) =>
    toast.error(`Could not open ${baseName(path)}`, {
      description: errorText(cause),
    });
  try {
    await openPathWithSystem(path);
    return true;
  } catch (cause) {
    if (!isSystemOpenRefusal(cause) || cause.code !== "confirm") {
      fail(cause);
      return false;
    }
    toast(`Open ${baseName(path)} with the system?`, {
      description: `${cause.message} A click never runs it on its own.`,
      duration: CONFIRM_DURATION_MS,
      action: {
        label: "Open",
        onClick: () => void openPathWithSystem(path, true).catch(fail),
      },
    });
    return false;
  }
}

/**
 * What a link or path activated in a terminal does: a file Terax can show
 * opens in its editor or viewer and a localhost page in a web preview, beside
 * the terminal's tab or in a tab; anything else goes to the system. The
 * decision is the pure `planTerminalLink`; this resolves the tab and commits.
 * Resolves true when the target left the app, so the pane takes focus back.
 */
export async function openTerminalLink(
  { tabsRef, openFileAt, openPreviewTab, placeUserView }: TerminalLinkDeps,
  layout: TerminalLinkLayout,
  leafId: number,
  request: TerminalLinkRequest,
): Promise<boolean> {
  const plan = planTerminalLink(request, layout);
  const anchorTabId =
    tabsRef.current.find(
      (t) => t.kind === "terminal" && leafIds(t.paneTree).includes(leafId),
    )?.id ?? null;
  switch (plan.kind) {
    case "file":
      openFileAt(plan.path, plan.location, (tabId) =>
        placeUserView(anchorTabId, tabId, baseName(plan.path), plan.placement),
      );
      return false;
    case "preview": {
      const existing = tabsRef.current.find(
        (t) => t.kind === "preview" && samePreviewUrl(t.url, plan.url),
      );
      const tabId = existing?.id ?? openPreviewTab(plan.url);
      placeUserView(anchorTabId, tabId, plan.url, plan.placement);
      return false;
    }
    case "system-url":
      await openExternalUrl(plan.url);
      return true;
    case "system-file":
      return openWithSystem(plan.path);
  }
}

export function useTerminalLinks({
  tabsRef,
  openFileAt,
  openPreviewTab,
  placeUserView,
}: TerminalLinkDeps) {
  return useCallback(
    (leafId: number, request: TerminalLinkRequest) =>
      openTerminalLink(
        { tabsRef, openFileAt, openPreviewTab, placeUserView },
        usePreferencesStore.getState().terminalLinkLayout,
        leafId,
        request,
      ),
    [tabsRef, openFileAt, openPreviewTab, placeUserView],
  );
}
