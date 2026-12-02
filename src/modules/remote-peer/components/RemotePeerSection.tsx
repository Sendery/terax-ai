import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";
import { InlineRename } from "@/modules/spaces/components/InlineRename";
import {
  TAB_COLOR_CSS,
  TAB_COLOR_LABEL,
  TAB_COLORS,
} from "@/modules/tabs/lib/tabColors";
import {
  ComputerTerminal02Icon,
  Delete02Icon,
  Link01Icon,
  PaintBrush01Icon,
  PencilEdit02Icon,
  Unlink01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import type { RemotePeer } from "../lib/native";
import { PEER_STATUS_LABEL, useRemotePeers } from "../lib/peerStore";

const STATUS_DOT: Record<RemotePeer["status"], string> = {
  connected: "bg-emerald-500 dark:bg-emerald-400",
  connecting: "bg-amber-500 dark:bg-amber-400 animate-pulse motion-reduce:animate-none",
  offline: "bg-muted-foreground/40",
  revoked: "bg-destructive",
};

export function peerAccent(peer: Pick<RemotePeer, "color">): string {
  return peer.color ?? "var(--primary)";
}

/** The second line of a peer row: the host's own name and where it stands. */
export function peerSubtitle(peer: RemotePeer): string {
  const status = PEER_STATUS_LABEL[peer.status];
  const host =
    peer.desktopName && peer.desktopName !== peer.name ? peer.desktopName : null;
  return host ? `${host} · ${status}` : status;
}

type RowProps = {
  peer: RemotePeer;
  active: boolean;
  editing: boolean;
  onSelect: () => void;
  onStartRename: () => void;
  onCommitRename: (name: string) => void;
  onCancelRename: () => void;
  onSetColor: (color: string | null) => void;
  onDisconnect: () => void;
  onRemove: () => void;
};

/** One remote Terax in the Spaces menu, shaped like a space row. */
export function RemotePeerRow({
  peer,
  active,
  editing,
  onSelect,
  onStartRename,
  onCommitRename,
  onCancelRename,
  onSetColor,
  onDisconnect,
  onRemove,
}: RowProps) {
  const accent = peerAccent(peer);
  const row = (
    // biome-ignore lint/a11y/useSemanticElements: the row hosts an inline rename input
    <div
      role="button"
      tabIndex={0}
      data-remote-peer-id={peer.id}
      aria-label={`${peer.name}, remote Terax, ${PEER_STATUS_LABEL[peer.status]}`}
      onClick={editing ? undefined : onSelect}
      onKeyDown={(e) => {
        if (editing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          onSelect();
        }
      }}
      className={cn(
        "group relative flex cursor-pointer select-none items-center gap-1.5 rounded-md px-1.5 py-1.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40",
        active ? "bg-accent" : "hover:bg-accent/50",
      )}
    >
      <span className="size-4 shrink-0" aria-hidden />
      <span
        aria-hidden
        className={cn(
          "flex size-5 shrink-0 items-center justify-center rounded-[5px] ring-1 ring-inset",
          active ? "ring-transparent" : "ring-border/50 text-muted-foreground",
        )}
        style={
          active
            ? {
                color: accent,
                backgroundColor: `color-mix(in oklch, ${accent} 16%, transparent)`,
                boxShadow: `inset 0 0 0 1px color-mix(in oklch, ${accent} 35%, transparent)`,
              }
            : peer.color
              ? { color: accent }
              : undefined
        }
      >
        <HugeiconsIcon icon={ComputerTerminal02Icon} size={12} strokeWidth={1.9} />
      </span>
      {editing ? (
        <InlineRename
          initial={peer.name}
          onCommit={onCommitRename}
          onCancel={onCancelRename}
          className="ml-0.5"
        />
      ) : (
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-xs font-medium leading-tight text-foreground">
            {peer.name}
          </span>
          <span
            className={cn(
              "truncate text-[9.5px] leading-tight",
              peer.status === "revoked"
                ? "text-destructive/80"
                : "text-muted-foreground/60",
            )}
          >
            {peerSubtitle(peer)}
          </span>
        </span>
      )}
      <span
        role="img"
        aria-label={PEER_STATUS_LABEL[peer.status]}
        title={peer.error ?? PEER_STATUS_LABEL[peer.status]}
        className={cn("mr-1 size-2 shrink-0 rounded-full", STATUS_DOT[peer.status])}
      />
    </div>
  );
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
      <ContextMenuContent className="min-w-44">
        <ContextMenuItem onSelect={onStartRename}>
          <HugeiconsIcon icon={PencilEdit02Icon} size={14} strokeWidth={1.75} />
          <span className="flex-1">Rename</span>
        </ContextMenuItem>
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <HugeiconsIcon icon={PaintBrush01Icon} size={14} strokeWidth={1.75} />
            <span className="flex-1">Color</span>
            {peer.color ? (
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: peer.color }}
              />
            ) : null}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className="w-44">
            <ContextMenuRadioGroup
              value={peer.color ?? ""}
              onValueChange={(v) => onSetColor(v || null)}
            >
              {TAB_COLORS.map((c) => (
                <ContextMenuRadioItem key={c} value={TAB_COLOR_CSS[c]}>
                  <span
                    aria-hidden
                    className="size-3.5 shrink-0 rounded-full"
                    style={{ backgroundColor: TAB_COLOR_CSS[c] }}
                  />
                  {TAB_COLOR_LABEL[c]}
                </ContextMenuRadioItem>
              ))}
            </ContextMenuRadioGroup>
            {peer.color ? (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={() => onSetColor(null)}>
                  Reset color
                </ContextMenuItem>
              </>
            ) : null}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSeparator />
        {peer.status === "offline" ? (
          <ContextMenuItem onSelect={onSelect}>
            <HugeiconsIcon icon={Link01Icon} size={14} strokeWidth={1.75} />
            <span className="flex-1">Connect</span>
          </ContextMenuItem>
        ) : peer.status !== "revoked" ? (
          <ContextMenuItem onSelect={onDisconnect}>
            <HugeiconsIcon icon={Unlink01Icon} size={14} strokeWidth={1.75} />
            <span className="flex-1">Disconnect</span>
          </ContextMenuItem>
        ) : null}
        <ContextMenuItem variant="destructive" onSelect={onRemove}>
          <HugeiconsIcon icon={Delete02Icon} size={14} strokeWidth={1.75} />
          <span className="flex-1">Remove</span>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/**
 * The "Remote" group of the Spaces menu: every paired remote Terax. Renders
 * nothing until one is paired.
 */
