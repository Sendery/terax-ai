import type {
  RemoteTabView,
  RemoteTabViewPayload,
  RemoteViewImage,
} from "@/modules/remote/lib/protocol";
import { IconButton, ViewHeader } from "@/modules/remote/web/components/Header";
import { Icon } from "@/modules/remote/web/components/Icon";
import { useBack } from "@/modules/remote/web/lib/hooks";
import { usePolling } from "@/modules/remote/web/lib/usePolling";
import {
  findView,
  fitTransform,
  graphRenderMessage,
  imageSource,
  keepInView,
  type Size,
  type Transform,
  VIEW_POLL_MS,
  VIEW_TIMEOUT_MS,
  viewKindLabel,
  zoomAt,
} from "@/modules/remote/web/lib/viewer";
import { useShell } from "@/modules/remote/web/shell";
import {
  type CSSProperties,
  type PointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

type Shown = Exclude<RemoteTabView, { unchanged: true }>;

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

const isDark = () => document.documentElement.classList.contains("dark");

/**
 * A drawing or a diagram tab of the desktop, read-only: it follows the tab as
 * it changes there, pans with a finger and zooms with two or a double tap.
 */
export default function ViewerView({
  tabId,
  onClose,
}: {
  tabId: number;
  onClose: () => void;
}) {
  const shell = useShell();
  const { api } = shell;
  const listed = findView(shell.tabs, tabId);
  const [shown, setShown] = useState<Shown | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [dark, setDark] = useState(isDark);
  const version = useRef<string | null>(null);

  useBack(() => {
    onClose();
    return true;
  });

  // The page follows the phone's light or dark; a change is a new render.
  useEffect(() => {
    const observer = new MutationObserver(() => setDark(isDark()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new shade asks again from scratch.
  useEffect(() => {
    version.current = null;
  }, [dark]);

  // Closed on the desktop once it was listed; a drawing the phone just opened
  // may not be in the list yet.
  const seen = useRef(false);
  if (listed) seen.current = true;
  const gone = seen.current && shell.tabs !== null && listed === null;

  const load = useCallback(async () => {
    try {
      const payload: RemoteTabViewPayload = {
        tabId,
        dark,
        ...(version.current ? { since: version.current } : {}),
      };
      const result = await api.call<RemoteTabView>("remote.tab.view", payload, {
        timeoutMs: VIEW_TIMEOUT_MS,
      });
      setProblem(null);
      if ("unchanged" in result) return;
      version.current = result.version;
      setShown(result);
    } catch (error) {
      setProblem(messageOf(error, "The tab could not be shown"));
    }
  }, [api, tabId, dark]);
  const refresh = usePolling(load, VIEW_POLL_MS, !gone);

  const title = listed?.title ?? shown?.title ?? "Drawing";
  const kind = listed
    ? viewKindLabel(listed)
    : shown
      ? viewKindLabel({ kind: shown.kind, origin: null })
      : "";
  const [zoomCommand, setZoomCommand] = useState<{
    op: "in" | "out" | "fit";
    at: number;
  } | null>(null);
  const image =
    shown && shown.kind !== "graphx" && "image" in shown ? shown.image : null;

  return (
    <div
      className="r-view"
      style={
        listed?.color
          ? ({ "--r-tint": listed.color } as CSSProperties)
          : undefined
      }
    >
      <ViewHeader
        title={title}
        subtitle={
          <span className="r-ellipsis">
            {[kind, "read-only", shell.desktop.name]
              .filter(Boolean)
              .join(" · ")}
          </span>
        }
        tile={
          <span className="r-tile r-tile-view" aria-hidden="true">
            <Icon
              name={listed?.kind === "sketch" ? "pencil" : "flow"}
              size={18}
            />
          </span>
        }
        back={{ label: "Back to the tabs", run: onClose }}
        actions={
          image ? (
            <>
              <IconButton
                icon="minus"
                label="Zoom out"
                onClick={() => setZoomCommand({ op: "out", at: Date.now() })}
              />
              <IconButton
                icon="plus"
                label="Zoom in"
                onClick={() => setZoomCommand({ op: "in", at: Date.now() })}
              />
              <IconButton
                icon="fit"
                label="Fit to the screen"
                onClick={() => setZoomCommand({ op: "fit", at: Date.now() })}
              />
            </>
          ) : (
            <IconButton icon="refresh" label="Refresh" onClick={refresh} />
          )
        }
      />

      {problem ? (
        <p className="r-problem" role="alert">
          {problem}
        </p>
      ) : null}
      {shown && "reduced" in shown && shown.reduced ? (
        <p className="r-hint r-center">
          Too large for full detail on the phone: shown smaller.
        </p>
      ) : null}

      {gone ? (
        <div className="r-scroll">
          <p className="r-hint">This tab was closed on the desktop.</p>
        </div>
      ) : !shown ? (
        <div className="r-scroll">
          {problem ? null : <p className="r-hint">Loading…</p>}
        </div>
      ) : shown.kind === "graphx" ? (
        <GraphStage
          key={`${shown.version}:${dark}`}
          spec={shown.spec}
          version={shown.version}
          dark={dark}
        />
      ) : image ? (
        <ImageStage
          image={image}
          label={`${title}, ${kind}`}
          zoom={zoomCommand}
        />
      ) : (
        <div className="r-scroll">
          <p className="r-hint">
            {shown.kind === "sketch"
              ? "Nothing is drawn yet. What is drawn on the desktop shows here."
              : "This diagram has no source yet."}
          </p>
        </div>
      )}
    </div>
  );
}

const DOUBLE_TAP_MS = 300;
const TAP_SLOP_PX = 10;
const BUTTON_ZOOM = 1.5;

/** A picture that pans with one finger and zooms with two. */
function ImageStage({
  image,
  label,
  zoom,
}: {
  image: RemoteViewImage;
  label: string;
  zoom: { op: "in" | "out" | "fit"; at: number } | null;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 });
  const [transform, setTransform] = useState<Transform | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    start: Transform;
    a: { x: number; y: number };
    distance: number;
    moved: boolean;
  } | null>(null);
  const lastTap = useRef(0);
  const src = imageSource(image);
  const content: Size = {
    width: Math.max(1, image.width),
    height: Math.max(1, image.height),
  };

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry)
        setViewport({
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Fits once the stage has a size, and again when the stage or the picture's
  // size changes; an edit that keeps the size keeps the zoom and the place.
  // biome-ignore lint/correctness/useExhaustiveDependencies: content stands for image.width and image.height.
  useEffect(() => {
    if (viewport.width > 0 && viewport.height > 0)
      setTransform(fitTransform(content, viewport));
  }, [viewport.width, viewport.height, image.width, image.height]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: each header tap is one command.
  useEffect(() => {
    if (!zoom || !transform) return;
    const centre = { x: viewport.width / 2, y: viewport.height / 2 };
    if (zoom.op === "fit") setTransform(fitTransform(content, viewport));
    else
      setTransform(
        keepInView(
          zoomAt(
            transform,
            zoom.op === "in" ? BUTTON_ZOOM : 1 / BUTTON_ZOOM,
            centre,
          ),
          content,
          viewport,
        ),
      );
  }, [zoom?.at]);

  const local = (event: PointerEvent) => {
    const box = stage.current?.getBoundingClientRect();
    return {
      x: event.clientX - (box?.left ?? 0),
      y: event.clientY - (box?.top ?? 0),
    };
  };

  const begin = () => {
    const points = [...pointers.current.values()];
    if (!transform || points.length === 0) {
      gesture.current = null;
      return;
    }
    const [a, b] = points;
    gesture.current = {
      start: transform,
      a: b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a,
      distance: b ? Math.hypot(a.x - b.x, a.y - b.y) : 0,
      moved: gesture.current?.moved ?? false,
    };
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, local(event));
    if (pointers.current.size === 1) gesture.current = null;
    begin();
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId) || !gesture.current) return;
    pointers.current.set(event.pointerId, local(event));
    const g = gesture.current;
    const [a, b] = [...pointers.current.values()];
    const centre = b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a;
    const dx = centre.x - g.a.x;
    const dy = centre.y - g.a.y;
    if (Math.hypot(dx, dy) > TAP_SLOP_PX || b) g.moved = true;
    let next: Transform = { ...g.start, x: g.start.x + dx, y: g.start.y + dy };
    if (b && g.distance > 0) {
      const factor = Math.hypot(a.x - b.x, a.y - b.y) / g.distance;
      next = zoomAt(next, factor, centre);
    }
    setTransform(keepInView(next, content, viewport));
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const moved = gesture.current?.moved ?? false;
    const point = local(event);
    pointers.current.delete(event.pointerId);
    if (pointers.current.size > 0) {
      begin();
      return;
    }
    gesture.current = null;
    if (moved || !transform) return;
    // A double tap zooms in on that spot, or back to the whole picture.
    const now = Date.now();
    if (now - lastTap.current < DOUBLE_TAP_MS) {
      lastTap.current = 0;
      const fit = fitTransform(content, viewport);
      setTransform(
        transform.scale > fit.scale * 1.05
          ? fit
          : keepInView(zoomAt(transform, 2.5, point), content, viewport),
      );
    } else lastTap.current = now;
  };

  if (!src)
    return (
      <div className="r-scroll">
        <p className="r-problem">
          The desktop sent a picture the phone cannot show.
        </p>
      </div>
    );
  return (
    <div
      ref={stage}
      className="r-viewer-stage"
      data-noswipe
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {transform ? (
        <img
          src={src}
          alt={label}
          draggable={false}
          width={content.width}
          height={content.height}
          style={{
            transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * The desktop's own GraphX frame, served by the desktop and sandboxed without
 * same-origin, drawing the tab's document; GraphX pans and zooms it itself.
 */
function GraphStage({
  spec,
  version,
  dark,
}: {
  spec: string;
  version: string;
  dark: boolean;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const token = useRef(crypto.randomUUID()).current;
  const [state, setState] = useState<string | null>("Loading GraphX…");
  const message = useMemo(
    () => graphRenderMessage(spec, token, version, dark),
    [spec, token, version, dark],
  );

  useEffect(() => {
    if (!message) return;
    let sent = false;
    const receive = (event: MessageEvent) => {
      const target = frame.current?.contentWindow;
      if (!target || event.source !== target || event.data?.token !== token)
        return;
      const type = event.data?.type;
      if (type === "terax:graphx:ready" && !sent) {
        sent = true;
        setState("Laying out…");
        target.postMessage(message, "*");
      } else if (type === "terax:graphx:rendered") setState(null);
      else if (type === "terax:graphx:error")
        setState(
          event.data?.reason === "styles"
            ? "GraphX styles are unavailable here."
            : "GraphX could not lay out this diagram.",
        );
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [message, token]);

  if (!message)
    return (
      <div className="r-scroll">
        <p className="r-problem">
          The desktop sent a diagram the phone cannot read.
        </p>
      </div>
    );
  return (
    <div className="r-viewer-stage r-viewer-graph" data-noswipe>
      <iframe
        ref={frame}
        title="Diagram"
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        src={`/graphx/index.html#${token}`}
        onLoad={() =>
          frame.current?.contentWindow?.postMessage(
            { type: "terax:graphx:hello", token },
            "*",
          )
        }
      />
      {state ? (
        <p className="r-viewer-status" role="status">
          {state}
        </p>
      ) : null}
    </div>
  );
}
