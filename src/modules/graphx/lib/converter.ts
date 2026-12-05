import { useEffect, useRef } from "react";
import type { GraphOriginFormat } from "./converted";

export type ConvertResult =
  | { ok: true; spec: unknown; warnings: string[] }
  | { ok: false; message: string };

const TIMEOUT_MS = 15000;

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
  private readonly receive = (event: MessageEvent) => {
    if (
      event.source !== this.frame?.contentWindow ||
      event.data?.token !== this.token
    )
      return;
    const { type, requestId } = event.data;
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

  dispose() {
    window.removeEventListener("message", this.receive);
    for (const settle of this.pending.values())
      settle({ ok: false, message: "Closed." });
    this.pending.clear();
    this.frame?.remove();
    this.frame = null;
    this.ready = null;
  }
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
