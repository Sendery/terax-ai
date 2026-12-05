import type { RemoteChatState } from "@/modules/remote/lib/protocol";
import { Icon } from "@/modules/remote/web/components/Icon";
import { Overlay } from "@/modules/remote/web/components/Overlay";
import { relativeAge } from "@/modules/remote/web/lib/view";
import { type FormEvent, useState } from "react";

type Session = RemoteChatState["sessions"][number];

type Props = {
  sessions: Session[];
  /** The conversation shown in the chat. */
  currentId: string | null;
  desktopName: string;
  canWrite: boolean;
  onSelect: (sessionId: string) => void;
  onNew: () => void;
  onRename: (sessionId: string, title: string) => Promise<boolean>;
  onDelete: (sessionId: string) => Promise<boolean>;
  onClose: () => void;
};

type Editing =
  | { kind: "rename"; id: string; title: string }
  | { kind: "delete"; id: string }
  | null;

/** Newest first, the way the desktop's history lists them. */
export function sortedSessions(sessions: readonly Session[]): Session[] {
  return [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * The desktop's Pi-Terax conversations: open one, start a new one, rename or
 * delete. Deleting asks first, in the row itself.
 */
export function ConversationSheet(props: Props) {
  const [editing, setEditing] = useState<Editing>(null);
  const [busy, setBusy] = useState(false);
  const now = Date.now();
  const sessions = sortedSessions(props.sessions);

  const submitRename = async (event: FormEvent) => {
    event.preventDefault();
    if (editing?.kind !== "rename" || busy) return;
    const title = editing.title.trim();
    if (!title) return;
    setBusy(true);
    const ok = await props.onRename(editing.id, title);
    setBusy(false);
    if (ok) setEditing(null);
  };

  const confirmDelete = async (id: string) => {
    if (busy) return;
    setBusy(true);
    const ok = await props.onDelete(id);
    setBusy(false);
    if (ok) setEditing(null);
  };

  return (
    <Overlay
      label="Conversations"
      placement="bottom"
      onClose={props.onClose}
      className="r-convo-sheet"
    >
      <div className="r-convo-head">
        <div className="r-menu-text">
          <strong>Conversations</strong>
          <span>Pi-Terax on {props.desktopName}</span>
        </div>
        <button
          type="button"
          className="r-pill r-pill-primary"
          disabled={!props.canWrite}
          onClick={() => {
            props.onClose();
            props.onNew();
          }}
        >
          <Icon name="plus" size={14} />
          New
        </button>
      </div>
      <ul className="r-convo-list" aria-label="Conversations">
        {sessions.length === 0 ? (
          <li className="r-meta">No conversations yet.</li>
        ) : null}
        {sessions.map((session) => {
          const current = session.id === props.currentId;
          const title = session.title.trim() || "New chat";
          if (editing?.kind === "rename" && editing.id === session.id)
            return (
              <li key={session.id} className="r-convo-row r-convo-editing">
                <form className="r-convo-rename" onSubmit={submitRename}>
                  <input
                    // biome-ignore lint/a11y/noAutofocus: the row turned into this field on request.
                    autoFocus
                    className="r-input"
                    value={editing.title}
                    maxLength={120}
                    aria-label="Conversation name"
                    enterKeyHint="done"
                    onChange={(event) =>
                      setEditing({ ...editing, title: event.target.value })
                    }
                  />
                  <button
                    type="submit"
                    className="r-pill r-pill-primary"
                    disabled={busy || !editing.title.trim()}
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    className="r-pill"
                    onClick={() => setEditing(null)}
                  >
                    Cancel
                  </button>
                </form>
              </li>
            );
          if (editing?.kind === "delete" && editing.id === session.id)
            return (
              <li key={session.id} className="r-convo-row r-convo-editing">
                <span className="r-menu-text">
                  <strong>Delete “{title}”?</strong>
                  <span>
                    Its messages are removed from {props.desktopName}.
                  </span>
                </span>
                <span className="r-convo-actions">
                  <button
                    type="button"
                    className="r-pill"
                    onClick={() => setEditing(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="r-pill r-pill-danger"
                    disabled={busy}
                    onClick={() => void confirmDelete(session.id)}
                  >
                    Delete
                  </button>
                </span>
              </li>
            );
          return (
            <li key={session.id} className="r-convo-row">
              <button
                type="button"
                className="r-convo-open"
                aria-current={current ? "true" : undefined}
                onClick={() => {
                  props.onClose();
                  if (!current) props.onSelect(session.id);
                }}
              >
                <span className="r-menu-text">
                  <strong>{title}</strong>
                  <span>{relativeAge(session.updatedAt, now)}</span>
                </span>
                {current ? <Icon name="check" size={18} stroke={2.4} /> : null}
              </button>
              {props.canWrite ? (
                <span className="r-convo-actions">
                  <button
                    type="button"
                    className="r-icon-btn r-plain"
                    aria-label={`Rename “${title}”`}
                    onClick={() =>
                      setEditing({ kind: "rename", id: session.id, title })
                    }
                  >
                    <Icon name="pencil" size={16} />
                  </button>
                  <button
                    type="button"
                    className="r-icon-btn r-plain"
                    aria-label={`Delete “${title}”`}
                    onClick={() =>
                      setEditing({ kind: "delete", id: session.id })
                    }
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Overlay>
  );
}
