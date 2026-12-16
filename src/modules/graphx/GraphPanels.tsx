import { GraphAnnotationsHelp } from "./GraphAnnotationsHelp";
import { GraphJsonEditor } from "./GraphJsonEditor";
import { GraphTextEditor } from "./GraphTextEditor";
import engine from "@/modules/graphx/engine.json";
import {
  type GraphConversion,
  type GraphOrigin,
  type GraphOriginFormat,
  originFormatOf,
  toGraphDocument,
} from "@/modules/graphx/lib/converted";
import { useGraphConverter } from "@/modules/graphx/lib/converter";
import { RenderableLayout } from "@/modules/renderable/RenderableLayout";
import { ViewModeToggle } from "@/modules/renderable/ViewModeToggle";
import { GraphSourcePreview } from "@/modules/renderable/GraphSourcePreview";
import { resolveViewMode, type ViewMode } from "@/modules/renderable/viewMode";
import {
  type GraphPlacement,
  parseGraphSource,
} from "@/modules/graphx/lib/document";
import { type GraphEdits, panelDraft, type SourceFormat, storedText } from "@/modules/graphx/lib/panelDraft";
import { visibleGraph } from "@/modules/graphx/lib/presentation";
import type { GraphTab, Tab } from "@/modules/tabs";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

export type GraphPanelProps = {
  tabs: Tab[];
  activeId: number;
  onSetView: (id: number, mode: ViewMode) => void;
  activeTab: Tab | undefined;
  onUpdate: (
    graphId: string,
    documentId: string,
    revision: number,
    source: string,
    origin?: GraphOrigin,
  ) => GraphTab;
  onPlace: (graphId: string, placement: GraphPlacement) => GraphTab;
  onPanel: (graphId: string, panel: GraphTab["panel"]) => void;
};


