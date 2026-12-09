import "@excalidraw/excalidraw/index.css";
import "@/modules/sketch/lib/excalidrawAssets";
import "./sketch.css";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  diagramToGraphx,
  diagramToMermaid,
  extractDiagram,
  type SketchElement,
} from "@/modules/sketch/lib/diagram";
import { prepareReplacement } from "@/modules/sketch/lib/excalidrawShell";
import {
  diagramShapes,
  placeRightOf,
} from "@/modules/sketch/lib/importDiagram";
import {
  graphxLibrary,
  type LibraryItemLike,
  loadUserLibrary,
  saveUserLibrary,
} from "@/modules/sketch/lib/library";
import { registerLiveSketch, type SceneData } from "@/modules/sketch/lib/live";
import { pickCanvas } from "@/modules/sketch/lib/sceneCopies";
import { parseEditOps } from "@/modules/sketch/lib/sceneEdit";
import type { SceneElement } from "@/modules/sketch/lib/sceneTypes";
import { restoreSketch } from "@/modules/sketch/lib/sketchAccess";
import {
  computeEdit,
  type EditOutcome,
  outcomeOf,
  readEditImages,
} from "@/modules/sketch/lib/sketchEditing";
import {
  loadScene,
  type StoredScene,
  saveScene,
  sceneToStore,
} from "@/modules/sketch/lib/store";
import SketchRecorder from "@/modules/sketch/recording/SketchRecorder";
import {
  CaptureUpdateAction,
  Excalidraw,
  hashElementsVersion,
  MainMenu,
} from "@excalidraw/excalidraw";
import type {
  AppState,
  BinaryFileData,
  BinaryFiles,
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
  LibraryItems,
} from "@excalidraw/excalidraw/types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const SAVE_DELAY_MS = 600;
const LIBRARY_SAVE_DELAY_MS = 400;
/** An agent edit recomputed when the user changes the drawing meanwhile. */
const EDIT_ATTEMPTS = 3;

/** What the drawing asks of the window it lives in. */
export type SketchHost = {
  openGraphx: (source: string) => void;
  openMermaid: (source: string, title: string) => void;
  /** Diagrams open in other tabs, offered by the import dialog. */
  diagramSources?: () => { label: string; source: string }[];
};

export type SketchWindowAction = {
  label: string;
  /** Called with a save of the current drawing that it can await first. */
  run: (flush: () => Promise<void>) => void;
};

type Props = {
  sketchId: string;
  title: string;
  theme: "light" | "dark";
  host: SketchHost;
  windowAction?: SketchWindowAction;
  onMessage?: (text: string) => void;
  /** Hands out the save of pending changes, for a window about to close. */
  registerFlush?: (flush: () => Promise<void>) => void;
};

type Latest = {
  elements: readonly SketchElement[];
  appState: AppState;
  files: BinaryFiles;
};

function sceneSignature(latest: Latest): string {
  const { appState } = latest;
  return [
    hashElementsVersion(
      latest.elements as Parameters<typeof hashElementsVersion>[0],
    ),
    Object.keys(latest.files).length,
    appState.viewBackgroundColor,
    appState.gridModeEnabled,
    Math.round(appState.scrollX),
    Math.round(appState.scrollY),
    appState.zoom.value.toFixed(3),
  ].join(":");
}

async function copyText(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
}

