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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type {
  RemoteTab,
  RemoteTabsResult,
} from "@/modules/remote/lib/protocol";
import { InlineRename } from "@/modules/spaces/components/InlineRename";
import {
  TAB_COLOR_CSS,
  TAB_COLOR_LABEL,
  TAB_COLORS,
} from "@/modules/tabs/lib/tabColors";
import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  Cancel01Icon,
  ComputerTerminal02Icon,
  Delete02Icon,
  Link01Icon,
  MoreHorizontalIcon,
  PaintBrush01Icon,
  PencilEdit02Icon,
  PlusSignIcon,
  Unlink01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ReactNode, useEffect, useState } from "react";
import type { RemotePeer } from "../lib/native";
import { PEER_STATUS_LABEL, useRemotePeers } from "../lib/peerStore";
import {
  peerTabActions,
  usePeerTabs,
  usePeerTabsPoll,
  usePeerTabsResult,
} from "../lib/peerTabs";
import { tabAgentMark, tabTitle } from "../lib/remoteTabs";
import { useRemoteView } from "../lib/remoteView";
import { ConnectPeerForm } from "./ConnectPeerForm";

const STATUS_DOT: Record<RemotePeer["status"], string> = {
  connected: "bg-emerald-500 dark:bg-emerald-400",
  connecting:
    "bg-amber-500 dark:bg-amber-400 animate-pulse motion-reduce:animate-none",
  offline: "bg-muted-foreground/40",
  revoked: "bg-destructive",
};

/** How long the delete button waits for the confirming second click. */
const REMOVE_ARM_MS = 3000;

export function peerAccent(peer: Pick<RemotePeer, "color">): string {
  return peer.color ?? "var(--primary)";
}

/** The second line of a peer row: the host's own name and where it stands. */
export function peerSubtitle(peer: RemotePeer): string {
  const status = PEER_STATUS_LABEL[peer.status];
  const host =
    peer.desktopName && peer.desktopName !== peer.name
      ? peer.desktopName
      : null;
  return host ? `${host} · ${status}` : status;
}

type RowProps = {
  peer: RemotePeer;
  active: boolean;
  editing: boolean;
  expanded: boolean;
  /** How many tabs the host lists, once known. */
  tabCount: number | null;
  onToggle: () => void;
  onSelect: () => void;
  onStartRename: () => void;
  onCommitRename: (name: string) => void;
  onCancelRename: () => void;
  onSetColor: (color: string | null) => void;
  onNewTab: () => void;
  onDisconnect: () => void;
  onRemove: () => void;
  /** The peer's tabs, drawn under the row while it is unfolded. */
  children?: ReactNode;
};

/**
 * One remote Terax in the Spaces menu, a space like the local ones: it folds
 * open on its tabs, and renames, opens a tab and is removed from its row.
 */
