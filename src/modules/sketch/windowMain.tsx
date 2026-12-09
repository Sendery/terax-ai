import "../../styles/globals.css";

import { isSketchId } from "@/modules/sketch/lib/ids";
import { liveSketch } from "@/modules/sketch/lib/live";
import { findCopy, sceneOfCopy } from "@/modules/sketch/lib/sceneCopies";
import { serveSketchRequests } from "@/modules/sketch/lib/sketchRpc";
import {
  SKETCH_REQUEST,
  type SketchWindowRequest,
} from "@/modules/sketch/lib/sketchWindow";
import type { SketchHost } from "@/modules/sketch/SketchCanvas";
import { ThemeProvider, useTheme } from "@/modules/theme";
import { emitTo } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import ReactDOM from "react-dom/client";
import { Toaster, toast } from "sonner";

const SketchCanvas = lazy(() => import("@/modules/sketch/SketchCanvas"));

const current = getCurrentWebviewWindow();
const sketchId = new URLSearchParams(window.location.search).get("id");

function send(request: SketchWindowRequest) {
  return emitTo("main", SKETCH_REQUEST, request);
}

const host: SketchHost = {
  openGraphx: (source) => {
    void send({ kind: "open-graphx", source }).catch(() =>
      toast.error("The main window did not take the diagram."),
    );
  },
  openMermaid: (source, title) => {
    void send({ kind: "open-mermaid", source, title }).catch(() =>
      toast.error("The main window did not take the diagram."),
    );
  },
};

/** A drawing in a window of its own; closing the window returns it to its tab. */
function DetachedSketch() {
  const { resolvedMode } = useTheme();
  const [title, setTitle] = useState("Drawing");
  const flush = useRef<(() => Promise<void>) | null>(null);

  // The main window sends agent reads, edits and imports here while the drawing is out.
  useEffect(() => {
    if (!isSketchId(sketchId)) return;
    return serveSketchRequests(sketchId, async (request) => {
      const live = liveSketch(sketchId);
      if (!live) throw new Error("The drawing is still loading in its window");
      if (request.kind === "flush") return live.flush();
      if (request.kind === "edit") return live.edit(request.ops);
      if (request.kind === "restore") {
        const copy = await findCopy(sketchId, request.copyId);
        if (!copy) throw new Error("That copy is no longer kept");
        return live.replace(sceneOfCopy(copy));
      }
      return live.addDiagram(request.text);
    });
  }, []);

  useEffect(() => {
    void current.title().then(setTitle, () => {});
    // Save before the window goes, whoever closes it; the tab then reloads it.
    const stop = current.onCloseRequested(async () => {
      await flush.current?.().catch(() => {});
    });
    return () => {
      void stop.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);

  if (!isSketchId(sketchId))
    return (
      <p className="p-4 text-sm text-muted-foreground">
        This window has no drawing.
      </p>
    );

  return (
    <Suspense
      fallback={
        <p className="p-4 text-xs text-muted-foreground">
          Loading the drawing…
        </p>
      }
    >
      <SketchCanvas
        sketchId={sketchId}
        title={title}
        theme={resolvedMode}
        host={host}
        onMessage={(text) => toast(text)}
        registerFlush={(save) => {
          flush.current = save;
        }}
        windowAction={{
          label: "Dock",
          run: (save) => {
            void save().then(() => current.close());
          },
        }}
      />
    </Suspense>
  );
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <ThemeProvider>
    <div className="h-screen w-screen overflow-hidden bg-background text-foreground">
      <DetachedSketch />
    </div>
    <Toaster position="bottom-center" />
  </ThemeProvider>,
);
