import type {
  RemoteTabsResult,
  RemoteViewImage,
  RemoteViewKind,
  RemoteViewTab,
} from "@/modules/remote/lib/protocol";

/** How often an open drawing or diagram asks whether it changed. */
export const VIEW_POLL_MS = 3000;
/** A render of a large drawing may take a while on the desktop. */
export const VIEW_TIMEOUT_MS = 90_000;

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;

export const VIEW_KIND_LABEL: Record<RemoteViewKind, string> = {
  sketch: "Drawing",
  mermaid: "Mermaid",
  graphx: "GraphX",
};

/** What the phone calls a view tab, with what a GraphX one came from. */
export function viewKindLabel(view: Pick<RemoteViewTab, "kind" | "origin">) {
  if (view.kind === "graphx" && view.origin === "plantuml")
    return "GraphX from PlantUML";
  if (view.kind === "graphx" && view.origin === "mermaid")
    return "GraphX from Mermaid";
  return VIEW_KIND_LABEL[view.kind];
}

export function findView(
  tabs: RemoteTabsResult | null,
  tabId: number,
): RemoteViewTab | null {
  return tabs?.views?.find((view) => view.tabId === tabId) ?? null;
}

/** Views by space, in the order the desktop lists spaces. */
export function viewsBySpace(
  tabs: RemoteTabsResult | null,
): Map<string, RemoteViewTab[]> {
  const out = new Map<string, RemoteViewTab[]>();
  for (const view of tabs?.views ?? []) {
    const list = out.get(view.spaceId);
    if (list) list.push(view);
    else out.set(view.spaceId, [view]);
  }
  return out;
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * The picture as an `img` source. Only `data:` URLs pass the page's policy,
 * and an SVG in an `img` runs no script and loads nothing.
 */
export function imageSource(image: RemoteViewImage): string | null {
  if (image.mime !== "image/svg+xml" && image.mime !== "image/png") return null;
  if (!BASE64.test(image.data)) return null;
  return `data:${image.mime};base64,${image.data}`;
}

export type Size = { width: number; height: number };
export type Transform = { scale: number; x: number; y: number };

export function clampZoom(scale: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
}

/** The whole picture centred in the viewport, never above its own size. */
export function fitTransform(
  content: Size,
  viewport: Size,
  padding = 12,
): Transform {
  const width = Math.max(1, content.width);
  const height = Math.max(1, content.height);
  const room = {
    width: Math.max(1, viewport.width - padding * 2),
    height: Math.max(1, viewport.height - padding * 2),
  };
  const scale = clampZoom(
    Math.min(1, room.width / width, room.height / height),
  );
  return {
    scale,
    x: (viewport.width - width * scale) / 2,
    y: (viewport.height - height * scale) / 2,
  };
}

/** Zooms by `factor` keeping the picture's point under `at` where it is. */
export function zoomAt(
  transform: Transform,
  factor: number,
  at: { x: number; y: number },
): Transform {
  const scale = clampZoom(transform.scale * factor);
  const applied = scale / transform.scale;
  return {
    scale,
    x: at.x - (at.x - transform.x) * applied,
    y: at.y - (at.y - transform.y) * applied,
  };
}

/**
 * Keeps at least `margin` pixels of the picture on screen, so a fling never
 * loses it off an edge.
 */
export function keepInView(
  transform: Transform,
  content: Size,
  viewport: Size,
  margin = 48,
): Transform {
  const width = content.width * transform.scale;
  const height = content.height * transform.scale;
  const x = Math.min(
    viewport.width - Math.min(margin, width),
    Math.max(Math.min(margin, width) - width, transform.x),
  );
  const y = Math.min(
    viewport.height - Math.min(margin, height),
    Math.max(Math.min(margin, height) - height, transform.y),
  );
  return { ...transform, x, y };
}

/**
 * The message that asks the GraphX frame to draw a document, as the desktop's
 * GraphX tab sends it. Null when the document is not JSON.
 */
export function graphRenderMessage(
  spec: string,
  token: string,
  version: string,
  dark: boolean,
): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(spec);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    return null;
  return {
    type: "terax:graphx:render",
    token,
    spec: parsed,
    // The frame checks a short document id and a safe integer revision.
    documentId: `remote-${fnv(version)}`,
    revision: 1,
    theme: dark ? "dark" : "light",
  };
}

function fnv(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}