export function RemotePeerSection({ onSelected }: { onSelected: () => void }) {
  const peers = useRemotePeers((s) => s.peers);
  const activePeerId = useRemotePeers((s) => s.activePeerId);
  const [editing, setEditing] = useState<string | null>(null);
  if (peers.length === 0) return null;
  const store = useRemotePeers.getState;
  const report = (error: unknown) =>
    console.warn("remote peers: action failed", error);
  return (
    <div className="mt-1.5 border-t border-border/60 pt-1.5">
      <div className="px-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">
        Remote
      </div>
      {peers.map((peer) => (
        <RemotePeerRow
          key={peer.id}
          peer={peer}
          active={peer.id === activePeerId}
          editing={editing === peer.id}
          onSelect={() => {
            void store().select(peer.id);
            onSelected();
          }}
          onStartRename={() => setEditing(peer.id)}
          onCommitRename={(name) => {
            setEditing(null);
            void store().rename(peer.id, name).catch(report);
          }}
          onCancelRename={() => setEditing(null)}
          onSetColor={(color) => void store().setColor(peer.id, color).catch(report)}
          onDisconnect={() => void store().disconnect(peer.id).catch(report)}
          onRemove={() => void store().remove(peer.id).catch(report)}
        />
      ))}
    </div>
  );
}
