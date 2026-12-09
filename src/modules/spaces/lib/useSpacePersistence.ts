import { useCallback, useEffect, useRef } from "react";
import { registerFlusher } from "@/modules/session/lib/flush";
import { createSaveScheduler } from "@/modules/session/lib/schedule";
import type { VaultReason } from "@/modules/session/lib/vault";
import type { WriteOutcome } from "@/modules/session/lib/writer";
import type { Tab } from "@/modules/tabs";
import { isSerializableTab, serializeTabs } from "./serialize";
import { flushSpaces, saveStates, type SpaceState } from "./store";
import { useSpaces } from "./useSpaces";

/** Quiet time before a change is saved. */
const DEBOUNCE_MS = 1500;
/** Longest a change waits while the tabs keep changing (titles of busy agents). */
const MAX_WAIT_MS = 5000;

type Snapshot = { tabs: Tab[]; activeId: number; activeSpaceId: string };

type Params = Snapshot & {
  /** Gate writes until boot hydration finished, so restore never round-trips. */
  enabled: boolean;
};

/**
 * The tab list of every space, as it is saved. Spaces with no tab left are
 * saved empty, so a tab moved out of its space does not come back there.
 */
export function buildSpaceStates(
  snap: Snapshot,
  spaceIds: readonly string[],
  previousActive: ReadonlyMap<string, number>,
): Record<string, SpaceState> {
  const groups = new Map<string, Tab[]>(spaceIds.map((id) => [id, []]));
  for (const tab of snap.tabs) {
    const group = groups.get(tab.spaceId);
    if (group) group.push(tab);
  }
  const states: Record<string, SpaceState> = {};
  for (const [spaceId, group] of groups) {
    const serialized = serializeTabs(group);
    let activeTabIndex = previousActive.get(spaceId) ?? 0;
    if (spaceId === snap.activeSpaceId) {
      const index = group
        .filter(isSerializableTab)
        .findIndex((tab) => tab.id === snap.activeId);
      if (index >= 0) activeTabIndex = index;
    }
    states[spaceId] = {
      tabs: serialized,
      activeTabIndex: Math.min(
        activeTabIndex,
        Math.max(serialized.length - 1, 0),
      ),
    };
  }
  return states;
}

export function useSpacePersistence({
  tabs,
  activeId,
  activeSpaceId,
  enabled,
}: Params) {
  const lastJson = useRef<string | null>(null);
  const activeIndex = useRef<Map<string, number>>(new Map());
  const seeded = useRef(false);
  const latest = useRef<Snapshot>({ tabs, activeId, activeSpaceId });
  latest.current = { tabs, activeId, activeSpaceId };

  // Seed each space's last-known active index from disk, so spaces the user
  // never opens this session keep theirs.
  if (enabled && !seeded.current) {
    seeded.current = true;
    for (const [id, index] of Object.entries(
      useSpaces.getState().initialActiveIndex,
    )) {
      activeIndex.current.set(id, index);
    }
  }

  const flush = useCallback(
    (reason: VaultReason = "change"): Promise<WriteOutcome> | null => {
      const spaceIds = useSpaces.getState().spaces.map((space) => space.id);
      const states = buildSpaceStates(
        latest.current,
        spaceIds,
        activeIndex.current,
      );
      for (const [id, state] of Object.entries(states)) {
        activeIndex.current.set(id, state.activeTabIndex);
      }
      const json = JSON.stringify(states);
      if (json === lastJson.current) return null;
      lastJson.current = json;
      return saveStates(states, reason);
    },
    [],
  );

  const scheduler = useRef<ReturnType<typeof createSaveScheduler> | null>(
    null,
  );
  scheduler.current ??= createSaveScheduler(
    () => void flush(),
    DEBOUNCE_MS,
    MAX_WAIT_MS,
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: every listed value is a change to save
  useEffect(() => {
    if (!enabled) return;
    scheduler.current?.touch();
  }, [tabs, activeId, activeSpaceId, enabled]);

  // A space created or removed changes which tab lists are saved.
  useEffect(() => {
    if (!enabled) return;
    return useSpaces.subscribe((state, previous) => {
      if (state.spaces !== previous.spaces) scheduler.current?.touch();
    });
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const now = () => {
      scheduler.current?.cancel();
      void flush();
    };
    const onHidden = () => {
      if (document.visibilityState === "hidden") now();
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("blur", now);
    window.addEventListener("pagehide", now);
    window.addEventListener("beforeunload", now);
    const unregister = registerFlusher("spaces", async (reason) => {
      scheduler.current?.cancel();
      await flush(reason);
      return flushSpaces(reason);
    });
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("blur", now);
      window.removeEventListener("pagehide", now);
      window.removeEventListener("beforeunload", now);
      unregister();
      now();
    };
  }, [enabled, flush]);
}
