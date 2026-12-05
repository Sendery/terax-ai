import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { RemotePaneLayout } from "@/modules/remote/lib/protocol";
import { type ShortcutHandlers, useGlobalShortcuts } from "@/modules/shortcuts";
import type { ReplicaStatus } from "@/modules/terminal/gl/engineSession";
import { NativeTerminalSurface } from "@/modules/terminal/NativeTerminalSurface";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { getNativeLeaf } from "@/modules/terminal/gl/nativeLeafRegistry";
import { openUpdateTo, useAppVersion } from "@/modules/remote/lib/appVersion";
import { listen } from "@tauri-apps/api/event";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import type { PeerError, RemotePeer } from "../lib/native";
import { activePeer, useRemotePeers } from "../lib/peerStore";
import { remoteLeafId } from "../lib/replicaPane";
import {
  remoteActions,
  shownTab,
  useRemoteTabsPoll,
  useRemoteView,
  writeRefusal,
} from "../lib/remoteView";
import { type VersionNotice, versionNotice } from "../lib/versionNotice";
import { RemoteTerminalPane } from "./RemoteTerminalPane";

/**
 * A remote Terax in place of the local workspace: the host's shown tab, its
 * split layout and its terminals, with banners for every state the peer can
 * be in. Only the shown tab follows its terminals.
 */
