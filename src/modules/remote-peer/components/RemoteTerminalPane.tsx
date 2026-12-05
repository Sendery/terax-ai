import { cn } from "@/lib/utils";
import type { RemoteTerminalAttachResult } from "@/modules/remote/lib/protocol";
import {
  EngineSession,
  type ReplicaStatus,
} from "@/modules/terminal/gl/engineSession";
import {
  getNativeLeaf,
  takeNativeLeaf,
} from "@/modules/terminal/gl/nativeLeafRegistry";
import type { OpenNative } from "@/modules/terminal/gl/nativeLeafSession";
import { QuietOpenError } from "@/modules/terminal/lib/openErrors";
import { NativeTerminalPane } from "@/modules/terminal/NativeTerminalPane";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { attachWhenStarted } from "../lib/attachPane";
import { type PeerError, peerCommand, peerErrorMessage } from "../lib/native";
import {
  ENDED_MESSAGE,
  INITIAL_REPLICA_STATE,
  NOT_STARTED_MESSAGE,
  type ReplicaPaneState,
  remoteLeafId,
  replicaStep,
  STARTING_MESSAGE,
} from "../lib/replicaPane";

type Props = {
  peerId: string;
  /** The host's leaf id. */
  leafId: number;
  focused: boolean;
  onFocus: (leafId: number) => void;
  onInputError: (error: PeerError) => void;
  onPeerLost: (status: ReplicaStatus) => void;
};

const PHASE_TEXT: Record<ReplicaPaneState["phase"], string | null> = {
  attaching: "Connecting to the terminal…",
  waiting: null,
  live: null,
  retrying: "Reconnecting…",
  ended: null,
  unavailable: null,
};

/**
 * One terminal of the remote Terax: a replica of the host's terminal in an
 * ordinary native pane, so scrollback, selection, copy, search, links and
 * the IME work as they do locally. The replica's grid is the host's; a
 * larger pane leaves room around it and a smaller one clips it.
 */
export function RemoteTerminalPane({
  peerId,
  leafId,
  focused,
  onFocus,
  onInputError,
  onPeerLost,
}: Props) {
  const localLeaf = useMemo(
    () => remoteLeafId(peerId, leafId),
    [peerId, leafId],
  );
  const [view, setView] = useState<ReplicaPaneState>(INITIAL_REPLICA_STATE);
  const state = useRef<ReplicaPaneState>(INITIAL_REPLICA_STATE);
  const latest = useRef({ onInputError, onPeerLost });
  latest.current = { onInputError, onPeerLost };
  const reattach = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Set when the pane goes away, so a wait for the host pane stops. */
  const closed = useRef(false);

  const update = useCallback((next: ReplicaPaneState) => {
    state.current = next;
    setView(next);
  }, []);

  const onStatus = useCallback(
    (status: ReplicaStatus) => {
      const step = replicaStep(state.current, status);
      update(step.state);
      const effect = step.effect;
      switch (effect.kind) {
        case "reattach":
          if (reattach.current) clearTimeout(reattach.current);
          reattach.current = setTimeout(() => {
            reattach.current = null;
            void getNativeLeaf(localLeaf)
              ?.respawn()
              .catch(() => {});
          }, effect.delayMs);
          return;
        case "peerLost":
          latest.current.onPeerLost(effect.status);
          return;
        case "inputError":
          latest.current.onInputError(effect.error);
          return;
        case "none":
          return;
      }
    },
    [localLeaf, update],
  );

  const openSession = useMemo<OpenNative>(
    () => async (renderer, options) => {
      closed.current = false;
      try {
        const attached = await attachWhenStarted({
          attach: () =>
            peerCommand<RemoteTerminalAttachResult>(
              peerId,
              "remote.terminal.attach",
              { leafId },
            ),
          start: () => peerCommand(peerId, "remote.terminal.start", { leafId }),
          isCancelled: () => closed.current,
          onWaiting: (starting) =>
            update({
              ...state.current,
              phase: "waiting",
              message: starting ? STARTING_MESSAGE : NOT_STARTED_MESSAGE,
            }),
        });
        if (state.current.phase === "waiting")
          update({ ...state.current, phase: "attaching", message: null });
        return await EngineSession.openReplica(renderer, {
          peerId,
          session: attached.session,
          cols: attached.cols,
          rows: attached.rows,
          colors: options.colors,
          cursorBlink: options.cursorBlink,
          scrollbackRows: options.scrollbackRows,
          observer: options.observer,
          onStatus,
        });
      } catch (error) {
        if (error instanceof QuietOpenError) throw error;
        const message = peerErrorMessage(error);
        update({ ...state.current, phase: "unavailable", message });
        // The overlay says why; the pane must not print it again (a plain
        // `{code, message}` refusal used to show as "[object Object]").
        throw new QuietOpenError(message);
      }
    },
    [peerId, leafId, onStatus, update],
  );

  useEffect(
    () => () => {
      closed.current = true;
      if (reattach.current) clearTimeout(reattach.current);
      reattach.current = null;
      // A local leaf outlives its view on purpose; a remote one closes with
      // its pane, which stops following the host.
      void takeNativeLeaf(localLeaf)
        ?.dispose()
        .catch(() => {});
    },
    [localLeaf],
  );

  const onExit = useCallback(() => {
    if (state.current.phase !== "unavailable")
      update({ ...state.current, phase: "ended", message: ENDED_MESSAGE });
  }, [update]);

  const overlay =
    view.phase === "ended" ||
    view.phase === "unavailable" ||
    view.phase === "waiting"
      ? view.message
      : PHASE_TEXT[view.phase];

  return (
    <div
      data-remote-leaf={leafId}
      className={cn(
        "relative h-full w-full overflow-hidden rounded-md",
        focused && "ring-1 ring-inset ring-primary/35",
      )}
      onPointerDownCapture={() => onFocus(leafId)}
      onFocusCapture={() => onFocus(leafId)}
    >
      <NativeTerminalPane
        leafId={localLeaf}
        visible
        focused={focused}
        openSession={openSession}
        onExit={onExit}
      />
      {overlay ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span
            className={cn(
              "rounded-md bg-card/85 px-3 py-1.5 text-xs shadow-sm",
              view.phase === "unavailable"
                ? "text-destructive"
                : "text-muted-foreground",
            )}
          >
            {overlay}
          </span>
        </div>
      ) : null}
      {view.phase === "retrying" && view.message ? (
        <span className="sr-only">{view.message}</span>
      ) : null}
    </div>
  );
}
