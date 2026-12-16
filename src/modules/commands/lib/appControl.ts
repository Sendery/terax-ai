import {
  type GraphOrigin,
  toGraphDocument,
} from "@/modules/graphx/lib/converted";
import { patchGraphSource } from "@/modules/graphx/lib/document";
import { renderedGraphRevision } from "@/modules/graphx/lib/frameCapture";
import { sharedGraphConverter } from "@/modules/graphx/lib/converter";
import { chatHandlers } from "@/modules/remote/lib/companionHandlers";
import { remoteNative } from "@/modules/remote/lib/native";
import { remoteOwnsShortcut, useRemotePeers } from "@/modules/remote-peer";
import {
  loadPreferences,
  setTheme,
  setThemeId,
} from "@/modules/settings/store";
import type { ShortcutId } from "@/modules/shortcuts/shortcuts";
import {
  diagramToGraphx,
  diagramToMermaid,
  extractDiagram,
} from "@/modules/sketch/lib/diagram";
import { exportScene } from "@/modules/sketch/lib/excalidrawShell";
import {
  copyExport,
  type ExportFileType,
  persistExport,
} from "@/modules/sketch/lib/exportFiles";
import { libraryEntries } from "@/modules/sketch/lib/graphxCatalog";
import { isSketchId, newSketchId } from "@/modules/sketch/lib/ids";
import { diagramShapes } from "@/modules/sketch/lib/importDiagram";
import { liveSketch, type SceneData } from "@/modules/sketch/lib/live";
import { copyInfo, loadCopies } from "@/modules/sketch/lib/sceneCopies";
import { EditError, parseEditOps } from "@/modules/sketch/lib/sceneEdit";
import { inspectScene, sceneBounds } from "@/modules/sketch/lib/sceneInspect";
import {
  editSketch,
  importIntoSketch,
  readSketchScene,
  restoreSketch,
} from "@/modules/sketch/lib/sketchAccess";
import {
  detachSketch,
  dockSketch,
  useDetachedSketches,
} from "@/modules/sketch/lib/sketchWindow";
import { type StoredScene, saveScene } from "@/modules/sketch/lib/store";
import {
  isRecordingId,
  recordingDetail,
  recordingSummary,
} from "@/modules/sketch/recording/lib/agentView";
import {
  getRecording,
  listRecordings,
} from "@/modules/sketch/recording/lib/files";
import { readTexts } from "@/modules/sketch/recording/lib/load";
import type { GraphTab, SketchTab, Tab } from "@/modules/tabs";
import type {
  OpenedView,
  OpenPlacement,
  ViewPlacer,
} from "@/modules/tabs/lib/openBeside";
import { labelFor } from "@/modules/tabs/lib/tabLabel";
import { listBuiltinThemes } from "@/modules/theme";
import { listCustomThemes } from "@/modules/theme/customThemes";
import { inspectMedia } from "@/modules/media";
import type {
  AppCommandHandlers,
  AppCommandPayloads,
  SketchExportArgs,
} from "./appCommands";
import { buildGuide } from "./guide";
import type { OpenPlacementArgs } from "./registry";
import {
  type BindingLookup,
  listPaletteEntries,
  type PaletteItemView,
  type PaletteState,
  planPaletteRun,
} from "./paletteAccess";

/** What the app commands need from the window that runs them. */
export type AppHost = {
  tabs: () => readonly Tab[];
  activeTabId: () => number;
  /** The live command palette, built as if it were open now. */
  paletteItems: () => readonly (PaletteItemView & { run: () => void })[];
  paletteState: () => PaletteState;
  runShortcut: (id: ShortcutId) => void;
  bindings: BindingLookup;
  mac: boolean;
  focusTab: (tabId: number) => void;
  openSketchTab: (input: { sketchId: string; title?: string }) => number;
  openMermaid: (source: string, title: string) => number;
  /** Where a view opens: decide before opening it, show it once open. */
  placeView: (view: OpenedView, args: OpenPlacementArgs) => ViewPlacer;
  /** Opens or focuses a GraphX tab and shows it in its tab or docked beside. */
  openGraph: (
    source: string,
    graphId?: string,
    origin?: GraphOrigin,
    args?: OpenPlacementArgs,
  ) => { tab: GraphTab; created: boolean; display: OpenPlacement };
  updateGraph: (
    graphId: string,
    documentId: string,
    revision: number,
    source: string,
    origin?: GraphOrigin,
  ) => GraphTab;
  readGraph: (graphId: string) => GraphTab;
};

