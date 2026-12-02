import { cn } from "@/lib/utils";
import { nativePaneLayout } from "@/modules/terminal/gl/nativeSurface";
import { useNativeTerminalSurface } from "@/modules/terminal/gl/nativeSurfaceContext";
import { useEffect, useRef, useState } from "react";
import type { FrameStreamStatus, PeerError } from "../lib/native";
import {
  bindRemoteInput,
  type RemoteInputBinding,
} from "../lib/remoteInputBinding";
import { RemoteSession, type RemoteSessionState } from "../lib/remoteSession";

type Props = {
  peerId: string;
  leafId: number;
  focused: boolean;
  canInput: boolean;
  onFocus: (leafId: number) => void;
  onInputError: (error: PeerError) => void;
  onPeerLost: (status: FrameStreamStatus) => void;
};

const PHASE_TEXT: Record<RemoteSessionState["phase"], string | null> = {
  attaching: "Connecting to the terminal…",
  live: null,
  retrying: "Reconnecting…",
  ended: null,
  unavailable: null,
};

/**
 * One terminal of the remote Terax: the host's engine frames drawn by this
 * window's renderer, at the host's grid size, and input sent back to it.
 */
export function RemoteTerminalPane({
  peerId,
  leafId,
  focused,
  canInput,
  onFocus,
  onInputError,
  onPeerLost,
}: Props) {
  const surface = useNativeTerminalSurface();
  const renderer = surface?.renderer ?? null;
  const rootRef = surface?.root;
  const subscribeLayout = surface?.subscribeLayout;
  const host = useRef<HTMLDivElement>(null);
  const binding = useRef<RemoteInputBinding | null>(null);
  const [state, setState] = useState<RemoteSessionState>({
    phase: "attaching",
    message: null,
    grid: null,
  });
  const latest = useRef({ canInput, onInputError, onPeerLost });
  latest.current = { canInput, onInputError, onPeerLost };

  useEffect(() => {
    const element = host.current;
    const root = rootRef?.current;
    if (!renderer || !element || !subscribeLayout || !root) return;
    let disposed = false;
    let frame = 0;
    const session = new RemoteSession(peerId, leafId, renderer, {
      onState: (next) => {
        if (!disposed) setState(next);
      },
      onInputError: (error) => latest.current.onInputError(error),
      onPeerLost: (status) => latest.current.onPeerLost(status),
    });
    const measure = () => {
      frame = 0;
      if (disposed) return;
      const box = element.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) {
        session.setRect({ x: 0, y: 0, width: 0, height: 0 });
        return;
      }
      session.setRect(
        nativePaneLayout(box, root.getBoundingClientRect(), renderer.cellSize)
          .rect,
      );
    };
    const schedule = () => {
      if (!frame && !disposed) frame = requestAnimationFrame(measure);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(element);
    const unsubscribe = subscribeLayout(schedule);
    measure();
    binding.current = bindRemoteInput(element, renderer, {
      send: (event) => session.send(event),
      grid: () => session.grid,
      canInput: () => latest.current.canInput,
      onFocus: (has) => {
        session.setFocused(has);
        if (has) onFocus(leafId);
      },
    });
    session.setFocused(false);
    session.start();
    return () => {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      resize.disconnect();
      unsubscribe();
      binding.current?.dispose();
      binding.current = null;
      session.dispose();
    };
  }, [peerId, leafId, renderer, rootRef, subscribeLayout, onFocus]);

  useEffect(() => {
    if (focused && canInput) binding.current?.focus();
  }, [focused, canInput]);

  const overlay =
    state.phase === "ended" || state.phase === "unavailable"
      ? state.message
      : PHASE_TEXT[state.phase];

  return (
    <div
      ref={host}
      data-remote-leaf={leafId}
      className={cn(
        "relative h-full w-full overflow-hidden rounded-md",
        focused && "ring-1 ring-inset ring-primary/35",
      )}
    >
      {overlay ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span
            className={cn(
              "rounded-md bg-card/85 px-3 py-1.5 text-xs shadow-sm",
              state.phase === "unavailable"
                ? "text-destructive"
                : "text-muted-foreground",
            )}
          >
            {overlay}
          </span>
        </div>
      ) : null}
      {state.phase === "retrying" && state.message ? (
        <span className="sr-only">{state.message}</span>
      ) : null}
    </div>
  );
}
