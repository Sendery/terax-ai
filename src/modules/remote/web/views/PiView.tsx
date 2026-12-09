import type {
  RemoteChatApprovePayload,
  RemoteChatConfigurePayload,
  RemoteChatMessage,
  RemoteChatRenamePayload,
  RemoteChatSendPayload,
  RemoteChatSessionPayload,
  RemoteChatState,
  RemoteReaderOpenPayload,
  RemoteReaderOpenResult,
  RemoteSpeakPayload,
  RemoteSpeakResult,
} from "@/modules/remote/lib/protocol";
import {
  AttachmentStrip,
  AttachSheet,
  useAttachments,
} from "@/modules/remote/web/components/Attachments";
import {
  AgentMenu,
  BubbleMenu,
} from "@/modules/remote/web/components/ChatMenus";
import { ChatMessage } from "@/modules/remote/web/components/ChatMessage";
import { ConversationSheet } from "@/modules/remote/web/components/ConversationSheet";
import {
  ConnectionLine,
  IconButton,
  ViewHeader,
} from "@/modules/remote/web/components/Header";
import { Icon } from "@/modules/remote/web/components/Icon";
import {
  RecorderControls,
  RecordingStrip,
} from "@/modules/remote/web/components/RecorderBar";
import { SendButton } from "@/modules/remote/web/components/SendButton";
import {
  agentInitial,
  chatPollMs,
  isBusy,
  messageText,
  modelBadge,
  newFinishedReplies,
  STATUS_LABEL,
  speechText,
} from "@/modules/remote/web/lib/chat";
import { copyText } from "@/modules/remote/web/lib/clipboard";
import { companion } from "@/modules/remote/web/lib/companion";
import { planSpeech, runSpeech } from "@/modules/remote/web/lib/speech";
import { readJson, writeJson } from "@/modules/remote/web/lib/storage";
import { useAudio } from "@/modules/remote/web/lib/useAudio";
import { usePolling } from "@/modules/remote/web/lib/usePolling";
import { useVoice } from "@/modules/remote/web/lib/useVoice";
import { useShell } from "@/modules/remote/web/shell";
import {
  type FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

const FOLLOW_SLACK_PX = 40;

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * Pi-Terax: the chat with the desktop's own agent, as Terax AI shows it. It
 * stays mounted once opened; while hidden it only keeps polling, slowly, if
 * replies are read aloud.
 */
export default function PiView({ active }: { active: boolean }) {
  const shell = useShell();
  const { api, canWrite } = shell;
  const [state, setState] = useState<RemoteChatState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [menuFor, setMenuFor] = useState<RemoteChatMessage | null>(null);
  const [agentMenu, setAgentMenu] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [conversations, setConversations] = useState(false);
  /**
   * A conversation a read-only device looks at without opening it on the
   * desktop. A device that may type switches the desktop instead, so the
   * chat it shows is always the one Stop and Approve act on.
   */
  const [viewId, setViewId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const readAllKey = `${shell.storeKey}:read-all`;
  const [readAll, setReadAll] = useState(
    () => readJson<boolean>(readAllKey) === true,
  );
  const seen = useRef<Set<string> | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const audio = useAudio();
  const attachments = useAttachments(api);
  const voice = useVoice(api, (said) =>
    setDraft((current) => (current ? `${current} ${said}` : said)),
  );

  const speak = useCallback(
    (message: RemoteChatMessage) => {
      const text = speechText(messageText(message));
      if (!text) return;
      void audio.play(message.id, () =>
        // The desktop's voice, or the phone's own when Settings chose it.
        runSpeech(planSpeech(companion.speech().listening), async (mode) => {
          if (mode === "edge")
            return companion.clipBlob(await companion.speak(text));
          const payload: RemoteSpeakPayload = { text };
          const result = await api.call<RemoteSpeakResult>(
            "remote.voice.speak",
            payload,
          );
          return api.blob(`/api/media/${encodeURIComponent(result.mediaId)}`);
        }),
      );
    },
    [api, audio.play],
  );

  const load = useCallback(async () => {
    try {
      const next = await api.call<RemoteChatState>(
        "remote.chat.state",
        viewId ? { sessionId: viewId } : {},
      );
      // A conversation deleted elsewhere falls back to the desktop's own.
      if (viewId && next.sessionId !== viewId) setViewId(null);
      setState(next);
      setProblem(null);
      const fresh = newFinishedReplies(next, seen.current);
      seen.current = fresh.seen;
      const last = fresh.replies[fresh.replies.length - 1];
      if (readAll && last) speak(last);
    } catch (error) {
      setProblem(messageOf(error, "Pi-Terax is not reachable"));
    }
  }, [api, readAll, speak, viewId]);
  const poll = usePolling(
    load,
    active ? chatPollMs(state?.status ?? null) : chatPollMs(null) * 2,
    active || readAll,
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: new messages move the bottom.
  useEffect(() => {
    const element = list.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [state?.messages]);

  const onScroll = () => {
    const element = list.current;
    if (!element) return;
    following.current =
      element.scrollHeight - element.scrollTop - element.clientHeight <
      FOLLOW_SLACK_PX;
  };

  const run = async (work: () => Promise<unknown>, failure: string) => {
    try {
      await work();
      setProblem(null);
      poll();
    } catch (error) {
      setProblem(messageOf(error, failure));
    }
  };

  const send = async (event?: FormEvent) => {
    event?.preventDefault();
    const text = draft.trim();
    if ((!text && attachments.uploads.length === 0) || attachments.pending)
      return;
    setSending(true);
    const payload: RemoteChatSendPayload = {
      sessionId: state?.sessionId ?? undefined,
      text,
      uploads: attachments.uploads.length ? attachments.uploads : undefined,
    };
    try {
      await api.call("remote.chat.send", payload);
      setDraft("");
      attachments.clear();
      following.current = true;
      setProblem(null);
      poll();
    } catch (error) {
      setProblem(messageOf(error, "The message was not sent"));
    } finally {
      setSending(false);
    }
  };

  const configure = (payload: RemoteChatConfigurePayload) =>
    void run(() => api.call("remote.chat.configure", payload), "Not changed");

  const approve = (approvalId: string, approved: boolean) => {
    const payload: RemoteChatApprovePayload = { approvalId, approved };
    void run(() => api.call("remote.chat.approve", payload), "Not answered");
  };

  const openInReader = async (message: RemoteChatMessage) => {
    const text = messageText(message);
    const payload: RemoteReaderOpenPayload = {
      text,
      title: text.split("\n")[0].slice(0, 80) || "Pi-Terax reply",
    };
    try {
      const result = await api.call<RemoteReaderOpenResult>(
        "remote.reader.open",
        payload,
      );
      shell.openReader(result.docId);
    } catch (error) {
      setProblem(messageOf(error, "The Reader could not open it"));
    }
  };

  /** A new conversation on screen: old replies there are not "new". */
  const showConversation = (sessionId: string | null) => {
    setViewId(sessionId);
    seen.current = null;
    following.current = true;
    audio.stop();
    poll();
  };

  const newConversation = () =>
    void run(async () => {
      await api.call("remote.chat.new", {});
      showConversation(null);
    }, "No new conversation");

  const selectConversation = (sessionId: string) => {
    if (!canWrite) {
      showConversation(sessionId);
      return;
    }
    const payload: RemoteChatSessionPayload = { sessionId };
    void run(async () => {
      await api.call("remote.chat.switch", payload);
      showConversation(null);
    }, "That conversation did not open");
  };

  const renameConversation = async (sessionId: string, title: string) => {
    const payload: RemoteChatRenamePayload = { sessionId, title };
    try {
      await api.call("remote.chat.rename", payload);
      poll();
      return true;
    } catch (error) {
      setProblem(messageOf(error, "Not renamed"));
      return false;
    }
  };

  const deleteConversation = async (sessionId: string) => {
    const payload: RemoteChatSessionPayload = { sessionId };
    try {
      await api.call("remote.chat.delete", payload);
      if (sessionId === state?.sessionId) showConversation(null);
      else poll();
      setNotice("Conversation deleted");
      return true;
    } catch (error) {
      setProblem(messageOf(error, "Not deleted"));
      return false;
    }
  };

  const toggleReadAll = () => {
    setReadAll((on) => {
      writeJson(readAllKey, !on);
      if (on) audio.stop();
      return !on;
    });
  };

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 2000);
    return () => clearTimeout(timer);
  }, [notice]);

  const agent = state?.agents.find((a) => a.id === state.agentId) ?? null;
  const model = state?.models.find((m) => m.id === state.modelId) ?? null;
  const author = [agent?.name ?? "Pi", model?.label]
    .filter(Boolean)
    .join(" · ");
  const busy = state ? isBusy(state.status) : false;
  const conversation =
    state?.sessions.find((s) => s.id === state.sessionId) ?? null;
  const title = conversation?.title.trim() || (state ? "New chat" : "Pi-Terax");
  const lastId = state?.messages[state.messages.length - 1]?.id;

  return (
    <div className="r-view">
      <ViewHeader
        title={title}
        onTitle={
          state
            ? {
                label: `Conversation: ${title}. Open the list of conversations`,
                run: () => setConversations(true),
              }
            : undefined
        }
        tile={
          <span className="r-tile r-tile-pi" aria-hidden="true">
            π
          </span>
        }
        subtitle={
          <ConnectionLine
            extra={`Pi-Terax · ${shell.desktop.name}${viewId ? " · not open on the desktop" : ""}`}
          />
        }
        back={
          shell.goHome
            ? { label: "Back to connections", run: shell.goHome }
            : null
        }
        actions={
          <>
            <IconButton
              icon="book"
              label="Open the Reader"
              onClick={() => shell.openReader()}
            />
            <IconButton
              icon="speaker"
              label="Read new replies aloud"
              pressed={readAll}
              onClick={toggleReadAll}
            />
          </>
        }
      />

      <div className="r-chat" ref={list} onScroll={onScroll}>
        {state === null ? (
          <p className="r-hint">{problem ?? "Loading the conversation…"}</p>
        ) : state.messages.length === 0 ? (
          <p className="r-hint r-center">
            Ask Pi-Terax anything about {shell.desktop.name}: its terminals,
            files and agents.
          </p>
        ) : (
          state.messages.map((message) => (
            <ChatMessage
              key={message.id}
              message={message}
              author={author}
              audio={audio.state}
              canWrite={canWrite}
              streaming={busy && message.id === lastId}
              onMenu={setMenuFor}
              onApprove={approve}
              onToggleAudio={audio.toggle}
            />
          ))
        )}
        {state && busy ? (
          <p className="r-status-line" role="status">
            <span className="r-dot r-warn" aria-hidden="true" />
            {STATUS_LABEL[state.status]}…
          </p>
        ) : null}
        {state?.status === "error" && state.error ? (
          <p className="r-problem" role="alert">
            {state.error}
          </p>
        ) : null}
      </div>

      {problem && state ? (
        <p className="r-problem" role="alert">
          {problem}
        </p>
      ) : null}
      {voice.error ? (
        <p className="r-problem" role="alert">
          {voice.error}
        </p>
      ) : null}
      {notice ? (
        <p className="r-notice-line" role="status">
          {notice}
        </p>
      ) : null}

      {canWrite ? (
        <div className="r-composer">
          <AttachmentStrip
            items={attachments.items}
            onRemove={attachments.remove}
          />
          {voice.recording || voice.phase === "transcribing" ? (
            <RecordingStrip voice={voice} />
          ) : null}
          {voice.phase === "locked" ? (
            <>
              <textarea
                className="r-transcript"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                aria-label="Transcribed text, editable"
                placeholder="The transcription lands here; review it before sending"
              />
              <RecorderControls voice={voice} />
            </>
          ) : (
            <form className="r-composer-row" onSubmit={send}>
              <button
                type="button"
                className="r-round r-outline"
                aria-label="Attach an image"
                aria-expanded={attachOpen}
                onClick={() => setAttachOpen(true)}
              >
                <Icon name="plus" size={20} />
              </button>
              <textarea
                className="r-composer-input"
                rows={1}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Write to Pi-Terax…"
                aria-label="Message"
                enterKeyHint="send"
              />
              <button
                type="button"
                className="r-agent-btn"
                aria-label={`Agent and model: ${author}`}
                aria-expanded={agentMenu}
                disabled={!state}
                onClick={() => setAgentMenu(true)}
              >
                {agentInitial(agent?.name)}
                <span className="r-agent-badge">
                  {modelBadge(model?.label)}
                </span>
              </button>
              {busy ? (
                <button
                  type="button"
                  className="r-send r-send-stop"
                  aria-label="Stop Pi-Terax"
                  onClick={() =>
                    void run(
                      () => api.call("remote.chat.stop", {}),
                      "Not stopped",
                    )
                  }
                >
                  <Icon name="stop" size={16} />
                </button>
              ) : (
                <SendButton
                  voice={voice}
                  disabled={sending || attachments.pending}
                  onSend={() => void send()}
                />
              )}
            </form>
          )}
        </div>
      ) : (
        <p className="r-hint r-center">This device is paired as read-only.</p>
      )}

      {attachOpen ? (
        <AttachSheet
          onFiles={attachments.add}
          onClose={() => setAttachOpen(false)}
        />
      ) : null}
      {agentMenu && state ? (
        <AgentMenu
          state={state}
          desktopName={shell.desktop.name}
          canWrite={canWrite}
          onAgent={(agentId) => configure({ agentId })}
          onModel={(modelId) => configure({ modelId })}
          onNewChat={newConversation}
          onClose={() => setAgentMenu(false)}
        />
      ) : null}
      {conversations && state ? (
        <ConversationSheet
          sessions={state.sessions}
          currentId={state.sessionId}
          desktopName={shell.desktop.name}
          canWrite={canWrite}
          onSelect={selectConversation}
          onNew={newConversation}
          onRename={renameConversation}
          onDelete={deleteConversation}
          onClose={() => setConversations(false)}
        />
      ) : null}
      {menuFor ? (
        <BubbleMenu
          author={author}
          excerpt={speechText(messageText(menuFor))}
          onClose={() => setMenuFor(null)}
          actions={[
            {
              icon: "speaker",
              label: "Read here",
              detail: "Aloud on the phone, with the desktop's voice",
              run: () => speak(menuFor),
            },
            {
              icon: "book",
              label: "Open in the Reader",
              detail:
                "Highlighting, marks and speed; keeps going with the screen off",
              run: () => void openInReader(menuFor),
              disabled: !canWrite,
            },
            {
              icon: "copy",
              label: "Copy",
              detail: "The text of the reply",
              run: () =>
                void copyText(messageText(menuFor)).then((ok) =>
                  setNotice(ok ? "Copied" : "Could not copy"),
                ),
            },
          ]}
        />
      ) : null}
    </div>
  );
}
