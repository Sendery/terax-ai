import type {
  RemoteHello,
  RemoteTabsResult,
} from "@/modules/remote/lib/protocol";
import { createRemoteApi, RemoteApiError } from "@/modules/remote/web/api";
import { Dock } from "@/modules/remote/web/components/Dock";
import { Swiper } from "@/modules/remote/web/components/Swiper";
import {
  type CompanionDesktop,
  companion,
} from "@/modules/remote/web/lib/companion";
import {
  activeIndex,
  dockOrder,
  dockReducer,
  neighbours,
  restoreDock,
  type StoredDock,
  storeDock,
  terminalOf,
  type ViewId,
} from "@/modules/remote/web/lib/dock";
import { useBack } from "@/modules/remote/web/lib/hooks";
import { readJson, writeJson } from "@/modules/remote/web/lib/storage";
import { findPane } from "@/modules/remote/web/lib/tabs";
import { usePolling } from "@/modules/remote/web/lib/usePolling";
import {
  type Connection,
  type Shell,
  ShellContext,
} from "@/modules/remote/web/shell";
import PiView from "@/modules/remote/web/views/PiView";
import ReaderView from "@/modules/remote/web/views/ReaderView";
import TabsView from "@/modules/remote/web/views/TabsView";
import TerminalView from "@/modules/remote/web/views/TerminalView";
import ViewerView from "@/modules/remote/web/views/ViewerView";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";

// The canvas is the desktop's whole Agent Flow module; load it on its own.
const FlowView = lazy(() => import("@/modules/remote/web/views/FlowView"));

const TABS_POLL_MS = 3000;
const TABS_POLL_TERMINAL_MS = 1500;
const FRESH_MS = 4000;

type Problem = { kind: "unauthorized" } | { kind: "offline"; message: string };

function problemOf(error: unknown): Problem {
  if (error instanceof RemoteApiError && error.status === 401)
    return { kind: "unauthorized" };
  return {
    kind: "offline",
    message:
      error instanceof Error ? error.message : "The desktop is not reachable",
  };
}

function peekColor(
  view: ViewId | null,
  tabs: RemoteTabsResult | null,
): string | null {
  if (!view) return null;
  if (view === "pi") return "var(--r-violet)";
  if (view === "flow") return "var(--r-accent)";
  if (view === "tabs") return "var(--r-muted)";
  const leafId = terminalOf(view);
  const ref = leafId === null ? null : findPane(tabs, leafId);
  return ref?.tab.color ?? "var(--r-muted)";
}

type Props = { token: string | null; desktopId: string | null };

export function RemoteApp({ token, desktopId }: Props) {
  if (!token)
    return (
      <main className="r-notice">
        <h1>Terax Remote</h1>
        <p>Open this page from the Terax Companion app.</p>
      </main>
    );
  return <DesktopShell token={token} desktopId={desktopId} />;
}

