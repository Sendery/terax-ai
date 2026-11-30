import { type PaneGroup, type RemotePane, shortPath } from "./lib/view";

type Props = {
  groups: PaneGroup[];
  privateTerminals: number;
  onOpen: (leafId: number) => void;
};

function paneNote(pane: RemotePane): string {
  if (!pane.started) return "Not started";
  if (pane.agent)
    return pane.agent.status === "waiting"
      ? `${pane.agent.name} is waiting`
      : `${pane.agent.name} is working`;
  return pane.focused ? "Focused on the desktop" : "Shell";
}

export function TerminalsScreen({ groups, privateTerminals, onOpen }: Props) {
  return (
    <div className="list">
      {groups.length === 0 ? (
        <p className="hint">No terminal is open on the desktop.</p>
      ) : null}
      {groups.map((group) => (
        <section key={group.spaceId}>
          <h2>{group.spaceName}</h2>
          {group.tabs.map((tab) => (
            <div key={tab.tabId} className="card">
              <h3>{tab.title}</h3>
              {tab.panes.map((pane) => (
                <button
                  key={pane.leafId}
                  type="button"
                  className="row"
                  onClick={() => onOpen(pane.leafId)}
                >
                  <span
                    className={
                      pane.agent?.status === "waiting"
                        ? "dot wait"
                        : pane.agent
                          ? "dot up"
                          : "dot idle"
                    }
                    aria-hidden="true"
                  />
                  <span className="row-text">
                    <strong>{shortPath(pane.cwd) || tab.title}</strong>
                    <span>{paneNote(pane)}</span>
                  </span>
                </button>
              ))}
            </div>
          ))}
        </section>
      ))}
      {privateTerminals > 0 ? (
        <p className="hint">
          {privateTerminals} private{" "}
          {privateTerminals === 1 ? "terminal is" : "terminals are"} not shown.
        </p>
      ) : null}
    </div>
  );
}