function fail(message: string): never {
  throw { code: "command_failed", message };
}

const EMPTY_SCENE: StoredScene = {
  version: 1,
  elements: [],
  appState: {},
  files: {},
};

const graphConverter = sharedGraphConverter;

async function convertText(
  format: GraphOrigin["format"],
  text: string,
  title: string | undefined,
) {
  const result = toGraphDocument(
    await graphConverter().convert(format, text, title),
    title,
  );
  if (!result.ok) fail(result.message);
  return result;
}

function themeVariants(theme: {
  variants: { light?: unknown; dark?: unknown };
}) {
  return (["light", "dark"] as const).filter((mode) => theme.variants[mode]);
}

export function createAppCommands(host: AppHost): AppCommandHandlers {
  function sketchTab(sketchId: string): SketchTab {
    if (!isSketchId(sketchId))
      fail("sketchId must be a drawing id from sketch.list");
    const tab = host
      .tabs()
      .find(
        (t): t is SketchTab => t.kind === "sketch" && t.sketchId === sketchId,
      );
    if (!tab) fail(`No drawing tab holds ${sketchId}; read sketch.list`);
    return tab;
  }

  const detached = (sketchId: string) =>
    useDetachedSketches.getState().ids.has(sketchId);

  /** Ids an agent lists with commas or spaces. */
  const idList = (text: string | undefined) =>
    text ? text.split(/[\s,]+/).filter(Boolean) : undefined;

  async function renderExport(args: SketchExportArgs) {
    const tab = sketchTab(args.sketchId);
    const { scene, place } = await readSketchScene(args.sketchId);
    const base = {
      sketchId: args.sketchId,
      tabId: tab.id,
      fileType: args.fileType,
      place,
    };
    if (args.fileType === "mermaid" || args.fileType === "graphx") {
      if (args.elementIds || args.frameId)
        fail("elementIds and frameId apply to png, svg and excalidraw exports");
      const diagram = extractDiagram(scene.elements);
      if (!diagram.nodes.length)
        fail("The drawing has no boxes or text to export as a diagram");
      const text =
        args.fileType === "graphx"
          ? diagramToGraphx(diagram, labelFor(tab))
          : diagramToMermaid(diagram);
      const file = await persistExport(
        args.fileType,
        new TextEncoder().encode(text),
      );
      return {
        ...base,
        file,
        nodes: diagram.nodes.length,
        edges: diagram.edges.length,
        groups: diagram.groups.length,
      };
    }
    const rendered = await exportScene(scene as SceneData, {
      format: args.fileType,
      scale: args.scale,
      maxSize: args.maxSize,
      background: args.background,
      dark: args.dark,
      padding: args.padding,
      elementIds: idList(args.elementIds),
      frameId: args.frameId,
    }).catch((error: unknown) =>
      fail(error instanceof Error ? error.message : String(error)),
    );
    const file = await persistExport(args.fileType, rendered.bytes);
    return {
      ...base,
      file,
      width: rendered.width,
      height: rendered.height,
      scale: rendered.scale,
      elements: rendered.elements,
      bounds: sceneBounds(scene.elements),
    };
  }

  const chat = () => chatHandlers();

  return {
    "app.guide": ({ topic }) =>
      buildGuide(topic, {
        paletteItems: host.paletteItems(),
        bindings: host.bindings,
        mac: host.mac,
      }),

    "palette.list": () => ({
      entries: listPaletteEntries(
        host.paletteItems(),
        host.paletteState(),
        host.bindings,
        host.mac,
      ),
    }),

    "palette.run": ({ id }) => {
      const items = host.paletteItems();
      const plan = planPaletteRun(id, items, host.paletteState());
      if (!plan.ok) fail(plan.message);
      // The remote workspace answers tab and pane actions itself; a local
      // run would act on tabs the user cannot see.
      if (
        useRemotePeers.getState().activePeerId !== null &&
        remoteOwnsShortcut(id as ShortcutId)
      )
        fail(
          `A remote Terax is on screen and handles ${id} itself; return with remote.focusPeer first`,
        );
      if (plan.via === "palette")
        items.find((item) => item.id === plan.id)?.run();
      else host.runShortcut(plan.id);
      return { id, ran: true, via: plan.via };
    },

    "sketch.list": () => {
      const activeId = host.activeTabId();
      return {
        sketches: host
          .tabs()
          .filter((t): t is SketchTab => t.kind === "sketch")
          .map((tab) => ({
            tabId: tab.id,
            sketchId: tab.sketchId,
            title: labelFor(tab),
            spaceId: tab.spaceId,
            active: tab.id === activeId,
            detached: detached(tab.sketchId),
          })),
      };
    },

    "sketch.read": async ({ sketchId, format = "mermaid" }) => {
      const tab = sketchTab(sketchId);
      const { scene, place } = await readSketchScene(sketchId);
      const elements = scene.elements;
      const diagram = extractDiagram(elements);
      const live = elements.filter((e) => !e.isDeleted).length;
      const base = {
        sketchId,
        tabId: tab.id,
        title: labelFor(tab),
        place,
        elements: live,
        nodes: diagram.nodes.length,
        edges: diagram.edges.length,
        groups: diagram.groups.length,
      };
      if (!diagram.nodes.length) return { ...base, format, source: null };
      const source =
        format === "graphx"
          ? diagramToGraphx(diagram, labelFor(tab))
          : diagramToMermaid(diagram);
      if (source.length > 48 * 1024)
        fail(
          "The drawing's diagram is larger than 48 KiB; export it with sketch.export fileType mermaid or graphx",
        );
      return { ...base, format, source };
    },

    "sketch.open": async ({ title, source, open, callerPtyId }) => {
      const placer = host.placeView("diagram", { open, callerPtyId });
      const sketchId = newSketchId();
      let shapes = 0;
      let warnings: string[] = [];
      let layout: string | undefined;
      if (source) {
        const drawn = await diagramShapes(source);
        const files = Object.fromEntries(
          drawn.files.map((file) => [file.id, file]),
        );
        await saveScene(sketchId, {
          ...EMPTY_SCENE,
          elements: drawn.elements,
          files,
        });
        shapes = drawn.elements.length;
        warnings = drawn.warnings;
        layout = drawn.layout;
      }
      const tabId = host.openSketchTab({
        sketchId,
        ...(title ? { title } : {}),
      });
      return {
        tabId,
        sketchId,
        title: title ?? "Drawing",
        shapes,
        ...(layout ? { layout } : {}),
        ...(warnings.length ? { warnings } : {}),
        display: placer.show(tabId, title ?? "Drawing"),
      };
    },

    "sketch.import": async ({ sketchId, source }) => {
      const tab = sketchTab(sketchId);
      const { shapes, place } = await importIntoSketch(sketchId, source);
      return {
        sketchId,
        tabId: tab.id,
        place,
        onScreen: place === "screen",
        shapes,
      };
    },

    "sketch.convert": async ({ sketchId, to }) => {
      const tab = sketchTab(sketchId);
      const title = labelFor(tab);
      const { scene } = await readSketchScene(sketchId);
      const diagram = extractDiagram(scene.elements);
      if (!diagram.nodes.length)
        fail("The drawing has no boxes or text to convert");
      if (to === "mermaid") {
        const tabId = host.openMermaid(diagramToMermaid(diagram), title);
        return { sketchId, to, tabId };
      }
      const { tab: graph } = host.openGraph(diagramToGraphx(diagram, title));
      return { sketchId, to, tabId: graph.id, graphId: graph.graphId };
    },

    "sketch.detach": async ({ sketchId, dock }) => {
      const tab = sketchTab(sketchId);
      if (dock) {
        if (!detached(sketchId)) return { sketchId, detached: false };
        await dockSketch(sketchId);
        return { sketchId, detached: false };
      }
      if (detached(sketchId)) return { sketchId, detached: true };
      const flush = liveSketch(sketchId)?.flush ?? (async () => {});
      await detachSketch(sketchId, labelFor(tab), flush);
      return { sketchId, detached: true };
    },

    "sketch.inspect": async ({
      sketchId,
      offset,
      limit,
      elementIds,
      skipParts,
    }) => {
      const tab = sketchTab(sketchId);
      const { scene, place } = await readSketchScene(sketchId);
      return {
        sketchId,
        tabId: tab.id,
        title: labelFor(tab),
        place,
        ...inspectScene(scene, {
          offset,
          limit,
          ids: idList(elementIds),
          skipParts,
        }),
      };
    },

    "sketch.export": async ({ inline, ...args }) => {
      const result = await renderExport(args);
      const image =
        inline && args.fileType === "png" ? { mcpImage: result.file.path } : {};
      if (inline && args.fileType !== "png")
        return { ...result, inlineNote: "Only png exports are shown inline" };
      return {
        ...result,
        path: result.file.path,
        bytes: result.file.bytes,
        ...image,
      };
    },

    "sketch.exportFile": async ({ path, ...args }) => {
      const result = await renderExport(args);
      const written = await copyExport(
        result.file,
        path,
        args.fileType as ExportFileType,
      ).catch((error: unknown) =>
        fail(error instanceof Error ? error.message : String(error)),
      );
      return {
        ...result,
        file: undefined,
        path: written.path,
        bytes: written.bytes,
      };
    },

    "sketch.edit": async ({ sketchId, ops }) => {
      const tab = sketchTab(sketchId);
      try {
        parseEditOps(ops);
        const outcome = await editSketch(sketchId, ops, labelFor(tab));
        return { sketchId, tabId: tab.id, ...outcome };
      } catch (error) {
        if (error instanceof EditError || error instanceof Error)
          fail(error.message);
        throw error;
      }
    },

    "sketch.library": ({ category }: AppCommandPayloads["sketch.library"]) => {
      const entries = libraryEntries().filter(
        (entry) => !category || entry.category === category,
      );
      return {
        count: entries.length,
        usage:
          'Place a kind or shape with sketch.edit [{"op":"component","name":"kind:service","label":"API"}]; draw an edge style with [{"op":"connect","from":"<id>","to":"<id>","style":"async"}]. The same items are in every drawing\'s library panel.',
        items: entries,
      };
    },

    "sketch.copies": async ({ sketchId }) => {
      const tab = sketchTab(sketchId);
      const copies = (await loadCopies(sketchId)).map(copyInfo);
      return { sketchId, tabId: tab.id, count: copies.length, copies };
    },

    "sketch.restore": async ({ sketchId, copyId }) => {
      const tab = sketchTab(sketchId);
      const result = await restoreSketch(sketchId, copyId).catch(
        (error: unknown) =>
          fail(error instanceof Error ? error.message : String(error)),
      );
      return { sketchId, tabId: tab.id, ...result };
    },

    "sketch.recordings": async ({ limit }) => {
      const entries = await listRecordings(limit ?? 20);
      return {
        count: entries.length,
        recordings: entries.map(recordingSummary),
      };
    },

    "sketch.recording": async ({ recordingId }) => {
      if (!isRecordingId(recordingId))
        fail("Unknown recording id; list recordings with sketch.recordings");
      const entry = await getRecording(recordingId).catch((error: unknown) =>
        fail(error instanceof Error ? error.message : String(error)),
      );
      const texts = entry.manifest
        ? await readTexts({ entry, manifest: entry.manifest })
        : { transcript: null, actions: null };
      return recordingDetail(entry, texts);
    },

    "graphx.convert": async ({ format, text, title, graphId, open, callerPtyId }) => {
      const existing = host
        .tabs()
        .find(
          (t): t is GraphTab => t.kind === "graphx" && t.graphId === graphId,
        );
      if (existing) {
        const shown = host.openGraph(existing.source, existing.graphId, undefined, {
          open,
          callerPtyId,
        });
        return {
          tabId: existing.id,
          graphId: existing.graphId,
          documentId: existing.documentId,
          revision: existing.revision,
          created: false,
          note: "That graphId is already open and was left as it is; use graphx.applyText to replace it.",
          display: shown.display,
        };
      }
      const result = await convertText(format, text, title);
      const { tab, created, display } = host.openGraph(
        result.source,
        graphId,
        { format, text },
        { open, callerPtyId },
      );
      return {
        tabId: tab.id,
        graphId: tab.graphId,
        documentId: tab.documentId,
        revision: tab.revision,
        created,
        nodes: result.nodes,
        edges: result.edges,
        warnings: result.warnings,
        dropped: result.dropped,
        display,
      };
    },

    "graphx.patch": ({ graphId, documentId, expectedRevision, patch }) => {
      const current = host.readGraph(graphId);
      if (current.documentId !== documentId || current.revision !== expectedRevision)
        fail("GraphX revision or document changed. Read the current graph before patching.");
      const source = patchGraphSource(current.source, patch);
      const tab = host.updateGraph(graphId, documentId, expectedRevision, source);
      return {
        tabId: tab.id,
        graphId,
        revision: tab.revision,
        renderedRevision: renderedGraphRevision(tab.documentId),
      };
    },

    "graphx.applyText": async ({
      graphId,
      documentId,
      expectedRevision,
      format,
      text,
    }) => {
      const current = host.readGraph(graphId);
      const result = await convertText(
        format,
        text,
        current.customTitle ?? current.title,
      );
      const tab = host.updateGraph(
        graphId,
        documentId,
        expectedRevision,
        result.source,
        { format, text },
      );
      return {
        tabId: tab.id,
        graphId,
        revision: tab.revision,
        renderedRevision: renderedGraphRevision(tab.documentId),
        nodes: result.nodes,
        edges: result.edges,
        warnings: result.warnings,
        dropped: result.dropped,
      };
    },

    "theme.list": async () => {
      const [custom, prefs] = await Promise.all([
        listCustomThemes(),
        loadPreferences(),
      ]);
      const describe = (
        theme: {
          id: string;
          name: string;
          variants: { light?: unknown; dark?: unknown };
        },
        kind: "builtin" | "custom",
      ) => ({
        id: theme.id,
        name: theme.name,
        kind,
        variants: themeVariants(theme),
      });
      return {
        themeId: prefs.themeId,
        appearance: prefs.theme,
        themes: [
          ...listBuiltinThemes().map((t) => describe(t, "builtin")),
          ...custom.slice(0, 100).map((t) => describe(t, "custom")),
        ],
      };
    },

    "theme.set": async ({ themeId, appearance }) => {
      if (themeId !== undefined) {
        const known =
          listBuiltinThemes().some((t) => t.id === themeId) ||
          (await listCustomThemes()).some((t) => t.id === themeId);
        if (!known) fail(`No theme ${themeId}; read theme.list`);
        await setThemeId(themeId);
      }
      if (appearance !== undefined) await setTheme(appearance);
      const prefs = await loadPreferences();
      return { themeId: prefs.themeId, appearance: prefs.theme };
    },

    "remote.status": async () => {
      const status = await remoteNative.status();
      return {
        supported: status.supported,
        enabled: status.enabled,
        running: status.running,
        starting: status.starting,
        error: status.error,
        pairingShowing: status.pairing !== null,
        devices: status.devices.slice(0, 100).map((device) => ({
          id: device.id,
          name: device.name,
          kind: device.kind,
          appVersion: device.appVersion,
          canType: device.write,
          pairedAtMs: device.createdAtMs,
          lastSeenAtMs: device.lastSeenAtMs,
        })),
      };
    },

    "remote.peers": () => {
      const { peers, activePeerId } = useRemotePeers.getState();
      return {
        onScreen: activePeerId,
        peers: peers.slice(0, 100).map((peer) => ({
          id: peer.id,
          name: peer.name,
          desktopName: peer.desktopName,
          status: peer.status,
          canType: peer.write,
          hostVersion: peer.hostVersion,
          error: peer.error,
          lastSeenAtMs: peer.lastSeenAtMs,
        })),
      };
    },

    "remote.focusPeer": async ({ peerId }) => {
      const peers = useRemotePeers.getState();
      if (peerId === undefined) {
        peers.leave();
        return { onScreen: null };
      }
      if (!peers.peers.some((peer) => peer.id === peerId))
        fail(`No paired remote Terax ${peerId}; read remote.peers`);
      await peers.select(peerId);
      return { onScreen: useRemotePeers.getState().activePeerId };
    },

    "chat.state": async () => {
      const { messages: _messages, ...state } = (await chat()[
        "remote.chat.state"
      ]({})) as {
        messages?: unknown;
      } & Record<string, unknown>;
      return state;
    },
    "chat.send": ({ text, sessionId }) =>
      chat()["remote.chat.send"]({ text, sessionId }),
    "chat.new": () => chat()["remote.chat.new"]({}),
    "chat.switch": ({ sessionId }) =>
      chat()["remote.chat.switch"]({ sessionId }),
    "chat.stop": () => chat()["remote.chat.stop"]({}),
    "chat.configure": ({ agentId, modelId }) =>
      chat()["remote.chat.configure"]({ agentId, modelId }),

    "media.inspect": (payload) => inspectMedia(payload),
  };
}
