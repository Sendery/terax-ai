import {
  type GitComparisonMode,
  isGitComparisonRef,
  prReviewTitle,
} from "@/modules/pr-review/lib/comparison";
import { cleanLinkedTabs, indexLinkedTabs, parseTabLink, type TabLink } from "@/modules/tabs/lib/linkedTabs";
import { isViewMode, type ViewMode } from "@/modules/renderable/viewMode";
import {
  parseGraphSource,
  graphIdSchema,
  graphDocumentIdSchema,
  GRAPH_PLACEMENTS,
  type GraphPlacement,
} from "@/modules/graphx/lib/document";
import {
  type GraphOrigin,
  parseGraphOrigin,
} from "@/modules/graphx/lib/converted";
import { validateMermaidDraftSource } from "@/modules/mermaid";
import { isNoteCard, type NoteCard } from "@/modules/notes/lib/cards";
import { isSketchId } from "@/modules/sketch/lib/ids";
import {
  clampDockHeight,
  type EditorTab,
  isTabColor,
  type MarkdownTab,
  type MermaidTab,
  type MermaidVisualLayout,
  type PreviewTab,
  type PrReviewTab,
  type ReaderTab,
  type SketchTab,
  type Tab,
  type TabColor,
  type TerminalTab,
} from "@/modules/tabs";
import {
  isLeaf,
  type PaneNode,
  type SplitDir,
} from "@/modules/terminal/lib/panes";

export type SerializedNode =
  | { kind: "leaf"; cwd?: string; active?: boolean }
  | { kind: "split"; dir: SplitDir; children: SerializedNode[] };

type SerializedTabBase = {
  viewMode?: ViewMode;
  color?: TabColor;
  notes?: NoteCard[];
  readerKey?: string;
  linkedView?: TabLink;
  readerDock?: { docId: string | null; height: number };
};

const READER_KEY = /^[0-9a-z]{4,32}$/;
const READER_DOC_ID = /^[0-9a-f]{12}$/;

function restoreReaderFields(raw: SerializedTab, tab: Tab): void {
  const { readerKey, readerDock } = raw as {
    readerKey?: unknown;
    readerDock?: unknown;
  };
  if (typeof readerKey === "string" && READER_KEY.test(readerKey))
    tab.readerKey = readerKey;
  if (
    tab.kind === "reader" ||
    !readerDock ||
    typeof readerDock !== "object" ||
    Array.isArray(readerDock)
  )
    return;
  const { docId, height } = readerDock as { docId?: unknown; height?: unknown };
  if (
    docId !== null &&
    !(typeof docId === "string" && READER_DOC_ID.test(docId))
  )
    return;
  tab.readerDock = {
    docId,
    height: clampDockHeight(typeof height === "number" ? height : NaN),
  };
}

export type SerializedTab =
  | (SerializedTabBase & {
      kind: "graphx";
      title: string;
      customTitle?: string;
      graphId: string;
      documentId: string;
      source: string;
      revision: number;
      placement: GraphPlacement;
      panel?: { x: number; y: number; width: number; height: number };
      origin?: GraphOrigin;
    })
  | (SerializedTabBase & {
      kind: "terminal";
      tree: SerializedNode;
      blocks?: boolean;
      customTitle?: string;
    })
  | (SerializedTabBase & { kind: "editor"; path: string })
  | (SerializedTabBase & { kind: "preview"; url: string })
  | (SerializedTabBase & { kind: "markdown"; path: string })
  | (SerializedTabBase & { kind: "reader"; docId: string; title: string })
  | (SerializedTabBase & {
      kind: "pr-review";
      repoRoot: string;
      head: string;
      base: string;
      compareMode?: GitComparisonMode;
    })
  | (SerializedTabBase & {
      kind: "mermaid";
      title: string;
      source: string;
      visualLayout?: MermaidVisualLayout;
    })
  | (SerializedTabBase & {
      kind: "sketch";
      title: string;
      customTitle?: string;
      sketchId: string;
    });

