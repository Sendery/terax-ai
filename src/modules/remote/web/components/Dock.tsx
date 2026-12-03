import { Icon } from "@/modules/remote/web/components/Icon";
import { PaneGlyph } from "@/modules/remote/web/components/PaneGlyph";
import type { DockState, ViewId } from "@/modules/remote/web/lib/dock";
import { terminalView } from "@/modules/remote/web/lib/dock";
import { findPane, paneLabel, paneTone } from "@/modules/remote/web/lib/tabs";
import { useShell } from "@/modules/remote/web/shell";
import { type CSSProperties, type ReactNode, useEffect, useRef } from "react";

const TONE_CLASS = {
  waiting: "r-warn",
  working: "r-ok",
  shell: "r-muted",
  idle: "r-dim",
} as const;

/** The stack of views of this desktop at the bottom of the screen. */
export function Dock({ state }: { state: DockState }) {
  const shell = useShell();
  const strip = useRef<HTMLDivElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when the active view changes.
  useEffect(() => {
    strip.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [state.active, state.terminals.length]);

  const fixed = (view: ViewId, label: string, inner: ReactNode) => (
    <button
      key={view}
      type="button"
      className="r-chip"
      aria-current={state.active === view ? "page" : undefined}
      onClick={() => shell.show(view)}
    >
      {inner}
      <span>{label}</span>
    </button>
  );

  return (
    <nav
      className="r-dock"
      aria-label="Views open on this desktop"
      data-noswipe
    >
      <div className="r-dock-strip" ref={strip}>
        {fixed("pi", "Pi-Terax", <span className="r-pi-mark">π</span>)}
        {fixed("flow", "Flow", <Icon name="flow" size={16} />)}
        {fixed("tabs", "Tabs", <Icon name="tabs" size={16} />)}
        {state.terminals.length > 0 ? (
          <span className="r-dock-sep" aria-hidden="true" />
        ) : null}
        {state.terminals.map((leafId) => {
          const ref = findPane(shell.tabs, leafId);
          const label = ref ? paneLabel(ref) : `Terminal ${leafId}`;
          const view = terminalView(leafId);
          const active = state.active === view;
          return (
            <div
              key={leafId}
              className="r-chip r-chip-term"
              aria-current={active ? "page" : undefined}
              style={
                ref?.tab.color
                  ? ({ "--r-tint": ref.tab.color } as CSSProperties)
                  : undefined
              }
            >
              <button
                type="button"
                className="r-chip-main"
                aria-current={active ? "page" : undefined}
                onClick={() => shell.show(view)}
              >
                <PaneGlyph
                  agent={ref?.pane.agent}
                  color={ref?.tab.color}
                  size="sm"
                />
                <span className="r-chip-label">{label}</span>
                {ref ? (
                  <span
                    className={`r-dot ${TONE_CLASS[paneTone(ref.pane)]}`}
                    aria-hidden="true"
                  />
                ) : null}
              </button>
              <button
                type="button"
                className="r-chip-close"
                aria-label={`Close ${label} on the phone (it stays open on the desktop)`}
                onClick={() => shell.closeTerminal(leafId)}
              >
                <Icon name="close" size={12} stroke={2.4} />
              </button>
              {state.fresh.includes(leafId) ? (
                <span className="r-chip-new">new</span>
              ) : null}
            </div>
          );
        })}
        <button
          type="button"
          className="r-chip r-chip-add"
          aria-label="Open another terminal"
          onClick={() => shell.show("tabs")}
        >
          <Icon name="plus" size={16} />
        </button>
      </div>
    </nav>
  );
}