export function RemoteWorkspace() {
  const peer = useRemotePeers(activePeer);
  const localVersion = useAppVersion();
  const version = peer && localVersion ? versionNotice(peer, localVersion) : null;
  const blocked = version?.blocked ?? false;
  const connected = peer?.status === "connected";
  useRemoteTabsPoll(peer?.id ?? null, connected && !blocked);
  const tab = useRemoteView(shownTab);
  const result = useRemoteView((s) => s.result);
  const leafId = useRemoteView((s) => s.leafId);
  const notice = useRemoteView((s) => s.notice);
  const pollError = useRemoteView((s) => s.error);
  const focusLeaf = useRemoteView((s) => s.focusLeaf);
  const setNotice = useRemoteView((s) => s.setNotice);

  const shortcuts = useMemo<ShortcutHandlers>(
    () => ({
      "tab.new": () => void remoteActions.newTab(),
      "tab.close": () => remoteActions.closeFocused(),
      "tab.next": () => remoteActions.cycleTab(1),
      "tab.prev": () => remoteActions.cycleTab(-1),
      "tab.selectByIndex": (e) =>
        remoteActions.selectTabByIndex(Number.parseInt(e.key, 10) - 1),
      "pane.splitRight": () => remoteActions.splitFocused("right"),
      "pane.splitDown": () => remoteActions.splitFocused("down"),
      "pane.focusNext": () => remoteActions.cyclePane(1),
      "pane.focusPrev": () => remoteActions.cyclePane(-1),
    }),
    [],
  );
  useGlobalShortcuts(shortcuts);

  useEffect(() => {
    // Only a debug build's self-test hook emits this (host.rs).
    let disposed = false;
    let stop: (() => void) | null = null;
    void listen<string>("terax:remote-peer-test-type", (event) => {
      void typeIntoShownPane(event.payload);
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stop = unlisten;
    });
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);

  const onInputError = useCallback(
    (error: PeerError) => setNotice(writeRefusal(error)),
    [setNotice],
  );
  const onPeerLost = useCallback((_status: ReplicaStatus) => {
    void useRemotePeers.getState().refresh();
  }, []);

  if (!peer) return null;
  const readOnly = peer.write === false;

  return (
    <div className="absolute inset-0 flex min-h-0 flex-col bg-background">
      <PeerBanner peer={peer} pollError={connected ? pollError : null} />
      {connected && version ? (
        <VersionBanner key={`${peer.id}:${peer.hostVersion}`} notice={version} />
      ) : null}
      {blocked ? null : readOnly ? (
        <Banner tone="info">
          {peer.name} lets this device read only, so its terminals cannot be
          shown here. Turn on{" "}
          <strong className="font-semibold">Can type</strong> for it in the
          host's Settings &gt; Remote access to see them, type and manage
          tabs.
        </Banner>
      ) : notice ? (
        <Banner tone="warn" onDismiss={() => setNotice(null)}>
          {notice.message}
        </Banner>
      ) : null}
      <div className="relative min-h-0 flex-1 px-3 pt-2 pb-2">
        {connected && blocked ? (
          <EmptyState>
            {peer.name}'s terminals stay hidden until both run a Pi-Terax that
            speaks the same remote protocol.
          </EmptyState>
        ) : null}
        {connected && !blocked && result && !tab ? (
          <EmptyState>
            {result.privateTerminals > 0
              ? `${peer.name} has no shared terminals in this space; private terminals stay on the host.`
              : `${peer.name} has no terminals in this space. Open one with the + button.`}
          </EmptyState>
        ) : null}
        {connected && !blocked && tab ? (
          <NativeTerminalSurface>
            <PaneTree
              key={tab.tabId}
              node={tab.layout}
              render={(leaf) => (
                <RemoteTerminalPane
                  key={leaf}
                  peerId={peer.id}
                  leafId={leaf}
                  focused={leaf === leafId}
                  onFocus={focusLeaf}
                  onInputError={onInputError}
                  onPeerLost={onPeerLost}
                />
              )}
            />
          </NativeTerminalSurface>
        ) : null}
      </div>
    </div>
  );
}

/** Types a line into the shown remote pane as its keyboard would. */
async function typeIntoShownPane(text: string): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt++) {
    const peerId = useRemotePeers.getState().activePeerId;
    const leafId = useRemoteView.getState().leafId;
    const leaf =
      peerId && leafId !== null
        ? getNativeLeaf(remoteLeafId(peerId, leafId))
        : undefined;
    if (leaf && leaf.id !== null && !leaf.exited) {
      await leaf.submit(text);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

function PaneTree({
  node,
  render,
}: {
  node: RemotePaneLayout;
  render: (leafId: number) => ReactNode;
}) {
  if (node.kind === "leaf") {
    return <div className="h-full min-h-0 w-full min-w-0">{render(node.leafId)}</div>;
  }
  return (
    <div
      className={cn(
        "flex h-full min-h-0 w-full min-w-0 gap-1",
        node.dir === "row" ? "flex-row" : "flex-col",
      )}
    >
      {node.children.map((child) => (
        <div
          key={child.kind === "leaf" ? `l${child.leafId}` : childKey(child)}
          className="min-h-0 min-w-0 flex-1 basis-0"
        >
          <PaneTree node={child} render={render} />
        </div>
      ))}
    </div>
  );
}

function childKey(node: RemotePaneLayout): string {
  return node.kind === "leaf"
    ? `l${node.leafId}`
    : `s${node.dir}:${node.children.map(childKey).join(",")}`;
}

function PeerBanner({
  peer,
  pollError,
}: {
  peer: RemotePeer;
  pollError: PeerError | null;
}) {
  const select = useRemotePeers((s) => s.select);
  const remove = useRemotePeers((s) => s.remove);
  switch (peer.status) {
    case "revoked":
      return (
        <Banner tone="error">
          <span className="flex-1">
            {peer.name} removed this Terax from its paired devices. Pair it
            again from the host's Settings &gt; Remote to reconnect.
          </span>
          <Button size="xs" variant="ghost" onClick={() => void remove(peer.id)}>
            Remove
          </Button>
        </Banner>
      );
    case "offline":
      return (
        <Banner tone="muted">
          <span className="flex-1">{peer.name} is not connected.</span>
          <Button size="xs" variant="ghost" onClick={() => void select(peer.id)}>
            Connect
          </Button>
        </Banner>
      );
    case "connecting":
      return (
        <Banner tone="muted">
          <span className="flex-1">
            Connecting to {peer.name}…
            {peer.error ? (
              <span className="ml-1 text-muted-foreground/70">({peer.error})</span>
            ) : null}
          </span>
        </Banner>
      );
    default:
      return pollError ? (
        <Banner tone="warn">
          <span className="flex-1">{pollError.message}</span>
        </Banner>
      ) : null;
  }
}

function VersionBanner({ notice }: { notice: VersionNotice }) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  const update = notice.updateTo;
  return (
    <Banner
      tone={notice.tone}
      onDismiss={notice.blocked ? undefined : () => setDismissed(true)}
    >
      <span className="flex-1">{notice.message}</span>
      {update ? (
        <Button size="xs" variant="ghost" onClick={() => void openUpdateTo(update)}>
          Update Pi-Terax
        </Button>
      ) : null}
    </Banner>
  );
}

const TONES = {
  info: "border-sky-500/25 bg-sky-500/10 text-foreground",
  warn: "border-amber-500/30 bg-amber-500/10 text-foreground",
  error: "border-destructive/30 bg-destructive/10 text-foreground",
  muted: "border-border/60 bg-muted/50 text-muted-foreground",
} as const;

function Banner({
  tone,
  children,
  onDismiss,
}: {
  tone: keyof typeof TONES;
  children: ReactNode;
  onDismiss?: () => void;
}) {
  return (
    <div
      role="status"
      className={cn(
        "mx-3 mt-2 flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs",
        TONES[tone],
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">{children}</div>
      {onDismiss ? (
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onDismiss}
          className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <HugeiconsIcon icon={Cancel01Icon} size={12} strokeWidth={2} />
        </button>
      ) : null}
    </div>
  );
}

function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center p-6 text-center text-xs text-muted-foreground">
      {children}
    </div>
  );
}