function GraphPanel({
  tab,
  visible,
  full,
  onUpdate,
  onPlace,
  onPanel,
  onSetView,
}: {
  tab: GraphTab;
  visible: boolean;
  full: boolean;
  onUpdate: GraphPanelProps["onUpdate"];
  onPlace: GraphPanelProps["onPlace"];
  onPanel: GraphPanelProps["onPanel"];
  onSetView: GraphPanelProps["onSetView"];
}) {
  const viewMode = resolveViewMode(tab);
  const { revision } = tab;
  const [selection, select] = useState<{ format: SourceFormat; revision: number }>();
  const [edits, setEdits] = useState<GraphEdits>({});
  const [recovery, setRecovery] = useState<GraphEdits>({});
  const { format, draft, text, dirty, stale } = panelDraft(tab, selection, edits);
  const [error, setError] = useState("");
  if (stale.length) {
    const current = { ...edits };
    const previous = { ...recovery };
    for (const key of stale) {
      previous[key] = current[key];
      delete current[key];
    }
    setEdits(current);
    setRecovery(previous);
    setError("");
  }
  const importGeneration = useRef(0);
  const activeImport = useRef<{ revision: number; format: SourceFormat } | null>(null);
  useLayoutEffect(() => {
    const generation = { revision, format };
    activeImport.current = generation;
    return () => {
      activeImport.current = null;
    };
  }, [revision, format]);
  const readImport = async (file: File) => {
    const owner = activeImport.current;
    const generation = ++importGeneration.current;
    const current = () => owner === activeImport.current && generation === importGeneration.current;
    try {
      const value = await file.text();
      return current() ? value : null;
    } catch {
      if (current()) setError("Could not read file");
      return null;
    }
  };
  const edit = (key: SourceFormat, value: string) => {
    importGeneration.current++;
    setEdits((prev) => {
      const next = { ...prev };
      if (value === storedText(tab, key)) delete next[key];
      else next[key] = { revision, value };
      return next;
    });
  };
  const title = tab.customTitle ?? tab.title;
  const [converted, setConverted] = useState<{
    revision: number;
    format: GraphOriginFormat;
    text: string;
    title: string;
    result: GraphConversion;
  }>();
  const conversion = converted?.revision === revision && converted.format === format &&
    converted.text === text && converted.title === title ? converted.result : null;
  const converter = useGraphConverter();
  // biome-ignore lint/correctness/useExhaustiveDependencies: converter() is the same converter for the panel's lifetime.
  useEffect(() => {
    if (format === "json" || !visible) return;
    let live = true;
    const timer = setTimeout(() => {
      void converter().convert(format, text, title).then((result) => {
        if (live) setConverted({
          revision, format, text, title, result: toGraphDocument(result, title),
        });
      });
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [format, text, visible, title, revision]);

  const previewSource = format === "json" ? draft : conversion?.ok ? conversion.source : null;
  const [preview, setPreview] = useState<{
    revision: number; format: SourceFormat; source: string;
  }>();
  useEffect(() => {
    if (!dirty || conversion?.ok === false) {
      setPreview(undefined);
      return;
    }
    if (!visible || viewMode === "raw" || previewSource === null) return;
    const timer = setTimeout(() => setPreview({ revision, format, source: previewSource }), 300);
    return () => clearTimeout(timer);
  }, [dirty, visible, viewMode, previewSource, revision, format, conversion?.ok]);
  const showingDraft = dirty && preview?.revision === revision && preview.format === format;
  const [drag, setDrag] = useState<GraphTab["panel"]>();
  const container = useRef<HTMLElement>(null);
  const cancelDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelDrag.current?.(), []);

  const panel = drag ?? tab.panel ?? { x: 40, y: 40, width: 560, height: 440 };
  const floating = !full && tab.placement === "floating";
  const reload = () => {
    edit("json", tab.source);
    setError("");
  };
  const move = (
    event: React.PointerEvent<HTMLButtonElement>,
    resize = false,
  ) => {
    if (event.button !== 0) return;
    cancelDrag.current?.();
    const root = container.current?.parentElement?.getBoundingClientRect();
    if (!root) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const startX = event.clientX,
      startY = event.clientY;
    const initial = {
      ...panel,
      width: Math.min(panel.width, root.width),
      height: Math.min(panel.height, root.height),
    };
    if (!resize) onPlace(tab.graphId, "floating");
    let current = initial;
    const button = event.currentTarget;
    const onMove = (e: PointerEvent) => {
      current = resize
        ? {
            ...initial,
            width: Math.max(
              280,
              Math.min(root.width, initial.width + e.clientX - startX),
            ),
            height: Math.max(
              220,
              Math.min(root.height, initial.height + e.clientY - startY),
            ),
          }
        : {
            ...initial,
            x: Math.max(
              0,
              Math.min(
                root.width - initial.width,
                initial.x + e.clientX - startX,
              ),
            ),
            y: Math.max(
              0,
              Math.min(root.height - 80, initial.y + e.clientY - startY),
            ),
          };
      setDrag(current);
    };
    const finish = (e: PointerEvent) => {
      cancelDrag.current?.();
      onPanel(tab.graphId, current);
      setDrag(undefined);
      if (!resize && e.type === "pointerup") {
        if (e.clientX - root.left < 70) onPlace(tab.graphId, "left");
        else if (root.right - e.clientX < 70) onPlace(tab.graphId, "right");
      }
    };
    const cancel = (e: PointerEvent) => finish(e);
    cancelDrag.current = () => {
      button.removeEventListener("pointermove", onMove);
      button.removeEventListener("pointerup", finish);
      button.removeEventListener("pointercancel", cancel);
      cancelDrag.current = null;
    };
    button.addEventListener("pointermove", onMove);
    button.addEventListener("pointerup", finish);
    button.addEventListener("pointercancel", cancel);
  };
  const width = `min(${panel.width}px, 60%)`;
  const position = full
    ? { inset: 0 }
    : floating
      ? {
          left: `clamp(0px, ${panel.x}px, max(0px, 100% - ${panel.width}px))`,
          top: `clamp(0px, ${panel.y}px, max(0px, 100% - 100px))`,
          width: `min(${panel.width}px, 100%)`,
          height: `min(${panel.height}px, 100%)`,
        }
      : tab.placement === "left"
        ? { left: 0, top: 0, bottom: 0, width }
        : { right: 0, top: 0, bottom: 0, width };
  const formats: ("json" | GraphOriginFormat)[] = [
    "json",
    "mermaid",
    ...(engine.converters.includes("plantuml") ? (["plantuml"] as const) : []),
  ];
  const applyText = () => {
    if (format === "json" || !conversion?.ok) return;
    try {
      onUpdate(tab.graphId, tab.documentId, revision, conversion.source, { format, text });
      edit(format, storedText(tab, format));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed");
    }
  };
  const formatBar = (
    <div className="mb-1 flex items-center gap-1 text-xs" role="tablist" aria-label="GraphX source format">
      {formats.map((item) => (
        <button
          key={item}
          type="button"
          role="tab"
          aria-selected={format === item}
          className={`rounded px-2 py-1 ${format === item ? "bg-accent font-medium" : "hover:bg-accent"}`}
          onClick={() => {
            select({ format: item, revision });
          }}
        >
          {item === "json" ? "JSON" : item === "mermaid" ? "Mermaid" : "PlantUML"}
        </button>
      ))}
      <span className="ml-auto" />
      <GraphAnnotationsHelp />
    </div>
  );
  const textView = format !== "json" && (
    <div className="flex h-full min-h-0 flex-col p-2">
      {formatBar}
      <GraphTextEditor
        format={format}
        text={text}
        onChange={(next) => edit(format, next)}
      />
      <div className="mt-1 max-h-24 shrink-0 overflow-y-auto text-xs" role="status">
        {!conversion ? (
          <span className="text-muted-foreground">Converting...</span>
        ) : conversion.ok ? (
          <>
            <span className="text-muted-foreground">
              Valid GraphX: {conversion.nodes} nodes, {conversion.edges} edges
              {conversion.warnings.length > 0 && `, ${conversion.warnings.length} warning${conversion.warnings.length === 1 ? "" : "s"}`}.
              {conversion.dropped.length > 0 && ` Left out: ${conversion.dropped.join(", ")}.`}
            </span>
            {conversion.warnings.length > 0 && (
              <ul className="mt-0.5 list-disc pl-4 text-amber-600 dark:text-amber-400">
                {conversion.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <span className="text-destructive">{conversion.message}</span>
        )}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          className="rounded bg-primary px-2 py-1 text-primary-foreground disabled:opacity-50"
          disabled={!conversion?.ok}
          onClick={applyText}
        >
          Apply as GraphX
        </button>
        <label className="cursor-pointer rounded px-2 py-1 hover:bg-accent">
          Import file
          <input
            type="file"
            accept=".mmd,.mermaid,.puml,.plantuml,.pu,.iuml,.wsd,.txt,text/plain"
            className="sr-only"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              if (file.size > 49152) {
                setError("Mermaid and PlantUML sources are limited to 48 KiB");
                return;
              }
              const next = await readImport(file);
              if (next === null) return;
              const kind = originFormatOf(file.name) ?? (/^\s*@start/m.test(next) ? "plantuml" : format);
              edit(kind, next);
              select({ format: kind, revision });
              setError("");
            }}
          />
        </label>
        <span className="ml-auto text-muted-foreground">
          Stored as GraphX JSON, revision {tab.revision}
        </span>
      </div>
    </div>
  );
  const raw = textView || (

    <div className="flex h-full min-h-0 flex-col p-2">
      {formatBar}
      <GraphJsonEditor source={draft} onChange={(next) => edit("json", next)} />
      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          className="rounded bg-primary px-2 py-1 text-primary-foreground"
          onClick={() => {
            try {
              onUpdate(
                tab.graphId,
                tab.documentId,
                revision,
                draft,
              );
              edit("json", tab.source);
              setError("");
            } catch (e) {
              setError(e instanceof Error ? e.message : "Update failed");
            }
          }}
        >
          Apply JSON
        </button>
        <button
          type="button"
          className="rounded px-2 py-1 hover:bg-accent"
          onClick={reload}
        >
          Reload current
        </button>
        <label className="cursor-pointer rounded px-2 py-1 hover:bg-accent">
          Import JSON
          <input
            type="file"
            accept=".json,application/json"
            className="sr-only"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              if (file.size > 49152) {
                setError("GraphX JSON is limited to 48 KiB");
                return;
              }
              try {
                const source = await readImport(file);
                if (source === null) return;
                parseGraphSource(source);
                edit("json", source);
                setError("");
              } catch (err) {
                setError(
                  err instanceof Error ? err.message : "Import failed",
                );
              }
            }}
          />
        </label>
        <span className="ml-auto text-muted-foreground">
          Saved revision {tab.revision}
        </span>
      </div>
    </div>

  );
  return (
    <section
      ref={container}
      aria-label={`${tab.title} GraphX panel`}
      data-capture-target="pane"
      data-graphx-panel=""
      data-terax-capture-foreground=""
      data-capture-tab-id={tab.id}
      className={`absolute flex min-h-0 flex-col overflow-hidden border border-border bg-background ${floating ? "z-30 rounded-lg shadow-xl" : "z-10"} ${visible ? "" : "invisible pointer-events-none"}`}
      style={position}
      aria-hidden={!visible}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-2 py-1 text-xs">
        <button
          type="button"
          className="cursor-move rounded px-2 py-1 hover:bg-accent"
          aria-label="Drag GraphX panel; use placement selector for keyboard docking"
          onPointerDown={(e) => move(e)}
        >
          Move
        </button>
        <span className="min-w-12 flex-1 truncate font-medium">
          {tab.customTitle ?? tab.title}
        </span>
        <select
          aria-label="GraphX panel placement"
          className="rounded border border-border bg-background p-1"
          value={tab.placement}
          onChange={(e) =>
            onPlace(tab.graphId, e.target.value as GraphPlacement)
          }
        >
          <option value="tab">Tab</option>
          <option value="left">Dock left</option>
          <option value="right">Dock right</option>
          <option value="floating">Float</option>
        </select>
        {dirty && <span role="status" className="text-[11px] text-muted-foreground">Unsaved preview</span>}
        <ViewModeToggle mode={viewMode} onChange={(mode) => onSetView(tab.id, mode)} />
        <button
          type="button"
          className="rounded px-2 py-1 hover:bg-accent"
          onClick={() =>
            void writeText(tab.source).catch(() =>
              setError("Could not copy JSON"),
            )
          }
        >
          Copy JSON
        </button>
      </div>

      {error && (
        <p role="alert" className="shrink-0 px-3 py-1 text-xs text-destructive">
          {error}
        </p>
      )}
      {formats.map((key) => {
        const saved = recovery[key];
        if (!saved) return null;
        return (
          <div key={key} role="status" className="flex items-center gap-2 px-3 py-1 text-xs">
            Unsaved {key} draft from revision {saved.revision}
            <button type="button" className="underline" onClick={() =>
              void writeText(saved.value).catch(() => setError("Could not copy draft"))
            }>Copy draft</button>
            <button type="button" className="underline" onClick={() =>
              setRecovery((prev) => ({ ...prev, [key]: undefined }))
            }>Discard draft</button>
          </div>
        );
      })}
      <RenderableLayout
        mode={viewMode}
        raw={raw}
        rendered={visible && (showingDraft
          ? <GraphSourcePreview source={preview.source} />
          : <GraphSourcePreview source={tab.source} document={tab} />)}
      />
      {!full && (
        <button
          type="button"
          aria-label="Resize GraphX panel"
          title="Drag to resize; arrow keys adjust panel size"
          className="absolute bottom-0 right-0 z-20 h-5 w-5 cursor-se-resize rounded-tl border border-border bg-background text-xs"
          onPointerDown={(e) => move(e, true)}
          onKeyDown={(e) => {
            if (
              !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
                e.key,
              )
            )
              return;
            e.preventDefault();
            onPanel(tab.graphId, {
              ...panel,
              width: Math.max(
                280,
                Math.min(
                  1600,
                  panel.width +
                    (e.key === "ArrowLeft"
                      ? -20
                      : e.key === "ArrowRight"
                        ? 20
                        : 0),
                ),
              ),
              height: Math.max(
                220,
                Math.min(
                  1000,
                  panel.height +
                    (e.key === "ArrowUp"
                      ? -20
                      : e.key === "ArrowDown"
                        ? 20
                        : 0),
                ),
              ),
            });
          }}
        >
          ↘
        </button>
      )}
    </section>
  );
}

export function GraphPanels({
  tabs,
  activeTab,
  onUpdate,
  onPlace,
  onPanel,
  onSetView,
}: GraphPanelProps) {
  const current = visibleGraph(tabs, activeTab);
  return (
    <>
      {tabs
        .filter((t): t is GraphTab => t.kind === "graphx")
        .map((tab) => (
          <GraphPanel
            key={tab.documentId}
            tab={tab}
            visible={current?.id === tab.id}
            full={activeTab?.kind === "graphx"}
            onUpdate={onUpdate}
            onPlace={onPlace}
            onPanel={onPanel}
            onSetView={onSetView}
          />
        ))}
    </>
  );
}