export function RemotePeerRow({
  peer,
  active,
  editing,
  expanded,
  tabCount,
  onToggle,
  onSelect,
  onStartRename,
  onCommitRename,
  onCancelRename,
  onSetColor,
  onNewTab,
  onDisconnect,
  onRemove,
  children,
}: RowProps) {
  const accent = peerAccent(peer);
  const [armed, setArmed] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const canOpenTab = peer.status !== "revoked";

  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), REMOVE_ARM_MS);
    return () => clearTimeout(timer);
  }, [armed]);

  const row = (
    // biome-ignore lint/a11y/useSemanticElements: the row hosts nested buttons and an inline rename input
    <div
      role="button"
      tabIndex={0}
      data-remote-peer-id={peer.id}
      aria-label={`${peer.name}, remote Terax, ${PEER_STATUS_LABEL[peer.status]}`}
      onClick={editing ? undefined : onSelect}
      onKeyDown={(e) => {
        if (editing || e.target !== e.currentTarget) return;
        if (e.key === "Enter") {
          e.preventDefault();
          onSelect();
        } else if (e.key === "ArrowRight" && !expanded) {
          e.preventDefault();
          onToggle();
        } else if (e.key === "ArrowLeft" && expanded) {
          e.preventDefault();
          onToggle();
        }
      }}
      className={cn(
        "group relative flex cursor-pointer select-none items-center gap-1.5 rounded-md px-1.5 py-1.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40",
        active ? "bg-accent" : "hover:bg-accent/50",
      )}
    >
      <button
        type="button"
        aria-label={expanded ? "Collapse" : "Expand"}
        aria-expanded={expanded}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        className="flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground/60 hover:text-foreground"
      >
        <HugeiconsIcon
          icon={expanded ? ArrowDown01Icon : ArrowRight01Icon}
          size={13}
          strokeWidth={2}
        />
      </button>
      <span
        aria-hidden
        className={cn(
          "relative flex size-5 shrink-0 items-center justify-center rounded-[5px] ring-1 ring-inset",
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
        <HugeiconsIcon
          icon={ComputerTerminal02Icon}
          size={12}
          strokeWidth={1.9}
        />
        <span
          role="img"
          aria-label={PEER_STATUS_LABEL[peer.status]}
          title={peer.error ?? PEER_STATUS_LABEL[peer.status]}
          className={cn(
            "-right-0.5 -bottom-0.5 absolute size-2 rounded-full ring-2 ring-popover",
            STATUS_DOT[peer.status],
          )}
        />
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
      {!editing && (
        <>
          {tabCount !== null ? (
            <span
              className={cn(
                "shrink-0 px-1 text-[10px] tabular-nums text-muted-foreground/50 group-hover:hidden",
                (moreOpen || armed) && "hidden",
              )}
            >
              {tabCount}
            </span>
          ) : null}
          <div
            className={cn(
              "hidden shrink-0 items-center gap-0.5 group-hover:flex group-focus-within:flex",
              (moreOpen || armed) && "flex",
            )}
          >
            <RowAction
              icon={PencilEdit02Icon}
              label="Rename"
              onClick={onStartRename}
            />
            {canOpenTab ? (
              <RowAction
                icon={PlusSignIcon}
                label="New tab"
                onClick={onNewTab}
              />
            ) : null}
            <DropdownMenu open={moreOpen} onOpenChange={setMoreOpen}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="More"
                  title="More"
                  onClick={(e) => e.stopPropagation()}
                  className="flex size-5 items-center justify-center rounded text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground"
                >
                  <HugeiconsIcon
                    icon={MoreHorizontalIcon}
                    size={13}
                    strokeWidth={1.75}
                  />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="min-w-44"
                onClick={(e) => e.stopPropagation()}
              >
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <HugeiconsIcon
                      icon={PaintBrush01Icon}
                      size={14}
                      strokeWidth={1.75}
                    />
                    <span className="flex-1">Color</span>
                    <ColorDot color={peer.color} />
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-44">
                    <DropdownMenuRadioGroup
                      value={peer.color ?? ""}
                      onValueChange={(v) => onSetColor(v || null)}
                    >
                      {TAB_COLORS.map((c) => (
                        <DropdownMenuRadioItem key={c} value={TAB_COLOR_CSS[c]}>
                          <Swatch color={TAB_COLOR_CSS[c]} />
                          {TAB_COLOR_LABEL[c]}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                    {peer.color ? (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => onSetColor(null)}>
                          Reset color
                        </DropdownMenuItem>
                      </>
                    ) : null}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                {peer.status === "offline" ? (
                  <DropdownMenuItem onSelect={onSelect}>
                    <HugeiconsIcon
                      icon={Link01Icon}
                      size={14}
                      strokeWidth={1.75}
                    />
                    <span className="flex-1">Connect</span>
                  </DropdownMenuItem>
                ) : peer.status !== "revoked" ? (
                  <DropdownMenuItem onSelect={onDisconnect}>
                    <HugeiconsIcon
                      icon={Unlink01Icon}
                      size={14}
                      strokeWidth={1.75}
                    />
                    <span className="flex-1">Disconnect</span>
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
            {armed ? (
              <button
                type="button"
                aria-label={`Remove ${peer.name}: click again to confirm`}
                title="Click again to remove this remote Terax"
                onClick={(e) => {
                  e.stopPropagation();
                  setArmed(false);
                  onRemove();
                }}
                className="flex h-5 items-center rounded bg-destructive/10 px-1.5 text-[10px] font-medium text-destructive"
              >
                Remove?
              </button>
            ) : (
              <RowAction
                icon={Delete02Icon}
                label="Remove"
                destructive
                onClick={() => setArmed(true)}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
  return (
    <div>
      <ContextMenu>
        <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
        <ContextMenuContent className="min-w-44">
          <ContextMenuItem onSelect={onStartRename}>
            <HugeiconsIcon
              icon={PencilEdit02Icon}
              size={14}
              strokeWidth={1.75}
            />
            <span className="flex-1">Rename</span>
          </ContextMenuItem>
          {canOpenTab ? (
            <ContextMenuItem onSelect={onNewTab}>
              <HugeiconsIcon icon={PlusSignIcon} size={14} strokeWidth={1.75} />
              <span className="flex-1">New tab</span>
            </ContextMenuItem>
          ) : null}
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <HugeiconsIcon
                icon={PaintBrush01Icon}
                size={14}
                strokeWidth={1.75}
              />
              <span className="flex-1">Color</span>
              <ColorDot color={peer.color} />
            </ContextMenuSubTrigger>
            <ContextMenuSubContent className="w-44">
              <ContextMenuRadioGroup
                value={peer.color ?? ""}
                onValueChange={(v) => onSetColor(v || null)}
              >
                {TAB_COLORS.map((c) => (
                  <ContextMenuRadioItem key={c} value={TAB_COLOR_CSS[c]}>
                    <Swatch color={TAB_COLOR_CSS[c]} />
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
      {expanded ? children : null}
    </div>
  );
}

function ColorDot({ color }: { color: string | null }) {
  if (!color) return null;
  return (
    <span
      aria-hidden
      className="size-2 shrink-0 rounded-full"
      style={{ backgroundColor: color }}
    />
  );
}

function Swatch({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className="size-3.5 shrink-0 rounded-full"
      style={{ backgroundColor: color }}
    />
  );
}

function RowAction({
  icon,
  label,
  onClick,
  destructive,
}: {
  icon: typeof Delete02Icon;
  label: string;
  onClick: () => void;
  destructive?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={cn(
        "flex size-5 items-center justify-center rounded text-muted-foreground/70 transition-colors",
        destructive
          ? "hover:bg-destructive/10 hover:text-destructive"
          : "hover:bg-accent hover:text-foreground",
      )}
    >
      <HugeiconsIcon icon={icon} size={13} strokeWidth={1.75} />
    </button>
  );
}

/** The second line of a nested remote tab: its agents, else its panes or folder. */
export function peerTabSubtitle(tab: RemoteTab): string | null {
  const mark = tabAgentMark(tab);
  if (mark) return mark.label;
  if (tab.panes.length > 1) return `${tab.panes.length} panes`;
  const cwd = tab.panes[0]?.cwd;
  if (!cwd) return null;
  const segs = cwd.split(/[\\/]/).filter(Boolean);
  return segs.slice(-2).join("/") || cwd;
}

/** Host spaces with the tabs in each, in the host's order; empty ones dropped. */
export function groupPeerTabs(
  result: RemoteTabsResult,
): { id: string; name: string; tabs: RemoteTab[] }[] {
  return result.spaces
    .map((space) => ({
      id: space.id,
      name: space.name,
      tabs: result.tabs.filter((tab) => tab.spaceId === space.id),
    }))
    .filter((group) => group.tabs.length > 0);
}

type ListProps = {
  peer: RemotePeer;
  result: RemoteTabsResult | null;
  error: string | null;
  shownTabId: number | null;
  onConnect: () => void;
  onOpen: (target: { tabId?: number; spaceId?: string }) => void;
  onCloseTab: (tabId: number) => void;
};

/** The tabs nested under an unfolded peer, grouped by host space when it has several. */
export function PeerTabList({
  peer,
  result,
  error,
  shownTabId,
  onConnect,
  onOpen,
  onCloseTab,
}: ListProps) {
  const note = (text: ReactNode) => (
    <span className="px-2 py-1 text-[10.5px] text-muted-foreground/60">
      {text}
    </span>
  );
  let body: ReactNode;
  if (peer.status === "revoked") {
    body = note("The host removed this device. Pair again to use it.");
  } else if (peer.status === "offline") {
    body = (
      <button
        type="button"
        onClick={onConnect}
        className="flex items-center gap-1.5 rounded-md px-2 py-1 text-left text-[10.5px] text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
      >
        <HugeiconsIcon icon={Link01Icon} size={12} strokeWidth={1.75} />
        Offline. Connect to list its tabs
      </button>
    );
  } else if (!result) {
    body = note(error ?? "Loading tabs…");
  } else {
    const groups = groupPeerTabs(result);
    const several = groups.length > 1;
    body = (
      <>
        {groups.map((group) => (
          <div key={group.id} className="flex flex-col gap-px">
            {several ? (
              <button
                type="button"
                onClick={() => onOpen({ spaceId: group.id })}
                className="truncate rounded px-2 pt-1 text-left text-[9.5px] font-semibold uppercase tracking-wide text-muted-foreground/60 hover:text-foreground"
              >
                {group.name}
              </button>
            ) : null}
            {group.tabs.map((tab) => (
              <PeerTabRow
                key={tab.tabId}
                tab={tab}
                shown={tab.tabId === shownTabId}
                onOpen={() => onOpen({ tabId: tab.tabId })}
                onClose={() => onCloseTab(tab.tabId)}
              />
            ))}
          </div>
        ))}
        {groups.length === 0 ? note("No tabs") : null}
        {result.privateTerminals > 0
          ? note(
              result.privateTerminals === 1
                ? "1 private terminal not shared"
                : `${result.privateTerminals} private terminals not shared`,
            )
          : null}
      </>
    );
  }
  return <div className="flex flex-col gap-px py-0.5 pl-10 pr-0.5">{body}</div>;
}

function PeerTabRow({
  tab,
  shown,
  onOpen,
  onClose,
}: {
  tab: RemoteTab;
  shown: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  const subtitle = peerTabSubtitle(tab);
  const mark = tabAgentMark(tab);
  return (
    // biome-ignore lint/a11y/useSemanticElements: the row hosts a nested close button
    <div
      role="button"
      tabIndex={0}
      data-remote-tab-id={tab.tabId}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter") {
          e.preventDefault();
          onOpen();
        }
      }}
      className={cn(
        "group/tab relative flex cursor-pointer select-none items-center gap-2 rounded-md px-2 py-1 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40",
        shown ? "bg-accent/70" : "hover:bg-accent/50",
      )}
    >
      <span className="relative shrink-0">
        <HugeiconsIcon
          icon={ComputerTerminal02Icon}
          size={13}
          strokeWidth={1.75}
          className={cn(!tab.color && "text-muted-foreground")}
          style={tab.color ? { color: tab.color } : undefined}
        />
        {mark ? (
          <span
            aria-hidden
            className={cn(
              "-right-0.5 -top-0.5 absolute size-1.5 rounded-full",
              mark.state === "attention" ? "bg-amber-500" : "bg-primary",
            )}
          />
        ) : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[11.5px] leading-tight">
          {tabTitle(tab)}
        </span>
        {subtitle ? (
          <span className="truncate text-[9.5px] leading-tight text-muted-foreground/55">
            {subtitle}
          </span>
        ) : null}
      </span>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        aria-label="Close tab"
        className="flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground group-hover/tab:opacity-70 hover:opacity-100 focus-visible:opacity-100"
      >
        <HugeiconsIcon icon={Cancel01Icon} size={11} strokeWidth={2} />
      </button>
    </div>
  );
}

function PeerEntry({
  peer,
  menuOpen,
  active,
  editing,
  expanded,
  onToggle,
  onEditing,
  onSelected,
}: {
  peer: RemotePeer;
  menuOpen: boolean;
  active: boolean;
  editing: boolean;
  expanded: boolean;
  onToggle: () => void;
  onEditing: (editing: boolean) => void;
  onSelected: () => void;
}) {
  const result = usePeerTabsResult(peer.id);
  const error = usePeerTabs((s) => s.errors[peer.id] ?? null);
  const shownTabId = useRemoteView((s) =>
    active && s.peerId === peer.id ? s.tabId : null,
  );
  usePeerTabsPoll(peer.id, menuOpen && expanded && peer.status === "connected");
  const store = useRemotePeers.getState;
  const report = (cause: unknown) =>
    console.warn("remote peers: action failed", cause);
  return (
    <RemotePeerRow
      peer={peer}
      active={active}
      editing={editing}
      expanded={expanded}
      tabCount={
        peer.status === "connected" && result ? result.tabs.length : null
      }
      onToggle={onToggle}
      onSelect={() => {
        void store().select(peer.id);
        onSelected();
      }}
      onStartRename={() => onEditing(true)}
      onCommitRename={(name) => {
        onEditing(false);
        void store().rename(peer.id, name).catch(report);
      }}
      onCancelRename={() => onEditing(false)}
      onSetColor={(color) =>
        void store().setColor(peer.id, color).catch(report)
      }
      onNewTab={() => {
        void peerTabActions.newTab(peer.id).catch(report);
        onSelected();
      }}
      onDisconnect={() => void store().disconnect(peer.id).catch(report)}
      onRemove={() => {
        usePeerTabs.getState().forget(peer.id);
        void store().remove(peer.id).catch(report);
      }}
    >
      <PeerTabList
        peer={peer}
        result={result}
        error={error}
        shownTabId={shownTabId}
        onConnect={() => void store().select(peer.id)}
        onOpen={(target) => {
          void peerTabActions.open(peer.id, target).catch(report);
          onSelected();
        }}
        onCloseTab={(tabId) =>
          void peerTabActions.closeTab(peer.id, tabId).catch(report)
        }
      />
    </RemotePeerRow>
  );
}

/**
 * The "Remote" group of the Spaces menu: every paired remote Terax, each a
 * foldable space with its tabs, and the way to pair a new one by pasting its
 * pairing text.
 */
export function RemotePeerSection({
  open = true,
  onSelected,
}: {
  /** Whether the menu is open; tabs are only listed while it is. */
  open?: boolean;
  onSelected: () => void;
}) {
  const peers = useRemotePeers((s) => s.peers);
  const activePeerId = useRemotePeers((s) => s.activePeerId);
  const [editing, setEditing] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(() =>
    activePeerId ? new Set([activePeerId]) : new Set(),
  );

  useEffect(() => {
    if (!open) setConnecting(false);
  }, [open]);

  useEffect(() => {
    if (!open || !activePeerId) return;
    setExpanded((prev) =>
      prev.has(activePeerId) ? prev : new Set(prev).add(activePeerId),
    );
  }, [open, activePeerId]);

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="mt-1.5 border-t border-border/60 pt-1.5">
      <div className="flex items-center justify-between px-1.5 pb-1">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">
          Remote
        </span>
        {!connecting ? (
          <button
            type="button"
            aria-label="Connect a remote Terax"
            title="Connect a remote Terax"
            onClick={() => setConnecting(true)}
            className="flex size-5 items-center justify-center rounded text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground"
          >
            <HugeiconsIcon icon={PlusSignIcon} size={13} strokeWidth={1.75} />
          </button>
        ) : null}
      </div>
      {peers.map((peer) => (
        <PeerEntry
          key={peer.id}
          peer={peer}
          menuOpen={open}
          active={peer.id === activePeerId}
          editing={editing === peer.id}
          expanded={expanded.has(peer.id)}
          onToggle={() => toggle(peer.id)}
          onEditing={(on) => setEditing(on ? peer.id : null)}
          onSelected={onSelected}
        />
      ))}
      {connecting ? (
        <div className="mx-0.5 mt-1 rounded-md border border-border/60 bg-muted/30 p-2">
          <p className="pb-1.5 text-[10.5px] leading-snug text-muted-foreground">
            On the other Terax: Settings &gt; Remote, Show a pairing code, Copy
            as text. Paste it here.
          </p>
          <ConnectPeerForm
            compact
            onPaired={(peer) => {
              setConnecting(false);
              setExpanded((prev) => new Set(prev).add(peer.id));
              onSelected();
            }}
            onCancel={() => setConnecting(false)}
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConnecting(true)}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
        >
          <HugeiconsIcon
            icon={ComputerTerminal02Icon}
            size={14}
            strokeWidth={1.75}
          />
          <span className="flex-1">Connect a remote Terax…</span>
        </button>
      )}
    </div>
  );
}