/** One Excalidraw drawing, saved to its store file as it changes. */
export default function SketchCanvas({
  sketchId,
  title,
  theme,
  host,
  windowAction,
  onMessage,
  registerFlush,
}: Props) {
  const api = useRef<ExcalidrawImperativeAPI | null>(null);
  const latest = useRef<Latest | null>(null);
  const saved = useRef<string | null>(null);
  const ready = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const libraryBaseline = useRef<Set<string> | null>(null);
  const libraryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const initialData = useMemo<Promise<ExcalidrawInitialDataState | null>>(
    () =>
      Promise.all([
        loadScene(sketchId),
        loadUserLibrary(),
        // The drawing opens even when the GraphX items cannot be made.
        graphxLibrary().catch(() => [] as LibraryItemLike[]),
      ]).then(
        ([scene, userItems, graphxItems]) => {
          ready.current = true;
          libraryBaseline.current = new Set(userItems.map((item) => item.id));
          const libraryItems = [
            ...userItems,
            ...graphxItems,
          ] as unknown as ExcalidrawInitialDataState["libraryItems"];
          if (!scene) return { libraryItems };
          return {
            elements: scene.elements as ExcalidrawInitialDataState["elements"],
            appState: scene.appState as ExcalidrawInitialDataState["appState"],
            files: scene.files as BinaryFiles,
            libraryItems,
          };
        },
        (error: unknown) => {
          // Never save over a drawing that failed to load.
          setLoadError(
            error instanceof Error
              ? error.message
              : "The drawing could not be read.",
          );
          return null;
        },
      ),
    [sketchId],
  );

  const flush = useCallback(async () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const current = latest.current;
    if (!ready.current || !current) return;
    const signature = sceneSignature(current);
    if (signature === saved.current) return;
    const scene: StoredScene = sceneToStore({
      elements: current.elements,
      appState: current.appState as unknown as Record<string, unknown>,
      files: current.files as unknown as Record<string, unknown>,
    });
    saved.current = signature;
    try {
      await saveScene(sketchId, scene);
    } catch (error) {
      saved.current = null;
      onMessage?.(
        error instanceof Error
          ? `The drawing was not saved: ${error.message}`
          : "The drawing was not saved.",
      );
    }
  }, [sketchId, onMessage]);

  const onChange = useCallback(
    (elements: readonly unknown[], appState: AppState, files: BinaryFiles) => {
      latest.current = {
        elements: elements as readonly SketchElement[],
        appState,
        files,
      };
      if (!ready.current) return;
      if (saved.current === null) {
        // The first change is the loaded scene itself.
        saved.current = sceneSignature(latest.current);
        return;
      }
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    [flush],
  );

  // The user's own library items are kept for every drawing; GraphX items are not saved.
  const pendingLibrary = useRef<LibraryItems | null>(null);
  const saveLibrary = useCallback(() => {
    const baseline = libraryBaseline.current;
    const items = pendingLibrary.current;
    if (libraryTimer.current) clearTimeout(libraryTimer.current);
    libraryTimer.current = null;
    pendingLibrary.current = null;
    if (!baseline || !items) return;
    saveUserLibrary(baseline, items as unknown as LibraryItemLike[]).then(
      (saved) => {
        libraryBaseline.current = saved;
      },
      (error: unknown) =>
        onMessage?.(
          error instanceof Error
            ? `The library was not saved: ${error.message}`
            : "The library was not saved.",
        ),
    );
  }, [onMessage]);

  const onLibraryChange = useCallback(
    (items: LibraryItems) => {
      if (!libraryBaseline.current) return;
      pendingLibrary.current = items;
      if (libraryTimer.current) clearTimeout(libraryTimer.current);
      libraryTimer.current = setTimeout(saveLibrary, LIBRARY_SAVE_DELAY_MS);
    },
    [saveLibrary],
  );

  // A library change still waiting is saved when the drawing goes away.
  useEffect(() => () => saveLibrary(), [saveLibrary]);

  useEffect(() => registerFlush?.(flush), [registerFlush, flush]);

  // Save what is pending when the canvas goes away or the window unloads.
  useEffect(() => {
    const onUnload = () => void flush();
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      void flush();
    };
  }, [flush]);

  const getApi = useCallback(() => api.current, []);

  const diagram = useCallback(() => {
    const elements = (api.current?.getSceneElements() ??
      []) as readonly SketchElement[];
    return extractDiagram(elements);
  }, []);

  const report = useCallback(
    (action: () => void | Promise<void>) => {
      Promise.resolve()
        .then(action)
        .catch((error: unknown) =>
          onMessage?.(error instanceof Error ? error.message : String(error)),
        );
    },
    [onMessage],
  );

  const importDiagram = useCallback(async (text: string): Promise<number> => {
    const excalidraw = api.current;
    if (!excalidraw) throw new Error("The drawing is still loading.");
    const shapes = await diagramShapes(text);
    const existing = excalidraw.getSceneElementsIncludingDeleted();
    // New shapes go to the right of what is already drawn.
    const placed = placeRightOf(
      existing.filter((element) => !element.isDeleted),
      shapes.elements,
    ) as unknown as typeof existing;
    if (shapes.files.length) excalidraw.addFiles(shapes.files);
    excalidraw.updateScene({
      elements: [...existing, ...placed],
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    excalidraw.scrollToContent(placed, { fitToContent: true, animate: true });
    return placed.length;
  }, []);

  const applyEdit = useCallback(async (text: string): Promise<EditOutcome> => {
    const ops = parseEditOps(text);
    const images = await readEditImages(ops);
    for (let attempt = 0; attempt < EDIT_ATTEMPTS; attempt++) {
      const excalidraw = api.current;
      if (!excalidraw) throw new Error("The drawing is still loading.");
      const before = excalidraw.getSceneElementsIncludingDeleted();
      const version = hashElementsVersion(before);
      const { elements, result } = await computeEdit(
        before as unknown as SceneElement[],
        ops,
        images,
      );
      const now = api.current;
      if (!now) throw new Error("The drawing closed during the edit.");
      // The user drew meanwhile: compute again from what is there now.
      if (
        hashElementsVersion(now.getSceneElementsIncludingDeleted()) !== version
      )
        continue;
      if (images.size)
        now.addFiles(
          [...images.values()].map(
            (image) => image.file,
          ) as unknown as BinaryFileData[],
        );
      now.updateScene({
        elements: elements as unknown as Parameters<
          ExcalidrawImperativeAPI["updateScene"]
        >[0]["elements"],
        ...(Object.keys(result.appState).length
          ? { appState: { ...now.getAppState(), ...result.appState } }
          : {}),
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      return outcomeOf(result);
    }
    throw new Error("The drawing kept changing; try the edit again.");
  }, []);

  const replaceScene = useCallback(async (scene: SceneData) => {
    const excalidraw = api.current;
    if (!excalidraw) throw new Error("The drawing is still loading.");
    const elements = await prepareReplacement(
      scene.elements,
      excalidraw.getSceneElementsIncludingDeleted() as unknown as SceneElement[],
    );
    const files = Object.values(scene.files) as BinaryFileData[];
    if (files.length) excalidraw.addFiles(files);
    excalidraw.updateScene({
      elements: elements as unknown as Parameters<
        ExcalidrawImperativeAPI["updateScene"]
      >[0]["elements"],
      appState: { ...excalidraw.getAppState(), ...pickCanvas(scene.appState) },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  }, []);

  // Agents reach the drawing on screen through its id (sketch.* commands).
  useEffect(
    () =>
      registerLiveSketch(sketchId, {
        elements: () =>
          (api.current?.getSceneElements() ?? []) as readonly SketchElement[],
        scene: () => {
          const excalidraw = api.current;
          if (!excalidraw) throw new Error("The drawing is still loading.");
          const appState = excalidraw.getAppState();
          return {
            elements:
              excalidraw.getSceneElements() as unknown as readonly SketchElement[],
            appState: {
              viewBackgroundColor: appState.viewBackgroundColor,
              gridModeEnabled: appState.gridModeEnabled,
              gridSize: appState.gridSize,
            },
            files: excalidraw.getFiles() as unknown as Record<string, unknown>,
          };
        },
        addDiagram: importDiagram,
        edit: applyEdit,
        replace: replaceScene,
        flush,
      }),
    [sketchId, importDiagram, applyEdit, replaceScene, flush],
  );

  if (loadError)
    return (
      <div
        className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground"
        role="alert"
      >
        {loadError}
      </div>
    );

  return (
    <div className="sketch-canvas relative h-full w-full">
      <Excalidraw
        excalidrawAPI={(instance) => {
          api.current = instance;
        }}
        initialData={initialData}
        onChange={onChange}
        onLibraryChange={onLibraryChange}
        theme={theme}
        name={title}
        aiEnabled={false}
        autoFocus
        UIOptions={{
          canvasActions: {
            toggleTheme: false,
            saveToActiveFile: false,
            loadScene: true,
            saveAsImage: true,
            export: { saveFileToDisk: true },
          },
        }}
        renderTopRightUI={() =>
          windowAction ? (
            <button
              type="button"
              className="sketch-window-action"
              onClick={() => windowAction.run(flush)}
            >
              {windowAction.label}
            </button>
          ) : null
        }
      >
        <MainMenu>
          <MainMenu.DefaultItems.LoadScene />
          <MainMenu.DefaultItems.Export />
          <MainMenu.DefaultItems.SaveAsImage />
          <MainMenu.Separator />
          <MainMenu.Item onSelect={() => setImportOpen(true)}>
            Import Mermaid or GraphX…
          </MainMenu.Item>
          <MainMenu.Item
            onSelect={() =>
              report(async () => {
                await copyText(diagramToMermaid(diagram()));
                onMessage?.("Mermaid copied to the clipboard.");
              })
            }
          >
            Copy as Mermaid
          </MainMenu.Item>
          <MainMenu.Item
            onSelect={() =>
              report(() => host.openMermaid(diagramToMermaid(diagram()), title))
            }
          >
            Open as Mermaid tab
          </MainMenu.Item>
          <MainMenu.Item
            onSelect={() =>
              report(() => host.openGraphx(diagramToGraphx(diagram(), title)))
            }
          >
            Open as GraphX tab
          </MainMenu.Item>
          <MainMenu.Item
            onSelect={() =>
              report(async () => {
                await restoreSketch(sketchId);
                onMessage?.(
                  "The copy kept before the agent edit is back. Undo returns this version.",
                );
              })
            }
          >
            Restore copy from before an agent edit
          </MainMenu.Item>
          {windowAction ? (
            <>
              <MainMenu.Separator />
              <MainMenu.Item onSelect={() => windowAction.run(flush)}>
                {windowAction.label}
              </MainMenu.Item>
            </>
          ) : null}
          <MainMenu.Separator />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
          <MainMenu.DefaultItems.ClearCanvas />
          <MainMenu.DefaultItems.Help />
        </MainMenu>
      </Excalidraw>
      <SketchRecorder
        sketchId={sketchId}
        title={title}
        getApi={getApi}
        onMessage={onMessage}
      />
      <ImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        sources={importOpen ? (host.diagramSources?.() ?? []) : []}
        onImport={async (text) => {
          await importDiagram(text);
        }}
      />
    </div>
  );
}

function ImportDialog({
  open,
  onOpenChange,
  sources,
  onImport,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sources: { label: string; source: string }[];
  onImport: (text: string) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function submit(value: string) {
    if (!value.trim()) return;
    setBusy(true);
    setError("");
    onImport(value)
      .then(() => {
        setText("");
        onOpenChange(false);
      })
      .catch((reason: unknown) =>
        setError(
          reason instanceof Error
            ? reason.message
            : "The diagram could not be drawn.",
        ),
      )
      .finally(() => setBusy(false));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Import a diagram</DialogTitle>
          <DialogDescription>
            Paste Mermaid or a GraphX document. It is drawn next to what is
            already on the canvas, with shapes you can edit. GraphX nodes become
            GraphX library components that keep their data.
          </DialogDescription>
        </DialogHeader>
        {sources.length ? (
          <div className="flex flex-wrap gap-1.5">
            {sources.map((source) => (
              <Button
                key={source.label}
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => submit(source.source)}
              >
                {source.label}
              </Button>
            ))}
          </div>
        ) : null}
        <textarea
          className="h-48 w-full resize-none rounded-md border bg-background p-2 font-mono text-xs"
          placeholder={
            "flowchart LR\n  A[Start] --> B{Ready?}\n  B -->|Yes| C[Ship]"
          }
          value={text}
          onChange={(event) => setText(event.target.value)}
          spellCheck={false}
          aria-label="Mermaid or GraphX source"
        />
        {error ? (
          <p className="text-xs text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={busy || !text.trim()} onClick={() => submit(text)}>
            {busy ? "Drawing…" : "Import"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
