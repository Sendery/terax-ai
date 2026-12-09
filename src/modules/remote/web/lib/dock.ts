/**
 * The views dock of one desktop: Pi-Terax, Flow and Pestañas always, then the
 * terminals opened on the phone. Closing a terminal here only removes it from
 * the phone. Pure state; the shell keeps it in a reducer and in storage.
 */

export type FixedView = "pi" | "flow" | "tabs";
export type ViewId = FixedView | `term:${number}`;

export const FIXED_VIEWS: readonly FixedView[] = ["pi", "flow", "tabs"];
export const DEFAULT_VIEW: ViewId = "flow";

export type DockState = {
  /** Open terminals by pane id, in the order they were opened. */
  terminals: number[];
  /** Terminals opened in the last moments, marked "new" in the dock. */
  fresh: number[];
  active: ViewId;
};

export type DockAction =
  | { type: "open"; leafId: number; fresh?: boolean }
  | { type: "close"; leafId: number }
  | { type: "show"; view: ViewId }
  | { type: "step"; delta: number }
  | { type: "settle"; leafId: number }
  | { type: "prune"; alive: readonly number[] };

export const terminalView = (leafId: number): ViewId => `term:${leafId}`;

export function terminalOf(view: ViewId): number | null {
  if (!view.startsWith("term:")) return null;
  const id = Number(view.slice(5));
  return Number.isInteger(id) && id >= 0 ? id : null;
}

export function dockOrder(state: Pick<DockState, "terminals">): ViewId[] {
  return [...FIXED_VIEWS, ...state.terminals.map(terminalView)];
}

export function activeIndex(state: DockState): number {
  return Math.max(0, dockOrder(state).indexOf(state.active));
}

/** The views either side of the active one, for the swipe peeks. */
export function neighbours(state: DockState): {
  previous: ViewId | null;
  next: ViewId | null;
} {
  const order = dockOrder(state);
  const index = activeIndex(state);
  return {
    previous: order[index - 1] ?? null,
    next: order[index + 1] ?? null,
  };
}

function isOpen(state: DockState, view: ViewId): boolean {
  const leafId = terminalOf(view);
  return leafId === null
    ? (FIXED_VIEWS as readonly string[]).includes(view)
    : state.terminals.includes(leafId);
}

export function dockReducer(state: DockState, action: DockAction): DockState {
  switch (action.type) {
    case "open": {
      const view = terminalView(action.leafId);
      if (state.terminals.includes(action.leafId))
        return { ...state, active: view };
      return {
        terminals: [...state.terminals, action.leafId],
        fresh: action.fresh ? [...state.fresh, action.leafId] : state.fresh,
        active: view,
      };
    }
    case "close": {
      const at = state.terminals.indexOf(action.leafId);
      if (at < 0) return state;
      const terminals = state.terminals.filter((id) => id !== action.leafId);
      let active = state.active;
      if (active === terminalView(action.leafId)) {
        // The view to its left: the previous terminal, or Pestañas.
        const left = terminals[at - 1];
        active = left === undefined ? "tabs" : terminalView(left);
      }
      return {
        terminals,
        fresh: state.fresh.filter((id) => id !== action.leafId),
        active,
      };
    }
    case "show":
      return isOpen(state, action.view) && state.active !== action.view
        ? { ...state, active: action.view }
        : state;
    case "step": {
      const order = dockOrder(state);
      const index = activeIndex(state) + Math.sign(action.delta);
      const view = order[index];
      return view && view !== state.active ? { ...state, active: view } : state;
    }
    case "settle":
      return state.fresh.includes(action.leafId)
        ? { ...state, fresh: state.fresh.filter((id) => id !== action.leafId) }
        : state;
    case "prune": {
      // A terminal opened a moment ago (one the phone just created) may not
      // be in a list the desktop sent before it existed; it waits to settle.
      const alive = new Set(action.alive);
      const gone = state.terminals.filter(
        (id) => !alive.has(id) && !state.fresh.includes(id),
      );
      if (gone.length === 0) return state;
      let next = state;
      for (const leafId of gone)
        next = dockReducer(next, { type: "close", leafId });
      return next;
    }
  }
}

export type StoredDock = { terminals?: unknown; view?: unknown };

/** The dock as it was stored, trusting nothing about the stored shape. */
export function restoreDock(
  stored: StoredDock | null,
  restoreView: boolean,
): DockState {
  const terminals = Array.isArray(stored?.terminals)
    ? [
        ...new Set(
          stored.terminals.filter(
            (id): id is number => Number.isInteger(id) && id >= 0,
          ),
        ),
      ]
    : [];
  const state: DockState = { terminals, fresh: [], active: DEFAULT_VIEW };
  if (restoreView && typeof stored?.view === "string") {
    const view = stored.view as ViewId;
    if (isOpen(state, view)) return { ...state, active: view };
  }
  return state;
}

export function storeDock(state: DockState): StoredDock {
  return { terminals: state.terminals, view: state.active };
}