const MAX_MERMAID_LAYOUT_NODES = 256;
const MAX_MERMAID_LAYOUT_COORDINATE = 100_000;
const MERMAID_VISUAL_ID = /^[A-Za-z][A-Za-z0-9_-]*$/;

function validateMermaidVisualLayout(
  value: unknown,
): MermaidVisualLayout | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const candidate = value as { kind?: unknown; positions?: unknown };
  if (
    candidate.kind !== "flowchart" ||
    !candidate.positions ||
    typeof candidate.positions !== "object" ||
    Array.isArray(candidate.positions)
  ) {
    return;
  }
  const entries = Object.entries(candidate.positions);
  if (entries.length > MAX_MERMAID_LAYOUT_NODES) return;
  const positions: MermaidVisualLayout["positions"] = {};
  for (const [id, point] of entries) {
    if (!MERMAID_VISUAL_ID.test(id) || !point || typeof point !== "object") {
      return;
    }
    const { x, y } = point as { x?: unknown; y?: unknown };
    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      Math.abs(x) > MAX_MERMAID_LAYOUT_COORDINATE ||
      Math.abs(y) > MAX_MERMAID_LAYOUT_COORDINATE
    ) {
      return;
    }
    positions[id] = { x, y };
  }
  return { kind: "flowchart", positions };
}

function basename(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : path;
}

function titleFromUrl(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url || "preview";
  }
}

function serializeNode(node: PaneNode, activeLeafId: number): SerializedNode {
  if (isLeaf(node)) {
    return {
      kind: "leaf",
      ...(node.cwd !== undefined && { cwd: node.cwd }),
      ...(node.id === activeLeafId && { active: true }),
    };
  }
  return {
    kind: "split",
    dir: node.dir,
    children: node.children.map((c) => serializeNode(c, activeLeafId)),
  };
}

export function isSerializableTab(tab: Tab): boolean {
  switch (tab.kind) {
    case "terminal":
      return !tab.private;
    case "editor":
    case "preview":
    case "markdown":
    case "graphx":
    case "mermaid":
    case "pr-review":
    case "reader":
    case "sketch":
      return true;
    default:
      return false;
  }
}

function serializeTab(tab: Tab): SerializedTab | null {
  if (!isSerializableTab(tab)) return null;
  switch (tab.kind) {
    case "terminal":
      return {
        kind: "terminal",
        tree: serializeNode(tab.paneTree, tab.activeLeafId),
        ...(tab.blocks && { blocks: true }),
        ...(tab.customTitle !== undefined && { customTitle: tab.customTitle }),
        ...(tab.color !== undefined && { color: tab.color }),
      };
    case "editor":
      return {
        kind: "editor",
        path: tab.path,
        ...(tab.color !== undefined && { color: tab.color }),
      };
    case "preview":
      return {
        kind: "preview",
        url: tab.url,
        ...(tab.color !== undefined && { color: tab.color }),
      };
    case "markdown":
      return {
        kind: "markdown",
        path: tab.path,
        ...(tab.color !== undefined && { color: tab.color }),
      };
    case "pr-review":
      return {
        kind: "pr-review",
        repoRoot: tab.repoRoot,
        head: tab.head,
        base: tab.base,
        ...(tab.compareMode && { compareMode: tab.compareMode }),
        ...(tab.color !== undefined && { color: tab.color }),
      };
    case "reader":
      return {
        kind: "reader",
        docId: tab.docId,
        title: tab.title,
        ...(tab.color !== undefined && { color: tab.color }),
      };
    case "graphx":
      return {
        kind: "graphx",
        title: tab.title,
        ...(tab.customTitle !== undefined && { customTitle: tab.customTitle }),
        graphId: tab.graphId,
        documentId: tab.documentId,
        source: tab.source,
        revision: tab.revision,
        placement: tab.placement,
        panel: tab.panel,
        ...(tab.origin && { origin: tab.origin }),
        ...(tab.color && { color: tab.color }),
      };
    case "sketch":
      return {
        kind: "sketch",
        title: tab.title,
        ...(tab.customTitle !== undefined && { customTitle: tab.customTitle }),
        sketchId: tab.sketchId,
        ...(tab.color !== undefined && { color: tab.color }),
      };
    case "mermaid": {
      const visualLayout = validateMermaidVisualLayout(tab.visualLayout);
      return {
        kind: "mermaid",
        title: tab.customTitle ?? tab.title,
        source: tab.source,
        ...(visualLayout && { visualLayout }),
        ...(tab.color !== undefined && { color: tab.color }),
      };
    }
    default:
      return null;
  }
}

