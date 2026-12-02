import { Button } from "@/components/ui/button";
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
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { RemoteTab } from "@/modules/remote/lib/protocol";
import { InlineRename } from "@/modules/spaces/components/InlineRename";
import {
  isTabColor,
  TAB_COLOR_CSS,
  TAB_COLOR_LABEL,
  TAB_COLORS,
  tabColorStyle,
} from "@/modules/tabs/lib/tabColors";
import {
  ArrowDown01Icon,
  Cancel01Icon,
  ComputerTerminal02Icon,
  LayoutTwoColumnIcon,
  LayoutTwoRowIcon,
  PaintBrush01Icon,
  PencilEdit02Icon,
  PlusSignIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMemo, useState } from "react";
import { pickLeaf, tabAgentMark, tabColorName, tabTitle } from "../lib/remoteTabs";
import { remoteActions, shownTabs, useRemoteView } from "../lib/remoteView";

const DOT_CLASS = {
  working: "bg-sky-500 dark:bg-sky-400",
  attention: "bg-amber-500 dark:bg-amber-400",
} as const;

/** The remote Terax's tabs in the header, in place of the local tab bar. */
export function RemoteTabStrip({ compact }: { compact?: boolean }) {
  const result = useRemoteView((s) => s.result);
  const spaceId = useRemoteView((s) => s.spaceId);
  const tabId = useRemoteView((s) => s.tabId);
  const tabs = useMemo(() => shownTabs({ result, spaceId }), [result, spaceId]);
  const selectTab = useRemoteView((s) => s.selectTab);
  const selectSpace = useRemoteView((s) => s.selectSpace);
  const [editing, setEditing] = useState<number | null>(null);
  if (!result) return null;
  const spaces = result.spaces;
  const space = spaces.find((s) => s.id === spaceId);

  return (
    <div className="flex min-w-0 items-center gap-1">
      {spaces.length > 1 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              title="Space on the remote Terax"
              className="flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground outline-none hover:bg-accent hover:text-foreground"
            >
              <span className="max-w-28 truncate">{space?.name ?? "Space"}</span>
              <HugeiconsIcon icon={ArrowDown01Icon} size={12} strokeWidth={1.75} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-40">
            <DropdownMenuRadioGroup
              value={spaceId ?? ""}
              onValueChange={(id) => selectSpace(id)}
            >
              {spaces.map((s) => (
                <DropdownMenuRadioItem key={s.id} value={s.id}>
                  <span className="truncate">{s.name}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <div
        role="tablist"
        aria-label="Remote tabs"
        className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
      >
        {tabs.map((tab) => (
          <RemoteTabButton
            key={tab.tabId}
            tab={tab}
            active={tab.tabId === tabId}
            compact={compact}
            closable={tabs.length > 1}
            editing={editing === tab.tabId}
            onSelect={() => selectTab(tab.tabId)}
            onStartRename={() => setEditing(tab.tabId)}
            onEndRename={() => setEditing(null)}
          />
        ))}
      </div>
      <Button
        size="icon-xs"
        variant="ghost"
        title="New terminal on the remote Terax"
        aria-label="New terminal on the remote Terax"
        onClick={() => void remoteActions.newTab()}
        className="shrink-0 text-muted-foreground hover:text-foreground"
      >
        <HugeiconsIcon icon={PlusSignIcon} size={14} strokeWidth={1.75} />
      </Button>
    </div>
  );
}

function RemoteTabButton({
  tab,
  active,
  compact,
  closable,
  editing,
  onSelect,
  onStartRename,
  onEndRename,
}: {
  tab: RemoteTab;
  active: boolean;
  compact?: boolean;
  closable: boolean;
  editing: boolean;
  onSelect: () => void;
  onStartRename: () => void;
  onEndRename: () => void;
}) {
  const color = tabColorName(tab.color);
  const colorStyle = color ? tabColorStyle(color, active) : null;
  const mark = tabAgentMark(tab);
  const title = tabTitle(tab);
  const focusedLeaf = useRemoteView((s) =>
    s.tabId === tab.tabId ? s.leafId : null,
  );
  const leaf = pickLeaf(tab, focusedLeaf);

  if (editing) {
    return (
      <div className="flex h-7 items-center px-1">
        <InlineRename
          initial={tab.title}
          onCommit={(value) => {
            const next = value.trim();
            if (next && next !== tab.title) void remoteActions.rename(tab.tabId, next);
            onEndRename();
          }}
          onCancel={onEndRename}
        />
      </div>
    );
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button
          type="button"
          role="tab"
          aria-selected={active}
          data-remote-tab-id={tab.tabId}
          onClick={onSelect}
          onDoubleClick={onStartRename}
          onAuxClick={(e) => {
            if (e.button === 1 && closable) {
              e.preventDefault();
              void remoteActions.closeTab(tab.tabId);
            }
          }}
          style={
            colorStyle
              ? {
                  backgroundColor: colorStyle.backgroundColor,
                  boxShadow: `inset 0 0 0 1.5px ${colorStyle.borderColor}`,
                  color: active ? colorStyle.color : undefined,
                }
              : undefined
          }
          className={cn(
            "group relative flex h-7 shrink-0 items-center justify-between gap-1.5 rounded-md text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40",
            compact ? "px-1.5" : "ps-2 pe-1",
            !colorStyle && active && "bg-accent text-foreground",
            !colorStyle &&
              !active &&
              "text-muted-foreground hover:text-foreground/80",
            colorStyle && !active && "text-muted-foreground hover:text-foreground/80",
          )}
        >
          <span
            className={cn(
              "flex items-center gap-1.5 truncate",
              compact ? "max-w-48" : "max-w-80",
            )}
          >
            <HugeiconsIcon
              icon={ComputerTerminal02Icon}
              size={13}
              strokeWidth={1.75}
              className="shrink-0 opacity-80"
            />
            <span className="truncate">{title}</span>
          </span>
          {mark ? (
            <span
              role="img"
              aria-label={mark.label}
              title={mark.label}
              className="flex shrink-0 items-center gap-0.5"
            >
              <span className="relative flex size-2">
                <span
                  className={cn(
                    "absolute inline-flex size-full animate-ping rounded-full opacity-70 motion-reduce:hidden",
                    DOT_CLASS[mark.state],
                  )}
                />
                <span
                  className={cn(
                    "relative inline-flex size-2 rounded-full",
                    DOT_CLASS[mark.state],
                  )}
                />
              </span>
              {mark.count > 1 ? (
                <span className="text-[9px] font-semibold tabular-nums text-foreground/70">
                  {mark.count}
                </span>
              ) : null}
            </span>
          ) : null}
          {closable ? (
            // biome-ignore lint/a11y/useSemanticElements: a button cannot nest in the tab button; the context menu offers Close tab to keyboards
            <span
              role="button"
              tabIndex={-1}
              aria-label="Close tab"
              onClick={(e) => {
                e.stopPropagation();
                void remoteActions.closeTab(tab.tabId);
              }}
              onKeyDown={() => {}}
              className="rounded p-0.5 opacity-0 transition-opacity hover:bg-accent hover:opacity-100 group-hover:opacity-60"
            >
              <HugeiconsIcon icon={Cancel01Icon} size={11} strokeWidth={2} />
            </span>
          ) : null}
        </button>
      </ContextMenuTrigger>
      <ContextMenuContent
        className="min-w-40"
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <ContextMenuItem onSelect={onStartRename}>
          <HugeiconsIcon icon={PencilEdit02Icon} size={14} strokeWidth={1.75} />
          <span className="flex-1">Rename</span>
        </ContextMenuItem>
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <HugeiconsIcon icon={PaintBrush01Icon} size={14} strokeWidth={1.75} />
            <span className="flex-1">Color</span>
            {color ? (
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: TAB_COLOR_CSS[color] }}
              />
            ) : null}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className="w-44">
            <ContextMenuRadioGroup
              value={color ?? ""}
              onValueChange={(v) =>
                void remoteActions.setColor(tab.tabId, isTabColor(v) ? v : null)
              }
            >
              {TAB_COLORS.map((c) => (
                <ContextMenuRadioItem key={c} value={c}>
                  <span
                    aria-hidden
                    className="size-3.5 shrink-0 rounded-full"
                    style={{ backgroundColor: TAB_COLOR_CSS[c] }}
                  />
                  {TAB_COLOR_LABEL[c]}
                </ContextMenuRadioItem>
              ))}
            </ContextMenuRadioGroup>
            {color ? (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem
                  onSelect={() => void remoteActions.setColor(tab.tabId, null)}
                >
                  Reset color
                </ContextMenuItem>
              </>
            ) : null}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSeparator />
        <ContextMenuItem
          disabled={leaf === null}
          onSelect={() => leaf !== null && void remoteActions.split(leaf, "right")}
        >
          <HugeiconsIcon icon={LayoutTwoColumnIcon} size={14} strokeWidth={1.75} />
          <span className="flex-1">Split right</span>
        </ContextMenuItem>
        <ContextMenuItem
          disabled={leaf === null}
          onSelect={() => leaf !== null && void remoteActions.split(leaf, "down")}
        >
          <HugeiconsIcon icon={LayoutTwoRowIcon} size={14} strokeWidth={1.75} />
          <span className="flex-1">Split down</span>
        </ContextMenuItem>
        {tab.panes.length > 1 && leaf !== null ? (
          <ContextMenuItem onSelect={() => void remoteActions.closePane(leaf)}>
            <HugeiconsIcon icon={Cancel01Icon} size={14} strokeWidth={1.75} />
            <span className="flex-1">Close pane</span>
          </ContextMenuItem>
        ) : null}
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => void remoteActions.closeTab(tab.tabId)}>
          <HugeiconsIcon icon={Cancel01Icon} size={14} strokeWidth={1.75} />
          <span className="flex-1">Close tab</span>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
