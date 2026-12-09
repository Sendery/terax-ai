import type { RemoteTab, RemoteViewTab } from "@/modules/remote/lib/protocol";
import {
  DesktopHeader,
  IconButton,
} from "@/modules/remote/web/components/Header";
import { Icon } from "@/modules/remote/web/components/Icon";
import { NewTabSheet } from "@/modules/remote/web/components/NewTabSheet";
import { PaneGlyph } from "@/modules/remote/web/components/PaneGlyph";
import { readJson, writeJson } from "@/modules/remote/web/lib/storage";
import {
  paneName,
  panePositions,
  paneTone,
  previewCells,
  type SpaceGroup,
  type TabTone,
  TONE_LABEL,
  tabsBySpace,
  tabTone,
} from "@/modules/remote/web/lib/tabs";
import { shortPath } from "@/modules/remote/web/lib/view";
import { viewKindLabel } from "@/modules/remote/web/lib/viewer";
import { useShell } from "@/modules/remote/web/shell";
import { useTails } from "@/modules/remote/web/views/useTails";
import {
  type CSSProperties,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

type Mode = "cards" | "tree";
const ALL = "*";

const TONE_CLASS: Record<TabTone, string> = {
  waiting: "r-warn",
  working: "r-ok",
  shell: "r-muted",
  idle: "r-dim",
};

/** Pestañas: every public tab of the desktop, as cards or as a tree. */
export default function TabsView({ active }: { active: boolean }) {
  const shell = useShell();
  const modeKey = `${shell.storeKey}:tabs-mode`;
  const [mode, setMode] = useState<Mode>(() =>
    readJson<Mode>(modeKey) === "tree" ? "tree" : "cards",
  );
  const groups = useMemo(() => tabsBySpace(shell.tabs), [shell.tabs]);
  const { tails, watch } = useTails(shell.api, active && mode === "cards");
  const [newTab, setNewTab] = useState(false);

  const choose = (next: Mode) => {
    setMode(next);
    writeJson(modeKey, next);
  };

  return (
    <div className="r-view">
      <DesktopHeader
        actions={
          <>
            <IconButton
              icon="refresh"
              label="Refresh the tabs"
              onClick={shell.refreshTabs}
            />
            {shell.canWrite ? (
              <IconButton
                icon="plus"
                label="New tab on the desktop"
                onClick={() => setNewTab(true)}
              />
            ) : null}
          </>
        }
      />
      <div className="r-toolbar">
        <fieldset className="r-segmented" aria-label="Show tabs as">
          <button
            type="button"
            aria-pressed={mode === "cards"}
            onClick={() => choose("cards")}
          >
            <Icon name="cards" size={14} />
            Cards
          </button>
          <button
            type="button"
            aria-pressed={mode === "tree"}
            onClick={() => choose("tree")}
          >
            <Icon name="tree" size={14} />
            Tree
          </button>
        </fieldset>
      </div>
      {shell.tabs === null ? (
        <div className="r-scroll">
          <p className="r-hint">Loading the tabs…</p>
        </div>
      ) : groups.length === 0 ? (
        <div className="r-scroll">
          <p className="r-hint">No public terminal is open on the desktop.</p>
          {shell.canWrite ? (
            <button
              type="button"
              className="r-wide"
              onClick={() => setNewTab(true)}
            >
              Open a new tab
            </button>
          ) : null}
        </div>
      ) : mode === "cards" ? (
        <CardsMode groups={groups} tails={tails} watch={watch} />
      ) : (
        <TreeMode groups={groups} />
      )}
      {shell.tabs && shell.tabs.privateTerminals > 0 ? (
        <p className="r-hint r-center">
          {shell.tabs.privateTerminals} private{" "}
          {shell.tabs.privateTerminals === 1 ? "terminal is" : "terminals are"}{" "}
          not shown.
        </p>
      ) : null}
      {newTab ? <NewTabSheet onClose={() => setNewTab(false)} /> : null}
    </div>
  );
}

function CardsMode({
  groups,
  tails,
  watch,
}: {
  groups: SpaceGroup[];
  tails: ReadonlyMap<number, string>;
  watch: (ids: readonly number[], onScreen: boolean) => void;
}) {
  const initial = groups.find((g) => g.active)?.id ?? ALL;
  const [space, setSpace] = useState(groups.length > 1 ? initial : ALL);
  const shown =
    space === ALL ? groups : groups.filter((group) => group.id === space);
  const tabs = shown.flatMap((group) => group.tabs);
  const views = shown.flatMap((group) => group.views);
  return (
    <>
      {groups.length > 1 ? (
        <div
          className="r-filter-row"
          role="tablist"
          aria-label="Spaces"
          data-noswipe
        >
          <button
            type="button"
            role="tab"
            aria-selected={space === ALL}
            onClick={() => setSpace(ALL)}
          >
            All · {groups.reduce((n, g) => n + g.tabs.length + g.views.length, 0)}
          </button>
          {groups.map((group) => (
            <button
              key={group.id}
              type="button"
              role="tab"
              aria-selected={space === group.id}
              onClick={() => setSpace(group.id)}
            >
              {group.name} · {group.tabs.length + group.views.length}
            </button>
          ))}
        </div>
      ) : null}
      <div className="r-scroll r-cards">
        {tabs.map((tab) => (
          <TabCard key={tab.tabId} tab={tab} tails={tails} watch={watch} />
        ))}
        {views.map((view) => (
          <ViewCard key={view.tabId} view={view} />
        ))}
      </div>
    </>
  );
}

function TabCard({
  tab,
  tails,
  watch,
}: {
  tab: RemoteTab;
  tails: ReadonlyMap<number, string>;
  watch: (ids: readonly number[], onScreen: boolean) => void;
}) {
  const shell = useShell();
  const element = useRef<HTMLElement>(null);
  const cells = useMemo(() => previewCells(tab.layout), [tab.layout]);
  const tone = tabTone(tab);
  const ids = useMemo(
    () => tab.panes.filter((p) => p.started).map((p) => p.leafId),
    [tab.panes],
  );
  const idsKey = ids.join(",");

  // biome-ignore lint/correctness/useExhaustiveDependencies: idsKey stands for ids.
  useEffect(() => {
    const node = element.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      watch(ids, true);
      return () => watch(ids, false);
    }
    const observer = new IntersectionObserver(([entry]) =>
      watch(ids, entry?.isIntersecting ?? false),
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      watch(ids, false);
    };
  }, [idsKey, watch]);

  return (
    <article
      ref={element}
      className="r-tab-card"
      style={
        tab.color ? ({ "--r-tint": tab.color } as CSSProperties) : undefined
      }
      aria-label={`${tab.title}, ${TONE_LABEL[tone]}, ${tab.panes.length} ${tab.panes.length === 1 ? "pane" : "panes"}`}
    >
      <header className="r-tab-card-head">
        <span className="r-tab-swatch" aria-hidden="true" />
        <span className="r-tab-card-title">{tab.title}</span>
        <span className="r-meta">
          {tab.panes.length} {tab.panes.length === 1 ? "pane" : "panes"}
        </span>
        <span className={`r-badge ${TONE_CLASS[tone]}`}>
          {TONE_LABEL[tone]}
        </span>
      </header>
      <div
        className="r-tab-preview"
        style={{ height: cells.length > 1 ? 104 : 68 }}
      >
        {cells.map((cell) => {
          const pane = tab.panes.find((p) => p.leafId === cell.leafId);
          if (!pane) return null;
          const tail = tails.get(pane.leafId);
          return (
            <button
              key={cell.leafId}
              type="button"
              className="r-pane-cell"
              style={{
                left: `${cell.x * 100}%`,
                top: `${cell.y * 100}%`,
                width: `${cell.w * 100}%`,
                height: `${cell.h * 100}%`,
              }}
              aria-label={`Open ${paneName(pane)} in ${tab.title}`}
              onClick={() => shell.openTerminal(pane.leafId)}
            >
              <span
                className={`r-pane-cell-name ${TONE_CLASS[paneTone(pane)]}`}
              >
                {paneName(pane)}
              </span>
              <span className="r-pane-cell-text">
                {pane.started
                  ? (tail ?? shortPath(pane.cwd ?? undefined))
                  : "Not started"}
              </span>
            </button>
          );
        })}
      </div>
    </article>
  );
}

