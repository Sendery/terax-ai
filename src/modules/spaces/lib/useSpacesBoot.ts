import { useEffect, useRef } from "react";
import { native } from "@/modules/ai/lib/native";
import type { Tab } from "@/modules/tabs";
import { DEFAULT_SPACE_ID } from "@/modules/tabs";
import { isLeaf, type PaneNode } from "@/modules/terminal/lib/panes";
import type { WorkspaceEnv } from "@/modules/workspace";
import { activeSpaceEnv, freshTabCwd } from "./activeSpace";
import { showNotice } from "@/modules/session/lib/notice";
import {
  type SkippedTab,
  spacesNotice,
  useRestoreReport,
} from "@/modules/session/lib/report";
import { freshTerminalTab, hydrateTabsWithReport } from "./serialize";
import { orphanStates } from "./spacesDoc";
import {
  currentSpacesDoc,
  loadAll,
  saveActiveId,
  saveSpacesList,
  type SpaceMeta,
} from "./store";
import { useSpaces } from "./useSpaces";

type Params = {
  ready: boolean;
  launchCwd: string | null;
  home: string | null;
  allocId: () => number;
  replaceTabs: (tabs: Tab[], activeId: number) => void;
  markBooted: () => void;
  setActiveSpaceForNewTabs: (id: string) => void;
  adoptWorkspaceEnv: (env: WorkspaceEnv) => Promise<string | null>;
};

function uniqueCwds(tabs: Tab[]): string[] {
  const set = new Set<string>();
  const walk = (n: PaneNode) => {
    if (isLeaf(n)) {
      if (n.cwd) set.add(n.cwd);
      return;
    }
    for (const c of n.children) walk(c);
  };
  for (const t of tabs) if (t.kind === "terminal") walk(t.paneTree);
  return [...set];
}

export function useSpacesBoot({
  ready,
  launchCwd,
  home,
  allocId,
  replaceTabs,
  markBooted,
  setActiveSpaceForNewTabs,
  adoptWorkspaceEnv,
}: Params) {
  const done = useRef(false);

  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;

    void (async () => {
      try {
        const { spaces, activeId, states, report, rejected, dropped } =
          await loadAll();
        const restoreReport = {
          source: report.source,
          file: report.file,
          savedAt: report.savedAt,
          rejected: [
            ...rejected,
            ...dropped.map((reason) => ({ file: report.file ?? "", reason })),
          ],
          quarantined: report.quarantined,
          legacyBackup: report.legacyBackup,
          spaces: spaces.length,
          tabs: 0,
          skippedTabs: [] as SkippedTab[],
          orphanStates: [] as string[],
          loadError: null,
        };

        if (spaces.length === 0) {
          useRestoreReport.getState().setSpaces(restoreReport);
          showNotice(spacesNotice(restoreReport), "session-restore-spaces");
          const root = launchCwd ?? home ?? null;
          const meta: SpaceMeta = {
            id: DEFAULT_SPACE_ID,
            name: "Default",
            root,
            env: { kind: "local" },
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          await saveSpacesList([meta]);
          await saveActiveId(DEFAULT_SPACE_ID);
          setActiveSpaceForNewTabs(DEFAULT_SPACE_ID);
          useSpaces.getState().hydrate([meta], DEFAULT_SPACE_ID);
          return;
        }

        const restored: Tab[] = [];
        for (const space of spaces) {
          const st = states.get(space.id);
          if (!st) continue;
          const { tabs, skipped } = hydrateTabsWithReport(
            st.tabs,
            space.id,
            allocId,
          );
          restored.push(...tabs);
          for (const skip of skipped) {
            restoreReport.skippedTabs.push({
              ...skip,
              spaceId: space.id,
              spaceName: space.name,
            });
          }
        }
        restoreReport.tabs = restored.length;
        const loadedDoc = currentSpacesDoc();
        if (loadedDoc) restoreReport.orphanStates = orphanStates(loadedDoc);
        useRestoreReport.getState().setSpaces(restoreReport);
        showNotice(spacesNotice(restoreReport), "session-restore-spaces");

        const active =
          activeId && spaces.some((s) => s.id === activeId)
            ? activeId
            : spaces[0].id;
        setActiveSpaceForNewTabs(active);

        // Apply the space's env+home before the fresh-tab fallback and spawns
        // below; env is set synchronously so cwd resolution picks WSL vs local.
        const env = activeSpaceEnv(spaces, active);
        const restoredHome = await adoptWorkspaceEnv(env);

        // Active space must never be empty, else its tab list shows nothing.
        if (!restored.some((t) => t.spaceId === active)) {
          const cwd = freshTabCwd(env, restoredHome, launchCwd, home);
          restored.push(freshTerminalTab(active, cwd, allocId));
        }

        await Promise.allSettled(
          uniqueCwds(restored).map((cwd) => native.workspaceAuthorize(cwd)),
        );

        const initialActiveIndex: Record<string, number> = {};
        for (const [id, st] of states)
          initialActiveIndex[id] = st.activeTabIndex;
        useSpaces.getState().hydrate(spaces, active, initialActiveIndex);

        const inActive = restored.filter((t) => t.spaceId === active);
        const idx = states.get(active)?.activeTabIndex ?? 0;
        const activeTab = inActive[idx] ?? inActive[0] ?? restored[0];
        replaceTabs(restored, activeTab.id);
      } catch (e) {
        console.error("[terax] spaces boot failed:", e);
        const report = {
          source: "none" as const,
          file: null,
          savedAt: 0,
          rejected: [],
          quarantined: null,
          legacyBackup: null,
          spaces: 0,
          tabs: 0,
          skippedTabs: [],
          orphanStates: [],
          loadError: e instanceof Error ? e.message : String(e),
        };
        useRestoreReport.getState().setSpaces(report);
        showNotice(spacesNotice(report), "session-restore-spaces");
      } finally {
        markBooted();
      }
    })();
  }, [
    ready,
    launchCwd,
    home,
    allocId,
    replaceTabs,
    markBooted,
    setActiveSpaceForNewTabs,
    adoptWorkspaceEnv,
  ]);
}