export function serializeTabs(tabs: Tab[]): SerializedTab[] {
  const out: SerializedTab[] = [];
  const links = indexLinkedTabs(tabs);
  for (const tab of tabs) {
    const s = serializeTab(tab);
    if (!s) continue;
    if (
      ["editor", "markdown", "mermaid", "graphx"].includes(tab.kind) &&
      isViewMode(tab.viewMode)
    )
      s.viewMode = tab.viewMode;
    if (tab.notes?.length) {
      const valid = tab.notes.filter(isNoteCard);
      if (valid.length) s.notes = valid;
    }
    if (tab.readerKey) s.readerKey = tab.readerKey;
    if (links.has(tab.id)) s.linkedView = tab.linkedView;
    if (tab.readerDock && tab.kind !== "reader") {
      s.readerDock = {
        docId: tab.readerDock.docId,
        height: tab.readerDock.height,
      };
    }
    out.push(s);
  }
  return out;
}

type HydratedTree = {
  tree: PaneNode;
  activeLeafId: number;
  firstLeafCwd?: string;
};

function hydrateNode(
  node: SerializedNode,
  allocId: () => number,
  acc: { activeLeafId: number | null },
): PaneNode {
  if (node.kind === "leaf") {
    const id = allocId();
    if (node.active && acc.activeLeafId === null) acc.activeLeafId = id;
    return {
      kind: "leaf",
      id,
      ...(node.cwd !== undefined && { cwd: node.cwd }),
    };
  }
  const children = node.children.map((c) => hydrateNode(c, allocId, acc));
  if (children.length === 0) return { kind: "leaf", id: allocId() };
  if (children.length === 1) return children[0];
  return { kind: "split", id: allocId(), dir: node.dir, children };
}

function hydrateTree(
  tree: SerializedNode,
  allocId: () => number,
): HydratedTree {
  const acc: { activeLeafId: number | null } = { activeLeafId: null };
  const paneTree = hydrateNode(tree, allocId, acc);
  const leaves = collectLeaves(paneTree);
  const activeLeafId = acc.activeLeafId ?? leaves[0]?.id ?? allocId();
  const firstLeafCwd =
    leaves.find((l) => l.id === activeLeafId)?.cwd ?? leaves[0]?.cwd;
  return { tree: paneTree, activeLeafId, firstLeafCwd };
}

function collectLeaves(node: PaneNode): Array<{ id: number; cwd?: string }> {
  if (isLeaf(node)) return [{ id: node.id, cwd: node.cwd }];
  return node.children.flatMap(collectLeaves);
}

