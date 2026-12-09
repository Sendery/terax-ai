import { useEffect, useRef } from "react";
import type { GraphOriginFormat } from "./converted";

export type ConvertResult =
  | { ok: true; spec: unknown; warnings: string[] }
  | { ok: false; message: string };

const TIMEOUT_MS = 15000;
export const LAYOUT_TIMEOUT_MS = 10000;

/** A node or group box from GraphX's own layout, in its coordinates. */
export type LayoutBox = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
};

export type LayoutResult =
  | { ok: true; boxes: LayoutBox[]; direction: "right" | "down" }
  | { ok: false; message: string };

const MAX_BOXES = 400;

/** Only well-formed boxes: an id and four finite numbers. */
export function parseLayoutBoxes(value: unknown): LayoutBox[] {
  if (!Array.isArray(value)) return [];
  const boxes: LayoutBox[] = [];
  for (const item of value.slice(0, MAX_BOXES)) {
    if (typeof item !== "object" || item === null) continue;
    const { id, x, y, w, h } = item as Record<string, unknown>;
    if (
      typeof id === "string" &&
      id.length <= 64 &&
      [x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n)) &&
      (w as number) > 0 &&
      (h as number) > 0
    )
      boxes.push({
        id,
        x: x as number,
        y: y as number,
        w: w as number,
        h: h as number,
      });
  }
  return boxes;
}

/**
 * Converts Mermaid or PlantUML text to a GraphX spec with the engine's own
 * converter, inside a hidden copy of the sandboxed GraphX frame, the same
 * place `GraphFrame` converts the Mermaid it draws. Nothing is drawn.
 */
export class GraphConverter {
  private frame: HTMLIFrameElement | null = null;
  private readonly token = crypto.randomUUID();
  private ready: Promise<void> | null = null;
  private readonly pending = new Map<string, (result: ConvertResult) => void>();
  private readonly layouts = new Map<string, (result: LayoutResult) => void>();
  private readonly receive = (event: MessageEvent) => {
    if (
      event.source !== this.frame?.contentWindow ||
      event.data?.token !== this.token
    )
      return;
    const { type, requestId } = event.data;
    const laid =
      typeof requestId === "string" ? this.layouts.get(requestId) : undefined;
    if (laid && type === "terax:graphx:laid-out") {
      laid({
        ok: true,
        boxes: parseLayoutBoxes(event.data.boxes),
        direction: event.data.direction === "down" ? "down" : "right",
      });
      return;
    }
    if (laid && type === "terax:graphx:layout-error") {
      laid({ ok: false, message: "GraphX could not lay out the document." });
      return;
    }
    const settle =
      typeof requestId === "string" ? this.pending.get(requestId) : undefined;
    if (!settle) return;
    if (type === "terax:graphx:converted") {
      const warnings = Array.isArray(event.data.warnings)
        ? event.data.warnings
            .filter((w: unknown): w is string => typeof w === "string")
            .slice(0, 20)
        : [];
      settle({ ok: true, spec: event.data.spec, warnings });
    } else if (type === "terax:graphx:convert-error") {
      settle({
        ok: false,
        message:
          typeof event.data.message === "string"
            ? event.data.message.slice(0, 300)
            : "The source could not be converted.",
      });
    }
  };

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = new Promise<void>((resolve, reject) => {
      const frame = document.createElement("iframe");
      frame.setAttribute("sandbox", "allow-scripts");
      frame.setAttribute("aria-hidden", "true");
      frame.tabIndex = -1;
      frame.referrerPolicy = "no-referrer";
      frame.style.cssText =
        "position:fixed;width:1px;height:1px;left:-10px;top:-10px;border:0;opacity:0;pointer-events:none";
      const timer = window.setTimeout(
        () => reject(new Error("GraphX did not load")),
        TIMEOUT_MS,
      );
      const hello = (event: MessageEvent) => {
        if (
          event.source !== frame.contentWindow ||
          event.data?.token !== this.token ||
          event.data.type !== "terax:graphx:ready"
        )
          return;
        window.clearTimeout(timer);
        window.removeEventListener("message", hello);
        resolve();
      };
      window.addEventListener("message", hello);
      window.addEventListener("message", this.receive);
      frame.onload = () =>
        frame.contentWindow?.postMessage(
          { type: "terax:graphx:hello", token: this.token },
          "*",
        );
      frame.src = `/graphx/index.html#${this.token}`;
      document.body.appendChild(frame);
      this.frame = frame;
    });
    this.ready.catch(() => {
      this.ready = null;
    });
    return this.ready;
  }

  async convert(
    format: GraphOriginFormat,
    source: string,
    title?: string,
  ): Promise<ConvertResult> {
    try {
      await this.start();
    } catch {
      return {
        ok: false,
        message: "GraphX did not load. Close and reopen the panel.",
      };
    }
    const requestId = crypto.randomUUID();
    return new Promise<ConvertResult>((resolve) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(requestId);
        resolve({ ok: false, message: "The conversion took too long." });
      }, TIMEOUT_MS);
      this.pending.set(requestId, (result) => {
        window.clearTimeout(timer);
        this.pending.delete(requestId);
        resolve(result);
      });
      this.frame?.contentWindow?.postMessage(
        {
          type: "terax:graphx:convert",
          token: this.token,
          requestId,
          format,
          source,
          title,
        },
        "*",
      );
    });
  }

  /**
   * GraphX's own layout (ELK) of a spec, run off screen in the sandboxed
   * frame: node and group boxes only, nothing drawn.
   */
  async layout(
    spec: string,
    timeoutMs = LAYOUT_TIMEOUT_MS,
  ): Promise<LayoutResult> {
    try {
      await this.start();
    } catch {
      return { ok: false, message: "GraphX did not load." };
    }
    const requestId = crypto.randomUUID();
    return new Promise<LayoutResult>((resolve) => {
      const timer = window.setTimeout(() => {
        this.layouts.delete(requestId);
        resolve({ ok: false, message: "The layout took too long." });
      }, timeoutMs);
      this.layouts.set(requestId, (result) => {
        window.clearTimeout(timer);
        this.layouts.delete(requestId);
        resolve(result);
      });
      this.frame?.contentWindow?.postMessage(
        { type: "terax:graphx:layout", token: this.token, requestId, spec },
        "*",
      );
    });
  }

  dispose() {
    window.removeEventListener("message", this.receive);
    for (const settle of this.pending.values())
      settle({ ok: false, message: "Closed." });
    this.pending.clear();
    for (const settle of this.layouts.values())
      settle({ ok: false, message: "Closed." });
    this.layouts.clear();
    this.frame?.remove();
    this.frame = null;
    this.ready = null;
  }
}

let shared: GraphConverter | null = null;

/** One hidden frame for a window's agent conversions and drawing layouts, made on first use. */
export function sharedGraphConverter(): GraphConverter {
  shared ??= new GraphConverter();
  return shared;
}

/** One converter for the lifetime of a component, created on first use. */
export function useGraphConverter(): () => GraphConverter {
  const ref = useRef<GraphConverter | null>(null);
  useEffect(() => () => ref.current?.dispose(), []);
  return () => {
    ref.current ??= new GraphConverter();
    return ref.current;
  };
}