function DesktopShell({
  token,
  desktopId,
}: {
  token: string;
  desktopId: string | null;
}) {
  const api = useMemo(() => createRemoteApi(token), [token]);
  const [hello, setHello] = useState<RemoteHello | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [tabs, setTabs] = useState<RemoteTabsResult | null>(null);
  const [reader, setReader] = useState<{ docId: string | null } | null>(null);
  const [viewer, setViewer] = useState<number | null>(null);

  const shellDesktop = useMemo(() => companion.desktop(), []);
  const desktopKey = shellDesktop?.id ?? desktopId ?? "default";
  const desktop: CompanionDesktop = useMemo(
    () =>
      shellDesktop ?? {
        id: desktopKey,
        name: hello?.desktopName ?? "Desktop",
        color: null,
        icon: null,
      },
    [shellDesktop, desktopKey, hello?.desktopName],
  );
  const storeKey = `terax-remote:${desktopKey}`;
  const dockKey = `${storeKey}:dock`;

  const [dock, dispatch] = useReducer(dockReducer, null, () => {
    // A reload inside one visit comes back where it was; a new visit opens
    // on Flow with the terminals of last time still in the dock.
    const enteredKey = `${dockKey}:entered`;
    const reload = readJson<boolean>(enteredKey, "session") === true;
    writeJson(enteredKey, true, "session");
    return restoreDock(readJson<StoredDock>(dockKey), reload);
  });

  useEffect(() => {
    writeJson(dockKey, storeDock(dock));
  }, [dock, dockKey]);

  useEffect(() => {
    let stale = false;
    api
      .hello()
      .then((info) => {
        if (!stale) setHello(info);
      })
      .catch((error) => {
        if (!stale) setProblem(problemOf(error));
      });
    return () => {
      stale = true;
    };
  }, [api]);

  const loadTabs = useCallback(async () => {
    try {
      const result = await api.call<RemoteTabsResult>("remote.tabs", {});
      setTabs(result);
      setProblem(null);
    } catch (error) {
      setProblem(problemOf(error));
    }
  }, [api]);
  const onTerminal = terminalOf(dock.active) !== null;
  const refreshTabs = usePolling(
    loadTabs,
    onTerminal ? TABS_POLL_TERMINAL_MS : TABS_POLL_MS,
    problem?.kind !== "unauthorized",
  );

  // Terminals closed on the desktop (or turned private) leave the dock too.
  useEffect(() => {
    if (!tabs) return;
    dispatch({
      type: "prune",
      alive: tabs.tabs.flatMap((tab) => tab.panes.map((pane) => pane.leafId)),
    });
  }, [tabs]);

  const freshKey = dock.fresh.join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: freshKey stands for dock.fresh.
  useEffect(() => {
    if (dock.fresh.length === 0) return;
    const timers = dock.fresh.map((leafId) =>
      setTimeout(() => dispatch({ type: "settle", leafId }), FRESH_MS),
    );
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [freshKey]);

  const show = useCallback((view: ViewId) => {
    setReader(null);
    setViewer(null);
    dispatch({ type: "show", view });
  }, []);

  // Back: whatever is open on top registers later and runs first; this one
  // returns to Flow, and from Flow lets the shell leave the desktop.
  const activeRef = useRef(dock.active);
  activeRef.current = dock.active;
  useBack(() => {
    if (activeRef.current === "flow") return false;
    dispatch({ type: "show", view: "flow" });
    return true;
  });

  const online = problem === null && hello !== null;
  const offlineMessage = problem?.kind === "offline" ? problem.message : null;
  const canWrite = hello?.device.write ?? false;

  const shell: Shell = useMemo(() => {
    const connection: Connection = problem
      ? { online: false, message: offlineMessage }
      : { online, message: null };
    return {
      api,
      hello,
      desktop,
      storeKey,
      connection,
      canWrite,
      tabs,
      refreshTabs,
      show,
      openTerminal: (leafId, fresh) => {
        setReader(null);
        setViewer(null);
        dispatch({ type: "open", leafId, fresh });
      },
      closeTerminal: (leafId) => dispatch({ type: "close", leafId }),
      openReader: (docId) => setReader({ docId: docId ?? null }),
      openView: (tabId) => {
        setReader(null);
        setViewer(tabId);
      },
      goHome: companion.canGoHome() ? () => companion.openHome() : null,
      openSettings: companion.canOpenSettings()
        ? () => companion.openSettings()
        : null,
    };
  }, [
    api,
    hello,
    desktop,
    storeKey,
    problem,
    online,
    offlineMessage,
    canWrite,
    tabs,
    refreshTabs,
    show,
  ]);

  // Views that keep their state once opened: the chat and the canvas.
  const [visited, setVisited] = useState<ReadonlySet<ViewId>>(
    () => new Set([dock.active]),
  );
  useEffect(() => {
    setVisited((seen) =>
      seen.has(dock.active) ? seen : new Set([...seen, dock.active]),
    );
  }, [dock.active]);

  if (problem?.kind === "unauthorized")
    return (
      <main className="r-notice">
        <h1>This device is no longer paired</h1>
        <p>
          It was removed on the desktop. Pair it again from Settings, Remote.
        </p>
        {shell.goHome ? (
          <button type="button" className="r-wide" onClick={shell.goHome}>
            Back to connections
          </button>
        ) : null}
      </main>
    );

  const order = dockOrder(dock);
  const near = neighbours(dock);
  const leafId = terminalOf(dock.active);

  return (
    <ShellContext.Provider value={shell}>
      <main className="r-app" data-view={dock.active}>
        <Swiper
          index={activeIndex(dock)}
          count={order.length}
          previousColor={peekColor(near.previous, tabs)}
          nextColor={peekColor(near.next, tabs)}
          edgesOnly={dock.active === "flow"}
          disabled={reader !== null || viewer !== null}
          onStep={(delta) => dispatch({ type: "step", delta })}
        >
          {visited.has("pi") ? (
            <div className="r-pane" hidden={dock.active !== "pi"}>
              <PiView
                active={dock.active === "pi" && reader === null && viewer === null}
              />
            </div>
          ) : null}
          {visited.has("flow") ? (
            <div className="r-pane" hidden={dock.active !== "flow"}>
              <Suspense
                fallback={<p className="r-hint">Loading Agent Flow…</p>}
              >
                <FlowView
                  active={
                    dock.active === "flow" && reader === null && viewer === null
                  }
                />
              </Suspense>
            </div>
          ) : null}
          {dock.active === "tabs" ? (
            <div className="r-pane">
              <TabsView active={reader === null && viewer === null} />
            </div>
          ) : null}
          {leafId !== null ? (
            <div className="r-pane">
              <TerminalView key={leafId} leafId={leafId} />
            </div>
          ) : null}
          {reader ? (
            <div className="r-pane r-pane-over">
              <ReaderView
                docId={reader.docId}
                onClose={() => setReader(null)}
              />
            </div>
          ) : viewer !== null ? (
            <div className="r-pane r-pane-over">
              <ViewerView
                key={viewer}
                tabId={viewer}
                onClose={() => setViewer(null)}
              />
            </div>
          ) : null}
        </Swiper>
        {reader || viewer !== null ? null : <Dock state={dock} />}
      </main>
    </ShellContext.Provider>
  );
}