function hydrateTab(
  s: SerializedTab,
  spaceId: string,
  allocId: () => number,
): Tab | null {
  const color = isTabColor(s.color) ? { color: s.color } : {};
  switch (s.kind) {
    case "terminal": {
      const { tree, activeLeafId, firstLeafCwd } = hydrateTree(s.tree, allocId);
      const title =
        s.customTitle ??
        (firstLeafCwd ? basename(firstLeafCwd) : s.blocks ? "blocks" : "shell");
      return {
        id: allocId(),
        kind: "terminal",
        spaceId,
        cold: true,
        title,
        cwd: firstLeafCwd,
        paneTree: tree,
        activeLeafId,
        ...(s.blocks && { blocks: true }),
        ...(s.customTitle !== undefined && { customTitle: s.customTitle }),
        ...color,
      } satisfies TerminalTab;
    }
    case "editor":
      return {
        id: allocId(),
        kind: "editor",
        ...(isViewMode(s.viewMode) ? { viewMode: s.viewMode } : {}),
        spaceId,
        cold: true,
        title: basename(s.path),
        path: s.path,
        dirty: false,
        preview: false,
        ...color,
      } satisfies EditorTab;
    case "preview":
      return {
        id: allocId(),
        kind: "preview",
        spaceId,
        cold: true,
        title: titleFromUrl(s.url),
        url: s.url,
        ...color,
      } satisfies PreviewTab;
    case "markdown":
      return {
        id: allocId(),
        kind: "markdown",
        ...(isViewMode(s.viewMode) ? { viewMode: s.viewMode } : {}),
        spaceId,
        cold: true,
        title: basename(s.path),
        path: s.path,
        ...color,
      } satisfies MarkdownTab;
    case "pr-review": {
      // Branch names reach git as arguments, so a stored name that would read
      // as an option or a revision expression is dropped, not replayed.
      if (
        typeof s.repoRoot !== "string" ||
        !s.repoRoot ||
        !isGitComparisonRef(s.head) ||
        !isGitComparisonRef(s.base)
      ) {
        return null;
      }
      const { compareMode } = s;
      if (compareMode !== undefined && compareMode !== "merge-base" && compareMode !== "direct")
        return null;
      return {
        id: allocId(),
        kind: "pr-review",
        spaceId,
        cold: true,
        title: prReviewTitle({ base: s.base, head: s.head, compareMode }),
        repoRoot: s.repoRoot,
        head: s.head,
        base: s.base,
        ...(compareMode && { compareMode }),
        ...color,
      } satisfies PrReviewTab;
    }
    case "reader": {
      // The id names a folder in the Reader library; anything else is not one.
      if (typeof s.docId !== "string" || !/^[0-9a-f]{12}$/.test(s.docId))
        return null;
      return {
        id: allocId(),
        kind: "reader",
        spaceId,
        cold: true,
        title:
          typeof s.title === "string" && s.title.trim()
            ? s.title.slice(0, 200)
            : "Reader",
        docId: s.docId,
        ...color,
      } satisfies ReaderTab;
    }
    case "graphx": {
      const spec = parseGraphSource(s.source);
      const storedCustomTitle = Object.getOwnPropertyDescriptor(
        s,
        "customTitle",
      )
        ? s.customTitle
        : s.title !== spec.title
          ? s.title
          : undefined;
      const customTitle =
        typeof storedCustomTitle === "string"
          ? storedCustomTitle.trim().slice(0, 80)
          : undefined;
      if (
        !graphIdSchema.safeParse(s.graphId).success ||
        !graphDocumentIdSchema.safeParse(s.documentId).success
      )
        return null;
      const origin = parseGraphOrigin(s.origin);
      const panel = s.panel;
      const validPanel =
        panel &&
        [panel.x, panel.y, panel.width, panel.height].every(
          (v) =>
            typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 10000,
        ) &&
        panel.width >= 280 &&
        panel.height >= 220;
      return {
        id: allocId(),
        kind: "graphx",
        ...(isViewMode(s.viewMode) ? { viewMode: s.viewMode } : {}),
        spaceId,
        cold: true,
        title: spec.title,
        ...(customTitle && { customTitle }),
        graphId: s.graphId,
        documentId: s.documentId,
        source: s.source,
        revision:
          Number.isSafeInteger(s.revision) && s.revision > 0 ? s.revision : 1,
        placement: GRAPH_PLACEMENTS.includes(s.placement) ? s.placement : "tab",
        ...(validPanel ? { panel } : {}),
        ...(origin && { origin }),
        ...color,
      };
    }
    case "sketch": {
      // The scene itself lives in the drawing's store file.
      if (!isSketchId(s.sketchId)) return null;
      const title =
        typeof s.title === "string" && s.title.trim()
          ? s.title.trim().slice(0, 80)
          : "Drawing";
      const customTitle =
        typeof s.customTitle === "string" && s.customTitle.trim()
          ? s.customTitle.trim().slice(0, 80)
          : undefined;
      return {
        id: allocId(),
        kind: "sketch",
        spaceId,
        cold: true,
        title,
        ...(customTitle && { customTitle }),
        sketchId: s.sketchId,
        ...color,
      } satisfies SketchTab;
    }
    case "mermaid": {
      if (typeof s.source !== "string") return null;
      const source = validateMermaidDraftSource(s.source);
      if (!source.ok) return null;
      const title =
        typeof s.title === "string" && s.title.trim()
          ? s.title.trim().slice(0, 80)
          : "Mermaid diagram";
      const visualLayout = validateMermaidVisualLayout(
        (s as { visualLayout?: unknown }).visualLayout,
      );
      return {
        id: allocId(),
        kind: "mermaid",
        ...(isViewMode(s.viewMode) ? { viewMode: s.viewMode } : {}),
        spaceId,
        cold: true,
        title,
        source: source.source,
        ...(visualLayout && { visualLayout }),
        ...color,
      } satisfies MermaidTab;
    }
    default:
      return null;
  }
}

