import { Button } from "@/components/ui/button";
import {
  detachSketch,
  dockSketch,
  SKETCH_CLOSED,
  SKETCH_REQUEST,
  type SketchWindowRequest,
  sketchWindowClosed,
  useDetachedSketches,
} from "@/modules/sketch/lib/sketchWindow";
import { useRecordingRequests } from "@/modules/sketch/recording/useRecordingRequests";
import type { SketchHost } from "@/modules/sketch/SketchCanvas";
import type { SketchTab, Tab } from "@/modules/tabs";
import { LinkedTabPane, useLinkedTabs } from "@/modules/tabs/LinkedTabPane";
import { linkedSide } from "@/modules/tabs/lib/linkedTabs";
import { labelFor } from "@/modules/tabs/lib/tabLabel";
import { useTheme } from "@/modules/theme";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { lazy, Suspense, useEffect, useRef } from "react";
import { toast } from "sonner";

// Excalidraw is about 2.5 MB of script: it loads the first time a drawing opens.
const SketchCanvas = lazy(() => import("@/modules/sketch/SketchCanvas"));

type Props = {
  tabs: Tab[];
  activeId: number | null;
  host: SketchHost;
};

/** Listens for drawing windows: their requests and their closing. */
function useSketchWindows(host: SketchHost) {
  const hostRef = useRef(host);
  hostRef.current = host;
  useEffect(() => {
    if (!isTauri()) return;
    // The same window-scoped listening as the Agent Flow window bridge.
    const main = getCurrentWebviewWindow();
    const subscriptions = [
      main.listen<string>(SKETCH_CLOSED, ({ payload }) =>
        sketchWindowClosed(payload),
      ),
      main.listen<SketchWindowRequest>(SKETCH_REQUEST, ({ payload }) => {
        try {
          if (payload.kind === "open-graphx")
            hostRef.current.openGraphx(payload.source);
          else if (payload.kind === "open-mermaid")
            hostRef.current.openMermaid(payload.source, payload.title);
        } catch (error) {
          toast.error(error instanceof Error ? error.message : String(error));
        }
      }),
    ];
    return () => {
      for (const subscription of subscriptions)
        void subscription.then((stop) => stop()).catch(() => {});
    };
  }, []);
}

/**
 * The drawing in front, and the one beside it in a linked pair. Only those
 * are mounted: Excalidraw keeps its whole scene in memory, and each drawing
 * reloads from its store file in a moment.
 */
export function SketchStack({ tabs, activeId, host }: Props) {
  useSketchWindows(host);
  useRecordingRequests();
  const { resolvedMode } = useTheme();
  const detached = useDetachedSketches((state) => state.ids);
  const link = useLinkedTabs()?.link;
  const shown = tabs.filter(
    (tab): tab is SketchTab =>
      tab.kind === "sketch" &&
      (tab.id === activeId || !!linkedSide(link, tab.id)),
  );
  if (shown.length === 0) return null;
  return (
    <div className="relative h-full w-full">
      {shown.map((tab) => (
        <LinkedTabPane key={tab.id} tabId={tab.id} active={tab.id === activeId}>
          {detached.has(tab.sketchId) ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
              <p>This drawing is open in its own window.</p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void dockSketch(tab.sketchId)}
              >
                Bring it back
              </Button>
            </div>
          ) : (
            <SketchView tab={tab} theme={resolvedMode} host={host} />
          )}
        </LinkedTabPane>
      ))}
    </div>
  );
}

function SketchView({
  tab,
  theme,
  host,
}: {
  tab: SketchTab;
  theme: "light" | "dark";
  host: SketchHost;
}) {
  const title = labelFor(tab);
  return (
    <Suspense
      fallback={
        <p className="p-4 text-xs text-muted-foreground">
          Loading the drawing…
        </p>
      }
    >
      <SketchCanvas
        key={tab.sketchId}
        sketchId={tab.sketchId}
        title={title}
        theme={theme}
        host={host}
        onMessage={(text) => toast(text)}
        windowAction={
          isTauri()
            ? {
                label: "Detach",
                run: (flush) => {
                  detachSketch(tab.sketchId, title, flush).catch(() =>
                    toast.error(
                      "The drawing could not open in a separate window.",
                    ),
                  );
                },
              }
            : undefined
        }
      />
    </Suspense>
  );
}
