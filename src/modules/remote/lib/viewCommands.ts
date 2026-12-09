import type { Tab } from "@/modules/tabs";
import {
  fail,
  invalid,
  payloadObject,
  type RemoteHandlers,
} from "./commandKit";
import {
  REMOTE_VIEW_MAX_BYTES,
  REMOTE_VIEW_MAX_SPEC_CHARS,
  type RemoteTabView,
  type RemoteViewImage,
} from "./protocol";
import { isViewTab, viewTitle } from "./tabsCommands";

/** A drawing's scene as the desktop keeps it; only what a render needs. */
export type ViewScene = {
  elements: readonly {
    id?: unknown;
    version?: unknown;
    versionNonce?: unknown;
    isDeleted?: unknown;
  }[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
};

export type ViewRender = {
  bytes: Uint8Array;
  width: number;
  height: number;
  /** Pixels per drawing unit of a PNG; below 1 it was drawn smaller. */
  scale: number;
};

export type ViewCommandDeps = {
  getTabs: () => readonly Tab[];
  /** The scene wherever the drawing is: its tab, its own window or its file. */
  readSketch: (sketchId: string) => Promise<ViewScene>;
  renderSketch: (
    scene: ViewScene,
    options: { format: "svg" | "png"; maxSize?: number; dark: boolean },
  ) => Promise<ViewRender>;
  /** A Mermaid diagram as SVG text, as the desktop's Mermaid tab draws it. */
  renderMermaid: (source: string, dark: boolean) => Promise<string>;
  /** A GraphX tab's source checked as its tab checks it, as JSON. */
  graphSpec: (source: string) => string;
};

/** Larger drawings are left to the desktop: their render would stall it. */
export const VIEW_MAX_ELEMENTS = 20_000;
/** An SVG above this goes as a PNG instead (embedded images, huge scenes). */
export const VIEW_SVG_MAX_BYTES = 2 * 1024 * 1024;
/** Longest PNG sides tried in turn until the picture fits the size cap. */
export const VIEW_PNG_SIDES = [2400, 1600, 1024] as const;
const CACHE_ENTRIES = 6;

/** FNV-1a, 32 bits: a change detector, not a security boundary. */
export function fnv1a(text: string, seed = 0x811c9dc5): number {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/**
 * Changes whenever what the drawing shows changes: Excalidraw bumps an
 * element's version on every edit, and deleted elements are not drawn.
 */
export function sceneVersion(scene: ViewScene): string {
  let hash = 0x811c9dc5;
  let count = 0;
  for (const element of scene.elements) {
    if (element.isDeleted === true) continue;
    count += 1;
    hash = fnv1a(
      `${String(element.id)}:${String(element.version)}:${String(element.versionNonce)};`,
      hash,
    );
  }
  hash = fnv1a(
    `${String(scene.appState.viewBackgroundColor ?? "")}|${Object.keys(scene.files).sort().join(",")}`,
    hash,
  );
  return `${count}-${hash.toString(36)}`;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk)
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

function liveElements(scene: ViewScene): number {
  let count = 0;
  for (const element of scene.elements) if (element.isDeleted !== true) count++;
  return count;
}

function messageOf(error: unknown): string {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "message" in error
        ? String((error as { message: unknown }).message)
        : String(error);
  return message
    .replace(/^Error:\s*/i, "")
    .trim()
    .slice(0, 300);
}

type Picture = { image: RemoteViewImage | null; reduced?: boolean };

/**
 * remote.tab.view: a read-only picture of a drawing or a diagram tab. A drawing
 * goes as SVG, or as a PNG small enough for the cap when its SVG is too large;
 * a Mermaid tab as the SVG its tab draws; a GraphX tab as its document, which
 * the phone draws in the desktop's own sandboxed GraphX frame. The phone sends
 * the version it holds and gets `unchanged` without a render while the tab
 * has not changed, so it can ask every few seconds.
 */
export function createViewCommands(deps: ViewCommandDeps): RemoteHandlers {
  const cache = new Map<string, Promise<Picture>>();

  function remember(key: string, make: () => Promise<Picture>) {
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    const made = make();
    cache.set(key, made);
    // A failed render is tried again on the next ask.
    made.catch(() => {
      if (cache.get(key) === made) cache.delete(key);
    });
    while (cache.size > CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    return made;
  }

  async function sketchPicture(
    scene: ViewScene,
    dark: boolean,
  ): Promise<Picture> {
    if (liveElements(scene) === 0) return { image: null };
    const svg = await deps.renderSketch(scene, { format: "svg", dark });
    if (svg.bytes.length <= VIEW_SVG_MAX_BYTES)
      return {
        image: {
          mime: "image/svg+xml",
          data: toBase64(svg.bytes),
          width: svg.width,
          height: svg.height,
        },
      };
    for (const maxSize of VIEW_PNG_SIDES) {
      const png = await deps.renderSketch(scene, {
        format: "png",
        maxSize,
        dark,
      });
      if (png.bytes.length <= REMOTE_VIEW_MAX_BYTES)
        return {
          image: {
            mime: "image/png",
            data: toBase64(png.bytes),
            width: png.width,
            height: png.height,
          },
          ...(png.scale < 1 ? { reduced: true } : {}),
        };
    }
    fail(
      "command_failed",
      "This drawing is too large to show on the phone; open it on the desktop",
    );
  }

  async function view(payload: unknown): Promise<RemoteTabView> {
    const body = payloadObject(payload);
    for (const key of Object.keys(body))
      if (key !== "tabId" && key !== "since" && key !== "dark")
        invalid(`Unexpected field ${key}`);
    const { tabId, since, dark } = body;
    if (typeof tabId !== "number" || !Number.isSafeInteger(tabId) || tabId < 0)
      invalid("tabId must be an id");
    if (
      since !== undefined &&
      (typeof since !== "string" || since.length > 128)
    )
      invalid("since must be a version");
    if (dark !== undefined && typeof dark !== "boolean")
      invalid("dark must be a boolean");
    const tab = deps.getTabs().find((t) => t.id === tabId);
    if (!tab || !isViewTab(tab))
      fail("command_failed", `Tab ${tabId} is not a drawing or a diagram`);
    const shade = dark === true ? "d" : "l";
    const base = { tabId, kind: tab.kind, title: viewTitle(tab) };

    if (tab.kind === "graphx") {
      const version = `g:${tab.documentId}:${tab.revision}`;
      if (since === version) return { ...base, version, unchanged: true };
      let spec: string;
      try {
        spec = deps.graphSpec(tab.source);
      } catch (error) {
        fail(
          "command_failed",
          `The diagram cannot be read: ${messageOf(error)}`,
        );
      }
      if (spec.length > REMOTE_VIEW_MAX_SPEC_CHARS)
        fail(
          "command_failed",
          "This diagram is too large to show on the phone; open it on the desktop",
        );
      return { ...base, kind: "graphx", version, spec };
    }

    if (tab.kind === "mermaid") {
      const version = `m:${fnv1a(tab.source).toString(36)}:${tab.source.length}:${shade}`;
      if (since === version) return { ...base, version, unchanged: true };
      const picture = await remember(`${tabId}|${version}`, async () => {
        if (!tab.source.trim()) return { image: null };
        let svg: string;
        try {
          svg = await deps.renderMermaid(tab.source, dark === true);
        } catch (error) {
          fail(
            "command_failed",
            `The diagram does not render: ${messageOf(error)}`,
          );
        }
        const bytes = new TextEncoder().encode(svg);
        if (bytes.length > REMOTE_VIEW_MAX_BYTES)
          fail(
            "command_failed",
            "This diagram is too large to show on the phone; open it on the desktop",
          );
        return {
          image: {
            mime: "image/svg+xml",
            data: toBase64(bytes),
            ...svgSize(svg),
          },
        };
      });
      return { ...base, kind: "mermaid", version, ...picture };
    }

    let scene: ViewScene;
    try {
      scene = await deps.readSketch(tab.sketchId);
    } catch (error) {
      fail("command_failed", `The drawing cannot be read: ${messageOf(error)}`);
    }
    if (liveElements(scene) > VIEW_MAX_ELEMENTS)
      fail(
        "command_failed",
        "This drawing is too large to show on the phone; open it on the desktop",
      );
    const version = `s:${sceneVersion(scene)}:${shade}`;
    if (since === version) return { ...base, version, unchanged: true };
    const picture = await remember(`${tabId}|${version}`, async () => {
      try {
        return await sketchPicture(scene, dark === true);
      } catch (error) {
        if (
          typeof error === "object" &&
          error !== null &&
          "code" in (error as Record<string, unknown>)
        )
          throw error;
        fail(
          "command_failed",
          `The drawing does not render: ${messageOf(error)}`,
        );
      }
    });
    return { ...base, kind: "sketch", version, ...picture };
  }

  return { "remote.tab.view": view };
}

/** The size Mermaid gave its SVG: its viewBox, which its width may not say. */
export function svgSize(svg: string): { width: number; height: number } {
  const head = svg.slice(0, 2048);
  const box =
    /viewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*"/.exec(
      head,
    );
  if (box) {
    const width = Math.round(Number(box[1]));
    const height = Math.round(Number(box[2]));
    if (width > 0 && height > 0) return { width, height };
  }
  const width = /\swidth="([\d.]+)(?:px)?"/.exec(head);
  const height = /\sheight="([\d.]+)(?:px)?"/.exec(head);
  return {
    width: width ? Math.round(Number(width[1])) : 0,
    height: height ? Math.round(Number(height[1])) : 0,
  };
}