export function freshTerminalTab(
  spaceId: string,
  cwd: string | null,
  allocId: () => number,
): TerminalTab {
  const leafId = allocId();
  return {
    id: allocId(),
    kind: "terminal",
    spaceId,
    cold: true,
    title: cwd ? basename(cwd) : "shell",
    cwd: cwd ?? undefined,
    paneTree: { kind: "leaf", id: leafId, ...(cwd && { cwd }) },
    activeLeafId: leafId,
  };
}

export type HydrationSkip = { index: number; kind: string; reason: string };

export function hydrateTabs(
  serialized: SerializedTab[],
  spaceId: string,
  allocId: () => number,
): Tab[] {
  return hydrateTabsWithReport(serialized, spaceId, allocId).tabs;
}

/**
 * Hydrates a space's saved tabs and says which ones could not come back, so a
 * launch can name them instead of dropping them in silence.
 */
export function hydrateTabsWithReport(
  serialized: SerializedTab[],
  spaceId: string,
  allocId: () => number,
): { tabs: Tab[]; skipped: HydrationSkip[] } {
  if (!Array.isArray(serialized)) return { tabs: [], skipped: [] };
  const out: Tab[] = [];
  const skipped: HydrationSkip[] = [];
  for (const [index, s] of serialized.entries()) {
    const kind =
      s && typeof s === "object" && typeof (s as { kind?: unknown }).kind === "string"
        ? (s as { kind: string }).kind
        : "unknown";
    try {
      const tab = hydrateTab(s, spaceId, allocId);
      if (!tab) {
        skipped.push({ index, kind, reason: "its saved fields are not valid" });
        continue;
      }
      if (
        tab.kind === "graphx" &&
        out.some((t) => t.kind === "graphx" && t.graphId === tab.graphId)
      ) {
        skipped.push({ index, kind, reason: "the same graph is already open in this space" });
        continue;
      }
      const rawNotes = (s as { notes?: unknown }).notes;
      if (Array.isArray(rawNotes)) {
        const valid = rawNotes.filter(isNoteCard);
        if (valid.length) tab.notes = valid;
      }
      restoreReaderFields(s, tab);
      const link = parseTabLink(s.linkedView);
      if (link) tab.linkedView = link;
      out.push(tab);
    } catch {
      skipped.push({ index, kind, reason: "its saved fields are damaged" });
    }
  }
  return { tabs: cleanLinkedTabs(out), skipped };
}