/** A drawing or a diagram: opens read-only over the tabs. */
function ViewCard({ view }: { view: RemoteViewTab }) {
  const shell = useShell();
  const kind = viewKindLabel(view);
  return (
    <button
      type="button"
      className="r-tab-card r-view-card"
      style={
        view.color ? ({ "--r-tint": view.color } as CSSProperties) : undefined
      }
      aria-label={`Show ${view.title}, ${kind}, read-only`}
      onClick={() => shell.openView(view.tabId)}
    >
      <span className="r-tab-card-head">
        <span className="r-tab-swatch" aria-hidden="true" />
        <span className="r-tab-card-title">{view.title}</span>
        <span className="r-meta">{kind}</span>
        <span className="r-badge r-muted">View</span>
      </span>
      <span className="r-view-card-body" aria-hidden="true">
        <Icon name={view.kind === "sketch" ? "pencil" : "flow"} size={22} />
        <span>Read-only on the phone</span>
      </span>
    </button>
  );
}

function TreeMode({ groups }: { groups: SpaceGroup[] }) {
  const shell = useShell();
  const [closedSpaces, setClosedSpaces] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        groups.filter((g) => !g.active && groups.length > 1).map((g) => g.id),
      ),
  );
  const [openTabs, setOpenTabs] = useState<ReadonlySet<number>>(() => {
    const first = groups.find((g) => g.active) ?? groups[0];
    return new Set(first?.tabs[0] ? [first.tabs[0].tabId] : []);
  });
  const flip = <T,>(set: ReadonlySet<T>, value: T): Set<T> => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    return next;
  };

  return (
    <div className="r-scroll r-tree">
      {groups.map((group) => {
        const open = !closedSpaces.has(group.id);
        return (
          <section key={group.id} aria-label={`Space ${group.name}`}>
            <button
              type="button"
              className="r-tree-space"
              aria-expanded={open}
              onClick={() => setClosedSpaces((s) => flip(s, group.id))}
            >
              <Icon name="chev" size={12} className={open ? "" : "r-rot"} />
              <span>Space · {group.name}</span>
              <span className="r-rule" aria-hidden="true" />
              <span>{group.tabs.length + group.views.length}</span>
            </button>
            {open
              ? group.tabs.map((tab) => {
                  const expanded = openTabs.has(tab.tabId);
                  const tone = tabTone(tab);
                  const positions = panePositions(tab);
                  return (
                    <div
                      key={tab.tabId}
                      className="r-tree-tab"
                      data-open={expanded ? "true" : undefined}
                      style={
                        tab.color
                          ? ({ "--r-tint": tab.color } as CSSProperties)
                          : undefined
                      }
                    >
                      <button
                        type="button"
                        className="r-tree-tab-row"
                        aria-expanded={expanded}
                        onClick={() => setOpenTabs((s) => flip(s, tab.tabId))}
                      >
                        <Icon
                          name="chev"
                          size={12}
                          className={expanded ? "" : "r-rot"}
                        />
                        <span className="r-tab-bar" aria-hidden="true" />
                        <span className="r-tree-tab-title">{tab.title}</span>
                        <span className={`r-meta ${TONE_CLASS[tone]}`}>
                          {TONE_LABEL[tone]}
                        </span>
                        <span className="r-mini" aria-hidden="true">
                          {tab.panes.map((p, i) => (
                            <span
                              key={p.leafId}
                              style={{ opacity: i === 0 ? 0.6 : 0.3 }}
                            />
                          ))}
                        </span>
                      </button>
                      {expanded
                        ? tab.panes.map((pane) => (
                            <button
                              key={pane.leafId}
                              type="button"
                              className="r-tree-pane"
                              onClick={() => shell.openTerminal(pane.leafId)}
                            >
                              <PaneGlyph
                                agent={pane.agent}
                                color={tab.color}
                                size="sm"
                              />
                              <span
                                className={`r-dot ${TONE_CLASS[paneTone(pane)]}`}
                                aria-hidden="true"
                              />
                              <span className="r-tree-pane-text">
                                <strong>{paneName(pane)}</strong>
                                <span>
                                  {pane.agent?.pendingQuestion ??
                                    (pane.started
                                      ? shortPath(pane.cwd ?? undefined) ||
                                        pane.title
                                      : "Not started")}
                                </span>
                              </span>
                              <span className="r-meta r-mono">
                                {positions.get(pane.leafId) ?? ""}
                              </span>
                            </button>
                          ))
                        : null}
                    </div>
                  );
                })
              : null}
            {open
              ? group.views.map((view) => (
                  <div
                    key={view.tabId}
                    className="r-tree-tab"
                    style={
                      view.color
                        ? ({ "--r-tint": view.color } as CSSProperties)
                        : undefined
                    }
                  >
                    <button
                      type="button"
                      className="r-tree-tab-row"
                      aria-label={`Show ${view.title}, ${viewKindLabel(view)}, read-only`}
                      onClick={() => shell.openView(view.tabId)}
                    >
                      <Icon
                        name={view.kind === "sketch" ? "pencil" : "flow"}
                        size={12}
                      />
                      <span className="r-tab-bar" aria-hidden="true" />
                      <span className="r-tree-tab-title">{view.title}</span>
                      <span className="r-meta">{viewKindLabel(view)}</span>
                    </button>
                  </div>
                ))
              : null}
          </section>
        );
      })}
    </div>
  );
}
