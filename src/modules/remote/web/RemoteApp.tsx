import type {
  RemoteAgent,
  RemoteAgentsResult,
  RemoteHello,
} from "@/modules/remote/lib/protocol";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createRemoteApi, RemoteApiError } from "./api";
import { AgentsScreen } from "./AgentsScreen";
import { usePolling } from "./lib/usePolling";
import {
  groupPanes,
  type RemotePane,
  type RemoteSpace,
  type SpaceListResult,
  type TerminalListResult,
} from "./lib/view";
import { TerminalScreen } from "./TerminalScreen";
import { TerminalsScreen } from "./TerminalsScreen";

const LIST_POLL_MS = 3000;

type Problem = { kind: "unauthorized" } | { kind: "offline"; message: string };

type View = "terminals" | "agents";

function problemOf(error: unknown): Problem {
  if (error instanceof RemoteApiError && error.status === 401)
    return { kind: "unauthorized" };
  return {
    kind: "offline",
    message:
      error instanceof Error ? error.message : "The desktop is not reachable",
  };
}

export function RemoteApp({ token }: { token: string | null }) {
  const api = useMemo(() => (token ? createRemoteApi(token) : null), [token]);
  const [hello, setHello] = useState<RemoteHello | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [panes, setPanes] = useState<RemotePane[]>([]);
  const [privateTerminals, setPrivateTerminals] = useState(0);
  const [spaces, setSpaces] = useState<RemoteSpace[]>([]);
  const [agents, setAgents] = useState<RemoteAgent[]>([]);
  const [view, setView] = useState<View>("terminals");
  const [openLeaf, setOpenLeaf] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!api) return;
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

  const load = useCallback(async () => {
    if (!api) return;
    try {
      const [list, more] = await Promise.all([
        api.call<TerminalListResult>("terminal.list"),
        view === "agents"
          ? api.call<RemoteAgentsResult>("remote.agents")
          : api.call<SpaceListResult>("space.list"),
      ]);
      setPanes(list.panes);
      setPrivateTerminals(list.privateTerminals);
      if ("agents" in more) setAgents(more.agents);
      else setSpaces(more.spaces);
      setProblem(null);
      setNow(Date.now());
    } catch (error) {
      setProblem(problemOf(error));
    }
  }, [api, view]);

  const listing = api !== null && openLeaf === null;
  const refresh = usePolling(load, LIST_POLL_MS, listing);

  // A history entry per open terminal, so the phone's back button closes the
  // terminal instead of leaving the desktop.
  useEffect(() => {
    const onPop = () => setOpenLeaf(null);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const open = useCallback((leafId: number) => {
    window.history.pushState({ leafId }, "");
    setOpenLeaf(leafId);
  }, []);
  const show = (next: View) => {
    setView(next);
    refresh();
  };

  const groups = useMemo(() => groupPanes(panes, spaces), [panes, spaces]);
  const waiting = panes.filter((pane) => pane.agent?.status === "waiting");
  const openPane = panes.find((pane) => pane.leafId === openLeaf) ?? null;

  if (!api)
    return (
      <main className="notice">
        <h1>Terax Remote</h1>
        <p>Open this page from the Terax Companion app.</p>
      </main>
    );

  if (problem?.kind === "unauthorized")
    return (
      <main className="notice">
        <h1>This device is no longer paired</h1>
        <p>
          It was removed on the desktop. Pair it again from Settings, Remote.
        </p>
      </main>
    );

  if (openPane)
    return (
      <TerminalScreen
        key={openPane.leafId}
        api={api}
        pane={openPane}
        canWrite={hello?.device.write ?? false}
        onBack={() => window.history.back()}
      />
    );

  return (
    <main className="home">
      <header className="bar">
        <div className="bar-title">
          <strong>{hello?.desktopName ?? "Connecting…"}</strong>
          <span>
            {problem
              ? problem.message
              : hello
                ? `Terax ${hello.version}`
                : "Reaching the desktop"}
          </span>
        </div>
        <span
          className={problem ? "dot down" : "dot up"}
          role="img"
          aria-label={problem ? "Disconnected" : "Connected"}
        />
        <button type="button" className="ghost" onClick={refresh}>
          Refresh
        </button>
      </header>

      {view === "terminals" ? (
        <TerminalsScreen
          groups={groups}
          privateTerminals={privateTerminals}
          onOpen={open}
        />
      ) : (
        <AgentsScreen
          api={api}
          agents={agents}
          panes={panes}
          now={now}
          onOpen={open}
        />
      )}

      <nav className="tabs" aria-label="Sections">
        <button
          type="button"
          aria-pressed={view === "terminals"}
          onClick={() => show("terminals")}
        >
          Terminals
        </button>
        <button
          type="button"
          aria-pressed={view === "agents"}
          onClick={() => show("agents")}
        >
          Agents
          {waiting.length > 0 ? (
            <span className="badge">{waiting.length}</span>
          ) : null}
        </button>
      </nav>
    </main>
  );
}
